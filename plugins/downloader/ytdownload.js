const { getJson, downloadResult } = require("../../lib/reycodeapi");
const { sessionKey, errorMessage, guard, release, sendSelect } = require("../../lib/canvasapi");

const sessions = new Map();
const QUALITIES = [360, 480, 720];

function isYoutubeUrl(text) {
    return /^(https?:\/\/)?(www\.|m\.|music\.)?(youtube\.com\/(watch|shorts|live)|youtu\.be\/)/i.test(String(text || "").trim());
}

async function generate(sock, m, url, quality) {
    const sender = await guard(m, "YouTube Download");
    if (!sender) return;
    try {
        await m.react("⏳");
        await sock.sendMessage(m.chat, { text: `⏳ Lagi download video ${quality}p, tunggu sebentar ya...` }, { quoted: m.raw });
        const result = await getJson("/download/ytdownload", { url, quality }, 300000);
        const buffer = await downloadResult(result);
        if (!buffer || !buffer.length) throw new Error("File video yang diunduh kosong.");
        const title = result.title || "YouTube Video";
        const sizeMb = (buffer.length / 1024 / 1024).toFixed(1);
        if (buffer.length > 60 * 1024 * 1024) {
            await m.reply(`✅ *${title}*\n🎬 Kualitas: ${result.quality || quality}p • Ukuran: ${sizeMb} MB\nFile-nya kegedean buat WhatsApp, download di sini:\n${result.downloadUrl || result.video || ""}`);
        } else {
            await sock.sendMessage(m.chat, {
                video: buffer,
                mimetype: "video/mp4",
                caption: `✅ *${title}*\n🎬 Kualitas: ${result.quality || quality}p • Ukuran: ${sizeMb} MB`
            }, { quoted: m.raw });
        }
        await m.react("✅");
    } catch (err) {
        console.error("[YTDOWNLOAD ERROR]", err);
        await m.react("❌");
        return m.reply(`❌ Gagal download video:\n${errorMessage(err)}`);
    } finally {
        release(sender);
    }
}

module.exports = {
    name: "YouTube Download",
    command: ["ytdownload", "ytvideo", "ytmp4"],
    category: "Downloader",
    description: "Download video YouTube pakai ReyCode API: ytdownload link, pilih kualitas 360/480/720 single select",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw.split(/\s+/);
        const first = String(parts[0] || "").toLowerCase();
        if (first === "pilih") {
            const quality = Number(parts[1]);
            if (!QUALITIES.includes(quality)) return m.reply("⚠️ Kualitasnya 360, 480, atau 720 ya.");
            const key = sessionKey(m);
            const session = sessions.get(key);
            if (!session || Date.now() > session.expires) {
                sessions.delete(key);
                return m.reply(`⚠️ Sesinya sudah habis, kirim ulang ya.\nContoh: *${prefix + command} https://youtu.be/r_l7SFaeVZs*`);
            }
            sessions.delete(key);
            return generate(sock, m, session.url, quality);
        }
        const directQuality = QUALITIES.find((quality) => first === String(quality));
        const url = directQuality ? parts.slice(1).join(" ").trim() : raw;
        if (!url || !isYoutubeUrl(url)) {
            return m.reply(
                `🎬 *YOUTUBE DOWNLOAD*\n\n` +
                `Cara pakai:\n` +
                `• *${prefix + command} https://youtu.be/r_l7SFaeVZs*\n` +
                `Habis itu pilih kualitas 360/480/720 dari single select.`
            );
        }
        const fullUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
        if (directQuality) return generate(sock, m, fullUrl, directQuality);
        sessions.set(sessionKey(m), { url: fullUrl, expires: Date.now() + 5 * 60 * 1000 });
        return sendSelect(sock, m, {
            caption: `🎬 *YOUTUBE DOWNLOAD*\n\nPilih kualitas videonya dulu ya, tap tombol di bawah.`,
            title: "🎬 Pilih Kualitas",
            section: "Kualitas Video",
            rows: QUALITIES.map((quality) => ({
                title: `🎬 ${quality}p`,
                description: quality === 360 ? "Paling ringan" : quality === 480 ? "Seimbang" : "Paling jernih",
                id: `ytdownload pilih ${quality}`
            })),
            fallback: QUALITIES.map((quality) => `ytdownload pilih ${quality}`)
        });
    }
};
