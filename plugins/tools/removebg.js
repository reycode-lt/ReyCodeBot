const {
    downloadContentFromMessage,
    downloadMediaMessage
} = require("@whiskeysockets/baileys");
const { pixa } = require("../../lib/removebg");
const { writeExifImg } = require("../../lib/webp");

async function getImageBuffer(sock, target) {
    if (!target) return null;

    if (typeof target.download === "function") {
        try {
            const buf = await target.download();
            if (buf && Buffer.isBuffer(buf) && buf.length > 0) return buf;
        } catch {}
    }

    const rawMsg = target.message || target.msg || target;
    let mtype = String(target.mtype || target.type || "").replace(/message/i, "").toLowerCase();
    if (/sticker|webp/.test(mtype)) mtype = "sticker";
    else if (/document/.test(mtype)) mtype = "document";
    else mtype = "image";

    const innerMedia =
        rawMsg?.[`${mtype}Message`] ||
        rawMsg?.imageMessage ||
        rawMsg?.stickerMessage ||
        rawMsg?.documentMessage ||
        target.msg ||
        rawMsg;

    if (innerMedia && (innerMedia.directPath || innerMedia.url) && innerMedia.mediaKey) {
        try {
            const stream = await downloadContentFromMessage(innerMedia, mtype);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf && buf.length > 0) return buf;
        } catch {}
    }

    try {
        const realMsg = target.raw || { message: rawMsg, key: target.key || {} };
        const buf = await downloadMediaMessage(
            realMsg,
            "buffer",
            {},
            { reuploadRequest: sock?.updateMediaMessage }
        );
        if (buf && Buffer.isBuffer(buf) && buf.length > 0) return buf;
    } catch {}

    return null;
}

module.exports = {
    name: "Remove Background",
    command: ["removebg", "nobg", "rbg"],
    category: "Tools",

    async run(sock, m, { text, prefix, command }) {
        const target = m.quoted || m;
        const mime = String(target.msg?.mimetype || target.mtype || "").toLowerCase();
        const isImage =
            target.isImage ||
            target.isSticker ||
            /image\/(jpe?g|png|webp)/.test(mime);

        if (!isImage) {
            return m.reply(
                `🖼️ *REMOVE BACKGROUND*\n\n` +
                `Cara penggunaan:\n` +
                `• Kirim atau reply foto/stiker dengan caption *${prefix + command}*\n` +
                `• Tambahkan *sticker* (contoh: *${prefix + command} sticker*) untuk langsung mengubah hasilnya menjadi stiker transparan.`
            );
        }

        await m.react("⏳");

        try {
            const inputBuffer = await getImageBuffer(sock, target);
            if (!inputBuffer || !inputBuffer.length) {
                await m.react("❌");
                return m.reply("❌ Gagal mengunduh gambar dari WhatsApp. Pastikan media belum expired.");
            }

            const resultPng = await pixa(inputBuffer);
            const asSticker = /\b(s|stiker|sticker)\b/i.test(String(text || ""));

            if (asSticker) {
                const webpSticker = await writeExifImg(resultPng, {
                    packname: global.botName || "ReyCodeBot",
                    author: global.ownerName || "ReyCodeDGTL"
                });
                await sock.sendMessage(
                    m.chat,
                    { sticker: webpSticker },
                    { quoted: m.raw }
                );
            } else {
                await sock.sendMessage(
                    m.chat,
                    {
                        image: resultPng,
                        mimetype: "image/png",
                        caption: `✅ Background berhasil dihapus!\n_Tip: Gunakan *${prefix + command} sticker* untuk hasil format stiker._`
                    },
                    { quoted: m.raw }
                );
            }

            await m.react("✅");
        } catch (err) {
            console.error("[REMOVEBG ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal menghapus background:\n${err.message || String(err)}`);
        }
    }
};


