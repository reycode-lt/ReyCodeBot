const API_BASE = "https://apiii-xrina.my.id/download/play";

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
    name: "Play Music",
    command: ["play", "song", "lagu", "ytplay"],
    category: "Downloader",

    async run(sock, m, { text, prefix, command }) {
        const query = String(text || "").trim();
        if (!query) {
            return m.reply(
                `🎵 *YOUTUBE MUSIC PLAYER*\n\n` +
                `Contoh penggunaan:\n` +
                `• *${prefix + command} clbk*\n` +
                `• *${prefix + command} https://www.youtube.com/watch?v=rjxWmyl1NSY*`
            );
        }

        await m.react("⏳");

        try {
            const searchUrl = new URL(API_BASE);
            searchUrl.searchParams.set("q", query);
            searchUrl.searchParams.set("format", "json");

            const res = await fetchWithTimeout(searchUrl.toString(), { method: "GET" }, 30000);
            if (!res.ok) {
                throw new Error(`API Play mengembalikan status HTTP ${res.status}`);
            }

            const json = await res.json();
            if (!json?.status || !json?.data) {
                throw new Error(json?.message || "Lagu tidak ditemukan.");
            }

            const data = json.data;
            const title = data.title || query;
            const ytUrl = data.url || query;
            const authorName = data.author?.nickname || "YouTube";
            const duration = data.duration || "-";
            const uploaded = data.uploaded || "-";
            const views = typeof data.views === "number"
                ? data.views.toLocaleString("id-ID")
                : (data.views || "-");
            const thumbUrl = data.thumbnail || data.cover || "";
            const audioDownloadUrl =
                data.music ||
                (Array.isArray(data.media) ? data.media[0] : "") ||
                `${API_BASE}?q=${encodeURIComponent(ytUrl)}&format=mp3`;

            if (!audioDownloadUrl) {
                throw new Error("Link unduhan audio tidak tersedia dari API.");
            }

            const [audioBuffer, thumbBuffer] = await Promise.all([
                downloadBuffer(audioDownloadUrl, 60000),
                thumbUrl ? downloadBuffer(thumbUrl, 15000).catch(() => null) : Promise.resolve(null)
            ]);

            const infoCaption =
                `🎵 *NOW PLAYING*\n\n` +
                `📌 *Judul*    : ${title}\n` +
                `👤 *Channel*  : ${authorName}\n` +
                `⏱️ *Durasi*   : ${duration}\n` +
                `👁️ *Views*    : ${views}\n` +
                `📅 *Upload*   : ${uploaded}\n` +
                `🔗 *Link*     : ${ytUrl}`;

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
                    fileName: `${title.replace(/[\\/:*?"<>|]/g, "")}.mp3`
                },
                { quoted: m.raw }
            );

            await m.react("✅");
        } catch (err) {
            console.error("[PLAY ERROR]", err);
            await m.react("❌");
            const msg = err.name === "AbortError"
                ? "Koneksi ke server download timeout. Silakan coba lagi."
                : (err.message || String(err));
            return m.reply(`❌ Gagal memutar lagu:\n${msg}`);
        }
    }
};


