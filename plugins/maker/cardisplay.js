const { generateCarDisplay } = require("../../lib/cardisplay");

const MAX_TEXT = 200;
const COOLDOWN_MS = 5000;
const cooldownUntil = new Map();
const active = new Set();

module.exports = {
    name: "Car Display",
    command: ["cardisplay", "cardisp"],
    category: "Maker",
    description: "Teks di layar display mobil",

    async run(sock, m, { text, prefix, command }) {
        const input = String(text || "").trim();
        if (!input) {
            return m.reply(`🚗 *Car Display*\n\nKetik teksnya ya.\nContoh: *${prefix}${command} One life\\nLive it\\nRight now.*\n\nPakai \\n atau | buat ganti baris.`);
        }
        if (input.length > MAX_TEXT) {
            return m.reply(`⚠️ Teksnya kepanjangan, maks ${MAX_TEXT} karakter ya.`);
        }
        const key = m.sender || m.chat;
        if (active.has(key)) {
            return m.reply("⏳ Masih proses yang sebelumnya, tunggu sebentar ya.");
        }
        const now = Date.now();
        if ((cooldownUntil.get(key) || 0) > now) {
            return m.reply("⏳ Tunggu sebentar ya, jangan spam.");
        }
        cooldownUntil.set(key, now + COOLDOWN_MS);
        active.add(key);
        try {
            const displayText = input.replace(/\s*\|\s*/g, "\n");
            const buffer = await generateCarDisplay(displayText);
            await sock.sendMessage(m.chat, {
                image: buffer,
                caption: "🚗 Car Display"
            }, { quoted: m });
        } catch (err) {
            console.error("[CARDISPLAY ERROR]", err);
            await m.reply("❌ Gagal bikin car display: " + String(err?.message || "Error internal").slice(0, 200));
        } finally {
            active.delete(key);
        }
    }
};
