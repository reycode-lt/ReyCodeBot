const { photoBuffer, sendCanvasImage } = require("../../lib/canvasapi");

module.exports = {
    name: "Fake Call Android",
    command: ["fakecallandro"],
    category: "Maker",
    description: "Fake call WhatsApp Android pakai ReyCode API: reply foto + fakecallandro nama|durasi",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw.split("|").map((part) => part.trim());
        const name = parts[0] || "";
        const duration = parts[1] || "";
        if (!name || !/^(\d{1,2}:)?\d{1,2}:\d{2}$/.test(duration)) {
            return m.reply(
                `📞 *FAKE CALL ANDROID*\n\n` +
                `Cara pakai:\n` +
                `• Reply/kirim foto dengan caption *${prefix + command} Sayangku ❤️|01:32:04*\n` +
                `Format durasi MM:SS atau HH:MM:SS.`
            );
        }
        let file = null;
        try {
            file = await photoBuffer(sock, m);
        } catch (err) {
            return m.reply(`❌ ${err.message}`);
        }
        if (!file) return m.reply(`⚠️ Reply foto dulu ya, lalu ketik *${prefix + command} ${name}|${duration}*`);
        return sendCanvasImage(sock, m, {
            label: "Fake Call Android",
            path: "/canvas/fakecallandro",
            fields: { name, duration },
            file,
            caption: `✅ *Fake Call Android selesai!*\n📞 ${name} • ${duration}`
        });
    }
};
