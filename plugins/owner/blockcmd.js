const { blockCommands, unblockCommands, readBlocked } = require("../../lib/blockcmd");

function parseTargets(text) {
    return String(text || "")
        .split(/[\s,]+/)
        .map((value) => value.trim())
        .filter(Boolean);
}

module.exports = {
    name: "Block Command",
    command: ["blockcmd", "unblockcmd", "listblockcmd"],
    category: "Owner",
    ownerOnly: true,
    async run(sock, m, { text, command }) {
        if (command === "listblockcmd") {
            const blocked = readBlocked();
            if (!blocked.length) return m.reply("🚫 Belum ada command yang diblokir.");
            return m.reply(
                `🚫 *Command Terblokir (${blocked.length})*\n` +
                blocked.map((cmd, index) => `${index + 1}. ${cmd}`).join("\n") +
                "\n\nBuka blokir: unblockcmd <command>"
            );
        }
        const targets = parseTargets(text);
        if (!targets.length) {
            return m.reply(
                command === "blockcmd"
                    ? "🚫 Contoh: blockcmd ping\nBisa banyak sekaligus: blockcmd ping menu brat\nLihat daftar: listblockcmd"
                    : "✅ Contoh: unblockcmd ping\nBisa banyak sekaligus: unblockcmd ping menu brat\nLihat daftar: listblockcmd"
            );
        }
        if (command === "blockcmd") {
            const result = blockCommands(targets);
            const lines = [];
            if (result.added.length) lines.push(`🚫 Command diblokir: ${result.added.join(", ")}`);
            if (result.already.length) lines.push(`ℹ️ Sudah terblokir: ${result.already.join(", ")}`);
            if (result.rejected.length) lines.push(`⚠️ Tidak bisa diblokir: ${result.rejected.join(", ")}`);
            lines.push(`Total terblokir: ${result.blocked.length}`);
            return m.reply(lines.join("\n"));
        }
        const result = unblockCommands(targets);
        const lines = [];
        if (result.removed.length) lines.push(`✅ Blokir dibuka: ${result.removed.join(", ")}`);
        if (result.missing.length) lines.push(`ℹ️ Tidak terblokir: ${result.missing.join(", ")}`);
        lines.push(`Total terblokir: ${result.blocked.length}`);
        return m.reply(lines.join("\n"));
    }
};
