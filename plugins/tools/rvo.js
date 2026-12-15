const fs = require("fs");
const path = require("path");
const { downloadContentFromMessage, downloadMediaMessage } = require("@whiskeysockets/baileys");

const CACHE_DIR = path.join(__dirname, "../../database/rvo-cache");
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_ITEMS = 200;

function safeId(id) {
    return String(id || "").replace(/[^A-Za-z0-9_-]/g, "");
}

function ensureCacheDir() {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function pruneCache() {
    try {
        ensureCacheDir();
        const now = Date.now();
        const metas = fs.readdirSync(CACHE_DIR)
            .filter((f) => f.endsWith(".json"))
            .map((f) => ({ file: f, time: fs.statSync(path.join(CACHE_DIR, f)).mtimeMs }))
            .sort((a, b) => b.time - a.time);
        metas.forEach((item, index) => {
            if (now - item.time > MAX_AGE_MS || index >= MAX_ITEMS) {
                const base = item.file.replace(/\.json$/, "");
                try { fs.unlinkSync(path.join(CACHE_DIR, item.file)); } catch {}
                try { fs.unlinkSync(path.join(CACHE_DIR, base + ".bin")); } catch {}
            }
        });
    } catch {}
}

function readCache(id) {
    const sid = safeId(id);
    if (!sid) return null;
    try {
        const metaPath = path.join(CACHE_DIR, sid + ".json");
        const binPath = path.join(CACHE_DIR, sid + ".bin");
        if (!fs.existsSync(metaPath) || !fs.existsSync(binPath)) return null;
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
        const buffer = fs.readFileSync(binPath);
        if (!buffer.length) return null;
        return { meta, buffer };
    } catch {
        return null;
    }
}

function writeCache(id, meta, buffer) {
    const sid = safeId(id);
    if (!sid || !Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_BYTES) return false;
    try {
        ensureCacheDir();
        fs.writeFileSync(path.join(CACHE_DIR, sid + ".bin"), buffer);
        fs.writeFileSync(path.join(CACHE_DIR, sid + ".json"), JSON.stringify(meta), "utf8");
        pruneCache();
        return true;
    } catch {
        return false;
    }
}

function mediaMetaFrom(m) {
    const type = m.isImage ? "image" : m.isVideo ? "video" : m.isAudio ? "audio" : m.isDocument ? "document" : "";
    if (!type) return null;
    const prop = m.msg || {};
    return {
        type,
        caption: prop.caption || "",
        mimetype: prop.mimetype || "",
        ptt: Boolean(prop.ptt),
        fileName: prop.fileName || "",
        chat: m.chat || "",
        sender: m.sender || "",
        time: Date.now()
    };
}

function unwrapQuotedMessage(quoted) {
    let msg = quoted?.message || quoted?.msg || {};
    for (let i = 0; i < 10 && msg; i++) {
        if (msg.viewOnceMessage?.message) {
            msg = msg.viewOnceMessage.message;
            continue;
        }
        if (msg.viewOnceMessageV2?.message) {
            msg = msg.viewOnceMessageV2.message;
            continue;
        }
        if (msg.viewOnceMessageV2Extension?.message) {
            msg = msg.viewOnceMessageV2Extension.message;
            continue;
        }
        if (msg.ephemeralMessage?.message) {
            msg = msg.ephemeralMessage.message;
            continue;
        }
        if (msg.documentWithCaptionMessage?.message) {
            msg = msg.documentWithCaptionMessage.message;
            continue;
        }
        break;
    }
    return msg || {};
}

function logRvo(line) {
    try {
        ensureCacheDir();
        fs.appendFileSync(
            path.join(CACHE_DIR, "rvo.log"),
            `${new Date().toISOString()} ${line}\n`,
            "utf8"
        );
    } catch {}
    console.log("[RVO]", line);
}

function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`${label} timeout ${ms}ms`)), ms);
            if (timer.unref) timer.unref();
        })
    ]).finally(() => clearTimeout(timer));
}

async function streamToBuffer(stream) {
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

function mediaEntry(innerMsg) {
    const mediaMap = [
        { prop: innerMsg?.imageMessage, type: "image" },
        { prop: innerMsg?.videoMessage, type: "video" },
        { prop: innerMsg?.audioMessage, type: "audio" },
        { prop: innerMsg?.documentMessage, type: "document" }
    ];
    return mediaMap.find((item) => item.prop) || null;
}

function mediaKeyLength(prop) {
    const key = prop?.mediaKey;
    if (!key) return 0;
    if (typeof key === "string") return key.length;
    if (typeof key.length === "number") return key.length;
    if (typeof key.byteLength === "number") return key.byteLength;
    return 0;
}

function participantKind(key) {
    const participant = String(key?.participant || "");
    if (!participant) return "tidak-ada";
    if (participant.endsWith("@lid")) return "lid";
    if (participant.endsWith("@s.whatsapp.net")) return "pn";
    return "lain";
}

async function downloadWithRetry(sock, rawMsg, innerMsg, downloader = downloadContentFromMessage) {
    const entry = mediaEntry(innerMsg);
    if (!entry) throw new Error("Pesan ini tidak mengandung media.");
    const { prop, type } = entry;
    const keyLength = mediaKeyLength(prop);

    if ((prop.directPath || prop.url) && keyLength > 0) {
        try {
            const buf = await streamToBuffer(await downloader(prop, type));
            if (buf.length > 0) return buf;
        } catch (e) {
            logRvo(`download langsung gagal id=${rawMsg?.key?.id || "?"} err=${e.message || e}`);
        }
    }

    if (typeof sock?.updateMediaMessage === "function" && rawMsg?.key?.id && keyLength > 0) {
        logRvo(
            `minta reupload id=${rawMsg.key.id} chat=${rawMsg.key.remoteJid || "?"} ` +
            `participant=${participantKind(rawMsg.key)} mediaKeyLen=${keyLength} ` +
            `url=${prop.url ? "ada" : "kosong"} directPath=${prop.directPath ? "ada" : "kosong"}`
        );
        const updated = await withTimeout(
            sock.updateMediaMessage(rawMsg),
            30000,
            "Media reupload"
        );
        const updatedEntry = mediaEntry(unwrapQuotedMessage(updated)) || entry;
        const updatedProp = updatedEntry.prop;
        if ((updatedProp.directPath || updatedProp.url) && mediaKeyLength(updatedProp) > 0) {
            const buf = await streamToBuffer(await downloader(updatedProp, updatedEntry.type));
            if (buf.length > 0) return buf;
        }
        throw new Error("Reupload media tidak memberi URL baru");
    }

    logRvo(
        `reupload dilewati id=${rawMsg?.key?.id || "?"} chat=${rawMsg?.key?.remoteJid || "?"} ` +
        `participant=${participantKind(rawMsg?.key)} updateMediaMessage=${typeof sock?.updateMediaMessage} ` +
        `mediaKeyLen=${keyLength} url=${prop.url ? "ada" : "kosong"} ` +
        `directPath=${prop.directPath ? "ada" : "kosong"}`
    );
    const withheld = new Error("No valid media URL or directPath present in message");
    withheld.code = keyLength > 0 ? "RVO_NO_REUPLOAD" : "RVO_WITHHELD";
    throw withheld;
}

async function downloadViewOnceBuffer(sock, quoted, innerMsg, chat) {
    const realMsg = quoted?.raw || {
        key: {
            remoteJid: chat || quoted?.chat || "",
            id: quoted?.id || "",
            participant: quoted?.sender || undefined,
            fromMe: Boolean(quoted?.fromMe)
        },
        message: quoted?.message || innerMsg || {}
    };
    try {
        return await downloadWithRetry(sock, realMsg, innerMsg);
    } catch (e) {
        logRvo(
            `downloadWithRetry gagal id=${realMsg.key?.id || "?"} code=${e.code || "-"} ` +
            `quotedRaw=${quoted?.raw ? "cache" : "strip"} err=${e.message || e}`
        );
        if (e.code === "RVO_WITHHELD" || e.code === "RVO_NO_REUPLOAD") throw e;
    }

    const buf = await downloadMediaMessage(
        realMsg,
        "buffer",
        {},
        { reuploadRequest: sock?.updateMediaMessage }
    );
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
        throw new Error("Gagal download media");
    }
    return buf;
}

async function sendOpened(sock, m, type, buffer, meta) {
    const caption = meta.caption ? `\`Pesan :\`\n> ${meta.caption}` : "";
    if (type === "image") {
        return sock.sendMessage(m.chat, { image: buffer, caption }, { quoted: m.raw });
    }
    if (type === "video") {
        return sock.sendMessage(m.chat, { video: buffer, caption }, { quoted: m.raw });
    }
    if (type === "audio") {
        return sock.sendMessage(m.chat, {
            audio: buffer,
            mimetype: meta.mimetype || "audio/mpeg",
            ptt: Boolean(meta.ptt)
        }, { quoted: m.raw });
    }
    const rawMime = meta.mimetype || "application/octet-stream";
    const ext = meta.fileName?.split(".").pop() || rawMime.split("/")[1] || "bin";
    return sock.sendMessage(m.chat, {
        document: buffer,
        fileName: meta.fileName || `rvo_${Date.now()}.${ext}`,
        mimetype: rawMime,
        caption: caption || "📎 View once media"
    }, { quoted: m.raw });
}

function isViewOnceRaw(rawMsg) {
    const message = rawMsg?.message || {};
    if (
        message.viewOnceMessage ||
        message.viewOnceMessageV2 ||
        message.viewOnceMessageV2Extension ||
        message.ephemeralMessage?.message?.viewOnceMessage ||
        message.ephemeralMessage?.message?.viewOnceMessageV2 ||
        message.ephemeralMessage?.message?.viewOnceMessageV2Extension
    ) {
        return true;
    }
    const inner = unwrapQuotedMessage(rawMsg);
    const entry = mediaEntry(inner);
    return Boolean(entry?.prop?.viewOnce);
}

async function cacheRawViewOnce(sock, rawMsg) {
    const id = rawMsg?.key?.id || "";
    if (!id || readCache(id)) return;
    const inFlight = global.__rvoInFlight || (global.__rvoInFlight = new Set());
    if (inFlight.has(id)) return;
    inFlight.add(id);
    try {
        const inner = unwrapQuotedMessage(rawMsg);
        const entry = mediaEntry(inner);
        if (!entry) return;
        const prop = entry.prop;
        logRvo(
            `view once masuk id=${id} chat=${rawMsg.key?.remoteJid || "?"} type=${entry.type} ` +
            `participant=${participantKind(rawMsg.key)} mediaKeyLen=${mediaKeyLength(prop)} ` +
            `url=${prop.url ? "ada" : "kosong"} directPath=${prop.directPath ? "ada" : "kosong"} ` +
            `fromMe=${Boolean(rawMsg.key?.fromMe)}`
        );
        const buffer = await downloadWithRetry(sock, rawMsg, inner);
        if (Buffer.isBuffer(buffer) && buffer.length > 0) {
            const meta = {
                type: entry.type,
                caption: prop.caption || "",
                mimetype: prop.mimetype || "",
                ptt: Boolean(prop.ptt),
                fileName: prop.fileName || "",
                chat: rawMsg.key?.remoteJid || "",
                sender: rawMsg.key?.participant || rawMsg.key?.remoteJid || "",
                time: Date.now()
            };
            const ok = writeCache(id, meta, buffer);
            logRvo(`cache ${ok ? "tersimpan" : "gagal tulis"} id=${id} bytes=${buffer.length}`);
        }
    } catch (e) {
        logRvo(`cache view once gagal id=${id} code=${e.code || "-"} err=${e.message || e}`);
    } finally {
        inFlight.delete(id);
    }
}

function setupListener(sock) {
    if (!sock?.ev?.on) return;
    global.__rvoHandleUpsert = async ({ messages, type }) => {
        if (!Array.isArray(messages)) return;
        for (const rawMsg of messages) {
            try {
                if (rawMsg?.key?.isViewOnce && !rawMsg?.message) {
                    logRvo(
                        `view once ditahan WA id=${rawMsg.key.id || "?"} ` +
                        `chat=${rawMsg.key.remoteJid || "?"} type=${type || "?"} ` +
                        `participant=${participantKind(rawMsg.key)} stub=${rawMsg.messageStubType ?? "-"}`
                    );
                    continue;
                }
                if (type !== "notify" || !rawMsg?.message) continue;
                if (isViewOnceRaw(rawMsg)) await cacheRawViewOnce(sock, rawMsg);
            } catch (e) {
                logRvo(`listener gagal id=${rawMsg?.key?.id || "?"} err=${e.message || e}`);
            }
        }
    };
    const seen = global.__rvoListenerSocks || (global.__rvoListenerSocks = new WeakSet());
    if (seen.has(sock)) return;
    seen.add(sock);
    sock.ev.on("messages.upsert", (update) => {
        if (typeof global.__rvoHandleUpsert === "function") {
            global.__rvoHandleUpsert(update).catch(() => {});
        }
    });
    logRvo("listener view once terpasang");
}

module.exports = {
    name: "Read View Once",
    command: ["rvo", "readvo", "readviewonce", "readview"],
    category: "Tools",

    async before(sock, m) {
        setupListener(sock);
        try {
            if (!m || !m.isViewOnce || !m.isMedia || !m.id) return false;
            await cacheRawViewOnce(sock, m.raw);
        } catch (e) {
            logRvo(`before gagal id=${m?.id || "?"} err=${e.message || e}`);
        }
        return false;
    },

    async run(sock, m, { prefix, command }) {
        setupListener(sock);
        const quoted = m.quoted;
        const selfTarget = !quoted && m.isViewOnce && m.isMedia;

        if (!quoted && !selfTarget) {
            return m.reply(
                `Reply pesan sekali lihat (view once) untuk membukanya.\n\nContoh: *${prefix + command}* (reply pesan view once)`
            );
        }

        const targetId = selfTarget ? m.id : quoted.id;
        const cached = readCache(targetId);
        if (cached) {
            await m.react("⏱️");
            try {
                await sendOpened(sock, m, cached.meta.type, cached.buffer, cached.meta);
                await m.react("✅");
                return;
            } catch (e) {
                await m.react("☢");
                return m.reply(`❌ *Gagal Membuka View Once*\n\n> ${e.message || String(e)}`);
            }
        }

        if (selfTarget) {
            await m.react("⏱️");
            try {
                const meta = mediaMetaFrom(m) || { type: "document", caption: "" };
                const buffer = await downloadWithRetry(sock, m.raw, m.message);
                writeCache(m.id, meta, buffer);
                await sendOpened(sock, m, meta.type, buffer, meta);
                await m.react("✅");
                return;
            } catch (e) {
                await m.react("☢");
                return m.reply(`❌ *Gagal Membuka View Once*\n\n> ${e.message || String(e)}`);
            }
        }

        const innerMsg = unwrapQuotedMessage(quoted);
        const mediaObj =
            innerMsg.imageMessage ||
            innerMsg.videoMessage ||
            innerMsg.audioMessage ||
            innerMsg.documentMessage ||
            null;

        const hasViewOnceFlag = Boolean(
            quoted.isViewOnce ||
            quoted.msg?.viewOnce ||
            quoted.message?.viewOnceMessage ||
            quoted.message?.viewOnceMessageV2 ||
            quoted.message?.viewOnceMessageV2Extension ||
            mediaObj?.viewOnce
        );

        if (!hasViewOnceFlag && !quoted.isMedia && !mediaObj) {
            return m.reply("❌ Reply pesan view once (sekali lihat) untuk membukanya.");
        }

        await m.react("⏱️");

        try {
            const type = quoted.isImage || innerMsg.imageMessage ? "image"
                : quoted.isVideo || innerMsg.videoMessage ? "video"
                : quoted.isAudio || innerMsg.audioMessage ? "audio"
                : "document";
            const prop = mediaObj || quoted.msg || {};
            const meta = {
                type,
                caption: prop.caption || quoted.body || "",
                mimetype: prop.mimetype || "",
                ptt: Boolean(prop.ptt),
                fileName: prop.fileName || "",
                chat: m.chat || "",
                sender: quoted.sender || "",
                time: Date.now()
            };

            const buffer = await downloadViewOnceBuffer(sock, quoted, innerMsg, m.chat);
            writeCache(targetId, meta, buffer);
            await sendOpened(sock, m, type, buffer, meta);
            await m.react("✅");
        } catch (e) {
            await m.react("☢");
            let msg = e.message || String(e);
            if (e.code === "RVO_WITHHELD") {
                msg =
                    "WhatsApp menahan media view once ini dari bot, jadi isinya nggak pernah sampai ke bot (mediaKey dan URL-nya kosong). Kirim ulang view once nggak akan membantu selama bot terhubung sebagai perangkat web.\n\n_Solusi biar rvo jalan lagi: pairing ulang bot sebagai perangkat Android, atau pengirim kirim medianya sebagai foto/video biasa._";
            } else if (
                msg.includes("Gagal download") ||
                msg.includes("decrypt") ||
                msg.includes("download") ||
                msg.includes("Timeout") ||
                msg.includes("404") ||
                msg.includes("Gone") ||
                msg.includes("not found") ||
                msg.includes("No message") ||
                msg.includes("No valid media") ||
                msg.includes("Reupload media") ||
                msg.includes("Media reupload")
            ) {
                msg =
                    "Media sudah kadaluarsa atau sudah dihapus dari server WhatsApp.\n\n_Pesan view once yang masuk saat bot online sekarang langsung disimpan bot, jadi reply rvo berikutnya harusnya aman. Kalau yang ini tetap gagal, minta kirim ulang view once-nya lalu langsung reply rvo._";
            }
            return m.reply(`❌ *Gagal Membuka View Once*\n\n> ${msg}`);
        }
    }
};

module.exports._test = {
    downloadWithRetry,
    readCache,
    writeCache,
    unwrapQuotedMessage,
    mediaKeyLength,
    isViewOnceRaw,
    setupListener,
    cacheRawViewOnce
};
