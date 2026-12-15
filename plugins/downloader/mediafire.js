const axios = require("axios");
const mediafire = require("../../lib/mediafire");

const cooldown = new Map();
const MAX_BYTES = 100 * 1024 * 1024;

function extractFirstUrl(str = "") {
    const match = String(str || "").match(/https?:\/\/[^\s<>"']+/i);
    return match ? match[0] : "";
}

function parseSize(size = "") {
    const match = String(size).trim().match(/([\d.,]+)\s*(B|KB|MB|GB|TB)/i);
    if (!match) return 0;
    const value = parseFloat(match[1].replace(",", "."));
    const unit = match[2].toUpperCase();
    const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
    return Math.round(value * (mult[unit] || 1));
}

function fileNameFrom(url, title) {
    try {
        const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
        if (name && name.includes(".")) return name;
    } catch {}
    return String(title || "mediafire-file").replace(/[\\/:*?"<>|]/g, "").trim().slice(0, 80) || "mediafire-file";
}

module.exports = {
    name: "MediaFire Downloader",
    command: ["mediafire", "mf", "mfdl"],
    category: "Downloader",
    async run(sock, m, { text, prefix, command }) {
        const rawInput = text || m.quoted?.text || m.quoted?.body || "";
        const targetUrl = extractFirstUrl(rawInput);
        if (!targetUrl || !/mediafire\.com/i.test(targetUrl)) {
            return m.reply(
                `📥 *MEDIAFIRE DOWNLOADER*\n\n` +
                `Kirim atau reply link MediaFire dengan perintah:\n` +
                `• *${prefix + command} https://www.mediafire.com/file/...*`
            );
        }
        const sender = m.sender || m.chat;
        const last = cooldown.get(sender) || 0;
        if (Date.now() - last < 10000) {
            return m.reply("⏳ Tunggu sebentar, baru saja download MediaFire.");
        }
        cooldown.set(sender, Date.now());
        await m.react("⏳");
        try {
            const result = await mediafire(targetUrl);
            const title = String(result.meta?.title || "MediaFire File").trim();
            const size = result.download?.size || "-";
            const sizeBytes = parseSize(size);
            const link = result.download?.link_download || "";
            const mimetype = result.download?.mimetype || "application/octet-stream";
            const fileName = fileNameFrom(link, title);
            const caption =
                `📥 *MEDIAFIRE DOWNLOADER*\n\n` +
                `📌 *Nama* : ${fileName}\n` +
                `📦 *Ukuran* : ${size}`;
            if (!sizeBytes || sizeBytes >= MAX_BYTES) {
                await m.react("✅");
                return m.reply(
                    `${caption}\n\n` +
                    `File terlalu besar buat dikirim lewat bot (maks 100MB), download langsung di sini:\n${link}`
                );
            }
            const res = await axios.get(link, {
                responseType: "arraybuffer",
                timeout: 180000,
                maxContentLength: MAX_BYTES,
                maxBodyLength: MAX_BYTES,
                headers: { "User-Agent": "Mozilla/5.0" }
            });
            const buffer = Buffer.from(res.data);
            if (!buffer.length) throw new Error("File yang diunduh kosong.");
            if (buffer.length >= MAX_BYTES) {
                await m.react("✅");
                return m.reply(
                    `${caption}\n\n` +
                    `File terlalu besar buat dikirim lewat bot (maks 100MB), download langsung di sini:\n${link}`
                );
            }
            await sock.sendMessage(
                m.chat,
                { document: buffer, mimetype, fileName, caption },
                { quoted: m.raw }
            );
            await m.react("✅");
        } catch (err) {
            console.error("[MEDIAFIRE ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal download MediaFire:\n${err.message || String(err)}`);
        }
    }
};
