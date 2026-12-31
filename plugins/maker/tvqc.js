const { sendCanvasGetImage } = require("../../lib/canvasapi");

module.exports = {
    name: "TV Quote Chat",
    command: ["tvqc"],
    category: "Maker",
    description: "Quote chat TV: tvqc teks|baris 2, kosong = quote default",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        if (/^(help|bantuan)$/i.test(raw)) {
            return m.reply(
                `📺 *TV QUOTE CHAT*\n\n` +
                `Cara pakai:\n` +
                `• *${prefix + command} tetap semangat yaa* — satu baris\n` +
                `• *${prefix + command} tetap semangat|jangan menyerah* — multi-baris pakai |\n` +
                `• Boleh juga multi-baris pakai enter (baris baru)\n` +
                `• *${prefix + command}* saja — tanpa teks, pakai quote default`
            );
        }
        return sendCanvasGetImage(sock, m, {
            label: "TV Quote Chat",
            path: "/canvas/tvqc",
            params: { text: raw },
            caption: "✅ *TV Quote Chat selesai!*"
        });
    }
};
