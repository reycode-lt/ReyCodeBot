const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const https = require("https");
const crypto = require("crypto");
const { execFile } = require("child_process");
const {
    proto,
    downloadContentFromMessage,
    downloadMediaMessage,
    prepareWAMessageMedia,
    generateMessageIDV2,
    extractImageThumb
} = require("@whiskeysockets/baileys");
const { writeExifImg, writeExifImgLoop, writeExifVid, addExif, getFfmpegPath } = require("../../lib/webp");

const MAX_SOUND_SECONDS = 60;

const CUSTOM_AUDIO_SYM = Symbol("customAudioMessage");
const CUSTOM_AUDIO_STICKER_SYM = Symbol("customAudioStickerMessage");

function patchAudioStickerProto() {
    if (!proto?.Message || !proto?.StickerMessage || !proto?.AudioMessage) return;
    if (proto.Message.__audioStickerFullPatched) return;

    const origStickerFromObject = proto.StickerMessage.fromObject.bind(proto.StickerMessage);
    proto.StickerMessage.fromObject = function (obj) {
        const inst = origStickerFromObject(obj);
        if (obj && obj.audioMessage) {
            inst[CUSTOM_AUDIO_SYM] = proto.AudioMessage.fromObject(obj.audioMessage);
        }
        return inst;
    };

    const origStickerEncode = proto.StickerMessage.encode.bind(proto.StickerMessage);
    proto.StickerMessage.encode = function (message, writer) {
        const w = origStickerEncode(message, writer);
        const audioPayload = message?.[CUSTOM_AUDIO_SYM] || message?.audioMessage;
        if (audioPayload) {
            const audioBytes = proto.AudioMessage.encode(audioPayload).finish();
            w.uint32((100 << 3) | 2).bytes(audioBytes);
        }
        return w;
    };

    const origMessageFromObject = proto.Message.fromObject.bind(proto.Message);
    proto.Message.fromObject = function (obj) {
        const inst = origMessageFromObject(obj);
        if (obj && obj.audioStickerMessage && obj.audioStickerMessage.message) {
            inst[CUSTOM_AUDIO_STICKER_SYM] = {
                message: proto.Message.fromObject(obj.audioStickerMessage.message)
            };
        }
        return inst;
    };

    const origMessageEncode = proto.Message.encode.bind(proto.Message);
    proto.Message.encode = function (message, writer) {
        const w = origMessageEncode(message, writer);
        const wrapper = message?.[CUSTOM_AUDIO_STICKER_SYM] || message?.audioStickerMessage;
        if (wrapper && wrapper.message) {
            const innerBytes = proto.Message.encode(wrapper.message).finish();
            const ProtoWriter = w.constructor;
            const innerWriter = ProtoWriter.create();
            innerWriter.uint32((1 << 3) | 2).bytes(innerBytes);
            const audioStickerBytes = innerWriter.finish();

            w.uint32((112 << 3) | 2).bytes(audioStickerBytes);
        }
        return w;
    };

    proto.Message.__audioStickerFullPatched = true;
}

function checkIsAnimatedWebp(buffer) {
    if (!buffer || buffer.length < 30) return false;
    try {
        const riff = buffer.subarray(0, 4).toString();
        const webp = buffer.subarray(8, 12).toString();
        if (riff === "RIFF" && webp === "WEBP") {
            const chunkType = buffer.subarray(12, 16).toString();
            if (chunkType === "VP8X") {
                const flags = buffer[20];
                if ((flags & 0x02) !== 0) return true;
            }
            if (buffer.indexOf("ANIM") !== -1) return true;
        }
    } catch {}
    return false;
}

function downloadBufferFromUrl(url, depth = 0) {
    return new Promise((resolve, reject) => {
        if (depth > 5) return reject(new Error("Terlalu banyak redirect."));
        const parsedUrl = new URL(url);
        const lib = parsedUrl.protocol === "https:" ? https : http;

        const req = lib.get(
            {
                hostname: parsedUrl.hostname,
                port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
                path: parsedUrl.pathname + parsedUrl.search,
                family: 4,
                timeout: 30000,
                headers: {
                    "User-Agent": "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
                    "Accept": "*/*",
                    "Referer": `${parsedUrl.protocol}//${parsedUrl.hostname}/`
                }
            },
            (res) => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                    const nextUrl = new URL(res.headers.location, url).toString();
                    return resolve(downloadBufferFromUrl(nextUrl, depth + 1));
                }

                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => {
                    const buf = Buffer.concat(chunks);
                    if (res.statusCode < 200 || res.statusCode >= 300 || !buf.length) {
                        return reject(new Error(`Gagal mengunduh audio (HTTP ${res.statusCode}).`));
                    }
                    resolve(buf);
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Request download audio timeout.")));
        req.on("error", (err) => {
            if (err.code === "ECONNREFUSED" || err.code === "ETIMEDOUT") {
                return reject(
                    new Error(
                        `Host audio (${parsedUrl.hostname}) menolak koneksi IP bot (${err.code}). Reply langsung video/VN atau pakai link CDN lain.`
                    )
                );
            }
            reject(err);
        });
    });
}

async function compressAnimatedWebp(buffer, maxSize = 950 * 1024, durationSeconds = 0) {
    if (!buffer || buffer.length <= maxSize) return buffer;
    const tmpDir = os.tmpdir();
    const time = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const inPath = path.join(tmpDir, `in_anim_${time}.webp`);
    const outPath = path.join(tmpDir, `out_anim_${time}.webp`);

    try {
        await fs.promises.writeFile(inPath, buffer);
        await new Promise((resolve, reject) => {
            execFile(
                getFfmpegPath(),
                [
                    "-y",
                    "-i", inPath,
                    "-vf", `scale=384:384:force_original_aspect_ratio=decrease,fps=${durationSeconds > 20 ? 2 : durationSeconds > 10 ? 4 : 10},format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000`,
                    "-vcodec", "libwebp",
                    "-loop", "0",
                    "-preset", "default",
                    "-quality", "30",
                    "-an",
                        outPath
                ],
                { timeout: 120000 },
                (err) => {
                    if (err) return reject(err);
                    resolve();
                }
            );
        });
        if (fs.existsSync(outPath)) {
            const res = await fs.promises.readFile(outPath);
            if (res && res.length > 0) return res;
        }
    } catch (e) {
        console.error("[SAUDIO ANIM COMPRESS ERROR]", e.message);
    } finally {
        try { if (fs.existsSync(inPath)) fs.unlinkSync(inPath); } catch {}
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    }
    return buffer;
}

function runFfmpeg(args) {
    return new Promise((resolve) => {
        execFile(getFfmpegPath(), args, { timeout: 120000 }, (err, stdout, stderr) => {
            resolve({ ok: !err, stderr: String(stderr || "") });
        });
    });
}

async function probeHasAudio(inPath) {
    const { stderr } = await runFfmpeg(["-hide_banner", "-i", inPath]);
    if (/Stream #\d+:\d+.*: Audio:/.test(stderr)) return true;
    if (/Stream #\d+:\d+/.test(stderr)) return false;
    return null;
}

async function probeDurationSeconds(buffer) {
    const tmpDir = os.tmpdir();
    const time = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const inPath = path.join(tmpDir, `probe_${time}.media`);
    try {
        await fs.promises.writeFile(inPath, buffer);
        const { stderr } = await runFfmpeg(["-hide_banner", "-i", inPath]);
        const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (!match) return null;
        const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
        return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
    } catch {
        return null;
    } finally {
        try { if (fs.existsSync(inPath)) fs.unlinkSync(inPath); } catch {}
    }
}

async function convertAudioToOpus(buffer, strict = false) {
    const tmpDir = os.tmpdir();
    const time = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const inPath = path.join(tmpDir, `in_${time}.media`);
    const outPath = path.join(tmpDir, `out_${time}.ogg`);
    const opusArgs = ["-c:a", "libopus", "-b:a", "64k", "-vbr", "on", "-compression_level", "10", "-ar", "48000"];
    const attempts = [
        ["-vn", ...opusArgs, "-ac", "1"],
        ["-vn", "-af", "channelmap=0|1:stereo,aresample=48000", ...opusArgs, "-ac", "1"],
        ["-vn", "-af", "channelmap=0:mono,aresample=48000", ...opusArgs, "-ac", "1"],
        ["-vn", "-af", "aformat=channel_layouts=stereo,aresample=48000", ...opusArgs, "-ac", "2"]
    ];

    try {
        await fs.promises.writeFile(inPath, buffer);
        const hasAudio = await probeHasAudio(inPath);
        if (hasAudio === false) {
            throw new Error("Media ini tidak memiliki suara (tidak ada trek audio), jadi tidak bisa dibuat sound sticker. Kirim video yang ada suaranya ya.");
        }
        let lastStderr = "";
        for (const attempt of attempts) {
            try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
            const { ok, stderr } = await runFfmpeg(["-y", "-i", inPath, "-t", String(MAX_SOUND_SECONDS), ...attempt, outPath]);
            lastStderr = stderr;
            if (ok && fs.existsSync(outPath)) {
                const opusBuf = await fs.promises.readFile(outPath);
                if (opusBuf && opusBuf.length > 0) return opusBuf;
            }
            if (/does not contain any stream|matches no streams/i.test(stderr)) {
                throw new Error("Media ini tidak memiliki suara (tidak ada trek audio), jadi tidak bisa dibuat sound sticker. Kirim video yang ada suaranya ya.");
            }
        }
        console.error("[SAUDIO OPUS CONVERT ERROR]", lastStderr.slice(-500));
        if (strict) {
            throw new Error("Gagal mengekstrak suara dari video. Coba kirim ulang videonya atau pakai video lain ya.");
        }
    } catch (e) {
        if (/tidak memiliki suara/.test(e.message)) throw e;
        console.error("[SAUDIO OPUS CONVERT ERROR]", e.message);
        if (strict) {
            throw new Error("Gagal mengekstrak suara dari video. Coba kirim ulang videonya atau pakai video lain ya.");
        }
    } finally {
        try { if (fs.existsSync(inPath)) fs.unlinkSync(inPath); } catch {}
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    }
    return buffer;
}

async function getMediaBuffer(sock, target) {
    if (!target) return null;

    if (typeof target.download === "function") {
        try {
            const buf = await target.download();
            if (buf && Buffer.isBuffer(buf) && buf.length > 0) return buf;
        } catch {}
    }

    const rawMsg = target.message || target.msg || target;
    let mtype = String(target.mtype || target.type || "").replace(/message/i, "").toLowerCase();
    if (/sticker|webp/.test(mtype)) mtype = "sticker";
    else if (/video|gif/.test(mtype)) mtype = "video";
    else if (/audio|ptt/.test(mtype)) mtype = "audio";
    else if (/image|jpg|jpeg|png/.test(mtype)) mtype = "image";

    const innerMedia =
        rawMsg?.[`${mtype}Message`] ||
        rawMsg?.stickerMessage ||
        rawMsg?.videoMessage ||
        rawMsg?.audioMessage ||
        rawMsg?.imageMessage ||
        target.msg ||
        rawMsg;

    if (innerMedia && (innerMedia.directPath || innerMedia.url) && innerMedia.mediaKey) {
        try {
            const stream = await downloadContentFromMessage(
                innerMedia,
                ["sticker", "video", "audio", "image"].includes(mtype) ? mtype : "image"
            );
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf && buf.length > 0) return buf;
        } catch {}
    }

    try {
        const realMsg = target.raw || { message: rawMsg, key: target.key || {} };
        const buf = await downloadMediaMessage(
            realMsg,
            "buffer",
            {},
            { reuploadRequest: sock?.updateMediaMessage }
        );
        if (buf && Buffer.isBuffer(buf) && buf.length > 0) return buf;
    } catch {}

    return null;
}

function buildQuotedContext(m) {
    if (!m?.quoted) return {};
    const q = m.quoted;
    const contextInfo = {
        stanzaId: q.id || q.key?.id,
        participant: q.sender || q.key?.participant || m.sender,
        quotedMessage: q.message || q.raw?.message || { conversation: q.text || "" }
    };
    if (m.isGroup) {
        contextInfo.remoteJid = m.chat;
    }
    return contextInfo;
}


const SESSION_DIR = path.join(__dirname, "..", "..", "database", "saudio-session");
const SESSION_TTL_MS = 5 * 60 * 1000;
const processingSenders = new Set();
const cooldownUntil = new Map();

function sessionFile(m) {
    const key = crypto.createHash("sha256").update(String(m.senderNumber || m.sender || "") + "|" + String(m.chat || "")).digest("hex").slice(0, 32);
    return path.join(SESSION_DIR, key);
}

function saveSession(m, visualBuffer, visualKind, isAnimated) {
    fs.mkdirSync(SESSION_DIR, { recursive: true });
    const base = sessionFile(m);
    fs.writeFileSync(base + ".bin", visualBuffer);
    fs.writeFileSync(base + ".json", JSON.stringify({ visualKind, isAnimated: Boolean(isAnimated), expiresAt: Date.now() + SESSION_TTL_MS }), "utf8");
}

function loadSession(m) {
    const base = sessionFile(m);
    try {
        const meta = JSON.parse(fs.readFileSync(base + ".json", "utf8"));
        if (!meta.expiresAt || Date.now() > meta.expiresAt) {
            clearSession(m);
            return null;
        }
        const visualBuffer = fs.readFileSync(base + ".bin");
        if (!visualBuffer.length) return null;
        return { ...meta, visualBuffer };
    } catch {
        return null;
    }
}

function clearSession(m) {
    const base = sessionFile(m);
    try { if (fs.existsSync(base + ".bin")) fs.unlinkSync(base + ".bin"); } catch {}
    try { if (fs.existsSync(base + ".json")) fs.unlinkSync(base + ".json"); } catch {}
}

function isAudioMessage(m) {
    if (m.isAudio) return true;
    if (!m.isDocument) return false;
    const mime = String(m.msg?.mimetype || "").toLowerCase();
    const name = String(m.msg?.fileName || "").toLowerCase();
    return mime.startsWith("audio/") || /\.(mp3|ogg|opus|wav|m4a|aac|flac)$/.test(name);
}

async function createSoundSticker(sock, m, { visualBuffer, visualKind, isAnimatedHint, rawAudioBuffer, strictAudio }) {
    patchAudioStickerProto();
    const packname = global.botName || "ReyCodeBot";
    const author = global.ownerName || "ReyCodeDGTL";
    if (!rawAudioBuffer || !rawAudioBuffer.length) throw new Error("Gagal mengambil data audio.");
    const audioDuration = await probeDurationSeconds(rawAudioBuffer);
    const soundSeconds = audioDuration ? Math.min(audioDuration, MAX_SOUND_SECONDS) : null;
    let stickerWebpBuffer = null;
    let isAnimated = Boolean(isAnimatedHint);
    if (visualKind === "video") {
        isAnimated = true;
        stickerWebpBuffer = await writeExifVid(visualBuffer, { packname, author, durationSeconds: soundSeconds || 5, loopInput: true });
    } else if (soundSeconds && soundSeconds > 5 && visualKind === "image") {
        isAnimated = true;
        stickerWebpBuffer = await writeExifImgLoop(visualBuffer, { packname, author, durationSeconds: soundSeconds });
    } else if (visualKind === "image") {
        stickerWebpBuffer = await writeExifImg(visualBuffer, { packname, author });
    } else if (soundSeconds && soundSeconds > 5 && (isAnimated || checkIsAnimatedWebp(visualBuffer))) {
        isAnimated = true;
        stickerWebpBuffer = await writeExifVid(visualBuffer, { packname, author, durationSeconds: soundSeconds, loopInput: true });
    } else if (soundSeconds && soundSeconds > 5) {
        isAnimated = true;
        stickerWebpBuffer = await writeExifImgLoop(visualBuffer, { packname, author, durationSeconds: soundSeconds });
    } else {
        isAnimated = isAnimated || checkIsAnimatedWebp(visualBuffer);
        stickerWebpBuffer = await addExif(visualBuffer, packname, author);
    }
    if (!stickerWebpBuffer || !Buffer.isBuffer(stickerWebpBuffer)) {
        throw new Error("Gagal memproses format WebP stiker.");
    }
    if (!isAnimated) isAnimated = checkIsAnimatedWebp(stickerWebpBuffer);
    if (isAnimated && stickerWebpBuffer.length > 900 * 1024) {
        stickerWebpBuffer = await compressAnimatedWebp(stickerWebpBuffer, 900 * 1024, soundSeconds || 0);
        stickerWebpBuffer = await addExif(stickerWebpBuffer, packname, author);
    }
    const opusAudioBuffer = await convertAudioToOpus(rawAudioBuffer, strictAudio);
    const [stickerMedia, audioMedia] = await Promise.all([
        prepareWAMessageMedia({ sticker: stickerWebpBuffer }, { upload: sock.waUploadToServer }),
        prepareWAMessageMedia({ audio: opusAudioBuffer, mimetype: "audio/ogg; codecs=opus" }, { upload: sock.waUploadToServer })
    ]);
    const stickerMsg = stickerMedia.stickerMessage;
    const audioMsg = audioMedia.audioMessage;
    if (!stickerMsg) throw new Error("Gagal mengunggah stiker ke server WhatsApp.");
    stickerMsg.width = 64;
    stickerMsg.height = 64;
    stickerMsg.fileLength = stickerWebpBuffer.length;
    stickerMsg.isAnimated = Boolean(isAnimated);
    stickerMsg.stickerSentTs = Date.now();
    stickerMsg.isAvatar = false;
    stickerMsg.isAiSticker = false;
    stickerMsg.isLottie = false;
    stickerMsg.premium = 0;
    stickerMsg.emojis = "✨";
    stickerMsg.contextInfo = {
        ...buildQuotedContext(m),
        mediaDomainInfo: { mediaKeyDomain: "MEDIA_KEY_DOMAIN_E2EE", e2EeMediaKey: stickerMsg.mediaKey },
        experienceIds: [13001]
    };
    if (isAnimated) {
        try {
            const thumbRes = await extractImageThumb(stickerWebpBuffer, 64);
            if (thumbRes?.buffer) stickerMsg.pngThumbnail = thumbRes.buffer;
        } catch {}
    }
    if (audioMsg) {
        audioMsg.mimetype = "audio/ogg; codecs=opus";
        audioMsg.fileLength = opusAudioBuffer.length;
        if (soundSeconds) audioMsg.seconds = Math.max(1, Math.round(soundSeconds));
        delete audioMsg.ptt;
        audioMsg.contextInfo = {
            mediaDomainInfo: { mediaKeyDomain: "MEDIA_KEY_DOMAIN_E2EE", e2EeMediaKey: audioMsg.mediaKey }
        };
        stickerMsg.audioMessage = audioMsg;
    }
    const messageId = typeof generateMessageIDV2 === "function" ? generateMessageIDV2(sock.user?.id) : undefined;
    await sock.relayMessage(
        m.chat,
        {
            messageContextInfo: { messageSecret: crypto.randomBytes(32) },
            audioStickerMessage: { message: { stickerMessage: stickerMsg } }
        },
        messageId ? { messageId } : {}
    );
}

async function processSoundSticker(sock, m, options) {
    const sender = String(m.senderNumber || m.sender || "");
    if (processingSenders.has(sender)) {
        await m.reply("⏳ Sound sticker kamu masih diproses, tunggu sebentar ya.");
        return;
    }
    const waitMs = (cooldownUntil.get(sender) || 0) - Date.now();
    if (waitMs > 0) {
        await m.reply(`⏳ Tunggu ${Math.ceil(waitMs / 1000)} detik lagi ya sebelum buat sound sticker berikutnya.`);
        return;
    }
    processingSenders.add(sender);
    await m.react("⏳");
    try {
        await createSoundSticker(sock, m, options);
        await m.react("✅");
    } catch (err) {
        console.error("[SAUDIO ERROR]", err);
        await m.react("❌");
        await m.reply(`❌ Gagal membuat Sound Sticker.\nAlasan: ${err.message || "Terjadi kesalahan sistem"}`);
    } finally {
        processingSenders.delete(sender);
        cooldownUntil.set(sender, Date.now() + 10000);
    }
}

module.exports = {
    name: "Sound Sticker",
    command: ["saudio", "soundsticker", "stikersuara"],
    category: "Tools",

    async before(sock, m) {
        if (!m || m.fromMe || !isAudioMessage(m)) return false;
        const session = loadSession(m);
        if (!session) return false;
        clearSession(m);
        const rawAudioBuffer = await getMediaBuffer(sock, m);
        if (!rawAudioBuffer || !rawAudioBuffer.length) {
            await m.react("❌");
            await m.reply("❌ Gagal mengunduh audionya. Reply foto dengan *saudio* lagi lalu kirim ulang audionya ya.");
            return true;
        }
        await processSoundSticker(sock, m, {
            visualBuffer: session.visualBuffer,
            visualKind: session.visualKind,
            isAnimatedHint: session.isAnimated,
            rawAudioBuffer,
            strictAudio: false
        });
        return true;
    },

    async run(sock, m, { text, prefix, command }) {
        patchAudioStickerProto();
        const arg = String(text || "").trim().toLowerCase();
        if (arg === "batal" || arg === "cancel") {
            const had = loadSession(m);
            clearSession(m);
            return m.reply(had ? "✅ Sesi saudio dibatalin ya." : "Nggak ada sesi saudio yang lagi nunggu audio.");
        }
        const urlMatch = text ? text.trim().match(/https?:\/\/[^\s]+/i) : null;
        const audioUrl = urlMatch ? urlMatch[0] : null;
        const q = m.quoted;
        const qMime = String(q?.msg?.mimetype || q?.mtype || "").toLowerCase();
        const mMime = String(m.msg?.mimetype || m.mtype || "").toLowerCase();
        const isQuotedAudio = Boolean(q && (q.isAudio || /audio|ptt|ogg|mp3|wav|m4a/.test(qMime)));
        const isSelfVisual = Boolean(m.isImage || m.isVideo || /image|video/.test(mMime));
        let visualTarget = null;
        if (isQuotedAudio && isSelfVisual) {
            visualTarget = m;
        } else {
            const candidate = q || m;
            const candMime = String(candidate.msg?.mimetype || candidate.mtype || "").toLowerCase();
            if (candidate.isImage || candidate.isVideo || candidate.isSticker || /image|video|sticker|webp/.test(candMime)) {
                visualTarget = candidate;
            }
        }
        if (!visualTarget) {
            if (loadSession(m)) {
                return m.reply("🔊 Fotonya sudah mama simpan. Sekarang kirim audionya ya (voice note / file audio), nggak perlu reply apa-apa. Batal: *saudio batal*");
            }
            return m.reply(
                `🔊 *SOUND STICKER MAKER*\n\n` +
                `*Cara baru — Foto + Audio:*\n` +
                `1. Reply foto/stiker dengan *${prefix + command}*, atau kirim foto caption *${prefix + command}*\n` +
                `2. Bot minta audionya, lalu kirim voice note / file audio biasa (nggak perlu reply)\n\n` +
                `*Cara lain:*\n` +
                `• Reply / kirim video dengan *${prefix + command}* (suara dari video)\n` +
                `• Reply stiker / foto / video dengan *${prefix + command} <URL Audio MP3>*\n` +
                `• Batalin sesi: *${prefix + command} batal*\n\nSuara stiker ngikutin durasi video/audio, maksimal ${MAX_SOUND_SECONDS} detik.`
            );
        }
        const targetMime = String(visualTarget?.msg?.mimetype || visualTarget?.mtype || "").toLowerCase();
        const isTargetVideo = Boolean(visualTarget.isVideo || /video/.test(targetMime));
        const visualKind = isTargetVideo ? "video" : (visualTarget.isImage || /image/.test(targetMime)) && !/webp/.test(targetMime) ? "image" : "sticker";
        await m.react("⏳");
        const rawBuffer = await getMediaBuffer(sock, visualTarget);
        if (!rawBuffer || rawBuffer.length === 0) {
            await m.react("❌");
            return m.reply("❌ Gagal mengunduh stiker/media target! Pastikan media belum expired di WhatsApp.");
        }
        if (!audioUrl && !isQuotedAudio && !isTargetVideo) {
            saveSession(m, rawBuffer, visualKind, visualTarget.msg?.isAnimated);
            await m.react("🔊");
            return m.reply("🔊 Fotonya sudah mama simpan 🤍\nSekarang kirim audionya ya (voice note / file audio dari WA), nggak perlu reply apa-apa.\nDitunggu 5 menit, batalin pakai *saudio batal*.");
        }
        const useVideoAudio = !isQuotedAudio && !audioUrl && isTargetVideo;
        let rawAudioBuffer = null;
        try {
            rawAudioBuffer = isQuotedAudio ? await getMediaBuffer(sock, q) : audioUrl ? await downloadBufferFromUrl(audioUrl) : rawBuffer;
        } catch (err) {
            await m.react("❌");
            return m.reply(`❌ Gagal membuat Sound Sticker.\nAlasan: ${err.message || "Gagal mengambil data audio."}`);
        }
        await processSoundSticker(sock, m, {
            visualBuffer: rawBuffer,
            visualKind,
            isAnimatedHint: visualTarget.msg?.isAnimated,
            rawAudioBuffer,
            strictAudio: useVideoAudio
        });
    }
};

