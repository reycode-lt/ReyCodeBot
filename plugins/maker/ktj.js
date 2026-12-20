const { photoBuffer, sendCanvasImage } = require("../../lib/canvasapi");

module.exports = {
    name: "KTJ Kartu Jomok",
    command: ["ktj"],
    category: "Maker",
    description: "Kartu Keterangan Jomok pakai ReyCode API: ktj nama|umur|level, boleh reply foto, kosong = acak",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const usage =
            `🪪 *KTJ KARTU KETERANGAN JOMOK*\n\n` +
            `Cara pakai:\n` +
            `• Reply foto lalu ketik *${prefix + command} Ambacik|22|7* — fotonya jadi foto di kartu\n` +
            `• Atau kirim foto dengan caption *${prefix + command} Ambacik|22|7*\n` +
            `• Tanpa foto juga bisa: *${prefix + command}* saja, isinya acak/default\n` +
            `Format: nama|umur|level, semuanya boleh dikosongkan.`;
        if (/^(help|bantuan)$/i.test(raw)) return m.reply(usage);
        const parts = raw ? raw.split("|").map((part) => part.trim()) : [];
        if (parts.length > 3) return m.reply(usage);
        const [name = "", age = "", level = ""] = parts;
        if ((age && !/^\d+$/.test(age)) || (level && !/^\d+$/.test(level))) {
            return m.reply(`⚠️ Umur dan level harus angka ya.\n\n${usage}`);
        }
        let file = null;
        try {
            file = await photoBuffer(sock, m);
        } catch (err) {
            return m.reply(`❌ ${err.message}`);
        }
        return sendCanvasImage(sock, m, {
            label: "KTJ",
            path: "/canvas/ktj",
            fields: { name, age, level },
            file,
            caption: "✅ *KTJ Kartu Keterangan Jomok selesai!*"
        });
    }
};
