const EMOJI_RE = /(\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3)/u;
const imageCache = new Map();
let fontRegistered = false;

function registerEmojiFont() {
    if (fontRegistered) return;
    fontRegistered = true;
    try {
        const fs = require("fs");
        const { GlobalFonts } = require("@napi-rs/canvas");
        const candidates = [
            "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
            "/usr/share/fonts/noto/NotoColorEmoji.ttf",
            "/usr/share/fonts/truetype/noto-color-emoji/NotoColorEmoji.ttf"
        ];
        for (const p of candidates) {
            if (fs.existsSync(p)) {
                GlobalFonts.registerFromPath(p, "Noto Color Emoji");
                break;
            }
        }
    } catch {}
}

function graphemes(text) {
    const str = String(text || "");
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
        const seg = new Intl.Segmenter("id", { granularity: "grapheme" });
        return [...seg.segment(str)].map((s) => s.segment);
    }
    return [...str];
}

function isEmoji(cluster) {
    return EMOJI_RE.test(cluster);
}

function segmentsOf(text) {
    const out = [];
    for (const g of graphemes(text)) {
        if (isEmoji(g)) {
            out.push({ type: "emoji", value: g });
        } else if (out.length && out[out.length - 1].type === "text") {
            out[out.length - 1].value += g;
        } else {
            out.push({ type: "text", value: g });
        }
    }
    return out;
}

function twemojiCode(cluster) {
    const cps = [...cluster].map((c) => c.codePointAt(0).toString(16));
    const filtered = cps.includes("200d") ? cps : cps.filter((c) => c !== "fe0f");
    return filtered.join("-");
}

async function loadEmojiImage(cluster) {
    if (imageCache.has(cluster)) return imageCache.get(cluster);
    const promise = (async () => {
        try {
            const url = `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/${twemojiCode(cluster)}.png`;
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 6000);
            const res = await fetch(url, { signal: ctrl.signal });
            clearTimeout(timer);
            if (!res.ok) return null;
            const buf = Buffer.from(await res.arrayBuffer());
            const { loadImage } = require("@napi-rs/canvas");
            return await loadImage(buf);
        } catch {
            return null;
        }
    })();
    imageCache.set(cluster, promise);
    const img = await promise;
    if (!img) imageCache.delete(cluster);
    return img;
}

async function preloadEmoji(text) {
    registerEmojiFont();
    const clusters = [...new Set(graphemes(text).filter(isEmoji))];
    const map = new Map();
    await Promise.all(clusters.map(async (c) => {
        const img = await loadEmojiImage(c);
        if (img) map.set(c, img);
    }));
    return map;
}

function measureMixed(ctx, text, fontSize) {
    let width = 0;
    for (const seg of segmentsOf(text)) {
        width += seg.type === "emoji" ? fontSize * 1.05 : ctx.measureText(seg.value).width;
    }
    return width;
}

function wrapMixed(ctx, text, maxWidth, fontSize) {
    const lines = [];
    for (const paragraph of String(text || "").split("\n")) {
        const words = paragraph.split(/\s+/).filter(Boolean);
        if (!words.length) {
            lines.push("");
            continue;
        }
        let line = "";
        for (const word of words) {
            const test = line ? line + " " + word : word;
            if (measureMixed(ctx, test, fontSize) <= maxWidth || !line) {
                line = test;
            } else {
                lines.push(line);
                line = word;
            }
        }
        if (line) lines.push(line);
    }
    return lines;
}

function drawMixed(ctx, text, x, y, fontSize, emojiMap, options = {}) {
    let cx = x;
    const prevAlign = ctx.textAlign;
    ctx.textAlign = "left";
    for (const seg of segmentsOf(text)) {
        if (seg.type === "emoji") {
            const size = fontSize * 1.05;
            const img = emojiMap && emojiMap.get(seg.value);
            if (img) {
                const baseline = ctx.textBaseline;
                const top = baseline === "middle" ? y - size / 2 : y + fontSize * 0.08;
                ctx.drawImage(img, cx, top, size, size);
            } else {
                const prevFont = ctx.font;
                ctx.font = `${fontSize}px "Noto Color Emoji", sans-serif`;
                ctx.fillText(seg.value, cx, y);
                ctx.font = prevFont;
            }
            cx += size;
        } else {
            if (options.stroke) ctx.strokeText(seg.value, cx, y);
            ctx.fillText(seg.value, cx, y);
            cx += ctx.measureText(seg.value).width;
        }
    }
    ctx.textAlign = prevAlign;
    return cx - x;
}

module.exports = {
    graphemes,
    isEmoji,
    segmentsOf,
    twemojiCode,
    preloadEmoji,
    measureMixed,
    wrapMixed,
    drawMixed,
    registerEmojiFont
};
