const { getGroupConfig, setGroupConfig } = require("../../lib/groub");

function detectGroupStatus(m) {
    if (!m) return false;
    if (m.raw?.isGroupStatus === true || m.isGroupStatus === true) return true;
    try {
        const baileys = require("@whiskeysockets/baileys");
        if (typeof baileys.isGroupStatusMessage === "function" && baileys.isGroupStatusMessage(m.raw || m)) return true;
    } catch {}
    if (m.mtype === "groupStatusMessageV2" || m.mtype === "groupStatusMessage") return true;
    if (m.msg?.contextInfo?.isGroupStatus === true) return true;
    const inner = m.message?.ephemeralMessage?.message || m.message;
    if (inner?.groupStatusMessageV2?.message || inner?.groupStatusMessage?.message) return true;
    const rawInner = m.raw?.message?.ephemeralMessage?.message || m.raw?.message;
    if (rawInner?.groupStatusMessageV2?.message || rawInner?.groupStatusMessage?.message) return true;
    try {
        const rawText = JSON.stringify(m.raw?.message || {});
        if (rawText.includes("groupStatusMessage") || rawText.includes("isGroupStatus")) return true;
    } catch {}
    return false;
}

module.exports = {
    name: "Anti Status Grup",
    command: ["antiswgc"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,

    async run(sock, m, { text, prefix, command }) {
        const cfg = getGroupConfig(m.chat);
        const option = String(text || "").trim().toLowerCase();
        if (!option) {
            return m.reply(`Status *Anti Status Grup (SWGC)*: ${cfg.antiswgc ? "aktif ✅" : "nonaktif ❌"}\nGunakan:\n${prefix + command} on / off`);
        }
        if (option === "on") {
            if (cfg.antiswgc) return m.reply("Anti Status Grup (SWGC) sudah aktif.");
            setGroupConfig(m.chat, { antiswgc: true });
            return m.reply("✅ Anti Status Grup (SWGC) berhasil diaktifkan.");
        }
        if (option === "off") {
            if (!cfg.antiswgc) return m.reply("Anti Status Grup (SWGC) sudah nonaktif.");
            setGroupConfig(m.chat, { antiswgc: false });
            return m.reply("❌ Anti Status Grup (SWGC) berhasil dinonaktifkan.");
        }
        return m.reply(`Opsi tidak valid.\nGunakan:\n${prefix + command} on / off`);
    },

    async before(sock, m, { isAdmin, isBotAdmin, isOwner }) {
        if (!m.isGroup || !isBotAdmin) return;
        if (m.fromMe) return;
        const cfg = getGroupConfig(m.chat);
        if (!cfg.antiswgc) return;
        if (!detectGroupStatus(m)) return;
        if (isAdmin || isOwner) return;
        try {
            const participants = [...new Set([m.key?.participant, m.key?.participantAlt, m.sender].filter(Boolean))];
            for (const participant of participants) {
                await sock.sendMessage(m.chat, {
                    delete: {
                        remoteJid: m.chat,
                        fromMe: false,
                        id: m.key.id,
                        participant
                    }
                }, { groupStatus: true });
            }
        } catch {}
        const senderId = m.sender || m.key?.participant || "";
        const tagUser = senderId ? `@${senderId.split("@")[0]}` : "Member";
        await sock.sendMessage(m.chat, {
            text: `*– Anti Status Grup –*\n${tagUser}, dilarang mengirim status grup di grup ini.`,
            mentions: senderId ? [senderId] : []
        });
        return true;
    }
};


