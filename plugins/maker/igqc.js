const { photoBuffer, sendCanvasImage } = require("../../lib/canvasapi");

module.exports = {
    name: "IG Quote Chat",
    command: ["igqc"],
    category: "Maker",
    description: "Quote chat Instagram pakai ReyCode API: igqc teks, boleh reply foto",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        let file = null;
        try {
            file = await photoBuffer(sock, m);
        } catch (err) {
            return m.reply(`❌ ${err.message}`);
        }
        if (!raw && !file) {
            return m.reply(
                `💬 *IG QUOTE CHAT*\n\n` +
                `Cara pakai:\n` +
                `• *${prefix + command} ini tuh namanya pap dari my mbg 🌹*\n` +
                `• Reply foto + *${prefix + command} teksnya*\n` +
                `• Reply foto + *${prefix + command}* buat foto saja.`
            );
        }
        return sendCanvasImage(sock, m, {
            label: "IG Quote Chat",
            path: "/canvas/igqc",
            fields: { text: raw },
            file,
            caption: "✅ *IG Quote Chat selesai!*"
        });
    }
};
