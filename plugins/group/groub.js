const { getGroupConfig, setGroupConfig } = require("../../lib/groub");

module.exports = {
    name: "Group Guard Settings",
    command: [
        "antilinkgc",
        "antilinkch",
        "antilinktiktok",
        "antilinkall",
        "antispam",
        "groupguard",
        "cekguard"
    ],
    category: "Group",
    groupOnly: true,
    adminOnly: true,

    async run(sock, m, { text, prefix, command }) {
        const cfg = getGroupConfig(m.chat);
        const arg = String(text || "").trim().toLowerCase();

        if (command === "groupguard" || command === "cekguard") {
            const flag = (val) => (val ? "✅ ON" : "❌ OFF");
            return m.reply(
                `🛡️ *STATUS KEAMANAN GRUP*\n\n` +
                `• *Antilink Grup*   : ${flag(cfg.antilinkGc)}\n` +
                `• *Antilink Channel*: ${flag(cfg.antilinkCh)}\n` +
                `• *Antilink TikTok* : ${flag(cfg.antilinkTiktok)}\n` +
                `• *Antilink Semua*  : ${flag(cfg.antilinkAll)}\n` +
                `• *Anti-Spam*       : ${flag(cfg.antispam)} (${cfg.spamMaxMessages} pesan / ${cfg.spamWindowMs / 1000}d)\n\n` +
                `⚙️ *Aksi Link / Spam:* \`${cfg.antilinkAction}\` / \`${cfg.spamAction}\` (Max Warn: ${cfg.maxWarn}x)\n\n` +
                `Contoh aktifkan:\n` +
                `• *${prefix}antilinkgc on*\n` +
                `• *${prefix}antilinkch on*\n` +
                `• *${prefix}antilinktiktok on*\n` +
                `• *${prefix}antilinkall on*\n` +
                `• *${prefix}antispam on*\n` +
                `• Tambahkan mode aksi: *${prefix}antilinkgc on kick* / *warn* / *delete*`
            );
        }

        const [stateRaw, actionRaw] = arg.split(/\s+/);
        if (!["on", "off"].includes(stateRaw)) {
            return m.reply(
                `⚠️ Gunakan *${prefix + command} on* atau *${prefix + command} off*\n` +
                `Opsional mode aksi: *${prefix + command} on delete* | *warn* | *kick*`
            );
        }

        const enabled = stateRaw === "on";
        const validActions = ["delete", "warn", "kick"];
        const chosenAction = validActions.includes(actionRaw) ? actionRaw : null;

        const keyMap = {
            antilinkgc: "antilinkGc",
            antilinkch: "antilinkCh",
            antilinktiktok: "antilinkTiktok",
            antilinkall: "antilinkAll",
            antispam: "antispam"
        };

        const targetKey = keyMap[command];
        const patch = { [targetKey]: enabled };

        if (chosenAction) {
            if (command === "antispam") {
                patch.spamAction = chosenAction;
            } else {
                patch.antilinkAction = chosenAction;
            }
        }

        const updated = setGroupConfig(m.chat, patch);
        const activeAction = command === "antispam" ? updated.spamAction : updated.antilinkAction;

        await m.react("✅");
        return m.reply(
            `✅ *${command.toUpperCase()}* berhasil diubah menjadi *${enabled ? "AKTIF (ON)" : "NONAKTIF (OFF)"}*` +
            `${enabled ? `\n⚙️ *Mode Tindakan:* \`${activeAction}\`` : ""}`
        );
    }
};


