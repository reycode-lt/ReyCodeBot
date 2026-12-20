const { photoBuffer, sendCanvasImage } = require("../../lib/canvasapi");

module.exports = {
    name: "TT Quote Chat",
    command: ["ttqc"],
    category: "Maker",
    description: "Quote chat TikTok pakai ReyCode API: reply foto avatar + ttqc username|teks",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw.split("|").map((part) => part.trim());
        const username = parts[0] || "";
        const chatText = parts.slice(1).join("|").trim();
        if (!username || !chatText) {
            return m.reply(
                `💬 *TT QUOTE CHAT*\n\n` +
                `Cara pakai:\n` +
                `• Reply/kirim foto avatar dengan caption *${prefix + command} Ditzzx|Just friend kok cemburu 😂*`
            );
        }
        let file = null;
        try {
            file = await photoBuffer(sock, m);
        } catch (err) {
            return m.reply(`❌ ${err.message}`);
        }
        if (!file) return m.reply(`⚠️ Reply foto avatar dulu ya, lalu ketik *${prefix + command} ${username}|${chatText}*`);
        return sendCanvasImage(sock, m, {
            label: "TT Quote Chat",
            path: "/canvas/ttqc",
            fields: { username, text: chatText },
            file,
            caption: "✅ *TT Quote Chat selesai!*"
        });
    }
};
