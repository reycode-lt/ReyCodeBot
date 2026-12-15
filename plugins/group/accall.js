function entryJid(entry) {
    if (!entry) return null;
    if (typeof entry === "string") return entry;
    return entry.jid || entry.id || entry.participant || null;
}

function displayNumber(jid) {
    const num = String(jid || "").split("@")[0].split(":")[0].replace(/\D/g, "");
    return num ? `+${num}` : String(jid || "-");
}

module.exports = {
    name: "Acc Semua Member Tertahan",
    command: ["accall", "accallmember"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,
    botAdminOnly: true,
    description: "Setujui semua permintaan masuk grup yang tertahan",

    async run(sock, m) {
        let pending;
        try {
            pending = await sock.groupRequestParticipantsList(m.chat);
        } catch (err) {
            return m.reply(`❌ Gagal mengambil daftar permintaan masuk: ${err?.message || err}`);
        }
        const jids = [...new Set((Array.isArray(pending) ? pending : []).map(entryJid).filter(Boolean))];
        if (!jids.length) {
            return m.reply("✅ Kosong sayang, nggak ada yang tertahan minta masuk grup ini.");
        }
        await m.reply(`⏳ Ada *${jids.length} orang* tertahan, mama setujui semua ya...`);
        const approved = [];
        const failed = [];
        const chunkSize = 20;
        for (let i = 0; i < jids.length; i += chunkSize) {
            const chunk = jids.slice(i, i + chunkSize);
            let results = null;
            try {
                results = await sock.groupRequestParticipantsUpdate(m.chat, chunk, "approve");
            } catch (err) {
                results = null;
            }
            if (Array.isArray(results) && results.length) {
                const byJid = new Map(results.map((r) => [entryJid(r), r]));
                for (const jid of chunk) {
                    const entry = byJid.get(jid);
                    const status = entry ? String(entry.status || "") : "";
                    if (status === "200" || status === "409") approved.push(jid);
                    else failed.push({ jid, reason: status ? `status ${status}` : "tidak ada respon" });
                }
                continue;
            }
            for (const jid of chunk) {
                try {
                    const single = await sock.groupRequestParticipantsUpdate(m.chat, [jid], "approve");
                    const entry = Array.isArray(single) ? single[0] : null;
                    const status = entry ? String(entry.status || "") : "200";
                    if (status === "200" || status === "409") approved.push(jid);
                    else failed.push({ jid, reason: `status ${status}` });
                } catch (err) {
                    failed.push({ jid, reason: err?.message || String(err) });
                }
            }
        }
        const lines = [
            "👥 *HASIL ACC ALL MEMBER*",
            "",
            `✅ Berhasil masuk: *${approved.length} orang*`,
            `❌ Gagal: *${failed.length} orang*`
        ];
        if (failed.length) {
            lines.push("", "Yang gagal:");
            for (const f of failed.slice(0, 20)) lines.push(`• ${displayNumber(f.jid)} — ${f.reason}`);
            if (failed.length > 20) lines.push(`• ...dan ${failed.length - 20} lainnya`);
        }
        return m.reply(lines.join("\n"));
    }
};
