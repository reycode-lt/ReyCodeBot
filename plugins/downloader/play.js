const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const { getJson, downloadResult } = require("../../lib/reycodeapi");

const sessions = new Map();
const active = new Set();
const cooldown = new Map();

function sessionKey(m) {
    return `${m.chat}|${m.sender || m.chat}`;
}

function isYoutubeUrl(text) {
    return /^(https?:\/\/)?(www\.|m\.|music\.)?(youtube\.com\/(watch|shorts|live)|youtu\.be\/)/i.test(String(text || "").trim());
}

function formatDuration(item) {
    if (item && item.durationText) return String(item.durationText);
    const totalSec = Number(item && item.duration);
    if (!totalSec || Number.isNaN(totalSec)) return "-";
    const min = Math.floor(totalSec / 60);
    const sec = Math.floor(totalSec % 60);
    return `${min}:${String(sec).padStart(2, "0")}`;
}

function formatViews(item) {
    if (item && item.viewsText) return String(item.viewsText);
    if (item && typeof item.views === "number") return item.views.toLocaleString("id-ID");
    return "-";
}

function errorMessage(err) {
    if (err && err.status === 401) return "API key ReyCode tidak valid atau belum dipasang di config bot.";
    if (err && err.status === 429) return "Kuota ReyCode API hari ini habis, coba lagi besok ya.";
    return (err && err.message) || String(err);
}

async function downloadThumb(url) {
    if (!url) return null;
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            const res = await fetch(url, { signal: controller.signal });
            if (!res.ok) return null;
            return Buffer.from(await res.arrayBuffer());
        } finally {
            clearTimeout(timer);
        }
    } catch {
        return null;
    }
}

async function sendSelect(sock, m, query, results) {
    const caption =
        `🎵 *YOUTUBE MUSIC PLAYER*\n\n` +
        `Hasil pencarian: *${query.slice(0, 120)}*\n\n` +
        `Pilih lagunya dulu ya, tap tombol di bawah.`;
    const rows = results.map((item, index) => ({
        title: `${index + 1}. ${String(item.title || "Tanpa judul").slice(0, 60)}`,
        description: `${item.channel || "YouTube"} • ${formatDuration(item)}`,
        id: `play pilih ${index + 1}`
    }));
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
                                        title: "🎵 Pilih Lagu",
                                        sections: [{ title: "Hasil YouTube", rows }]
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
        console.error("[PLAY SELECT ERROR]", err);
        const list = results.map((item, index) =>
            `${index + 1}. *${item.title || "Tanpa judul"}*\n${item.channel || "YouTube"} • ${formatDuration(item)}\nKetik: *play pilih ${index + 1}*`
        ).join("\n\n");
        await m.reply(caption + "\n\n" + list);
    }
}

async function playFromUrl(sock, m, item) {
    const sender = m.sender || m.chat;
    if (active.has(sender)) return m.reply("⏳ Sabar ya, lagu sebelumnya masih diproses.");
    active.add(sender);
    try {
        await m.react("⏳");
        const result = await getJson("/download/ytmusik", { url: item.url }, 180000);
        const title = result.title || item.title || "YouTube Music";
        const channel = result.channel || item.channel || "YouTube";
        const duration = formatDuration({ durationText: result.durationText || item.durationText, duration: result.duration || item.duration });
        const views = formatViews({ viewsText: result.viewsText || item.viewsText, views: result.views ?? item.views });
        const thumbUrl = result.thumbnail || item.thumbnail || "";
        const [audioBuffer, thumbBuffer] = await Promise.all([
            downloadResult(result),
            downloadThumb(thumbUrl)
        ]);
        if (!audioBuffer || !audioBuffer.length) throw new Error("File audio yang diunduh kosong.");
        const infoCaption =
            `🎵 *NOW PLAYING*\n\n` +
            `📌 *Judul*    : ${title}\n` +
            `👤 *Channel*  : ${channel}\n` +
            `⏱️ *Durasi*   : ${duration}\n` +
            `👁️ *Views*    : ${views}\n` +
            `🔗 *Link*     : ${item.url}`;
        if (thumbBuffer && thumbBuffer.length) {
            await sock.sendMessage(m.chat, { image: thumbBuffer, caption: infoCaption }, { quoted: m.raw });
        } else {
            await m.reply(infoCaption);
        }
        await sock.sendMessage(
            m.chat,
            {
                audio: audioBuffer,
                mimetype: "audio/mpeg",
                ptt: false,
                fileName: `${String(title).replace(/[\\/:*?"<>|]/g, "")}.mp3`
            },
            { quoted: m.raw }
        );
        await m.react("✅");
    } catch (err) {
        console.error("[PLAY ERROR]", err);
        await m.react("❌");
        return m.reply(`❌ Gagal memutar lagu:\n${errorMessage(err)}`);
    } finally {
        active.delete(sender);
    }
}

module.exports = {
    name: "Play Music",
    command: ["play", "song", "lagu", "ytplay"],
    category: "Downloader",
    description: "Putar lagu YouTube pakai ReyCode API, cari judul lalu pilih dari single select, atau langsung link YouTube",

    async run(sock, m, { text, prefix, command }) {
        const query = String(text || "").trim();
        const parts = query.split(/\s+/);
        if (String(parts[0] || "").toLowerCase() === "pilih") {
            const key = sessionKey(m);
            const session = sessions.get(key);
            if (!session || Date.now() > session.expires) {
                sessions.delete(key);
                return m.reply(`⚠️ Sesinya sudah habis, kirim ulang ya.\nContoh: *${prefix + command} meu amor*`);
            }
            const index = Number(parts[1]) - 1;
            const item = session.results[index];
            if (!item) return m.reply("⚠️ Pilihan lagunya nggak dikenal ya.");
            sessions.delete(key);
            return playFromUrl(sock, m, item);
        }
        if (!query) {
            return m.reply(
                `🎵 *YOUTUBE MUSIC PLAYER*\n\n` +
                `Contoh penggunaan:\n` +
                `• *${prefix + command} meu amor*\n` +
                `• *${prefix + command} https://www.youtube.com/watch?v=r_l7SFaeVZs*\n\n` +
                `Cari judul dulu, lalu pilih lagunya dari single select.`
            );
        }
        const sender = m.sender || m.chat;
        const last = cooldown.get(sender) || 0;
        if (Date.now() - last < 10000) {
            return m.reply("⏳ Tunggu sebentar, baru saja pakai play.");
        }
        cooldown.set(sender, Date.now());
        if (isYoutubeUrl(query)) {
            const url = /^https?:\/\//i.test(query) ? query : `https://${query}`;
            return playFromUrl(sock, m, { url });
        }
        await m.react("⏳");
        try {
            const result = await getJson("/search/ytsearch", { query, limit: 5 }, 30000);
            const results = Array.isArray(result && result.results) ? result.results.slice(0, 5) : [];
            if (!results.length) {
                await m.react("❌");
                return m.reply(`❌ Lagu tidak ditemukan untuk: *${query}*`);
            }
            sessions.set(sessionKey(m), { results, expires: Date.now() + 5 * 60 * 1000 });
            await sendSelect(sock, m, query, results);
            await m.react("✅");
        } catch (err) {
            console.error("[PLAY SEARCH ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal mencari lagu:\n${errorMessage(err)}`);
        }
    }
};
