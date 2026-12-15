const DELETE_EMOJIS = ["🗑", "♻"];

function normalizeJid(jid) {
    return String(jid || "").replace(/:\d+(?=@)/, "").trim();
}

function normalizeEmoji(text) {
    return String(text || "").replace(/[\uFE0E\uFE0F]/g, "").trim();
}

function canDelete(m, { isAdmin, isOwner } = {}) {
    if (isOwner) return true;
    return Boolean(m.isGroup && isAdmin);
}

async function deleteMessage(sock, m, key, { isBotAdmin } = {}) {
    if (!key?.id) {
        await m.reply("❌ Pesan yang mau dihapus tidak ketemu.");
        return false;
    }
    const botJids = [sock.user?.id, sock.user?.lid].map(normalizeJid).filter(Boolean);
    const participant = normalizeJid(key.participant || key.participantAlt || "");
    const fromMe = Boolean(key.fromMe) || botJids.includes(participant);
    if (m.isGroup && !fromMe && !isBotAdmin) {
        await m.reply("❌ Bot harus jadi *Admin grup* dulu, baru bisa menghapus pesan member.");
        return false;
    }
    if (!m.isGroup && !fromMe) {
        await m.reply("❌ Di chat pribadi bot cuma bisa menghapus pesannya sendiri.");
        return false;
    }
    const deleteKey = {
        remoteJid: m.chat,
        fromMe,
        id: key.id
    };
    if (m.isGroup && participant) deleteKey.participant = participant;
    try {
        await sock.sendMessage(m.chat, { delete: deleteKey });
        return true;
    } catch (err) {
        await m.reply(`❌ Gagal menghapus pesan: ${err?.message || err}`);
        return false;
    }
}

module.exports = {
    name: "Delete Pesan",
    command: ["del", "delete", "hapus"],
    category: "Group",
    description: "Hapus pesan yang di-reply (del), atau react 🗑️/♻️ pada pesan. Khusus owner/admin grup",

    async before(sock, m, context = {}) {
        if (m.mtype !== "reactionMessage") return false;
        const reaction = m.message?.reactionMessage || m.msg;
        const emoji = normalizeEmoji(reaction?.text);
        if (!DELETE_EMOJIS.includes(emoji)) return false;
        if (!canDelete(m, context)) return false;
        await deleteMessage(sock, m, reaction?.key, context);
        return true;
    },

    async run(sock, m, context = {}) {
        if (!canDelete(m, context)) {
            return m.reply("❌ Perintah ini khusus *Owner* atau *Admin grup*.");
        }
        if (!m.quoted?.key?.id) {
            return m.reply(
                "🗑️ *DELETE PESAN*\n\n" +
                "• Reply pesan yang mau dihapus, lalu ketik *del*\n" +
                "• Atau react *🗑️* / *♻️* pada pesan yang mau dihapus\n\n" +
                "_Khusus owner/admin grup. Di grup bot harus admin buat menghapus pesan member._"
            );
        }
        const ok = await deleteMessage(sock, m, m.quoted.key, context);
        if (ok && m.key?.id && (m.isGroup || m.fromMe)) {
            try {
                await sock.sendMessage(m.chat, {
                    delete: {
                        remoteJid: m.chat,
                        fromMe: Boolean(m.fromMe),
                        id: m.key.id,
                        ...(m.isGroup && m.key.participant ? { participant: m.key.participant } : {})
                    }
                });
            } catch {}
        }
    }
};
