const { checkUpdate, localVersion, REPO_URL } = require("../../lib/updatecheck");

module.exports = {
    name: "updatecheck",
    command: ["cekupdate", "updatecheck"],
    category: "Owner",
    ownerOnly: true,

    async before(sock) {
        checkUpdate(sock).catch(() => {});
    },

    async run(sock, m) {
        await m.reply("🔍 Cek update ReyCodeBot...");
        const result = await checkUpdate(sock, true);
        if (!result) return m.reply("❌ Gagal cek update, coba lagi nanti ya.");
        if (result.updateAvailable) {
            return m.reply(`🔔 Ada update!\n\nVersi baru ${result.remote} tersedia, versi bot sekarang ${result.local}.\n${REPO_URL}`);
        }
        if (!result.remote) {
            return m.reply(`Versi bot sekarang ${result.local}. Repo belum bisa dihubungi, coba lagi nanti ya.`);
        }
        return m.reply(`✅ ReyCodeBot sudah versi terbaru ${result.local}`);
    }
};
