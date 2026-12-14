const fs = require("fs");
const path = require("path");

module.exports = {
    name: "SWGC Broadcast",
    command: ["swgc"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        const caption = String(text || "").trim();
        const quoted = m.quoted;
        const isMedia = quoted && (quoted.isImage || quoted.isVideo);
        if (!caption && !isMedia) {
            return m.reply(`Kirim teks atau reply foto/video.\nContoh:\n${prefix + command} halo semua\nReply foto/video lalu ${prefix + command} captionnya`);
        }
        let content;
        if (isMedia) {
            const buffer = await quoted.download();
            content = quoted.isVideo
                ? { video: buffer, caption: caption || undefined }
                : { image: buffer, caption: caption || undefined };
        } else {
            content = { text: caption };
        }
        const groups = await sock.groupFetchAllParticipating();
        const jids = Object.keys(groups || {});
        if (!jids.length) return m.reply("Bot belum join grup mana pun.");
        await m.reply(`Mengirim status grup ke ${jids.length} grup...`);
        let success = 0;
        let failed = 0;
        for (const jid of jids) {
            try {
                await sock.sendMessage(jid, { groupStatus: content });
                success++;
            } catch (e) {
                failed++;
                try { fs.appendFileSync(path.join(__dirname, "../..", "database", "swgc.log"), JSON.stringify({ at: new Date().toISOString(), jid, error: String(e?.message || e) }) + "\n"); } catch {}
            }
            await new Promise((resolve) => setTimeout(resolve, 1500));
        }
        return m.reply(`Selesai. Berhasil ${success} grup, gagal ${failed} grup.`);
    }
};


