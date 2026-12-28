const { postForm, getJson, downloadResult } = require("../../lib/reycodeapi");
const { guard, release, errorMessage } = require("../../lib/canvasapi");
const { isImageTarget, getImageBuffer } = require("../../lib/waimage");

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function imageOf(sock, target) {
    if (!isImageTarget(target)) return null;
    const buffer = await getImageBuffer(sock, target);
    if (!buffer || !buffer.length) throw new Error("Gagal mengunduh gambar dari WhatsApp.");
    if (buffer.length > 10 * 1024 * 1024) throw new Error("Gambar maksimal 10 MB ya.");
    return buffer;
}

module.exports = {
    name: "Meme Hamburger",
    command: ["memehamburger", "hamburger", "memeham"],
    category: "Maker",
    description: "Video meme hamburger pakai ReyCode API: reply/kirim foto pembeli, kasir opsional",

    async run(sock, m, { prefix, command }) {
        let pembeli = null;
        let kasir = null;
        try {
            const own = await imageOf(sock, m);
            const quoted = m.quoted ? await imageOf(sock, m.quoted) : null;
            if (own && quoted) {
                pembeli = own;
                kasir = quoted;
            } else {
                pembeli = own || quoted;
            }
        } catch (err) {
            return m.reply(`❌ ${err.message}`);
        }
        if (!pembeli) {
            return m.reply(
                `🍔 *MEME HAMBURGER*\n\n` +
                `Cara pakai:\n` +
                `• Kirim foto pembeli dengan caption *${prefix + command}*\n` +
                `• Atau reply foto pembeli + *${prefix + command}*\n` +
                `• Mau kasir custom? Reply foto kasir, lalu kirim foto pembeli dengan caption *${prefix + command}*\n\n` +
                `Tanpa foto kasir, kasirnya pakai bawaan. Hasilnya video meme hamburger 🍔`
            );
        }
        const sender = await guard(m, "Meme Hamburger");
        if (!sender) return;
        try {
            await m.react("⏳");
            await m.reply("⏳ Meme hamburger lagi dibuat, tunggu sebentar ya...");
            let result = await postForm("/canvas/meme-hamburger", {}, null, { pembeli, kasir });
            const statusUrl = result && (result.statusUrl || result.status_url);
            if (statusUrl && !(result.video || result.downloadUrl)) {
                const path = new URL(statusUrl, "https://restapi.reycode.loc.cc").pathname;
                const deadline = Date.now() + 180000;
                while (Date.now() < deadline) {
                    await sleep(5000);
                    const status = await getJson(path, {}, 30000);
                    const state = String(status.status || status.state || "").toLowerCase();
                    if (state === "error" || state === "failed") throw new Error(status.message || status.error || "Render meme hamburger gagal.");
                    if (status.video || status.downloadUrl || state === "done" || state === "success" || state === "completed") {
                        result = status;
                        break;
                    }
                }
                if (!(result.video || result.downloadUrl)) throw new Error("Render meme hamburger timeout, coba lagi sebentar lagi ya.");
            }
            const buffer = await downloadResult(result);
            if (!buffer || !buffer.length) throw new Error("Hasil video dari API kosong.");
            await sock.sendMessage(m.chat, { video: buffer, mimetype: "video/mp4", caption: "✅ *Meme Hamburger selesai!* 🍔" }, { quoted: m.raw });
            await m.react("✅");
        } catch (err) {
            console.error("[MEME HAMBURGER ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal Meme Hamburger:\n${errorMessage(err)}`);
        } finally {
            release(sender);
        }
    }
};
