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
    if (!targets.length && m.quoted) {
        push(m.quoted.sender || m.quoted.participant || m.quoted.key?.participantAlt || m.quoted.key?.participant);
    }
    if (!targets.length) {
        const tokens = String(text || "").split(/[\s,;]+/).filter(Boolean);
        for (const token of tokens) {
            const num = normalizeNumber(token);
            if (num) push(`${num}@s.whatsapp.net`);
        }
    }
    return targets.slice(0, 10);
}

async function resolvePhoneJid(sock, jid) {
    const clean = normalizeJid(jid);
    if (clean.endsWith("@s.whatsapp.net")) return clean;
    if (clean.endsWith("@lid")) {
        try {
            const pn = await sock.signalRepository?.lidMapping?.getPNForLID(clean);
            if (pn) {
                const value = String(pn);
                if (value.includes("@")) return normalizeJid(value);
                const num = value.replace(/\D/g, "");
                if (num) return `${num}@s.whatsapp.net`;
            }
        } catch {}
    }
    return null;
}

module.exports = {
    name: "Block Unblock",
    command: ["block", "unblock", "blokir", "unblokir"],
    category: "Owner",
    ownerOnly: true,
    description: "Blokir atau buka blokir nomor dari akun bot: reply/tag/nomor target",

    async run(sock, m, { text, prefix, command } = {}) {
        const action = command === "unblock" || command === "unblokir" ? "unblock" : "block";
        const label = action === "block" ? "BLOCK" : "UNBLOCK";
        const targets = parseTargets(m, text);
        if (!targets.length) {
            return m.reply(
                `🚫 *${label}*\n\n` +
                `Cara pakai:\n` +
                `• Reply pesan target, lalu ketik *${prefix}${command}*\n` +
                `• Tag target: *${prefix}${command} @62812xxxx*\n` +
                `• Nomor langsung: *${prefix}${command} 62812xxxx* (format 08xx bisa, banyak nomor sekaligus maks 10)`
            );
        }
        const botJid = normalizeJid(sock.user?.id || "");
        const selfJid = normalizeJid(m.sender || "");
        const lines = [];
        const mentions = [];
        for (const targetJid of targets) {
            const phoneJid = await resolvePhoneJid(sock, targetJid);
            if (!phoneJid) {
                lines.push(`❌ ${targetJid} — nomor aslinya tidak ketemu, pakai nomor langsung ya`);
                continue;
            }
            const num = numberOf(phoneJid);
            const tag = `@${num}`;
            mentions.push(phoneJid);
            if (phoneJid === botJid) {
                lines.push(`⚠️ ${tag} — itu nomor bot sendiri`);
                continue;
            }
            if (phoneJid === selfJid) {
                lines.push(`⚠️ ${tag} — itu nomor kamu sendiri`);
                continue;
            }
            try {
                await sock.updateBlockStatus(phoneJid, action);
                lines.push(action === "block"
                    ? `✅ ${tag} — sudah diblokir dari akun bot 🚫`
                    : `✅ ${tag} — blokir dibuka, sudah bisa chat bot lagi`);
            } catch (err) {
                lines.push(`❌ ${tag} — gagal (${err?.message || err})`);
            }
        }
        return m.reply(`🚫 *${label}*\n\n${lines.join("\n")}`, { mentions });
    }
};
