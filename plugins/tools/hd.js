const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const { postForm, downloadResult } = require("../../lib/reycodeapi");
const { isImageTarget, getImageBuffer } = require("../../lib/waimage");

const sessions = new Map();
const active = new Set();

function sessionKey(m) {
    return `${m.chat}|${m.sender || m.chat}`;
}

async function sendMultiplierSelect(sock, m) {
    const caption = "🖼️ *HD GAMBAR*\n\nPilih mau di-HD-in berapa kali ya, tap tombol di bawah.";
    const rows = [
        { title: "✨ HD 2x", description: "Perbesar 2 kali lipat", id: "hd pilih 2" },
        { title: "🔥 HD 4x", description: "Perbesar 4 kali lipat", id: "hd pilih 4" }
    ];
    try {
        const interactiveMsg = generateWAMessageFromContent(
            m.chat,
            {
                viewOnceMessage: {
                    message: {
                        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                        interactiveMessage: proto.Message.InteractiveMessage.create({
                            header: { hasMediaAttachment: false },
                            body: { text: caption },
                            footer: { text: `Powered by ${global.ownerName || "ReyCodeDGTL"}` },
                            nativeFlowMessage: {
                                buttons: [{
                                    name: "single_select",
                                    buttonParamsJson: JSON.stringify({
                                        title: "🖼️ Pilih HD",
                                        sections: [{ title: "Multiplier", rows }]
                                    })
                                }]
                            },
                            contextInfo: { mentionedJid: [m.sender] }
                        })
                    }
                }
            },
            { quoted: m.raw }
        );
        await sock.relayMessage(m.chat, interactiveMsg.message, { messageId: interactiveMsg.key.id });
    } catch (err) {
        console.error("[HD SELECT ERROR]", err);
        await m.reply(caption + "\n\n• *hd pilih 2*\n• *hd pilih 4*");
    }
}

async function generate(sock, m, imageBuffer, multiplier) {
    const sender = m.sender || m.chat;
    if (active.has(sender)) return m.reply("⏳ Sabar ya, gambar sebelumnya masih diproses.");
    active.add(sender);
    try {
        await m.react("⏳");
        await sock.sendMessage(m.chat, { text: `⏳ Lagi di-HD-in ${multiplier}x gambarnya...` }, { quoted: m.raw });
        const result = await postForm("/tools/hd", { multiplier }, imageBuffer);
        const buffer = await downloadResult(result);
        const mime = result.mime || "image/jpeg";
        const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
        await sock.sendMessage(m.chat, {
            document: buffer,
            mimetype: mime,
            fileName: `hd-${multiplier}x.${ext}`,
            caption: `✅ *HD ${multiplier}x selesai!*`
        }, { quoted: m.raw });
        await m.react("✅");
    } catch (err) {
        console.error("[HD ERROR]", err);
        await m.react("❌");
        return m.reply(`❌ Gagal HD gambar:\n${err.message || String(err)}`);
    } finally {
        active.delete(sender);
    }
}

module.exports = {
    name: "HD Gambar",
    command: ["hd", "hdkan", "upscale"],
    category: "Tools",
    description: "HD gambar 2x/4x pakai ReyCode API. Reply foto + hd, pilih single select",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim().toLowerCase();
        const pilih = raw.match(/^pilih\s+(2|4)$/);
        if (pilih) {
            const key = sessionKey(m);
            const session = sessions.get(key);
            if (!session || Date.now() > session.expires) {
                sessions.delete(key);
                return m.reply(`⚠️ Sesinya sudah habis, reply foto lalu ketik *${prefix + command}* lagi ya.`);
            }
            sessions.delete(key);
            return generate(sock, m, session.imageBuffer, Number(pilih[1]));
        }
        const target = m.quoted || m;
        if (!isImageTarget(target)) {
            return m.reply(
                `🖼️ *HD GAMBAR*\n\n` +
                `Cara pakai:\n` +
                `• Reply foto lalu ketik *${prefix + command}*\n` +
                `• Atau kirim foto dengan caption *${prefix + command}*\n` +
                `Habis itu pilih HD 2x atau 4x dari single select.\n` +
                `Bisa di chat pribadi & grup.`
            );
        }
        const imageBuffer = await getImageBuffer(sock, target);
        if (!imageBuffer || !imageBuffer.length) return m.reply("❌ Gagal mengunduh gambar dari WhatsApp.");
        if (imageBuffer.length > 10 * 1024 * 1024) return m.reply("⚠️ Gambar maksimal 10 MB ya.");
        const direct = raw.match(/^(2|4)x?$/);
        if (direct) return generate(sock, m, imageBuffer, Number(direct[1]));
        sessions.set(sessionKey(m), { imageBuffer, expires: Date.now() + 5 * 60 * 1000 });
        return sendMultiplierSelect(sock, m);
    }
};
