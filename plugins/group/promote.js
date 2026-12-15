function normalizeJid(jid) {
    return String(jid || "").replace(/:\d+(?=@)/, "").trim();
}

function numberOf(jid) {
    return String(jid || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}

function normalizeNumber(raw) {
    let num = String(raw || "").replace(/\D/g, "");
    if (num.startsWith("0")) num = "62" + num.slice(1);
    else if (num.startsWith("8")) num = "62" + num;
    if (!/^\d{10,15}$/.test(num)) return null;
    return num;
}

function parseTargets(m, text) {
    const targets = [];
    const seen = new Set();
    const push = (jid) => {
        const clean = normalizeJid(jid);
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        targets.push(clean);
    };
    for (const jid of Array.isArray(m.mentionedJid) ? m.mentionedJid : []) push(jid);
    if (!targets.length && m.quoted?.sender) push(m.quoted.sender);
    if (!targets.length) {
        const tokens = String(text || "").split(/[\s,;]+/).filter(Boolean);
        for (const token of tokens) {
            const num = normalizeNumber(token);
            if (num) push(`${num}@s.whatsapp.net`);
        }
    }
    return targets.slice(0, 10);
}

function participantJids(p) {
    return [p?.id, p?.phoneNumber, p?.lid].map(normalizeJid).filter(Boolean);
}

function findParticipant(participants, targetJid) {
    const target = normalizeJid(targetJid);
    const targetNum = numberOf(target);
    return participants.find((p) => {
        const jids = participantJids(p);
        if (jids.includes(target)) return true;
        return target.endsWith("@s.whatsapp.net") && jids.some((j) => j.endsWith("@s.whatsapp.net") && numberOf(j) === targetNum);
    }) || null;
}

function displayJid(participant, targetJid) {
    const jids = participantJids(participant);
    return jids.find((j) => j.endsWith("@s.whatsapp.net")) || normalizeJid(targetJid);
}

module.exports = {
    name: "Promote Demote Admin",
    command: ["promote", "demote", "up", "down"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,
    botAdminOnly: true,
    description: "Naikkan member jadi admin (promote) atau turunkan admin jadi member (demote): reply/tag/nomor target",

    async run(sock, m, { text, prefix, command, isBotAdmin, participants } = {}) {
        const action = command === "demote" || command === "down" ? "demote" : "promote";
        const label = action === "promote" ? "PROMOTE ADMIN" : "DEMOTE ADMIN";
        if (!isBotAdmin) {
            return m.reply("❌ Bot harus jadi *Admin grup* dulu, baru bisa mengubah admin member.");
        }
        const targets = parseTargets(m, text);
        if (!targets.length) {
            return m.reply(
                `👑 *${label}*\n\n` +
                `Cara pakai:\n` +
                `• Reply pesan member, lalu ketik *${prefix}${command}*\n` +
                `• Tag member: *${prefix}${command} @62812xxxx*\n` +
                `• Nomor langsung: *${prefix}${command} 62812xxxx* (format 08xx bisa, banyak nomor sekaligus maks 10)`
            );
        }
        let memberList = Array.isArray(participants) ? participants : [];
        try {
            const fresh = await sock.groupMetadata(m.chat);
            if (Array.isArray(fresh?.participants) && fresh.participants.length) memberList = fresh.participants;
        } catch {}
        const botJid = normalizeJid(sock.user?.id || "");
        const botLid = normalizeJid(sock.user?.lid || "");
        const lines = [];
        const mentions = [];
        for (const targetJid of targets) {
            const participant = findParticipant(memberList, targetJid);
            if (!participant) {
                const num = numberOf(targetJid);
                lines.push(`❌ ${num ? `+${num}` : targetJid} — bukan member grup ini`);
                continue;
            }
            const shownJid = displayJid(participant, targetJid);
            const shownNum = numberOf(shownJid);
            const tag = shownJid.endsWith("@s.whatsapp.net") ? `@${shownNum}` : `+${shownNum || "-"}`;
            if (shownJid.endsWith("@s.whatsapp.net")) mentions.push(shownJid);
            const jids = participantJids(participant);
            const isBot = jids.includes(botJid) || (botLid && jids.includes(botLid));
            const isSelf = jids.includes(normalizeJid(m.sender)) || shownJid === normalizeJid(m.sender);
            if (isBot) {
                lines.push(`⚠️ ${tag} — itu bot sendiri`);
                continue;
            }
            if (action === "promote" && participant.admin) {
                lines.push(`⚠️ ${tag} — sudah jadi admin`);
                continue;
            }
            if (action === "demote" && !participant.admin) {
                lines.push(`⚠️ ${tag} — bukan admin, tidak perlu diturunkan`);
                continue;
            }
            if (action === "demote" && participant.admin === "superadmin") {
                lines.push(`❌ ${tag} — pemilik grup, tidak bisa diturunkan`);
                continue;
            }
            if (action === "demote" && isSelf) {
                lines.push(`⚠️ ${tag} — tidak bisa menurunkan diri sendiri`);
                continue;
            }
            const updateJid = normalizeJid(participant.id) || shownJid;
            try {
                const result = await sock.groupParticipantsUpdate(m.chat, [updateJid], action);
                const entry = Array.isArray(result) ? result[0] : null;
                const status = entry ? String(entry.status || "") : "200";
                if (status === "200") {
                    lines.push(action === "promote"
                        ? `✅ ${tag} — sekarang jadi *Admin grup* 👑`
                        : `✅ ${tag} — admin dicabut, sekarang jadi member biasa`);
                } else {
                    lines.push(`❌ ${tag} — gagal (status ${status})`);
                }
            } catch (err) {
                lines.push(`❌ ${tag} — gagal (${err?.message || err})`);
            }
        }
        return m.reply(`👑 *${label}*\n\n${lines.join("\n")}`, { mentions });
    }
};
