const { sendCanvasGetImage } = require("../../lib/canvasapi");

module.exports = {
    name: "Pixel Text",
    command: ["pixeltext"],
    category: "Maker",
    description: "Teks pixel mosaic LED: pixeltext teks|baris 2, kosong = teks bawaan",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        if (/^(help|bantuan)$/i.test(raw)) {
            return m.reply(
                `🔠 *PIXEL TEXT*\n\n` +
                `Cara pakai:\n` +
                `• *${prefix + command} tetap semangat* — satu baris\n` +
                `• *${prefix + command} selayaknya|pemuda saja|berduit dan|bersenang senang* — multi-baris pakai |\n` +
                `• Boleh juga multi-baris pakai enter (baris baru)\n` +
                `• *${prefix + command}* saja — tanpa teks, pakai teks bawaan`
            );
        }
        return sendCanvasGetImage(sock, m, {
            label: "Pixel Text",
            path: "/canvas/pixeltext",
            params: { text: raw },
            caption: "✅ *Pixel Text selesai!*"
        });
    }
};
