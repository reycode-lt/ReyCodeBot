const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const ffmpeg = require("fluent-ffmpeg");
const { downloadContentFromMessage } = require("@whiskeysockets/baileys");

const MAX_VIDEO_SECONDS = 10;

function unwrapMessageContent(msg) {
    let content = msg?.message || msg;
    for (let i = 0; i < 6 && content; i++) {
        if (content.ephemeralMessage?.message) {
            content = content.ephemeralMessage.message;
            continue;
        }
        if (content.viewOnceMessage?.message) {
            content = content.viewOnceMessage.message;
            continue;
        }
        if (content.viewOnceMessageV2?.message) {
            content = content.viewOnceMessageV2.message;
            continue;
        }
        if (content.viewOnceMessageV2Extension?.message) {
            content = content.viewOnceMessageV2Extension.message;
            continue;
        }
        if (content.documentWithCaptionMessage?.message) {
            content = content.documentWithCaptionMessage.message;
            continue;
        }
        break;
    }
    return content || {};
}

function getQuotedMessageObject(m) {
    const raw = m?.raw || m;
    const content = unwrapMessageContent(raw);
    const contextInfo =
        content.extendedTextMessage?.contextInfo ||
        content.imageMessage?.contextInfo ||
        content.videoMessage?.contextInfo ||
        content.documentMessage?.contextInfo ||
        content.buttonsResponseMessage?.contextInfo ||
        content.interactiveResponseMessage?.contextInfo ||
        null;

    if (!contextInfo?.quotedMessage) return null;
    return unwrapMessageContent({ message: contextInfo.quotedMessage });
}

function pickMediaTarget(m) {
    const raw = m?.raw || m;
    const direct = unwrapMessageContent(raw);
    const quoted = getQuotedMessageObject(m);

    // Cek pesan yang di-reply terlebih dahulu, lalu pesan utama
    const candidates = [quoted, direct].filter(Boolean);

    for (const obj of candidates) {
        if (obj.imageMessage) {
            return { type: "image", media: obj.imageMessage };
        }
        if (obj.videoMessage) {
            return { type: "video", media: obj.videoMessage };
        }
        if (obj.documentMessage) {
            const mime = String(obj.documentMessage.mimetype || "").toLowerCase();
            if (mime.startsWith("image/")) {
                return { type: "image", media: obj.documentMessage };
            }
            if (mime.startsWith("video/")) {
                return { type: "video", media: obj.documentMessage };
            }
        }
    }

    return null;
}

async function downloadMediaToBuffer(mediaObj, mediaType) {
    const streamType = mediaType === "video" ? "video" : "image";
    const stream = await downloadContentFromMessage(mediaObj, streamType);
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

function imageBufferToWebp(inputBuffer) {
    return new Promise((resolve, reject) => {
        const tmpDir = os.tmpdir();
        const id = crypto.randomBytes(6).toString("hex");
        const inPath = path.join(tmpDir, `rey_img_${id}.img`);
        const outPath = path.join(tmpDir, `rey_stk_${id}.webp`);

        fs.writeFileSync(inPath, inputBuffer);

        ffmpeg(inPath)
            .outputOptions([
                "-vcodec",
                "libwebp",
                "-vf",
                "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1",
                "-loop",
                "0",
                "-preset",
                "default",
                "-an",
                "-vsync",
                "0",
                "-q:v",
                "75"
            ])
            .toFormat("webp")
            .on("end", () => {
                const outBuf = fs.readFileSync(outPath);
                try { fs.unlinkSync(inPath); } catch {}
                try { fs.unlinkSync(outPath); } catch {}
                resolve(outBuf);
            })
            .on("error", (err) => {
                try { fs.unlinkSync(inPath); } catch {}
                try { fs.unlinkSync(outPath); } catch {}
                reject(err);
            })
            .save(outPath);
    });
}

function videoBufferToWebp(inputBuffer, durationSec = 0) {
    return new Promise((resolve, reject) => {
        if (Number(durationSec) > MAX_VIDEO_SECONDS + 1) {
            return reject(new Error(`Durasi video maksimal ${MAX_VIDEO_SECONDS} detik untuk dijadikan stiker.`));
        }

        const tmpDir = os.tmpdir();
        const id = crypto.randomBytes(6).toString("hex");
        const inPath = path.join(tmpDir, `rey_vid_${id}.mp4`);
        const outPath = path.join(tmpDir, `rey_anim_${id}.webp`);

        fs.writeFileSync(inPath, inputBuffer);

        ffmpeg(inPath)
            .outputOptions([
                "-vcodec",
                "libwebp",
                "-vf",
                `fps=15,scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1`,
                "-t",
                String(MAX_VIDEO_SECONDS),
                "-loop",
                "0",
                "-preset",
                "default",
                "-an",
                "-vsync",
                "0",
                "-q:v",
                "65"
            ])
            .toFormat("webp")
            .on("end", () => {
                const outBuf = fs.readFileSync(outPath);
                try { fs.unlinkSync(inPath); } catch {}
                try { fs.unlinkSync(outPath); } catch {}
                resolve(outBuf);
            })
            .on("error", (err) => {
                try { fs.unlinkSync(inPath); } catch {}
                try { fs.unlinkSync(outPath); } catch {}
                reject(err);
            })
            .save(outPath);
    });
}

// Inject EXIF metadata (packname & author) agar muncul di info stiker WhatsApp
function attachStickerExif(webpBuffer, packname, author) {
    const jsonPayload = JSON.stringify({
        "sticker-pack-id": `reycodebot-${crypto.randomBytes(4).toString("hex")}`,
        "sticker-pack-name": packname,
        "sticker-pack-publisher": author,
        emojis: ["⚡"]
    });

    const jsonBuf = Buffer.from(jsonPayload, "utf8");
    const exifHeaderPrefix = Buffer.from([
        0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x16, 0x00, 0x00, 0x00
    ]);
    exifHeaderPrefix.writeUInt32LE(jsonBuf.length, 14);

    const exifData = Buffer.concat([exifHeaderPrefix, jsonBuf]);
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write("EXIF", 0, "ascii");
    chunkHeader.writeUInt32LE(exifData.length, 4);

    let exifChunk = Buffer.concat([chunkHeader, exifData]);
    if (exifChunk.length % 2 === 1) {
        exifChunk = Buffer.concat([exifChunk, Buffer.from([0x00])]);
    }

    // Jika sudah ada chunk VP8X, sisipkan chunk EXIF dan perbarui ukuran file RIFF
    if (webpBuffer.slice(12, 16).toString("ascii") === "VP8X") {
        const flags = webpBuffer[20] | 0x08; // bit 3 = EXIF present
        const updated = Buffer.concat([webpBuffer, exifChunk]);
        updated[20] = flags;
        updated.writeUInt32LE(updated.length - 8, 4);
        return updated;
    }

    // Jika belum ada VP8X, buat chunk VP8X di awal setelah WEBP
    const widthMinus1 = 511;
    const heightMinus1 = 511;
    const hasAnim = webpBuffer.indexOf(Buffer.from("ANIM")) !== -1 ? 0x02 : 0x00;

    const vp8xHeader = Buffer.alloc(18);
    vp8xHeader.write("VP8X", 0, "ascii");
    vp8xHeader.writeUInt32LE(10, 4);
    vp8xHeader[8] = hasAnim | 0x08; // ANIM (jika ada) + EXIF
    vp8xHeader[9] = 0;
    vp8xHeader[10] = 0;
    vp8xHeader[11] = 0;
    vp8xHeader.writeUIntLE(widthMinus1, 12, 3);
    vp8xHeader.writeUIntLE(heightMinus1, 15, 3);

    const restChunks = webpBuffer.slice(12);
    const merged = Buffer.concat([
        webpBuffer.slice(0, 12),
        vp8xHeader,
        restChunks,
        exifChunk
    ]);
    merged.writeUInt32LE(merged.length - 8, 4);
    return merged;
}

module.exports = {
    name: "Sticker Maker",
    command: ["s", "sticker", "stiker", "wm"],
    category: "Converter",
    description: "Buat stiker dari foto atau video (reply pesan atau kirim langsung dengan caption)",

    async run(sock, m, { text, prefix, qjpm }) {
        try {
            const target = pickMediaTarget(m);
            if (!target) {
                const usedPrefix = prefix === "multi" || prefix === "none" ? "." : prefix;
                return await m.reply(
                    `❌ Reply/quote *foto* atau *video* (maks. ${MAX_VIDEO_SECONDS} detik), atau kirim media dengan caption *${usedPrefix}s*.\n` +
                    `Opsional custom pack|author: *${usedPrefix}s PackName|Author*`
                );
            }

            await m.react("⏳");

            const customText = String(text || "").trim();
            const [customPack, customAuthor] = customText
                ? customText.split("|").map((s) => s.trim())
                : [];

            const packname = customPack || global.packname || global.botName || "ReyCodeBot";
            const author = customAuthor || global.author || global.ownerName || "ReyCodeDGTL";

            const mediaBuffer = await downloadMediaToBuffer(target.media, target.type);
            if (!mediaBuffer || !mediaBuffer.length) {
                await m.react("❌");
                return await m.reply("❌ Gagal mengunduh media foto/video.");
            }

            let webpBuf =
                target.type === "video"
                    ? await videoBufferToWebp(mediaBuffer, target.media.seconds || 0)
                    : await imageBufferToWebp(mediaBuffer);

            webpBuf = attachStickerExif(webpBuf, packname, author);

            await sock.sendMessage(
                m.chat,
                { sticker: webpBuf },
                { quoted: typeof qjpm === "function" ? qjpm() : m.raw }
            );

            await m.react("✅");
        } catch (err) {
            console.error("[STICKER ERROR]", err);
            await m.react("❌");
            await m.reply(`❌ Gagal membuat stiker: ${err.message}`);
        }
    }
};


