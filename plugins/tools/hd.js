const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const {
    downloadContentFromMessage,
    downloadMediaMessage
} = require("@whiskeysockets/baileys");

const active = new Map();
const cooldownUntil = new Map();
const MAX_DIM = 4096;
const MAX_BYTES = 15 * 1024 * 1024;
const COOLDOWN_MS = 10000;

function getFfmpegPath() {
    try {
        return require("ffmpeg-static") || "ffmpeg";
    } catch {
        return "ffmpeg";
    }
}

function detectFormat(buf) {
    if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
    if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return "jpg";
    if (buf.length > 12 && buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "webp";
    return null;
}

function imageSize(buf, format) {
    try {
        if (format === "png") {
            return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
        }
        if (format === "jpg") {
            let offset = 2;
            while (offset + 9 < buf.length) {
                if (buf[offset] !== 0xff) break;
                const marker = buf[offset + 1];
                const length = buf.readUInt16BE(offset + 2);
                if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
                    return { width: buf.readUInt16BE(offset + 7), height: buf.readUInt16BE(offset + 5) };
                }
                offset += 2 + length;
            }
        }
        if (format === "webp") {
            const chunk = buf.subarray(12, 16).toString();
            if (chunk === "VP8X") {
                return {
                    width: 1 + buf.readUIntLE(24, 3),
                    height: 1 + buf.readUIntLE(27, 3)
                };
            }
            if (chunk === "VP8L") {
                const bits = buf.readUInt32LE(21);
                return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
            }
            if (chunk === "VP8 ") {
                return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
            }
        }
    } catch {}
    return null;
}

async function getImageBuffer(sock, target) {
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
    else if (/document/.test(mtype)) mtype = "document";
    else mtype = "image";
    const innerMedia =
        rawMsg?.[`${mtype}Message`] ||
        rawMsg?.imageMessage ||
        rawMsg?.stickerMessage ||
        rawMsg?.documentMessage ||
        target.msg ||
        rawMsg;
    if (innerMedia && (innerMedia.directPath || innerMedia.url) && innerMedia.mediaKey) {
        try {
            const stream = await downloadContentFromMessage(innerMedia, mtype);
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

function runFfmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile(getFfmpegPath(), args, { timeout: 120000, maxBuffer: 1024 * 1024 * 4 }, (err, stdout, stderr) => {
            if (err) reject(new Error(String(stderr || err.message).slice(-500)));
            else resolve(stdout);
        });
    });
}

async function upscale(inputBuffer, format, size) {
    const maxDim = Math.max(size.width, size.height);
    let factor = maxDim < 800 ? 4 : 2;
    factor = Math.min(factor, MAX_DIM / maxDim);
    if (factor < 1) factor = 1;
    const outWidth = Math.max(2, Math.round(size.width * factor / 2) * 2);
    const outHeight = Math.max(2, Math.round(size.height * factor / 2) * 2);
    const outFormat = format === "jpg" ? "jpg" : "png";
    const id = crypto.randomBytes(6).toString("hex");
    const inPath = path.join(os.tmpdir(), `hd-in-${id}.${format}`);
    const outPath = path.join(os.tmpdir(), `hd-out-${id}.${outFormat}`);
    const jpgPath = path.join(os.tmpdir(), `hd-out-${id}.jpg`);
    try {
        fs.writeFileSync(inPath, inputBuffer);
        const filter = `hqdn3d=1:1:2:2,scale=${outWidth}:${outHeight}:flags=lanczos,unsharp=5:5:0.8:5:5:0.4`;
        const encode = async (target, quality) => {
            const args = ["-y", "-i", inPath, "-vf", filter, "-frames:v", "1"];
            if (target.endsWith(".jpg")) args.push("-q:v", String(quality));
            args.push(target);
            await runFfmpeg(args);
            return fs.readFileSync(target);
        };
        let result = await encode(outPath, 2);
        let resultFormat = outFormat;
        if (result.length > MAX_BYTES && resultFormat === "png") {
            result = await encode(jpgPath, 3);
            resultFormat = "jpg";
        }
        if (result.length > MAX_BYTES && resultFormat === "jpg") {
            result = await encode(jpgPath, 6);
        }
        return { buffer: result, format: resultFormat, width: outWidth, height: outHeight, factor };
    } finally {
        for (const file of [inPath, outPath, jpgPath]) {
            try { fs.unlinkSync(file); } catch {}
        }
    }
}

module.exports = {
    name: "HD Gambar",
    command: ["hd", "hdkan", "upscale"],
    category: "Tools",
    description: "Perbesar & pertajam gambar. Reply foto + hd, bisa di chat pribadi & grup",

    async run(sock, m, { prefix, command }) {
        const target = m.quoted || m;
        const mime = String(target.msg?.mimetype || target.mtype || "").toLowerCase();
        const isImage =
            target.isImage ||
            target.isSticker ||
            /image\/(jpe?g|png|webp)/.test(mime);

        if (!isImage) {
            return m.reply(
                `🖼️ *HD GAMBAR*\n\n` +
                `Cara pakai:\n` +
                `• Reply foto lalu ketik *${prefix + command}*\n` +
                `• Atau kirim foto dengan caption *${prefix + command}*\n` +
                `Bisa di chat pribadi & grup.`
            );
        }

        const sender = m.sender || m.chat;
        if (active.has(sender)) {
            return m.reply("⏳ Sabar sayang, gambar sebelumnya masih diproses.");
        }
        const wait = (cooldownUntil.get(sender) || 0) - Date.now();
        if (wait > 0) {
            return m.reply(`⏳ Tunggu ${Math.ceil(wait / 1000)} detik lagi ya.`);
        }
        active.set(sender, true);

        let progressKey = null;
        try {
            await m.react("⏳");
            const sent = await sock.sendMessage(
                m.chat,
                { text: "⏳ Lagi di-HD-in gambarnya..." },
                { quoted: m.raw }
            );
            progressKey = sent?.key || null;

            const inputBuffer = await getImageBuffer(sock, target);
            if (!inputBuffer || !inputBuffer.length) {
                throw new Error("Gagal mengunduh gambar dari WhatsApp. Pastikan media belum expired.");
            }
            const format = detectFormat(inputBuffer);
            const size = format ? imageSize(inputBuffer, format) : null;
            if (!format || !size || !size.width || !size.height) {
                throw new Error("Format gambar tidak dikenali. Kirim foto JPG/PNG/WebP ya.");
            }

            const result = await upscale(inputBuffer, format, size);
            const caption =
                `✅ *HD selesai!*\n` +
                `${size.width}x${size.height} → ${result.width}x${result.height}` +
                (result.factor > 1 ? ` (${result.factor % 1 === 0 ? result.factor : result.factor.toFixed(1)}x)` : " (sudah besar, dipertajam saja)");

            await sock.sendMessage(
                m.chat,
                {
                    document: result.buffer,
                    mimetype: result.format === "jpg" ? "image/jpeg" : "image/png",
                    fileName: `hd-${result.width}x${result.height}.${result.format}`,
                    caption
                },
                { quoted: m.raw }
            );

            if (progressKey) {
                try {
                    await sock.sendMessage(m.chat, { text: "✅ HD selesai, hasilnya di bawah ya 👇", edit: progressKey });
                } catch {}
            }
            await m.react("✅");
        } catch (err) {
            console.error("[HD ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal HD gambar:\n${err.message || String(err)}`);
        } finally {
            active.delete(sender);
            cooldownUntil.set(sender, Date.now() + COOLDOWN_MS);
        }
    }
};
