const { photoBuffer, sendCanvasImage } = require("../../lib/canvasapi");

async function senderAvatar(sock, m) {
    const candidates = [m.sender, m.key && m.key.participant, m.participant].filter(Boolean);
    for (const jid of [...new Set(candidates)]) {
        try {
            const url = await sock.profilePictureUrl(jid, "image");
            if (!url) continue;
            const res = await fetch(url);
            if (!res.ok) continue;
            const buffer = Buffer.from(await res.arrayBuffer());
            if (buffer.length > 100) return buffer;
        } catch {}
    }
    return null;
}

module.exports = {
    name: "Post IG",
    command: ["postig"],
    category: "Maker",
    description: "Postingan Instagram pakai ReyCode API: reply foto + postig username|caption",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw.split("|").map((part) => part.trim());
        const username = (parts[0] || "").replace(/^@/, "");
        const caption = parts.slice(1).join("|").trim();
        if (!username || /\s/.test(username)) {
            return m.reply(
                `📸 *POST IG*\n\n` +
                `Cara pakai:\n` +
                `• Reply/kirim foto dengan caption *${prefix + command} reycode.dgtl|bini gw😋*\n` +
                `Caption boleh dikosongkan.`
            );
        }
        let file = null;
        try {
            file = await photoBuffer(sock, m);
        } catch (err) {
            return m.reply(`❌ ${err.message}`);
        }
        if (!file) return m.reply(`⚠️ Reply foto dulu ya, lalu ketik *${prefix + command} ${username}|${caption}*`);
        const avatar = await senderAvatar(sock, m);
        return sendCanvasImage(sock, m, {
            label: "Post IG",
            path: "/canvas/postig",
            fields: { username, caption },
            file,
            extraFiles: avatar ? { avatar } : null,
            caption: `✅ *Post IG selesai!*\n📸 @${username}${caption ? ` • ${caption}` : ""}`
        });
    }
};
