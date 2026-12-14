const { restartBot } = require("../../lib/restart");

module.exports = {
    name: "restart",
    command: ["restart", "reboot"],
    category: "Owner",
    ownerOnly: true,
    async run(sock, m) {
        await m.reply("♻️ Bot restart sekarang, tunggu sebentar ya...");
        setTimeout(async () => {
            try {
                await restartBot();
            } catch (e) {
                await m.reply("❌ Gagal restart: " + e.message).catch(() => {});
            }
        }, 1500);
    }
};


