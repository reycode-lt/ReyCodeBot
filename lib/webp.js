const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

function getFfmpegPath() {
    try {
        return require("ffmpeg-static") || "ffmpeg";
    } catch {
        return "ffmpeg";
    }
}

function buildStickerExif(packname = "ReyCodeBot", author = "ReyCodeDGTL", emojis = ["🔊", "🎵"]) {
    const metadata = {
        "sticker-pack-id": crypto.randomUUID(),
        "sticker-pack-name": String(packname),
        "sticker-pack-publisher": String(author),
        emojis: Array.isArray(emojis) && emojis.length ? emojis : ["🔊", "🎵"]
    };

    const json = Buffer.from(JSON.stringify(metadata), "utf8");
    const exif = Buffer.concat([
        Buffer.from([
            0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
            0x01, 0x00, 0x41, 0x57, 0x07, 0x00
        ]),
        Buffer.alloc(4),
        Buffer.from([0x16, 0x00, 0x00, 0x00]),
        json
    ]);

    exif.writeUInt32LE(json.length, 14);
    return exif;
}

function makeChunk(type, data) {
    const typeBuf = Buffer.from(type);
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32LE(data.length, 0);
    const pad = data.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
    return Buffer.concat([typeBuf, sizeBuf, data, pad]);
}

async function addExif(webpBuffer, packname = "ReyCodeBot", author = "ReyCodeDGTL", emojis = ["🔊", "🎵"]) {
    if (
        !Buffer.isBuffer(webpBuffer) ||
        webpBuffer.length < 12 ||
        webpBuffer.subarray(0, 4).toString() !== "RIFF" ||
        webpBuffer.subarray(8, 12).toString() !== "WEBP"
    ) {
        return webpBuffer;
    }

    const chunks = [];
    let offset = 12;

    while (offset + 8 <= webpBuffer.length) {
        const type = webpBuffer.subarray(offset, offset + 4).toString();
        const size = webpBuffer.readUInt32LE(offset + 4);
        const chunkEnd = offset + 8 + size + (size % 2);
        if (chunkEnd > webpBuffer.length) break;

        if (type === "VP8X" && size >= 10) {
            const vp8xCopy = Buffer.from(webpBuffer.subarray(offset, chunkEnd));
            // Aktifkan bit EXIF (0x08) pada flags VP8X agar metadata terbaca valid oleh WhatsApp
            vp8xCopy[8] = vp8xCopy[8] | 0x08;
            chunks.push(vp8xCopy);
        } else if (type !== "EXIF") {
            chunks.push(webpBuffer.subarray(offset, chunkEnd));
        }

        offset = chunkEnd;
    }

    const exifChunk = makeChunk("EXIF", buildStickerExif(packname, author, emojis));
    const body = Buffer.concat([...chunks, exifChunk]);

    const header = Buffer.alloc(12);
    header.write("RIFF", 0);
    header.writeUInt32LE(body.length + 4, 4);
    header.write("WEBP", 8);

    return Buffer.concat([header, body]);
}

function runFfmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile(getFfmpegPath(), args, { timeout: 40000 }, (err) => {
            if (err) return reject(err);
            resolve();
        });
    });
}

async function writeExifImg(imgBuffer, options = {}) {
    const tmpDir = os.tmpdir();
    const id = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const inPath = path.join(tmpDir, `img_${id}.input`);
    const outPath = path.join(tmpDir, `img_${id}.webp`);

    try {
        await fs.promises.writeFile(inPath, imgBuffer);
        await runFfmpeg([
            "-y",
            "-i", inPath,
            "-vf", "scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000",
            "-vcodec", "libwebp",
            "-lossless", "0",
            "-quality", "80",
            "-preset", "default",
            "-an",
            outPath
        ]);

        const webpBuf = await fs.promises.readFile(outPath);
        return addExif(webpBuf, options.packname, options.author, options.emojis);
    } finally {
        try { if (fs.existsSync(inPath)) fs.unlinkSync(inPath); } catch {}
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    }
}

async function writeExifVid(vidBuffer, options = {}) {
    const tmpDir = os.tmpdir();
    const id = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const inPath = path.join(tmpDir, `vid_${id}.mp4`);
    const outPath = path.join(tmpDir, `vid_${id}.webp`);
    const maxBytes = options.maxSize || 950 * 1024;

    const presets = [
        { fps: 12, quality: 55, duration: "00:00:05" },
        { fps: 10, quality: 40, duration: "00:00:04" },
        { fps: 8, quality: 28, duration: "00:00:03" }
    ];

    try {
        await fs.promises.writeFile(inPath, vidBuffer);
        let finalWebp = null;

        for (const step of presets) {
            await runFfmpeg([
                "-y",
                "-i", inPath,
                "-vf", `scale=512:512:force_original_aspect_ratio=decrease,fps=${step.fps},format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000`,
                "-vcodec", "libwebp",
                "-loop", "0",
                "-ss", "00:00:00",
                "-t", step.duration,
                "-preset", "default",
                "-quality", String(step.quality),
                "-an",
                "-vsync", "0",
                outPath
            ]);

            if (fs.existsSync(outPath)) {
                const candidate = await fs.promises.readFile(outPath);
                if (candidate && candidate.length > 0) {
                    finalWebp = candidate;
                    if (candidate.length <= maxBytes) break;
                }
            }
        }

        if (!finalWebp) {
            throw new Error("Gagal mengonversi video menjadi stiker WebP.");
        }

        return addExif(finalWebp, options.packname, options.author, options.emojis);
    } finally {
        try { if (fs.existsSync(inPath)) fs.unlinkSync(inPath); } catch {}
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
    }
}

module.exports = {
    writeExifImg,
    writeExifVid,
    addExif,
    getFfmpegPath
};

