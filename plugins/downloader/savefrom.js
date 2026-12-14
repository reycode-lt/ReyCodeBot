const { savefrom } = require("../../lib/savefrom");

function extractFirstUrl(str = "") {
    const match = String(str || "").match(/https?:\/\/[^\s<>"']+/i);
    return match ? match[0] : "";
}

function pickBestMedia(data, preferAudio = false) {
    const list = Array.isArray(data?.url) ? data.url : [];
    const valid = list.filter((item) => item && typeof item.url === "string" && item.url.startsWith("http"));
    if (!valid.length) return null;

    if (preferAudio) {
        const audioItem = valid.find(
            (u) =>
                u.audio === true && !u.video ||
                /^(mp3|m4a|opus|webm|ogg)$/i.test(String(u.ext || u.type || "")) ||
                /audio/i.test(String(u.name || u.subname || ""))
        );
        if (audioItem) return audioItem;
    }

    const mp4WithAudio = valid.filter(
        (u) =>
            /mp4/i.test(String(u.ext || u.type || "mp4")) &&
            u.no_audio !== true &&
            u.audio !== false
    );

    const pool = mp4WithAudio.length ? mp4WithAudio : valid;
    pool.sort((a, b) => {
        const qa = parseInt(String(a.quality || a.subname || "0").replace(/\D/g, ""), 10) || 0;
        const qb = parseInt(String(b.quality || b.subname || "0").replace(/\D/g, ""), 10) || 0;
        return qb - qa;
    });

    return pool[0];
}

async function downloadBufferWithTimeout(url, timeoutMs = 60000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            method: "GET",
            signal: controller.signal,
            headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
                "Accept": "*/*",
                "Referer": "https://en.savefrom.net/"
            }
        });
        if (!res.ok) {
            throw new Error(`Gagal mengunduh media (HTTP ${res.status})`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (!buf.length) {
            throw new Error("File media kosong.");
        }
        return {
            buffer: buf,
            contentType: res.headers.get("content-type") || ""
        };
    } finally {
        clearTimeout(timer);
    }
}

module.exports = {
    name: "SaveFrom Downloader",
    command: ["savefrom", "sf", "sfdl"],
    category: "Downloader",

    async run(sock, m, { text, prefix, command }) {
        const rawInput = text || m.quoted?.text || m.quoted?.body || "";
        const targetUrl = extractFirstUrl(rawInput);
        const preferAudio = /\b(mp3|audio)\b/i.test(rawInput);

        if (!targetUrl) {
            return m.reply(
                `📥 *SAVEFROM DOWNLOADER*\n\n` +
                `Kirim atau reply link video/media dengan perintah:\n` +
                `• *${prefix + command} https://...*\n` +
                `• *${prefix + command} https://... mp3* (khusus audio)`
            );
        }

        await m.react("⏳");

        try {
            const result = await savefrom(targetUrl);

            if (result?.error) {
                throw new Error(result.error);
            }

            const selected = pickBestMedia(result, preferAudio);
            if (!selected?.url) {
                throw new Error("Media tidak ditemukan atau link tidak didukung oleh SaveFrom.");
            }

            const meta = result.meta || {};
            const title = String(meta.title || selected.name || "SaveFrom Media").trim();
            const source = meta.source || "-";
            const duration = meta.duration || "-";
            const quality = selected.quality || selected.subname || selected.ext || "-";
            const ext = String(selected.ext || (preferAudio ? "mp3" : "mp4")).toLowerCase();

            const { buffer, contentType } = await downloadBufferWithTimeout(selected.url, 60000);
            const sizeMb = buffer.length / (1024 * 1024);

            const caption =
                `📥 *SAVEFROM DOWNLOADER*\n\n` +
                `📌 *Judul*    : ${title}\n` +
                `🌐 *Sumber*   : ${source}\n` +
                `🎞️ *Kualitas* : ${quality} (${ext.toUpperCase()})\n` +
                `⏱️ *Durasi*   : ${duration}\n` +
                `📦 *Ukuran*   : ${sizeMb.toFixed(2)} MB`;

            const safeFileName = `${title.replace(/[\\/:*?"<>|]/g, "").slice(0, 60) || "media"}.${ext}`;
            const isAudio =
                preferAudio ||
                contentType.startsWith("audio/") ||
                /^(mp3|m4a|ogg|opus|wav)$/i.test(ext);

            if (isAudio) {
                await sock.sendMessage(
                    m.chat,
                    {
                        audio: buffer,
                        mimetype: contentType.startsWith("audio/") ? contentType : "audio/mpeg",
                        ptt: false,
                        fileName: safeFileName
                    },
                    { quoted: m.raw }
                );
                await m.reply(caption);
            } else if (sizeMb > 60) {
                await sock.sendMessage(
                    m.chat,
                    {
                        document: buffer,
                        mimetype: contentType || "video/mp4",
                        fileName: safeFileName,
                        caption
                    },
                    { quoted: m.raw }
                );
            } else {
                await sock.sendMessage(
                    m.chat,
                    {
                        video: buffer,
                        mimetype: contentType.startsWith("video/") ? contentType : "video/mp4",
                        caption
                    },
                    { quoted: m.raw }
                );
            }

            await m.react("✅");
        } catch (err) {
            console.error("[SAVEFROM ERROR]", err);
            await m.react("❌");
            const msg = err?.name === "AbortError"
                ? "Koneksi ke server download timeout. Silakan coba lagi."
                : (err.message || String(err));
            return m.reply(`❌ Gagal mengunduh via SaveFrom:\n${msg}`);
        }
    }
};


