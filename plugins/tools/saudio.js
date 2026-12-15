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
const { writeExifImg, writeExifVid, addExif, getFfmpegPath } = require("../../lib/webp");

const CUSTOM_AUDIO_SYM = Symbol("customAudioMessage");
const CUSTOM_AUDIO_STICKER_SYM = Symbol("customAudioStickerMessage");

// Patch fromObject & encode agar audioStickerMessage dan audioMessage tidak dibuang saat relayMessage
function patchAudioStickerProto() {
    if (!proto?.Message || !proto?.StickerMessage || !proto?.AudioMessage) return;
    if (proto.Message.__audioStickerFullPatched) return;

    // 1. Patch StickerMessage.fromObject & StickerMessage.encode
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
            // Tag field audioMessage di dalam StickerMessage (field 100, wire type 2)
            w.uint32((100 << 3) | 2).bytes(audioBytes);
        }
        return w;
    };

    // 2. Patch Message.fromObject & Message.encode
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

            // Tag field audioStickerMessage di proto.Message (tag 112, wire type 2)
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

async function compressAnimatedWebp(buffer, maxSize = 950 * 1024) {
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
                    "-vf", "scale=512:512:force_original_aspect_ratio=decrease,fps=10,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000",
                    "-vcodec", "libwebp",
                    "-loop", "0",
                    "-ss", "00:00:00",
                    "-t", "00:00:03",
                    "-preset", "default",
                    "-quality", "40",
                    "-an",
                    "-vsync", "0",
                    outPath
                ],
                { timeout: 30000 },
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
        execFile(getFfmpegPath(), args, { timeout: 30000 }, (err, stdout, stderr) => {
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
            const { ok, stderr } = await runFfmpeg(["-y", "-i", inPath, ...attempt, outPath]);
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

module.exports = {
    name: "Sound Sticker",
    command: ["saudio", "soundsticker", "stikersuara"],
    category: "Tools",

    async run(sock, m, { text, prefix, command }) {
        patchAudioStickerProto();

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
            if (
                candidate.isImage ||
                candidate.isVideo ||
                candidate.isSticker ||
                /image|video|sticker|webp/.test(candMime)
            ) {
                visualTarget = candidate;
            }
        }

        const targetMime = String(visualTarget?.msg?.mimetype || visualTarget?.mtype || "").toLowerCase();
        const isTargetVideo = Boolean(visualTarget && (visualTarget.isVideo || /video/.test(targetMime)));

        if (!audioUrl && !isQuotedAudio && !isTargetVideo) {
            return m.reply(
                `🔊 *SOUND STICKER MAKER*\n\n` +
                `*Opsi 1 — Reply / Kirim Video (Tanpa URL):*\n` +
                `• Reply atau kirim video dengan *${prefix + command}* (suara diambil langsung dari video)\n\n` +
                `*Opsi 2 — Pakai URL Audio:*\n` +
                `• Reply stiker / foto / video dengan *${prefix + command} <URL Audio MP3>*`
            );
        }

        if (!visualTarget) {
            return m.reply("❌ Harap *reply* stiker (statis/bergerak), video, atau foto yang ingin dipasangkan suara!");
        }

        await m.react("⏳");

        const packname = global.botName || "ReyCodeBot";
        const author = global.ownerName || "ReyCodeDGTL";

        try {
            const rawBuffer = await getMediaBuffer(sock, visualTarget);
            if (!rawBuffer || rawBuffer.length === 0) {
                await m.react("❌");
                return m.reply("❌ Gagal mengunduh stiker/media target! Pastikan media belum expired di WhatsApp.");
            }

            let stickerWebpBuffer = null;
            let isAnimated = Boolean(visualTarget.msg?.isAnimated);

            if (isTargetVideo) {
                isAnimated = true;
                stickerWebpBuffer = await writeExifVid(rawBuffer, { packname, author });
            } else if ((visualTarget.isImage || /image/.test(targetMime)) && !/webp/.test(targetMime)) {
                stickerWebpBuffer = await writeExifImg(rawBuffer, { packname, author });
            } else {
                isAnimated = isAnimated || checkIsAnimatedWebp(rawBuffer);
                stickerWebpBuffer = await addExif(rawBuffer, packname, author);
            }

            if (!stickerWebpBuffer || !Buffer.isBuffer(stickerWebpBuffer)) {
                throw new Error("Gagal memproses format WebP stiker.");
            }

            if (!isAnimated) {
                isAnimated = checkIsAnimatedWebp(stickerWebpBuffer);
            }

            if (isAnimated && stickerWebpBuffer.length > 900 * 1024) {
                stickerWebpBuffer = await compressAnimatedWebp(stickerWebpBuffer, 900 * 1024);
                stickerWebpBuffer = await addExif(stickerWebpBuffer, packname, author);
            }

            // Prioritas audio: 1. Reply VN/Audio -> 2. URL Audio -> 3. Audio bawaan video
            const useVideoAudio = !isQuotedAudio && !audioUrl && isTargetVideo;
            const rawAudioBuffer = isQuotedAudio
                ? await getMediaBuffer(sock, q)
                : audioUrl
                    ? await downloadBufferFromUrl(audioUrl)
                    : rawBuffer;

            if (!rawAudioBuffer || !rawAudioBuffer.length) {
                throw new Error("Gagal mengambil data audio.");
            }

            const opusAudioBuffer = await convertAudioToOpus(rawAudioBuffer, useVideoAudio);

            const [stickerMedia, audioMedia] = await Promise.all([
                prepareWAMessageMedia(
                    { sticker: stickerWebpBuffer },
                    { upload: sock.waUploadToServer }
                ),
                prepareWAMessageMedia(
                    { audio: opusAudioBuffer, mimetype: "audio/ogg; codecs=opus" },
                    { upload: sock.waUploadToServer }
                )
            ]);

            const stickerMsg = stickerMedia.stickerMessage;
            const audioMsg = audioMedia.audioMessage;

            if (!stickerMsg) {
                throw new Error("Gagal mengunggah stiker ke server WhatsApp.");
            }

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

            const baseCtx = buildQuotedContext(m);
            stickerMsg.contextInfo = {
                ...baseCtx,
                mediaDomainInfo: {
                    mediaKeyDomain: "MEDIA_KEY_DOMAIN_E2EE",
                    e2EeMediaKey: stickerMsg.mediaKey
                },
                experienceIds: [13001]
            };

            if (isAnimated) {
                try {
                    const thumbRes = await extractImageThumb(stickerWebpBuffer, 64);
                    if (thumbRes?.buffer) {
                        stickerMsg.pngThumbnail = thumbRes.buffer;
                    }
                } catch {}
            }

            if (audioMsg) {
                audioMsg.mimetype = "audio/ogg; codecs=opus";
                audioMsg.fileLength = opusAudioBuffer.length;
                delete audioMsg.ptt;
                audioMsg.contextInfo = {
                    mediaDomainInfo: {
                        mediaKeyDomain: "MEDIA_KEY_DOMAIN_E2EE",
                        e2EeMediaKey: audioMsg.mediaKey
                    }
                };
                stickerMsg.audioMessage = audioMsg;
            }

            const messageId = typeof generateMessageIDV2 === "function"
                ? generateMessageIDV2(sock.user?.id)
                : undefined;

            await sock.relayMessage(
                m.chat,
                {
                    messageContextInfo: {
                        messageSecret: crypto.randomBytes(32)
                    },
                    audioStickerMessage: {
                        message: {
                            stickerMessage: stickerMsg
                        }
                    }
                },
                messageId ? { messageId } : {}
            );

            await m.react("✅");
        } catch (err) {
            console.error("[SAUDIO ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal membuat Sound Sticker.\nAlasan: ${err.message || "Terjadi kesalahan sistem"}`);
        }
    }
};


