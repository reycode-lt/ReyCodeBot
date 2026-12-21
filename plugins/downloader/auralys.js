const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const { getJson } = require("../../lib/reycodeapi");

function errorMessage(err) {
    if (err && err.status === 401) return "API key ReyCode tidak valid atau belum dipasang di config bot.";
    if (err && err.status === 429) return "Kuota ReyCode API hari ini habis, coba lagi besok ya.";
    return (err && err.message) || String(err);
}

function clean(value, fallback) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return text || fallback || "-";
}

function formatSeconds(value) {
    const total = Number(value);
    if (!total || Number.isNaN(total)) return "-";
    return `${Math.floor(total / 60)}:${String(Math.floor(total % 60)).padStart(2, "0")}`;
}

async function sendThumb(sock, m, url, caption) {
    if (url) {
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 15000);
            try {
                const res = await fetch(url, { signal: controller.signal });
                if (res.ok) {
                    const buffer = Buffer.from(await res.arrayBuffer());
                    if (buffer.length) {
                        await sock.sendMessage(m.chat, { image: buffer, caption }, { quoted: m.raw });
                        return;
                    }
                }
            } finally {
                clearTimeout(timer);
            }
        } catch {}
    }
    await m.reply(caption);
}

function pickAudio(result) {
    const list = [];
    if (result && result.audio && result.audio.url) list.push(result.audio);
    if (result && Array.isArray(result.formats)) {
        for (const item of result.formats) {
            if (item && item.url && !list.some((x) => x.url === item.url)) list.push(item);
        }
    }
    const rank = (item) => {
        const mime = String(item.mimeType || item.mimetype || "").toLowerCase();
        if (mime.startsWith("audio/mp4")) return 0;
        if (mime.startsWith("audio/mpeg")) return 1;
        if (mime.startsWith("audio/ogg")) return 2;
        if (mime.startsWith("audio/")) return 3;
        return 4;
    };
    return list.sort((a, b) => rank(a) - rank(b))[0] || null;
}

function audioMime(item) {
    const mime = String((item && (item.mimeType || item.mimetype)) || "").split(";")[0].trim().toLowerCase();
    return mime.startsWith("audio/") ? mime : "audio/mpeg";
}

function audioFileName(result, mime) {
    const ext = mime === "audio/mp4" ? "m4a" : mime === "audio/ogg" ? "ogg" : mime === "audio/webm" ? "webm" : "mp3";
    const base = clean(result.title, "auralys").replace(/[\\/:*?"<>|]/g, "").slice(0, 80) || "auralys";
    return `${base}.${ext}`;
}

async function sendSelect(sock, m, query, prefix) {
    const caption =
        `🎵 *AURALYS*\n\n` +
        `Judul: *${query.slice(0, 120)}*\n\n` +
        `Pilih mau lihat apa dulu ya, tap tombol di bawah.`;
    const rows = [
        { title: "🔎 Search", description: "Hasil YouTube Music + Kugou", id: `${prefix}auralys_select search ${query}` },
        { title: "ℹ️ Detail", description: "Metadata + langsung kirim audio bila ada", id: `${prefix}auralys_select detail ${query}` },
        { title: "📝 Lirik", description: "Lirik lagu", id: `${prefix}auralys_select lyric ${query}` }
    ];
    try {
        const interactiveMsg = generateWAMessageFromContent(
            m.chat,
            {
                viewOnceMessage: {
                    message: {
                        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                        interactiveMessage: proto.Message.InteractiveMessage.create({
                            header: { hasMediaAttachment: false },
                            body: { text: caption },
                            footer: { text: `Powered by ${global.ownerName || "ReyCodeDGTL"}` },
                            nativeFlowMessage: {
                                buttons: [{
                                    name: "single_select",
                                    buttonParamsJson: JSON.stringify({
                                        title: "🎵 Pilih Mode",
                                        sections: [{ title: "Auralys", rows }]
                                    })
                                }]
                            },
                            contextInfo: { mentionedJid: [m.sender] }
                        })
                    }
                }
            },
            { quoted: m.raw }
        );
        await sock.relayMessage(m.chat, interactiveMsg.message, { messageId: interactiveMsg.key.id });
    } catch (err) {
        console.error("[AURALYS SELECT ERROR]", err);
        await m.reply(
            caption + "\n\n" +
            `• Search: *${prefix}auralys_select search ${query}*\n` +
            `• Detail: *${prefix}auralys_select detail ${query}*\n` +
            `• Lirik: *${prefix}auralys_select lyric ${query}*`
        );
    }
}

function formatItems(items, limit) {
    return (Array.isArray(items) ? items : []).slice(0, limit).map((item, index) =>
        `${index + 1}. *${clean(item.title, "Tanpa judul")}*\n` +
        `   ${clean(item.artist, "Unknown")} • ${clean(item.duration)}\n` +
        `   ${clean(item.url)}`
    ).join("\n\n");
}

async function runMode(sock, m, mode, query) {
    await m.react("⏳");
    try {
        const result = await getJson("/search/auralys", { mode, query }, 60000);
        if (mode === "search") {
            const youtube = Array.isArray(result.youtube) ? result.youtube : [];
            const kugou = Array.isArray(result.kugou) ? result.kugou : [];
            if (!youtube.length && !kugou.length) {
                await m.react("❌");
                return m.reply(`❌ Lagu tidak ditemukan untuk: *${query}*`);
            }
            let caption = `🎵 *AURALYS SEARCH*\n\nJudul: *${query}*\nTotal: *${result.total || youtube.length + kugou.length} hasil*`;
            if (youtube.length) caption += `\n\n▶️ *YouTube Music*\n\n${formatItems(youtube, 5)}`;
            if (kugou.length) caption += `\n\n🎧 *Kugou*\n\n${formatItems(kugou, 5)}`;
            const thumb = (youtube.find((item) => item.thumbnail) || kugou.find((item) => item.thumbnail) || {}).thumbnail;
            await sendThumb(sock, m, thumb, caption.slice(0, 3500));
        } else if (mode === "detail") {
            const audio = pickAudio(result);
            let caption =
                `🎵 *AURALYS DETAIL*\n\n` +
                `📌 *Judul*   : ${clean(result.title)}\n` +
                `👤 *Artis*   : ${clean(result.artist)}\n` +
                `⏱️ *Durasi*  : ${formatSeconds(result.durationSeconds)}\n` +
                `🔗 *Link*    : ${clean(result.url)}`;
            if (result.note) caption += `\n\n_${result.note}_`;
            let sentAudio = false;
            if (audio && audio.url) {
                const mimetype = audioMime(audio);
                try {
                    await sock.sendMessage(m.chat, {
                        audio: { url: audio.url },
                        mimetype,
                        fileName: audioFileName(result, mimetype),
                        caption: caption.slice(0, 1000)
                    }, { quoted: m.raw });
                    sentAudio = true;
                } catch (err) {
                    console.error("[AURALYS AUDIO ERROR]", err);
                }
            }
            if (!sentAudio) {
                await sendThumb(sock, m, result.thumbnail, caption.slice(0, 3500));
            }
        } else {
            const lyrics = String(result.plainLyrics || result.syncedLyrics || "").trim();
            if (!lyrics) {
                await m.react("❌");
                return m.reply(`❌ Lirik tidak ditemukan untuk: *${query}*`);
            }
            const head =
                `📝 *AURALYS LIRIK*\n\n` +
                `📌 *Judul* : ${clean(result.title, query)}\n` +
                `👤 *Artis* : ${clean(result.artist)}\n` +
                (result.album ? `💿 *Album* : ${clean(result.album)}\n` : "") +
                `\n`;
            const max = 3500;
            const body = head + lyrics;
            await m.reply(body.length > max ? body.slice(0, max) + "\n\n_...lirik dipotong, kepanjangan buat satu pesan._" : body);
        }
        await m.react("✅");
    } catch (err) {
        console.error("[AURALYS ERROR]", err);
        await m.react("❌");
        return m.reply(`❌ Gagal Auralys ${mode}:\n${errorMessage(err)}`);
    }
}

module.exports = {
    name: "Auralys",
    command: ["auralys", "auralys_select"],
    category: "Downloader",
    description: "Cari lagu Auralys, pilih Search, Detail, atau Lirik dari single select",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        if (command === "auralys_select") {
            const parts = raw.split(/\s+/);
            const mode = String(parts.shift() || "").toLowerCase();
            const query = parts.join(" ").trim();
            if (!["search", "detail", "lyric"].includes(mode) || !query) {
                return m.reply(`⚠️ Pilihan Auralys nggak dikenal ya.\nContoh: *${prefix}auralys meu amor*`);
            }
            return runMode(sock, m, mode, query);
        }
        if (!raw) {
            return m.reply(
                `🎵 *AURALYS*\n\n` +
                `Contoh penggunaan:\n` +
                `• *${prefix + command} meu amor*\n\n` +
                `Nanti pilih Search, Detail, atau Lirik dari single select.`
            );
        }
        return sendSelect(sock, m, raw, prefix);
    }
};
