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

async function downloadBuffer(url, timeoutMs = 60000) {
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

            const res = await fetchWithTimeout(searchUrl.toString(), { method: "GET" }, 30000);
            if (!res.ok) {
                throw new Error(`API Play2 mengembalikan status HTTP ${res.status}`);
            }

            const json = await res.json();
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
                downloadBuffer(downloadUrl, 60000),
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
            await m.react("❌");
            const msg = err.name === "AbortError"
                ? "Koneksi ke server download timeout. Silakan coba lagi."
                : (err.message || String(err));
            return m.reply(`❌ Gagal memutar lagu Spotify:\n${msg}`);
        }
    }
};


