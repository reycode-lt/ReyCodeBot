const fs = require("fs");
const os = require("os");
const path = require("path");
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");

const TEMPLATE_URL = "https://raw.githubusercontent.com/KyuuX444/media-bot/main/ketagihan.jpeg";
const FONT_URL = "https://github.com/googlefonts/roboto/raw/main/src/hinted/Roboto-Medium.ttf";
const FONT_PATH = path.join(os.tmpdir(), "Roboto-Medium.ttf");
let fontLoaded = false;

async function fetchBufferWithTimeout(url, timeoutMs = 20000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            method: "GET",
            signal: controller.signal,
            headers: {
                "User-Agent": "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36",
                "Accept": "*/*"
            }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
    } finally {
        clearTimeout(timer);
    }
}

async function ensureFont() {
    if (fontLoaded) return;
    if (!fs.existsSync(FONT_PATH)) {
        const buf = await fetchBufferWithTimeout(FONT_URL, 20000);
        fs.writeFileSync(FONT_PATH, buf);
    }
    if (fs.existsSync(FONT_PATH)) {
        GlobalFonts.registerFromPath(FONT_PATH, "Roboto");
        fontLoaded = true;
    }
}

module.exports = {
    name: "Ketagihan Maker",
    command: ["ketagihan"],
    category: "Maker",

    async run(sock, m, { text, prefix, command }) {
        const query = String(text || "").trim();
        if (!query) {
            return m.reply(`Masukkan teksnya!\n\n*Contoh:*\n*${prefix + command} ReyCode*`);
        }

        if (query.length > 25) {
            return m.reply("⚠️ Teks maksimal 25 karakter agar tetap rapi!");
        }

        await m.react("⏳");

        try {
            await ensureFont();
            const tplBuf = await fetchBufferWithTimeout(TEMPLATE_URL, 20000);
            const img = await loadImage(tplBuf);

            const canvas = createCanvas(img.width, img.height);
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);

            const cleanTop = query.replace(/\?+$/, "");
            const topText = `${cleanTop.toUpperCase()}?`;
            const topFontSize = cleanTop.length > 11
                ? Math.max(48, Math.floor(88 * (11 / cleanTop.length)))
                : 88;

            ctx.fillStyle = "#FFFFFF";
            ctx.strokeStyle = "#FFFFFF";
            ctx.lineWidth = 4;
            ctx.font = `900 ${topFontSize}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.strokeText(topText, canvas.width / 2, 628, 760);
            ctx.fillText(topText, canvas.width / 2, 628, 760);

            const cleanSub = cleanTop.replace(/^main\s+/i, "");
            ctx.fillStyle = "#141414";
            ctx.fillRect(118, 1095, 880, 54);
            ctx.fillStyle = "#F1F1F1";
            ctx.font = "41px Roboto";
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(`Main ${cleanSub} ...`, 124, 1122, 860);

            const buffer = canvas.toBuffer("image/jpeg");
            await sock.sendMessage(
                m.chat,
                {
                    image: buffer,
                    caption: `✨ *KETAGIHAN ${cleanTop.toUpperCase()}?*`
                },
                { quoted: m.raw }
            );

            await m.react("✅");
        } catch (err) {
            console.error("[KETAGIHAN MAKER ERROR]", err);
            await m.react("❌");
            return m.reply(`⚠️ Gagal membuat gambar: ${err.message || String(err)}`);
        }
    }
};


