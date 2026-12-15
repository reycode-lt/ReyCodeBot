const { getGroupConfig, setGroupConfig } = require("../../lib/groub");
const { sendWelcome } = require("../../lib/welcome");

module.exports = {
    name: "Welcome Canvas",
    command: ["welcome"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,
    description: "Sambutan canvas member baru masuk grup: welcome on/off/status/tes",

    async run(sock, m, { text, prefix, command, groupMetadata }) {
        const cfg = getGroupConfig(m.chat);
        const option = String(text || "").trim().toLowerCase();
        if (!option || option === "status") {
            return m.reply(
                `Status *Welcome Canvas*: ${cfg.welcome ? "aktif ✅" : "nonaktif ❌"}\n` +
                `Gunakan:\n${prefix + command} on / off / tes`
            );
        }
        if (option === "on") {
            if (cfg.welcome) return m.reply("Welcome Canvas sudah aktif di grup ini.");
            setGroupConfig(m.chat, { welcome: true });
            return m.reply("✅ Welcome Canvas berhasil diaktifkan. Member baru masuk akan disambut gambar dan di-tag.");
        }
        if (option === "off") {
            if (!cfg.welcome) return m.reply("Welcome Canvas sudah nonaktif di grup ini.");
            setGroupConfig(m.chat, { welcome: false });
            return m.reply("❌ Welcome Canvas berhasil dinonaktifkan.");
        }
        if (option === "tes" || option === "test") {
            const ok = await sendWelcome(sock, m.chat, m.sender, groupMetadata).catch(() => false);
            if (!ok) return m.reply("Gagal membuat canvas welcome, coba lagi ya.");
            return;
        }
        return m.reply(`Opsi tidak valid.\nGunakan:\n${prefix + command} on / off / tes`);
    }
};
