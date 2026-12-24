const { getJson, downloadResult } = require("../../lib/reycodeapi");

const API_BASE = "https://apiii-xrina.my.id/download/play-spotify";

function formatDuration(dur) {
    if (typeof dur === "string" && dur.includes(":")) return dur;
    const totalSec = Number(dur);
    if (!totalSec || Number.isNaN(totalSec)) return "-";
    const min = Math.floor(totalSec / 60);
    const sec = Math.floor(totalSec % 60);
    return `${min}:${String(sec).padStart(2, "0")}`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            ...options,
            signal: controller.signal,
            headers: {
                "User-Agent": "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
                "Accept": "*/*",
                ...(options.headers || {})
            }
        });
    } finally {
        clearTimeout(timer);
    }
}

async function fetchJsonRetry(url, timeoutMs) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await fetchWithTimeout(url, { method: "GET" }, timeoutMs);
            if (!res.ok) throw new Error(`API Play2 mengembalikan status HTTP ${res.status}`);
            return await res.json();
        } catch (err) {
            lastError = err;
            console.error(`[PLAY2 RETRY] attempt ${attempt + 1}/2 ${err.message || err}`);
            if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 2000));
        }
    }
    throw lastError;
}

async function fallbackPlay(sock, m, query) {
    const search = await getJson("/search/ytsearch", { query, limit: 1 }, 30000);
    const item = Array.isArray(search && search.results) ? search.results[0] : null;
    if (!item || !item.url) throw new Error("Lagu tidak ditemukan.");
    const result = await getJson("/download/ytmusik", { url: item.url }, 180000);
    const audioBuffer = await downloadResult(result);
    if (!audioBuffer || !audioBuffer.length) throw new Error("File audio yang diunduh kosong.");
    const title = result.title || item.title || query;
    const channel = result.channel || item.channel || "YouTube";
    await m.reply(`🎧 *NOW PLAYING*\n\n📌 *Judul*    : ${title}\n🎤 *Channel*  : ${channel}\n🔗 *Link*     : ${item.url}`);
    await sock.sendMessage(m.chat, {
        audio: audioBuffer,
        mimetype: "audio/mpeg",
        ptt: false,
        fileName: `${String(title).replace(/[\\/:*?"<>|]/g, "")}.mp3`
    }, { quoted: m.raw });
}

async function downloadBuffer(url, timeoutMs = 120000) {
    const res = await fetchWithTimeout(url, { method: "GET" }, timeoutMs);
    if (!res.ok) {
        throw new Error(`Gagal mengunduh file (HTTP ${res.status})`);
    }
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (!buf.length) {
        throw new Error("File yang diunduh kosong.");
    }
    return buf;
}

module.exports = {
    name: "Play Spotify",
    command: ["play2", "spotify", "spplay"],
    category: "Downloader",

    async run(sock, m, { text, prefix, command }) {
        const query = String(text || "").trim();
        if (!query) {
            return m.reply(
                `🎧 *SPOTIFY MUSIC PLAYER*\n\n` +
                `Contoh penggunaan:\n` +
                `• *${prefix + command} clbk*\n` +
                `• *${prefix + command} Maman Fvndy CLBK*`
            );
        }

        await m.react("⏳");

        try {
            const searchUrl = new URL(API_BASE);
            searchUrl.searchParams.set("query", query);

            const json = await fetchJsonRetry(searchUrl.toString(), 90000);
            const searchInfo = json?.data?.search || {};
            const resultInfo = json?.data?.result || {};

            if (!json?.status || !resultInfo?.download) {
                throw new Error(json?.message || "Lagu tidak ditemukan di Spotify.");
            }

            const title = resultInfo.title || searchInfo.title || query;
            const artist = resultInfo.artist || searchInfo.artist || "Unknown Artist";
            const album = resultInfo.album || searchInfo.album || "-";
            const duration = searchInfo.duration || formatDuration(resultInfo.duration);
            const releaseDate = resultInfo.date || searchInfo.date || "-";
            const spotifyUrl = resultInfo.spotify || searchInfo.spotifyUrl || "https://open.spotify.com";
            const coverUrl = resultInfo.cover || searchInfo.cover || "";
            const downloadUrl = resultInfo.download;

            const [audioBuffer, thumbBuffer] = await Promise.all([
                downloadBuffer(downloadUrl, 120000),
                coverUrl ? downloadBuffer(coverUrl, 15000).catch(() => null) : Promise.resolve(null)
            ]);

            const infoCaption =
                `🎧 *SPOTIFY NOW PLAYING*\n\n` +
                `📌 *Judul*    : ${title}\n` +
                `🎤 *Artis*    : ${artist}\n` +
                `💿 *Album*    : ${album}\n` +
                `⏱️ *Durasi*   : ${duration}\n` +
                `📅 *Rilis*    : ${releaseDate}\n` +
                `🔗 *Spotify*  : ${spotifyUrl}`;

            if (thumbBuffer) {
                await sock.sendMessage(
                    m.chat,
                    {
                        image: thumbBuffer,
                        caption: infoCaption
                    },
                    { quoted: m.raw }
                );
            } else {
                await m.reply(infoCaption);
            }

            await sock.sendMessage(
                m.chat,
                {
                    audio: audioBuffer,
                    mimetype: "audio/mpeg",
                    ptt: false,
                    fileName: `${title.replace(/[\\/:*?"<>|]/g, "")} - ${artist.replace(/[\\/:*?"<>|]/g, "")}.mp3`
                },
                { quoted: m.raw }
            );

            await m.react("✅");
        } catch (err) {
            console.error("[PLAY2 ERROR]", err);
            try {
                await fallbackPlay(sock, m, query);
                await m.react("✅");
                return;
            } catch (fallbackErr) {
                console.error("[PLAY2 FALLBACK ERROR]", fallbackErr);
            }
            await m.react("❌");
            const msg = err.name === "AbortError"
                ? "Koneksi ke server download timeout. Silakan coba lagi."
                : (err.message || String(err));
            return m.reply(`❌ Gagal memutar lagu Spotify:\n${msg}`);
        }
    }
};


