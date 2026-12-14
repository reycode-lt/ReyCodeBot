const { jidNormalizedUser } = require("@whiskeysockets/baileys");
const { resolveUserJid } = require("../../system/helper");
const { getAccessList } = require("../../lib/akses");

const KICK_EMOJIS = ["🦶", "👢", "🚫", "💀"];

module.exports = {
    name: "React Kick",
    command: ["reactkick"],
    category: "Group",
    groupOnly: true,

    async run(sock, m, { isAdmin, isBotAdmin, isOwner }) {
        const statusBot = isBotAdmin ? "Aktif ✅" : "Bot belum Admin ⚠️";
        const statusUser = isAdmin || isOwner ? "Akses Diizinkan ✅" : "Khusus Admin/Owner ❌";

        return m.reply(
            `🦶 *REACT KICK*\n\n` +
            `• *Emoji Pemicu:* ${KICK_EMOJIS.join("  ")}\n` +
            `• *Status Bot:* ${statusBot}\n` +
            `• *Status Kamu:* ${statusUser}\n\n` +
            `_Cara pakai: Beri reaction menggunakan salah satu emoji di atas pada pesan member yang ingin dikeluarkan dari grup._`
        );
    },

    async before(sock, m, { isAdmin, isBotAdmin, isOwner, participants, groupAdmins }) {
        if (!m.isGroup) return false;
        if (m.mtype !== "reactionMessage") return false;

        const reaction = m.message?.reactionMessage || m.msg;
        const emoji = String(reaction?.text || "").trim();
        if (!emoji || !KICK_EMOJIS.includes(emoji)) return false;

        // Hanya Admin grup atau Owner bot yang dapat memicu react kick
        if (!isAdmin && !isOwner) return false;

        if (!isBotAdmin) {
            await sock.sendMessage(m.chat, {
                text: "❌ Gagal mengeluarkan member: jadikan bot sebagai *Admin Grup* terlebih dahulu."
            });
            return true;
        }

        const rawTarget =
            reaction?.key?.participant ||
            reaction?.key?.participantPn ||
            "";
        if (!rawTarget) return false;

        // Resolusi JID target (mendukung @lid maupun @s.whatsapp.net)
        let targetJid = resolveUserJid(sock, rawTarget);
        const memberList = Array.isArray(participants) ? participants : [];

        const matchedMember = memberList.find((p) => {
            const pNorm = resolveUserJid(sock, p.id, p.phoneNumber);
            return (
                p.id === rawTarget ||
                p.phoneNumber === rawTarget ||
                pNorm === targetJid
            );
        });

        if (matchedMember) {
            targetJid = resolveUserJid(sock, matchedMember.id, matchedMember.phoneNumber);
        }

        if (!targetJid || !targetJid.endsWith("@s.whatsapp.net")) return false;

        const botJid = jidNormalizedUser(sock.user?.id || "");
        const targetNumber = targetJid.split("@")[0].replace(/\D/g, "");
        const ownerList = getAccessList("owner");

        // Cegah kick diri sendiri, bot, atau Owner utama
        if (targetJid === botJid || targetJid === m.sender || ownerList.includes(targetNumber)) {
            return true;
        }

        // Cegah mengeluarkan sesama Admin grup (kecuali yang melakukan adalah Owner bot)
        const targetIsAdmin =
            Boolean(matchedMember?.admin) ||
            (Array.isArray(groupAdmins) && groupAdmins.includes(targetJid));

        if (targetIsAdmin && !isOwner) {
            await sock.sendMessage(m.chat, {
                text: `⚠️ Tidak dapat mengeluarkan @${targetNumber} karena berstatus *Admin Grup*.`,
                mentions: [targetJid]
            });
            return true;
        }

        try {
            const kickTarget = matchedMember?.id || targetJid;
            await sock.groupParticipantsUpdate(m.chat, [kickTarget], "remove");
            await sock.sendMessage(m.chat, {
                text: `🦶 @${targetNumber} telah dikeluarkan oleh @${m.sender.split("@")[0]} via react ${emoji}`,
                mentions: [targetJid, m.sender]
            });
        } catch (err) {
            console.error("[REACT KICK ERROR]", err.message || err);
            await sock.sendMessage(m.chat, {
                text: `❌ Gagal mengeluarkan @${targetNumber}: ${err.message || "Terjadi kesalahan"}`,
                mentions: [targetJid]
            });
        }

        return true;
    }
};


