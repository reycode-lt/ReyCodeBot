const fs = require("fs");
const path = require("path");

module.exports = {
    name: "fixgroup",
    command: ["fixgroup"],
    category: "Owner",
    ownerOnly: true,
    async run(sock, m) {
        const sessionDir = path.join(__dirname, "../..", "session");
        let deleted = 0;
        try {
            const files = fs.readdirSync(sessionDir).filter((f) => f.startsWith("sender-key-"));
            for (const f of files) {
                fs.unlinkSync(path.join(sessionDir, f));
                deleted++;
            }
        } catch (e) {
            return m.reply("Gagal hapus sender-key: " + e.message);
        }
        return m.reply("Sender-key grup dihapus: " + deleted + " file. Sekarang restart bot-nya ya, terus coba ping di grup lagi.");
    }
};


