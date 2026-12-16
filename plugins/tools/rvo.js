module.exports = {
    name: "Read View Once",
    command: ["rvo", "readvo", "readviewonce", "readview"],
    category: "Tools",
    async before(sock) {
        if (typeof sock?.attachRvoSocket === "function") {
            try {
                sock.attachRvoSocket(sock);
            } catch {}
        }
        return false;
    },
    async run(sock, m, { prefix, command }) {
        if (!m.quoted) {
            return m.reply(`Reply pesan sekali lihat (view once) untuk membukanya.\n\nContoh: *${prefix + command}* (reply pesan view once)`);
        }
        if (typeof sock.sendRvo !== "function") {
            return m.reply("❌ Fitur rvo belum tersedia di Baileys bot ini. Update ReyCodeBaileys dulu, lalu kirim pesan view once BARU dan reply dengan rvo.");
        }
        await m.react("⏱️");
        try {
            await sock.sendRvo(m.chat, m, { quoted: m.raw });
            await m.react("✅");
        } catch (e) {
            await m.react("☢");
            return m.reply(`❌ *Gagal Membuka View Once*\n\n> ${e.message || String(e)}`);
        }
    }
};
