const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");
const { writeFileSync, existsSync, mkdirSync } = require("fs");
const path = require("path");

const ASSETS_DIR = path.join(__dirname, "assets");
const TEMPLATE_PATH = path.join(ASSETS_DIR, "car-display-blank.jpg");
const FONT_PATH = path.join(ASSETS_DIR, "consola.ttf");
const FONT_FAMILY = "CarConsolas";

const ASSET_URLS = {
    template: "https://cdn.jsdelivr.net/gh/Napoleon-Fibonacci/my-assets@main/foto/car-display-blank.jpg",
    font: "https://cdn.jsdelivr.net/gh/Napoleon-Fibonacci/my-assets@main/font/consola.ttf"
};

const DISPLAY_CONFIG = {
    fontSize: 92,
    minFontSize: 34,
    lineHeightRatio: 1.22,
    startX: 78,
    startY: 425,
    angleDeg: -2.15,
    maxLineWidthPx: 675,
    maxHeightPx: 375,
    textColor: "#e28f52",
    coreColor: "#f2ac72",
    glowColor: "rgba(255, 130, 40, 0.55)",
    glowBlur: 7,
    alpha: 0.92
};

let assetsPromise = null;

async function downloadFile(url, dest) {
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`Gagal download ${url}: HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, buf);
}

async function ensureAssets(templatePath = TEMPLATE_PATH, fontPath = FONT_PATH) {
    if (!existsSync(templatePath)) {
        await downloadFile(ASSET_URLS.template, templatePath);
    }
    if (!existsSync(fontPath)) {
        await downloadFile(ASSET_URLS.font, fontPath);
    }
    if (!GlobalFonts.has(FONT_FAMILY)) {
        GlobalFonts.registerFromPath(fontPath, FONT_FAMILY);
    }
}

function ensureAssetsCached() {
    if (!assetsPromise) {
        assetsPromise = ensureAssets().catch((err) => {
            assetsPromise = null;
            throw err;
        });
    }
    return assetsPromise;
}

function breakLongWord(ctx, word, maxWidthPx) {
    const parts = [];
    let chunk = "";
    for (const ch of word) {
        const next = chunk + ch;
        if (ctx.measureText(next).width <= maxWidthPx || !chunk) {
            chunk = next;
        } else {
            parts.push(chunk);
            chunk = ch;
        }
    }
    if (chunk) parts.push(chunk);
    return parts;
}

function wrapText(ctx, text, maxWidthPx) {
    const rawLines = String(text).replace(/\\n/g, "\n").split("\n");
    const lines = [];

    for (const raw of rawLines) {
        if (!raw.trim()) {
            lines.push("");
            continue;
        }
        const words = raw.split(/\s+/);
        let current = "";

        for (const word of words) {
            const candidate = current ? `${current} ${word}` : word;
            if (ctx.measureText(candidate).width <= maxWidthPx) {
                current = candidate;
                continue;
            }

            if (current) {
                lines.push(current);
                current = "";
            }

            if (ctx.measureText(word).width <= maxWidthPx) {
                current = word;
            } else {
                const chunks = breakLongWord(ctx, word, maxWidthPx);
                lines.push(...chunks.slice(0, -1));
                current = chunks[chunks.length - 1];
            }
        }

        if (current) lines.push(current);
    }

    return lines;
}

function fitTextLayout(ctx, text, cfg) {
    let fontSize = cfg.fontSize;
    let lines = [];
    let lineHeight = 0;

    while (fontSize >= cfg.minFontSize) {
        ctx.font = `${fontSize}px "${FONT_FAMILY}"`;
        lines = wrapText(ctx, text, cfg.maxLineWidthPx);
        lineHeight = fontSize * cfg.lineHeightRatio;
        const totalHeight = lines.length * lineHeight;
        if (totalHeight <= cfg.maxHeightPx) break;
        fontSize -= 2;
    }

    return { fontSize, lineHeight, lines };
}

async function generateCarDisplay(text, options = {}) {
    const cfg = { ...DISPLAY_CONFIG, ...options };
    const templatePath = options.templatePath || TEMPLATE_PATH;
    const fontPath = options.fontPath || FONT_PATH;

    if (templatePath === TEMPLATE_PATH && fontPath === FONT_PATH) {
        await ensureAssetsCached();
    } else {
        await ensureAssets(templatePath, fontPath);
    }

    const bg = await loadImage(templatePath);

    const canvas = createCanvas(bg.width, bg.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bg, 0, 0);

    const { fontSize, lineHeight, lines } = fitTextLayout(ctx, text, cfg);

    ctx.save();
    ctx.translate(cfg.startX, cfg.startY);
    ctx.rotate((cfg.angleDeg * Math.PI) / 180);
    ctx.font = `${fontSize}px "${FONT_FAMILY}"`;
    ctx.textBaseline = "top";
    ctx.globalAlpha = cfg.alpha;

    ctx.fillStyle = cfg.textColor;
    ctx.shadowColor = cfg.glowColor;
    ctx.shadowBlur = cfg.glowBlur * (fontSize / cfg.fontSize);
    for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], 0, i * lineHeight);
    }

    ctx.shadowBlur = 0;
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = cfg.coreColor;
    for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], 0, i * lineHeight);
    }

    ctx.restore();
    return canvas.toBuffer("image/png");
}

module.exports = { generateCarDisplay, DISPLAY_CONFIG, FONT_PATH };
