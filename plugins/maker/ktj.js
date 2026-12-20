const { photoBuffer, sendCanvasImage } = require("../../lib/canvasapi");

module.exports = {
    name: "KTJ Kartu Jomok",
    command: ["ktj"],
    category: "Maker",
    description: "Kartu Keterangan Jomok pakai ReyCode API: ktj nama|umur|level, boleh reply foto, kosong = acak",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw ? raw.split("|").map((part) => part.trim()) : [];
        const [name = "", age = "", level = ""] = parts;
        if ((age && !/^\d+$/.test(age)) || (level && !/^\d+$/.test(level))) {
            return m.reply(`⚠️ Umur dan level harus angka ya.\nContoh: *${prefix + command} Ambacik|22|7*`);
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
