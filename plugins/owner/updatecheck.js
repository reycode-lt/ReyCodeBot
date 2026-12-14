const { checkUpdate, REPO_URL } = require("../../lib/updatecheck");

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
            return m.reply(`🔔 Ada update!\n\nVersi baru ${result.remote} tersedia, versi bot sekarang ${result.local}.${result.changelog ? `\n\n${result.changelog}` : ""}\n\n${REPO_URL}`);
        }
        if (!result.remote) {
            return m.reply(`❌ Gagal cek update (${result.error || "repo tidak terhubung"}).\nVersi bot sekarang ${result.local}, coba lagi nanti ya.${result.changelog ? `\n\n${result.changelog}` : ""}`);
        }
        return m.reply(`✅ ReyCodeBot sudah versi terbaru ${result.local}${result.changelog ? `\n\n${result.changelog}` : ""}`);
    }
};
