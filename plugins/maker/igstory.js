const { photoBuffer, sendCanvasImage } = require("../../lib/canvasapi");

module.exports = {
    name: "IG Story",
    command: ["igstory"],
    category: "Maker",
    description: "Story Instagram pakai ReyCode API: reply foto + igstory nama|username",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw.split("|").map((part) => part.trim());
        const name = parts[0] || "";
        const username = (parts[1] || "").replace(/^@/, "");
        if (!name || !username || /\s/.test(username)) {
            return m.reply(
                `📱 *IG STORY*\n\n` +
                `Cara pakai:\n` +
                `• Reply/kirim foto dengan caption *${prefix + command} Someone|elcanvas67*`
            );
        }
        let file = null;
        try {
            file = await photoBuffer(sock, m);
        } catch (err) {
            return m.reply(`❌ ${err.message}`);
        }
        if (!file) return m.reply(`⚠️ Reply foto dulu ya, lalu ketik *${prefix + command} ${name}|${username}*`);
        return sendCanvasImage(sock, m, {
            label: "IG Story",
            path: "/canvas/igstory",
            fields: { name, username },
            file,
            caption: `✅ *IG Story selesai!*\n📱 ${name} • @${username}`
        });
    }
};
