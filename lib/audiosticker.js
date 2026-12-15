const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const CACHE_DIR = path.join(__dirname, "..", "database", "audiosticker-cache");
const MAX_ENTRIES = 200;
const MAX_AUDIO_BYTES = 2 * 1024 * 1024;

function hashKey(value) {
    if (!value) return null;
    let raw = null;
    if (Buffer.isBuffer(value)) raw = value;
    else if (value instanceof Uint8Array) raw = Buffer.from(value);
    else if (typeof value === "string" && value.length) {
        try {
            const decoded = Buffer.from(value, "base64");
            raw = decoded.length >= 16 ? decoded : Buffer.from(value, "utf8");
        } catch {
            raw = Buffer.from(value, "utf8");
        }
    } else if (typeof value === "object" && value.type === "Buffer" && Array.isArray(value.data)) {
        raw = Buffer.from(value.data);
    }
    if (!raw || !raw.length) return null;
    return crypto.createHash("sha256").update(raw).digest("hex");
}

function stickerKeys(sticker) {
    if (!sticker || typeof sticker !== "object") return [];
    const keys = [];
    for (const field of ["fileSha256", "fileEncSha256", "mediaKey", "directPath", "url"]) {
        const key = hashKey(sticker[field]);
        if (key && !keys.includes(key)) keys.push(key);
    }
    return keys;
}

function bufferKey(buffer) {
    if (!buffer || !Buffer.isBuffer(buffer) || !buffer.length) return null;
    return crypto.createHash("sha256").update(buffer).digest("hex");
}

function prune() {
    try {
        const files = fs.readdirSync(CACHE_DIR)
            .filter((name) => name.endsWith(".ogg"))
            .map((name) => {
                const full = path.join(CACHE_DIR, name);
                return { full, time: fs.statSync(full).mtimeMs };
            })
            .sort((a, b) => b.time - a.time);
        for (const file of files.slice(MAX_ENTRIES)) {
            try { fs.unlinkSync(file.full); } catch {}
        }
    } catch {}
}

function saveAudio(keys, audioBuffer) {
    if (!audioBuffer || !Buffer.isBuffer(audioBuffer) || !audioBuffer.length) return false;
    if (audioBuffer.length > MAX_AUDIO_BYTES) return false;
    const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
    if (!list.length) return false;
    try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        for (const key of list) {
            if (!/^[a-f0-9]{64}$/.test(key)) continue;
            fs.writeFileSync(path.join(CACHE_DIR, key + ".ogg"), audioBuffer);
        }
        prune();
        return true;
    } catch (err) {
        console.error("[AUDIOSTICKER CACHE SAVE]", err.message);
        return false;
    }
}

function loadAudio(keys) {
    const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
    for (const key of list) {
        if (!/^[a-f0-9]{64}$/.test(key)) continue;
        try {
            const buf = fs.readFileSync(path.join(CACHE_DIR, key + ".ogg"));
            if (buf.length) return buf;
        } catch {}
    }
    return null;
}

module.exports = { stickerKeys, bufferKey, saveAudio, loadAudio, hashKey };
