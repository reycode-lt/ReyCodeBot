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

async function downloadViewOnceBuffer(sock, quoted, innerMsg) {
    if (typeof quoted?.download === "function") {
        try {
            const buf = await quoted.download();
            if (Buffer.isBuffer(buf) && buf.length > 0) return buf;
        } catch {}
    }

    const mediaMap = [
        { prop: innerMsg?.imageMessage, type: "image" },
        { prop: innerMsg?.videoMessage, type: "video" },
        { prop: innerMsg?.audioMessage, type: "audio" },
        { prop: innerMsg?.documentMessage, type: "document" }
    ];

    for (const item of mediaMap) {
        if (item.prop && (item.prop.directPath || item.prop.url) && item.prop.mediaKey) {
            try {
                const stream = await downloadContentFromMessage(item.prop, item.type);
                const chunks = [];
                for await (const chunk of stream) chunks.push(chunk);
                const buf = Buffer.concat(chunks);
                if (buf.length > 0) return buf;
            } catch {}
        }
    }

    const realMsg = quoted?.raw || {
        key: quoted?.key || {},
        message: quoted?.message || innerMsg || {}
    };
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

module.exports = {
    name: "Read View Once",
    command: ["rvo", "readvo", "readviewonce", "readview"],
    category: "Tools",

    async before(sock, m) {
        try {
            if (!m || m.fromMe || !m.isViewOnce || !m.isMedia || !m.id) return false;
            if (readCache(m.id)) return false;
            const meta = mediaMetaFrom(m);
            if (!meta) return false;
            const buffer = await m.download();
            if (Buffer.isBuffer(buffer) && buffer.length > 0) {
                writeCache(m.id, meta, buffer);
            }
        } catch {}
        return false;
    },

    async run(sock, m, { prefix, command }) {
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
                const buffer = await m.download();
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

            const buffer = await downloadViewOnceBuffer(sock, quoted, innerMsg);
            writeCache(targetId, meta, buffer);
            await sendOpened(sock, m, type, buffer, meta);
            await m.react("✅");
        } catch (e) {
            await m.react("☢");
            let msg = e.message || String(e);
            if (
                msg.includes("Gagal download") ||
                msg.includes("decrypt") ||
                msg.includes("download") ||
                msg.includes("Timeout") ||
                msg.includes("404") ||
                msg.includes("Gone") ||
                msg.includes("not found") ||
                msg.includes("No message")
            ) {
                msg =
                    "Media sudah kadaluarsa atau sudah dihapus dari server WhatsApp.\n\n_Pesan view once yang masuk saat bot online sekarang langsung disimpan bot, jadi reply rvo berikutnya harusnya aman. Kalau yang ini tetap gagal, minta kirim ulang view once-nya lalu langsung reply rvo._";
            }
            return m.reply(`❌ *Gagal Membuka View Once*\n\n> ${msg}`);
        }
    }
};
