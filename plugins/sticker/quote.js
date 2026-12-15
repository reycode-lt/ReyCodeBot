const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { preloadEmoji, measureMixed, wrapMixed, drawMixed } = require("../../lib/emojiText");

const SIZE = 512;
const MAX_TEXT = 300;
const COOLDOWN_MS = 5000;
const cooldownUntil = new Map();
const active = new Set();
const FONT = '"DejaVu Sans", "Noto Color Emoji", sans-serif';
const NAME_COLORS = ["#FF5D8F", "#4CC9F0", "#FF8A00", "#7B2FBE", "#17BF63", "#E0245E", "#1D9BF0"];

function getFfmpegPath() {
    try {
        return require("ffmpeg-static") || "ffmpeg";
    } catch {
        return "ffmpeg";
    }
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
    const inPath = path.join(os.tmpdir(), `rey_quote_${id}.png`);
    const outPath = path.join(os.tmpdir(), `rey_quote_${id}.webp`);
    fs.writeFileSync(inPath, pngBuffer);
    try {
        await runFfmpeg([
            "-y", "-i", inPath,
            "-vcodec", "libwebp",
            "-vf", "scale=512:512,setsar=1",
            "-loop", "0", "-preset", "default", "-an", "-vsync", "0", "-q:v", "92",
            outPath
        ]);
        return fs.readFileSync(outPath);
    } finally {
        try { fs.unlinkSync(inPath); } catch {}
        try { fs.unlinkSync(outPath); } catch {}
    }
}

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

async function fetchAvatar(sock, jid) {
    try {
        if (!jid || jid.endsWith("@lid")) return null;
        const url = await sock.profilePictureUrl(jid, "image");
        if (!url) return null;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6000);
        const res = await fetch(url, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok) return null;
        return Buffer.from(await res.arrayBuffer());
    } catch {
        return null;
    }
}

async function resolveName(sock, m, quoted) {
    const fromCache = quoted?.raw?.pushName;
    if (fromCache) return fromCache;
    if (quoted && quoted.sender && quoted.sender === m.sender && m.pushName) return m.pushName;
    if (m.isGroup && quoted?.sender) {
        try {
            const meta = await sock.groupMetadata(m.chat);
            const found = (meta?.participants || []).find((p) => {
                const ids = [p.id, p.jid, p.phoneNumber, p.lid].filter(Boolean);
                return ids.includes(quoted.sender);
            });
            const name = found?.notify || found?.name;
            if (name) return name;
        } catch {}
    }
    if (!quoted) return m.pushName || "User";
    return quoted.senderNumber ? "+" + quoted.senderNumber : "User";
}

async function renderQuote({ name, text, avatarBuffer }) {
    const { createCanvas, loadImage } = require("@napi-rs/canvas");
    const emojiMap = await preloadEmoji(name + " " + text);
    const probe = createCanvas(10, 10).getContext("2d");

    let fontSize = 44;
    let lines = [];
    const maxBubbleW = SIZE - 36;
    const avatarR = 34;
    const textMaxW = maxBubbleW - avatarR * 2 - 64;
    while (fontSize > 22) {
        probe.font = `500 ${fontSize}px ${FONT}`;
        lines = wrapMixed(probe, text, textMaxW, fontSize);
        const lineHeight = fontSize * 1.25;
        const nameH = 40;
        const bubbleH = 36 + nameH + lines.length * lineHeight + 30;
        if (bubbleH <= SIZE - 36) break;
        fontSize -= 3;
    }
    const lineHeight = fontSize * 1.25;
    probe.font = `500 ${fontSize}px ${FONT}`;
    const widest = Math.max(
        ...lines.map((l) => measureMixed(probe, l, fontSize)),
        measureMixed(probe, name, 32)
    );
    const bubbleW = Math.min(maxBubbleW, Math.max(280, widest + avatarR * 2 + 64));
    const bubbleH = Math.min(SIZE - 36, 36 + 40 + lines.length * lineHeight + 30);

    const canvas = createCanvas(SIZE, SIZE);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, SIZE, SIZE);
    const bx = (SIZE - bubbleW) / 2;
    const by = (SIZE - bubbleH) / 2;

    ctx.fillStyle = "rgba(0,0,0,0.18)";
    roundRect(ctx, bx + 6, by + 8, bubbleW, bubbleH, 34);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    roundRect(ctx, bx, by, bubbleW, bubbleH, 34);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(bx + 44, by + bubbleH - 4);
    ctx.lineTo(bx + 30, by + bubbleH + 22);
    ctx.lineTo(bx + 78, by + bubbleH - 4);
    ctx.closePath();
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();

    const seed = String(name || "R").split("").reduce((a, c) => a + c.charCodeAt(0), 0);
    const color = NAME_COLORS[seed % NAME_COLORS.length];
    const ax = bx + 24 + avatarR;
    const ay = by + 24 + avatarR;
    let avatarDrawn = false;
    if (avatarBuffer && avatarBuffer.length > 0) {
        try {
            const img = await loadImage(avatarBuffer);
            ctx.save();
            ctx.beginPath();
            ctx.arc(ax, ay, avatarR, 0, Math.PI * 2);
            ctx.clip();
            const scale = Math.max((avatarR * 2) / img.width, (avatarR * 2) / img.height);
            const dw = img.width * scale;
            const dh = img.height * scale;
            ctx.drawImage(img, ax - dw / 2, ay - dh / 2, dw, dh);
            ctx.restore();
            avatarDrawn = true;
        } catch {}
    }
    if (!avatarDrawn) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(ax, ay, avatarR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FFFFFF";
        ctx.font = `bold 38px ${FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(name || "R").trim().charAt(0).toUpperCase() || "R", ax, ay + 2);
    }

    const tx = bx + 24 + avatarR * 2 + 18;
    ctx.textBaseline = "top";
    ctx.fillStyle = color;
    ctx.font = `bold 32px ${FONT}`;
    const displayName = String(name || "User").slice(0, 28);
    drawMixed(ctx, displayName, tx, by + 24, 32, emojiMap);

    ctx.fillStyle = "#111111";
    ctx.font = `500 ${fontSize}px ${FONT}`;
    let y = by + 24 + 44;
    for (const line of lines) {
        drawMixed(ctx, line, tx, y, fontSize, emojiMap);
        y += lineHeight;
    }

    return canvas.toBuffer("image/png");
}

module.exports = {
    name: "Quote Sticker",
    command: ["quote", "q"],
    category: "Sticker",
    description: "Stiker quote: reply pesan + quote (atau quote <teks>), ada nama, foto profil, dan emoji warna",

    async run(sock, m, { text, prefix }) {
        const quoted = m.quoted || null;
        let quoteText = "";
        if (quoted) {
            quoteText = String(quoted.text || "").trim();
            if (!quoteText) {
                const label = quoted.isImage ? "📷 Foto"
                    : quoted.isVideo ? "🎥 Video"
                    : quoted.isAudio ? "🎤 Pesan suara"
                    : quoted.isSticker ? "🏷️ Stiker"
                    : quoted.isDocument ? "📄 Dokumen" : "";
                quoteText = label;
            }
        } else {
            quoteText = String(text || "").trim();
        }
        if (!quoteText) {
            return m.reply(
                `Reply pesan yang mau dijadikan stiker, terus ketik ${prefix}quote\nAtau langsung ${prefix}quote teks kamu 😖`
            );
        }
        if (quoteText.length > MAX_TEXT) quoteText = quoteText.slice(0, MAX_TEXT);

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
            const senderJid = quoted ? quoted.sender : m.sender;
            const [name, avatarBuffer] = await Promise.all([
                resolveName(sock, m, quoted),
                fetchAvatar(sock, senderJid)
            ]);
            const png = await renderQuote({ name, text: quoteText, avatarBuffer });
            const webp = await pngToWebp(png);
            await sock.sendMessage(m.chat, { sticker: webp }, { quoted: m.raw || m });
        } catch (err) {
            console.error("[quote]", err);
            await m.reply("Gagal membuat stiker quote, coba lagi ya.");
        } finally {
            active.delete(m.sender);
        }
    }
};

module.exports._test = { renderQuote, pngToWebp };
