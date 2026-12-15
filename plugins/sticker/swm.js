const fs = require("fs");
const os = require("os");
const path = require("path");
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
const { addExif, getFfmpegPath } = require("../../lib/webp");
const audioCache = require("../../lib/audiosticker");

const CUSTOM_AUDIO_SYM = Symbol("customAudioMessage");
const CUSTOM_AUDIO_STICKER_SYM = Symbol("customAudioStickerMessage");
const FONT_URL = "https://github.com/googlefonts/roboto/raw/main/src/hinted/Roboto-Bold.ttf";
const FONT_PATH = path.join(os.tmpdir(), "Roboto-Bold.ttf");
const MAX_NAME = 30;
const processingSenders = new Set();
const cooldownUntil = new Map();
let fontLoaded = false;
const SESSION_DIR = path.join(__dirname, "..", "..", "database", "swm-session");
const SESSION_TTL_MS = 5 * 60 * 1000;

function sessionBase(m) {
    const key = crypto.createHash("sha256").update(String(m.senderNumber || m.sender || "") + "|" + String(m.chat || "")).digest("hex").slice(0, 32);
    return path.join(SESSION_DIR, key);
}
function saveSession(m, visualBuffer, name, isAnimated) {
    fs.mkdirSync(SESSION_DIR, { recursive: true });
    const base = sessionBase(m);
    fs.writeFileSync(base + ".bin", visualBuffer);
    fs.writeFileSync(base + ".json", JSON.stringify({ name, isAnimated: Boolean(isAnimated), expiresAt: Date.now() + SESSION_TTL_MS }), "utf8");
}
function loadSession(m) {
    const base = sessionBase(m);
    try {
        const meta = JSON.parse(fs.readFileSync(base + ".json", "utf8"));
        if (!meta.expiresAt || Date.now() > meta.expiresAt) { clearSession(m); return null; }
        const visualBuffer = fs.readFileSync(base + ".bin");
        if (!visualBuffer.length) return null;
        return { ...meta, visualBuffer };
    } catch { return null; }
}
function clearSession(m) {
    const base = sessionBase(m);
    try { if (fs.existsSync(base + ".bin")) fs.unlinkSync(base + ".bin"); } catch {}
    try { if (fs.existsSync(base + ".json")) fs.unlinkSync(base + ".json"); } catch {}
}
function isAudioMessage(m) {
    if (m.isAudio) return true;
    if (!m.isDocument) return false;
    const mime = String(m.msg?.mimetype || "").toLowerCase();
    const fileName = String(m.msg?.fileName || "").toLowerCase();
    return mime.startsWith("audio/") || /\.(mp3|ogg|opus|wav|m4a|aac|flac)$/.test(fileName);
}
async function cacheIncomingAudioSticker(sock, m) {
    try {
        const roots = [m.raw?.message, m.message];
        for (const root of roots) {
            if (!root || typeof root !== "object") continue;
            const sticker = deepFind(root, "stickerMessage");
            const audio = deepFind(root, "audioMessage");
            if (!sticker || !audio) continue;
            const keys = audioCache.stickerKeys(sticker);
            if (m.id) keys.push(audioCache.hashKey(Buffer.from(String(m.id), "utf8")));
            if (audioCache.loadAudio(keys)) return;
            const buf = await downloadMedia(sock, audio, "audio", m);
            if (buf && buf.length) audioCache.saveAudio(keys, buf);
            return;
        }
    } catch {}
}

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

function deepFind(obj, key, seen = new Set(), depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 8 || seen.has(obj)) return null;
    seen.add(obj);
    if (obj[key] && typeof obj[key] === "object") return obj[key];
    for (const val of Object.values(obj)) {
        if (val && typeof val === "object" && !Buffer.isBuffer(val) && !(val instanceof Uint8Array)) {
            const found = deepFind(val, key, seen, depth + 1);
            if (found) return found;
        }
    }
    return null;
}

function extractMedia(target) {
    const roots = [target?.message, target?.raw?.message, target?.msg, target];
    let sticker = null;
    let image = null;
    let audio = null;
    for (const root of roots) {
        if (!root || typeof root !== "object") continue;
        sticker = sticker || deepFind(root, "stickerMessage");
        image = image || deepFind(root, "imageMessage");
        audio = audio || deepFind(root, "audioMessage");
    }
    if (sticker && !audio && sticker.audioMessage) audio = sticker.audioMessage;
    if (sticker && !audio && sticker[CUSTOM_AUDIO_SYM]) audio = sticker[CUSTOM_AUDIO_SYM];
    return { sticker, image, audio };
}

async function downloadMedia(sock, media, kind, target) {
    if (media && (media.directPath || media.url) && media.mediaKey) {
        try {
            const stream = await downloadContentFromMessage(media, kind);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf.length) return buf;
        } catch {}
    }
    if (kind !== "audio" && typeof target?.download === "function") {
        try {
            const buf = await target.download();
            if (buf && Buffer.isBuffer(buf) && buf.length) return buf;
        } catch {}
    }
    try {
        const rawMsg = target?.raw || { message: target?.message || {}, key: target?.key || {} };
        const buf = await downloadMediaMessage(rawMsg, "buffer", {}, { reuploadRequest: sock?.updateMediaMessage });
        if (buf && Buffer.isBuffer(buf) && buf.length) return buf;
    } catch {}
    return null;
}

function checkIsAnimatedWebp(buffer) {
    if (!buffer || buffer.length < 30) return false;
    try {
        if (buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP") {
            if (buffer.subarray(12, 16).toString() === "VP8X" && (buffer[20] & 0x02) !== 0) return true;
            if (buffer.indexOf("ANIM") !== -1) return true;
        }
    } catch {}
    return false;
}

async function ensureFont() {
    if (fontLoaded) return true;
    try {
        const { GlobalFonts } = require("@napi-rs/canvas");
        if (!fs.existsSync(FONT_PATH)) {
            const res = await fetch(FONT_URL, { signal: AbortSignal.timeout(20000) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            fs.writeFileSync(FONT_PATH, Buffer.from(await res.arrayBuffer()));
        }
        GlobalFonts.registerFromPath(FONT_PATH, "RobotoWM");
        fontLoaded = true;
        return true;
    } catch (e) {
        console.error("[SWM FONT ERROR]", e.message);
        return false;
    }
}

async function makeWatermarkOverlay(name) {
    await ensureFont();
    const { createCanvas } = require("@napi-rs/canvas");
    const canvas = createCanvas(512, 512);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, 512, 512);
    let fontSize = 46;
    const setFont = () => { ctx.font = `700 ${fontSize}px RobotoWM, sans-serif`; };
    setFont();
    while (fontSize > 20 && ctx.measureText(name).width > 452) {
        fontSize -= 2;
        setFont();
    }
    const textWidth = Math.min(ctx.measureText(name).width, 452);
    const padX = 18;
    const boxW = textWidth + padX * 2;
    const boxH = fontSize + 26;
    const boxX = (512 - boxW) / 2;
    const boxY = 512 - boxH - 18;
    ctx.fillStyle = "rgba(0,0,0,0.48)";
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, Math.min(24, boxH / 2));
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.lineWidth = Math.max(3, Math.round(fontSize / 10));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.strokeText(name, 256, boxY + boxH / 2 + 1, 452);
    ctx.fillText(name, 256, boxY + boxH / 2 + 1, 452);
    return canvas.toBuffer("image/png");
}

function runFfmpeg(args, timeout = 60000) {
    return new Promise((resolve, reject) => {
        execFile(getFfmpegPath(), args, { timeout, maxBuffer: 1024 * 1024 * 4 }, (err, stdout, stderr) => {
            if (err) reject(new Error(String(stderr || err.message).slice(-400)));
            else resolve();
        });
    });
}

let webpmuxReady = false;
async function applyWatermarkAnimated(visualBuffer, overlay) {
    const webpmux = require("node-webpmux");
    const { createCanvas, loadImage, ImageData } = require("@napi-rs/canvas");
    if (!webpmuxReady) {
        await webpmux.Image.initLib();
        webpmuxReady = true;
    }
    const img = new webpmux.Image();
    await img.load(visualBuffer);
    const frames = (img.frames || []).slice(0, 120);
    if (!frames.length) throw new Error("Stiker animasi tidak punya frame yang bisa dibaca.");
    const srcW = img.width || 512;
    const srcH = img.height || 512;
    const scale = Math.min(512 / srcW, 512 / srcH);
    const drawW = Math.round(srcW * scale);
    const drawH = Math.round(srcH * scale);
    const overlayImg = await loadImage(overlay);
    const id = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const dir = path.join(os.tmpdir(), `swm-frames-${id}`);
    const outPath = path.join(os.tmpdir(), `swm-anim-out-${id}.webp`);
    fs.mkdirSync(dir, { recursive: true });
    try {
        let totalDelay = 0;
        for (let i = 0; i < frames.length; i++) {
            const frame = frames[i];
            totalDelay += Math.max(20, frame.delay || 100);
            const rgba = await img.getFrameData(i);
            const canvas = createCanvas(512, 512);
            const ctx = canvas.getContext("2d");
            ctx.clearRect(0, 0, 512, 512);
            if (rgba && rgba.length === srcW * srcH * 4) {
                const tmp = createCanvas(srcW, srcH);
                tmp.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), srcW, srcH), 0, 0);
                ctx.drawImage(tmp, (512 - drawW) / 2, (512 - drawH) / 2, drawW, drawH);
            } else if (rgba && frame.width && frame.height && rgba.length === frame.width * frame.height * 4) {
                const tmp = createCanvas(frame.width, frame.height);
                tmp.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), frame.width, frame.height), 0, 0);
                ctx.drawImage(tmp, ((frame.x || 0) * scale) + (512 - drawW) / 2, ((frame.y || 0) * scale) + (512 - drawH) / 2, frame.width * scale, frame.height * scale);
            } else {
                throw new Error("Frame stiker animasi tidak bisa dibaca.");
            }
            ctx.drawImage(overlayImg, 0, 0, 512, 512);
            fs.writeFileSync(path.join(dir, `frame${String(i).padStart(3, "0")}.png`), canvas.toBuffer("image/png"));
        }
        const avgDelay = totalDelay / frames.length;
        const fps = Math.max(5, Math.min(20, Math.round(1000 / avgDelay)));
        let result = null;
        for (const quality of [70, 50, 35]) {
            await runFfmpeg([
                "-y", "-framerate", String(fps), "-i", path.join(dir, "frame%03d.png"),
                "-vcodec", "libwebp", "-loop", "0", "-lossless", "0",
                "-quality", String(quality), "-preset", "default", "-an", "-vsync", "0", outPath
            ], 90000);
            result = fs.readFileSync(outPath);
            if (result.length > 0 && result.length <= 950 * 1024) break;
        }
        if (!result || !result.length) throw new Error("Hasil watermark animasi kosong.");
        return result;
    } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
        try { fs.unlinkSync(outPath); } catch {}
    }
}

async function applyWatermark(visualBuffer, name, isAnimatedHint) {
    const overlay = await makeWatermarkOverlay(name);
    const id = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const inPath = path.join(os.tmpdir(), `swm-in-${id}.input`);
    const overlayPath = path.join(os.tmpdir(), `swm-overlay-${id}.png`);
    const outPath = path.join(os.tmpdir(), `swm-out-${id}.webp`);
    const isAnimated = Boolean(isAnimatedHint) || checkIsAnimatedWebp(visualBuffer);
    const baseFilter = "scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000";
    try {
        fs.writeFileSync(inPath, visualBuffer);
        fs.writeFileSync(overlayPath, overlay);
        if (!isAnimated) {
            await runFfmpeg([
                "-y", "-i", inPath, "-i", overlayPath,
                "-filter_complex", `[0:v]${baseFilter}[base];[base][1:v]overlay=0:0:format=auto`,
                "-frames:v", "1", "-vcodec", "libwebp", "-lossless", "0", "-quality", "88", "-preset", "default", "-an", outPath
            ]);
        } else {
            const animated = await applyWatermarkAnimated(visualBuffer, overlay);
            return { buffer: animated, isAnimated: true };
        }
        const result = fs.readFileSync(outPath);
        if (!result.length) throw new Error("Hasil watermark kosong.");
        return { buffer: result, isAnimated };
    } finally {
        for (const file of [inPath, overlayPath, outPath]) {
            try { fs.unlinkSync(file); } catch {}
        }
    }
}

async function convertAudioToOpus(buffer) {
    const id = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const inPath = path.join(os.tmpdir(), `swm-audio-in-${id}.media`);
    const outPath = path.join(os.tmpdir(), `swm-audio-out-${id}.ogg`);
    const opusArgs = ["-c:a", "libopus", "-b:a", "64k", "-vbr", "on", "-compression_level", "10", "-ar", "48000"];
    const attempts = [
        ["-vn", ...opusArgs, "-ac", "1"],
        ["-vn", "-af", "channelmap=0|1:stereo,aresample=48000", ...opusArgs, "-ac", "1"],
        ["-vn", "-af", "channelmap=0:mono,aresample=48000", ...opusArgs, "-ac", "1"]
    ];
    try {
        fs.writeFileSync(inPath, buffer);
        for (const attempt of attempts) {
            try { fs.unlinkSync(outPath); } catch {}
            try {
                await runFfmpeg(["-y", "-i", inPath, ...attempt, outPath], 30000);
                const out = fs.readFileSync(outPath);
                if (out.length) return out;
            } catch {}
        }
    } finally {
        for (const file of [inPath, outPath]) {
            try { fs.unlinkSync(file); } catch {}
        }
    }
    return buffer;
}

function buildQuotedContext(m) {
    if (!m?.quoted) return {};
    const q = m.quoted;
    const contextInfo = {
        stanzaId: q.id || q.key?.id,
        participant: q.sender || q.key?.participant || m.sender,
        quotedMessage: q.message || q.raw?.message || { conversation: q.text || "" }
    };
    if (m.isGroup) contextInfo.remoteJid = m.chat;
    return contextInfo;
}

async function sendAudioSticker(sock, m, stickerBuffer, isAnimated, rawAudioBuffer, name) {
    patchAudioStickerProto();
    const opusAudioBuffer = await convertAudioToOpus(rawAudioBuffer);
    const [stickerMedia, audioMedia] = await Promise.all([
        prepareWAMessageMedia({ sticker: stickerBuffer }, { upload: sock.waUploadToServer }),
        prepareWAMessageMedia({ audio: opusAudioBuffer, mimetype: "audio/ogg; codecs=opus" }, { upload: sock.waUploadToServer })
    ]);
    const stickerMsg = stickerMedia.stickerMessage;
    const audioMsg = audioMedia.audioMessage;
    if (!stickerMsg) throw new Error("Gagal mengunggah stiker ke server WhatsApp.");
    stickerMsg.width = 512;
    stickerMsg.height = 512;
    stickerMsg.fileLength = stickerBuffer.length;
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
            const thumbRes = await extractImageThumb(stickerBuffer, 64);
            if (thumbRes?.buffer) stickerMsg.pngThumbnail = thumbRes.buffer;
        } catch {}
    }
    if (audioMsg) {
        audioMsg.mimetype = "audio/ogg; codecs=opus";
        audioMsg.fileLength = opusAudioBuffer.length;
        delete audioMsg.ptt;
        audioMsg.contextInfo = {
            mediaDomainInfo: { mediaKeyDomain: "MEDIA_KEY_DOMAIN_E2EE", e2EeMediaKey: audioMsg.mediaKey }
        };
        stickerMsg.audioMessage = audioMsg;
    }
    audioCache.saveAudio([audioCache.bufferKey(stickerBuffer), ...audioCache.stickerKeys(stickerMsg)], opusAudioBuffer);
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

module.exports = {
    name: "Sticker Watermark",
    command: ["swm", "stickerwm", "wmsticker"],
    category: "Sticker",
    description: "Kasih watermark nama ke stiker. Reply stiker + swm <nama>, stiker beraudio suaranya tetap ikut",

    async before(sock, m) {
        cacheIncomingAudioSticker(sock, m);
        if (!isAudioMessage(m)) return false;
        const session = loadSession(m);
        if (!session) return false;
        clearSession(m);
        try {
            await m.react("⏳");
            const rawAudioBuffer = await downloadMedia(sock, deepFind(m.raw?.message || m.message || {}, "audioMessage") || m.msg, "audio", m);
            if (!rawAudioBuffer || !rawAudioBuffer.length) throw new Error("Audionya gagal diunduh, coba kirim ulang ya.");
            const { buffer, isAnimated } = await applyWatermark(session.visualBuffer, session.name, session.isAnimated);
            const finalBuffer = await addExif(buffer, session.name, global.ownerName || "ReyCodeDGTL", ["✨"]);
            await sendAudioSticker(sock, m, finalBuffer, isAnimated, rawAudioBuffer, session.name);
            await m.react("✅");
        } catch (err) {
            console.error("[SWM SESSION ERROR]", err);
            await m.react("❌");
            await m.reply(`❌ Gagal kasih watermark:\n${err.message || String(err)}`);
        }
        return true;
    },

    async run(sock, m, { text, prefix, command }) {
        const name = String(text || "").trim().replace(/\s+/g, " ");
        const lowerName = name.toLowerCase();
        if (lowerName === "batal" && loadSession(m)) {
            clearSession(m);
            return m.reply("Oke sayang, watermark-nya dibatalin 🤍");
        }
        if (lowerName === "polos") {
            const session = loadSession(m);
            if (session) {
                clearSession(m);
                try {
                    await m.react("⏳");
                    const { buffer } = await applyWatermark(session.visualBuffer, session.name, session.isAnimated);
                    const finalBuffer = await addExif(buffer, session.name, global.ownerName || "ReyCodeDGTL", ["✨"]);
                    await sock.sendMessage(m.chat, { sticker: finalBuffer }, { quoted: m.raw });
                    await m.react("✅");
                } catch (err) {
                    console.error("[SWM POLOS ERROR]", err);
                    await m.react("❌");
                    return m.reply(`❌ Gagal kasih watermark:\n${err.message || String(err)}`);
                }
                return;
            }
        }
        const target = m.quoted || m;
        const { sticker, image, audio } = extractMedia(target);
        const isStickerTarget = Boolean(sticker || target.isSticker);
        const isImageTarget = Boolean(!sticker && (image || target.isImage));

        if (!name || (!isStickerTarget && !isImageTarget)) {
            return m.reply(
                `🏷️ *STICKER WATERMARK*\n\n` +
                `Reply stiker lalu ketik *${prefix + command} <nama>*\n` +
                `Contoh: reply stiker, ketik *${prefix + command} ReyCode*\n\n` +
                `Stiker biasa dan stiker beraudio bisa, suaranya tetap ikut 🤍`
            );
        }
        if (name.length > MAX_NAME) {
            return m.reply(`⚠️ Nama watermark maksimal ${MAX_NAME} karakter ya sayang, biar tetap rapi di stiker.`);
        }

        const sender = String(m.senderNumber || m.sender || m.chat);
        if (processingSenders.has(sender)) {
            return m.reply("⏳ Sabar sayang, stiker sebelumnya masih diproses.");
        }
        const waitMs = (cooldownUntil.get(sender) || 0) - Date.now();
        if (waitMs > 0) {
            return m.reply(`⏳ Tunggu ${Math.ceil(waitMs / 1000)} detik lagi ya.`);
        }
        processingSenders.add(sender);
        try {
            await m.react("⏳");
            const visualBuffer = await downloadMedia(sock, sticker || image, sticker ? "sticker" : "image", target);
            if (!visualBuffer || !visualBuffer.length) {
                throw new Error("Gagal mengunduh stikernya. Pastikan stiker belum expired di WhatsApp.");
            }
            let rawAudioBuffer = null;
            if (audio) {
                rawAudioBuffer = await downloadMedia(sock, audio, "audio", target);
                if (!rawAudioBuffer || !rawAudioBuffer.length) {
                    throw new Error("Stikernya beraudio, tapi suaranya gagal diunduh. Coba kirim ulang stikernya lalu reply lagi ya.");
                }
                audioCache.saveAudio([...audioCache.stickerKeys(sticker), audioCache.bufferKey(visualBuffer)], rawAudioBuffer);
            }
            if (!rawAudioBuffer && sticker) {
                const lookupKeys = [
                    ...audioCache.stickerKeys(sticker),
                    audioCache.bufferKey(visualBuffer)
                ];
                if (target.id) lookupKeys.push(audioCache.hashKey(Buffer.from(String(target.id), "utf8")));
                rawAudioBuffer = audioCache.loadAudio(lookupKeys);
            }
            if (!rawAudioBuffer && sticker) {
                saveSession(m, visualBuffer, name, Boolean(sticker?.isAnimated || target.msg?.isAnimated));
                await m.react("🎵");
                return m.reply(
                    `🎵 *Suaranya nggak kebawa pas di-reply sayang*\n\n` +
                    `WhatsApp cuma ngirim gambar stikernya ke bot, audionya dibuang.\n` +
                    `Kalau stiker ini beraudio, kirim audionya sekarang ya (VN/file audio biasa, nggak perlu reply), nanti mama gabungin sama watermark *${name}*.\n\n` +
                    `Kalau stiker biasa, ketik *${prefix + command} polos* aja. Batal: *${prefix + command} batal*`
                );
            }
            const animatedHint = Boolean(sticker?.isAnimated || target.msg?.isAnimated);
            const { buffer, isAnimated } = await applyWatermark(visualBuffer, name, animatedHint);
            const finalBuffer = await addExif(buffer, name, global.ownerName || "ReyCodeDGTL", ["✨"]);
            if (rawAudioBuffer) {
                await sendAudioSticker(sock, m, finalBuffer, isAnimated, rawAudioBuffer, name);
            } else {
                await sock.sendMessage(m.chat, { sticker: finalBuffer }, { quoted: m.raw });
            }
            await m.react("✅");
        } catch (err) {
            console.error("[SWM ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal kasih watermark:\n${err.message || String(err)}`);
        } finally {
            processingSenders.delete(sender);
            cooldownUntil.set(sender, Date.now() + 8000);
        }
    },
    _test: { extractMedia, applyWatermark, makeWatermarkOverlay, checkIsAnimatedWebp, saveSession, loadSession, clearSession }
};

