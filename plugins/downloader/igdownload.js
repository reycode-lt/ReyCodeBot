const { getJson } = require("../../lib/reycodeapi");

function errorMessage(err) {
    if (err && err.status === 401) return "API key ReyCode tidak valid atau belum dipasang di config bot.";
    if (err && err.status === 429) return "Kuota ReyCode API hari ini habis, coba lagi besok ya.";
    return (err && err.message) || String(err);
}

const processedLinks = new Map();
const activeUsers = new Set();
const COOLDOWN_MS = 15000;

function extractInstagramUrl(str = "") {
    const match = String(str || "").match(
        /(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/(?:p|reel|reels|tv)\/[A-Za-z0-9_-]+\/?(?:\?[^\s<>"']*)?/i
    );
    if (!match) return "";
    const clean = match[0].replace(/[),.;!?]+$/, "");
    return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
}

function formatNumber(value) {
    const number = Number(value || 0);
    if (!number) return "";
    return number.toLocaleString("id-ID");
}

function buildCaption(result) {
    const username = String(result.username || "").trim();
    const author = String(result.author || "").trim();
    const caption = String(result.caption || "").replace(/\s+/g, " ").trim();
    const stats = result.stats || {};
    const lines = ["*`Instagram Downloader`*", ""];
    if (username) lines.push(`✿ Username : @${username.replace(/^@/, "")}`);
    if (author && author !== username) lines.push(`✿ Nama : ${author}`);
    const statParts = [];
    if (stats.likes) statParts.push(`❤️ ${formatNumber(stats.likes)}`);
    if (stats.comments) statParts.push(`💬 ${formatNumber(stats.comments)}`);
    if (stats.views) statParts.push(`👁️ ${formatNumber(stats.views)}`);
    if (statParts.length) lines.push(`✿ Stats : ${statParts.join(" • ")}`);
    if (caption) lines.push("", caption.length > 700 ? caption.slice(0, 697) + "..." : caption);
    return lines.join("\n");
}

function collectMedia(result) {
    const media = Array.isArray(result.media) ? result.media.filter((item) => item && item.url) : [];
    if (media.length) return media.slice(0, 20);
    const fallback = [];
    if (result.video) fallback.push({ type: "video", url: result.video });
    if (Array.isArray(result.images)) {
        for (const url of result.images) if (url) fallback.push({ type: "image", url });
    }
    if (!fallback.length && result.url) fallback.push({ type: result.type === "video" ? "video" : "image", url: result.url });
    return fallback.slice(0, 20);
}

async function processInstagram(sock, m, rawInput, { silentNotFound = false } = {}) {
    const input = String(rawInput || "").trim();
    const igUrl = extractInstagramUrl(input);
    if (!igUrl) {
        if (silentNotFound) return false;
        return m.reply(
            `Contoh penggunaan:\n\n` +
            `${(m.prefix || ".") + (m.command || "ig")} https://www.instagram.com/reel/xxxx\n\n` +
            `Link Instagram juga bisa langsung dikirim tanpa command, bot otomatis download.`
        );
    }
    const activeKey = `${m.chat}|${m.sender || m.chat}`;
    if (activeUsers.has(activeKey)) {
        if (!silentNotFound) await m.reply("⏳ Sabar ya, Instagram Downloader sebelumnya masih diproses.");
        return false;
    }
    activeUsers.add(activeKey);
    await m.react("⏳").catch(() => {});
    try {
        const result = await getJson("/download/instagram", { url: igUrl }, 120000);
        if (!result) throw new Error("Gagal mengambil data Instagram.");
        const media = collectMedia(result);
        if (!media.length) throw new Error("Media Instagram tidak ditemukan / akun privat.");
        const caption = buildCaption(result);
        let sent = 0;
        let lastError = null;
        for (let i = 0; i < media.length; i++) {
            const item = media[i];
            const isVideo = item.type === "video" || /\.mp4(?:\?|$)/i.test(item.url);
            try {
                await sock.sendMessage(
                    m.chat,
                    isVideo
                        ? { video: { url: item.url }, caption: sent === 0 ? caption : undefined, mimetype: "video/mp4" }
                        : { image: { url: item.url }, caption: sent === 0 ? caption : undefined },
                    { quoted: m.raw }
                );
                sent++;
            } catch (err) {
                lastError = err;
                console.error("[INSTAGRAM SEND MEDIA ERROR]", err);
            }
        }
        if (!sent) throw lastError || new Error("Gagal mengirim media Instagram.");
        await m.react("✅").catch(() => {});
        return true;
    } catch (e) {
        console.error("[INSTAGRAM DOWNLOADER ERROR]", e);
        await m.react("❌").catch(() => {});
        if (silentNotFound) return false;
        return m.reply(`Gagal memproses Instagram:\n${errorMessage(e)}`);
    } finally {
        activeUsers.delete(activeKey);
    }
}

module.exports = {
    name: "Instagram Downloader",
    command: ["ig", "igdownload", "igdl", "instagram"],
    category: "Downloader",
    description: "Download reel/foto/carousel Instagram pakai ReyCode API: ig link, atau kirim link Instagram langsung tanpa command",

    async before(sock, m) {
        try {
            if (m.fromMe || !m.body) return false;
            const trimmed = m.body.trim();
            if (!trimmed) return false;
            const activePrefix = global.prefix || ".";
            if (activePrefix !== "none" && activePrefix !== "multi" && trimmed.startsWith(activePrefix)) {
                return false;
            }
            if (/^(\.ig|\/ig|!ig|\.igdownload|\/igdownload|!igdownload|\.igdl|\/igdl|!igdl|\.instagram|\/instagram|!instagram)\b/i.test(trimmed)) {
                return false;
            }
            const igUrl = extractInstagramUrl(trimmed);
            if (!igUrl) return false;
            const now = Date.now();
            for (const [key, exp] of processedLinks.entries()) {
                if (exp <= now) processedLinks.delete(key);
            }
            const dedupKey = `${m.chat}:${igUrl}`;
            if (processedLinks.has(dedupKey)) return false;
            processedLinks.set(dedupKey, now + COOLDOWN_MS);
            await processInstagram(sock, m, igUrl, { silentNotFound: true });
            return false;
        } catch (err) {
            console.error("[INSTAGRAM AUTO BEFORE ERROR]", err);
            return false;
        }
    },

    async run(sock, m, { text }) {
        const input = (text || m.quoted?.text || "").trim();
        return processInstagram(sock, m, input, { silentNotFound: false });
    }
};
