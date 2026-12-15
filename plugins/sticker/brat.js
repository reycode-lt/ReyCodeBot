const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

const SIZE = 512;
const PAD = 36;
const FONT = '"Arial Narrow", "DejaVu Sans Condensed", "DejaVu Sans", sans-serif';
const MAX_TEXT = 100;
const COOLDOWN_MS = 5000;
const cooldownUntil = new Map();
const active = new Set();

function getFfmpegPath() {
    try {
        return require("ffmpeg-static") || "ffmpeg";
    } catch {
        return "ffmpeg";
    }
}

function wrapText(ctx, text, maxWidth) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    for (const word of words) {
        const test = line ? line + " " + word : word;
        if (ctx.measureText(test).width <= maxWidth || !line) {
            line = test;
        } else {
            lines.push(line);
            line = word;
        }
    }
    if (line) lines.push(line);
    return lines;
}

function fitText(ctx, text) {
    const maxWidth = SIZE - PAD * 2;
    const maxHeight = SIZE - PAD * 2;
    let size = 160;
    while (size > 24) {
        ctx.font = `800 ${size}px ${FONT}`;
        const lines = wrapText(ctx, text, maxWidth);
        const lineHeight = size * 1.08;
        const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
        if (widest <= maxWidth && lines.length * lineHeight <= maxHeight) {
            return { size, lines, lineHeight };
        }
        size -= 4;
    }
    ctx.font = `800 24px ${FONT}`;
    return { size: 24, lines: wrapText(ctx, text, maxWidth), lineHeight: 26 };
}

function renderFrame(text, fullText) {
    const { createCanvas } = require("@napi-rs/canvas");
    const canvas = createCanvas(SIZE, SIZE);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, SIZE, SIZE);
    const fit = fitText(ctx, fullText || text);
    ctx.font = `800 ${fit.size}px ${FONT}`;
    ctx.fillStyle = "#000000";
    ctx.textBaseline = "top";
    const lines = wrapText(ctx, text, SIZE - PAD * 2);
    ctx.textAlign = "left";
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = Math.max(2, fit.size * 0.045);
    ctx.lineJoin = "round";
    let y = PAD;
    for (const line of lines) {
        ctx.strokeText(line, PAD, y);
        ctx.fillText(line, PAD, y);
        y += fit.lineHeight;
    }
    return canvas.toBuffer("image/png");
}

function runFfmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile(getFfmpegPath(), args, { timeout: 60000 }, (err) => {
            if (err) return reject(err);
            resolve();
        });
    });
}

async function pngToWebp(pngBuffer) {
    const id = crypto.randomBytes(6).toString("hex");
    const inPath = path.join(os.tmpdir(), `rey_brat_${id}.png`);
    const outPath = path.join(os.tmpdir(), `rey_brat_${id}.webp`);
    fs.writeFileSync(inPath, pngBuffer);
    try {
        await runFfmpeg([
            "-y", "-i", inPath,
            "-vcodec", "libwebp",
            "-vf", "scale=512:512,setsar=1",
            "-loop", "0", "-preset", "default", "-an", "-vsync", "0", "-q:v", "90",
            outPath
        ]);
        return fs.readFileSync(outPath);
    } finally {
        try { fs.unlinkSync(inPath); } catch {}
        try { fs.unlinkSync(outPath); } catch {}
    }
}

async function framesToAnimatedWebp(text) {
    const id = crypto.randomBytes(6).toString("hex");
    const dir = path.join(os.tmpdir(), `rey_bratvid_${id}`);
    fs.mkdirSync(dir, { recursive: true });
    const outPath = path.join(os.tmpdir(), `rey_bratvid_${id}.webp`);
    try {
        const chars = [...text];
        const step = Math.max(1, Math.ceil(chars.length / 24));
        const frames = [];
        for (let i = step; i < chars.length; i += step) {
            frames.push(chars.slice(0, i).join(""));
        }
        frames.push(text);
        const hold = 8;
        let n = 0;
        for (const frameText of frames) {
            const buf = renderFrame(frameText, text);
            fs.writeFileSync(path.join(dir, `f${String(n++).padStart(3, "0")}.png`), buf);
        }
        const lastBuf = renderFrame(text, text);
        for (let i = 0; i < hold; i++) {
            fs.writeFileSync(path.join(dir, `f${String(n++).padStart(3, "0")}.png`), lastBuf);
        }
        await runFfmpeg([
            "-y", "-framerate", "8", "-i", path.join(dir, "f%03d.png"),
            "-vcodec", "libwebp",
            "-vf", "scale=512:512,setsar=1",
            "-loop", "0", "-preset", "default", "-an", "-vsync", "0", "-q:v", "80",
            outPath
        ]);
        return fs.readFileSync(outPath);
    } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
        try { fs.unlinkSync(outPath); } catch {}
    }
}

module.exports = {
    name: "Brat Sticker",
    command: ["brat", "bratvid"],
    category: "Sticker",
    description: "Stiker teks gaya album Brat. brat <teks> diam, bratvid <teks> animasi mengetik",

    async run(sock, m, { text, prefix, command }) {
        const input = String(text || "").trim();
        if (!input) {
            return m.reply(
                `Kirim teksnya ya.\nContoh:\n${prefix}brat halo dunia\n${prefix}bratvid halo dunia`
            );
        }
        if (input.length > MAX_TEXT) {
            return m.reply(`Teksnya kepanjangan, maksimal ${MAX_TEXT} karakter ya.`);
        }
        const now = Date.now();
        const until = cooldownUntil.get(m.sender) || 0;
        if (now < until) {
            return m.reply(`Tunggu ${Math.ceil((until - now) / 1000)} detik lagi ya.`);
        }
        if (active.has(m.sender)) {
            return m.reply("Stiker kamu masih dibuat, tunggu sebentar ya.");
        }
        cooldownUntil.set(m.sender, now + COOLDOWN_MS);
        active.add(m.sender);
        try {
            const webp = command === "bratvid"
                ? await framesToAnimatedWebp(input)
                : await pngToWebp(renderFrame(input, input));
            await sock.sendMessage(m.chat, { sticker: webp }, { quoted: m.raw || m });
        } catch (err) {
            console.error("[brat]", err);
            await m.reply("Gagal membuat stiker brat, coba lagi ya.");
        } finally {
            active.delete(m.sender);
        }
    }
};

module.exports._test = { renderFrame, pngToWebp, framesToAnimatedWebp, wrapText, fitText };
