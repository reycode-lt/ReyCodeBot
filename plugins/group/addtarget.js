const { resolveUserJid } = require("../../system/helper");

function normalizeNumber(raw) {
    let num = String(raw || "").replace(/\D/g, "");
    if (num.startsWith("0")) num = "62" + num.slice(1);
    else if (num.startsWith("8")) num = "62" + num;
    if (!/^\d{10,15}$/.test(num)) return null;
    return num;
}

function parseNumbers(text) {
    const chunks = String(text || "").split(/[,;\n]+/).map((c) => c.trim()).filter(Boolean);
    const tokens = [];
    for (const chunk of chunks) {
        const parts = chunk.split(/\s+/).filter(Boolean);
        const digitCounts = parts.map((p) => p.replace(/\D/g, "").length);
        if (parts.length > 1 && digitCounts.every((d) => d >= 10)) tokens.push(...parts);
        else tokens.push(parts.join(""));
    }
    const valid = [];
    const invalid = [];
    for (const token of tokens) {
        const num = normalizeNumber(token);
        if (!num) invalid.push(token);
        else if (!valid.includes(num)) valid.push(num);
    }
    return { valid, invalid };
}

module.exports = {
    name: "Add Member Grup",
    command: ["add", "addtarget", "addmember"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,
    botAdminOnly: true,

    async run(sock, m, { text, prefix, command, isBotAdmin, participants, groupMetadata }) {
        if (!isBotAdmin) {
            return m.reply("❌ Bot harus jadi *Admin grup* dulu ya, baru bisa nambahin member.");
        }
        const { valid, invalid } = parseNumbers(text);
        if (!valid.length) {
            return m.reply(
                `👥 *ADD MEMBER GRUP*\n\n` +
                `Cara pakai:\n` +
                `• *${prefix + command} 62812xxxx*\n` +
                `• Boleh format 08xx / +62xx\n` +
                `• Banyak nomor sekaligus: *${prefix + command} 62812xxxx, 62813xxxx* (maks 10)`
            );
        }
        const targets = valid.slice(0, 10);
        const memberNumbers = new Set();
        for (const p of Array.isArray(participants) ? participants : []) {
            const jid = resolveUserJid(sock, p.id, p.phoneNumber);
            const num = String(jid || p.phoneNumber || p.id || "").split("@")[0].replace(/\D/g, "");
            if (num) memberNumbers.add(num);
            const phone = String(p.phoneNumber || "").split("@")[0].replace(/\D/g, "");
            if (phone) memberNumbers.add(phone);
        }
        const lines = [];
        for (const token of invalid) lines.push(`❌ ${token} — nomor tidak valid`);
        if (valid.length > 10) lines.push(`⚠️ Maksimal 10 nomor sekali perintah, sisanya dilewati.`);
        let inviteLink = null;
        for (const num of targets) {
            const jid = `${num}@s.whatsapp.net`;
            if (memberNumbers.has(num)) {
                lines.push(`⚠️ +${num} — sudah jadi member grup`);
                continue;
            }
            let status = null;
            let error = null;
            try {
                const result = await sock.groupParticipantsUpdate(m.chat, [jid], "add");
                const entry = Array.isArray(result) ? result.find((r) => String(r.jid || "").includes(num)) || result[0] : null;
                status = entry ? String(entry.status || "") : "200";
            } catch (err) {
                error = err;
            }
            if (status === "200") {
                lines.push(`✅ +${num} — berhasil ditambah ke grup`);
                continue;
            }
            if (status === "409") {
                lines.push(`⚠️ +${num} — sudah jadi member grup`);
                continue;
            }
            try {
                if (!inviteLink) {
                    const code = await sock.groupInviteCode(m.chat);
                    inviteLink = `https://chat.whatsapp.com/${code}`;
                }
                const groupName = groupMetadata?.subject || "grup ini";
                await sock.sendMessage(jid, {
                    text: `Halo! Kamu diundang masuk ke grup *${groupName}*.\nKlik link ini buat gabung ya:\n${inviteLink}`
                });
                lines.push(`❌ +${num} — gagal ditambah langsung (privasi), link undangan sudah dikirim ke chat pribadi nomor itu 📩`);
            } catch (inviteErr) {
                const reason = error?.message || (status ? `status ${status}` : inviteErr?.message) || "tidak diketahui";
                lines.push(`❌ +${num} — gagal ditambah (${reason}), link undangan juga gagal dikirim`);
            }
        }
        return m.reply(`👥 *HASIL ADD MEMBER*\n\n${lines.join("\n")}`);
    }
};
