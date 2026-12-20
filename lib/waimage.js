const { downloadContentFromMessage, downloadMediaMessage } = require("@whiskeysockets/baileys");

function isImageTarget(target) {
    if (!target) return false;
    const mime = String(target.msg?.mimetype || target.mtype || "").toLowerCase();
    return Boolean(target.isImage || target.isSticker || /image\/(jpe?g|png|webp)/.test(mime));
}

async function getImageBuffer(sock, target) {
    if (!target) return null;
    if (typeof target.download === "function") {
        try {
            const buf = await target.download();
            if (Buffer.isBuffer(buf) && buf.length) return buf;
        } catch {}
    }
    const rawMsg = target.message || target.msg || target;
    let mtype = String(target.mtype || target.type || "").replace(/message/i, "").toLowerCase();
    if (/sticker|webp/.test(mtype)) mtype = "sticker";
    else if (/document/.test(mtype)) mtype = "document";
    else mtype = "image";
    const inner = rawMsg?.[`${mtype}Message`] || rawMsg?.imageMessage || rawMsg?.stickerMessage || rawMsg?.documentMessage || target.msg || rawMsg;
    if (inner && (inner.directPath || inner.url) && inner.mediaKey) {
        try {
            const stream = await downloadContentFromMessage(inner, mtype);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf.length) return buf;
        } catch {}
    }
    try {
        const realMsg = target.raw || { message: rawMsg, key: target.key || {} };
        const buf = await downloadMediaMessage(realMsg, "buffer", {}, { reuploadRequest: sock?.updateMediaMessage });
        if (Buffer.isBuffer(buf) && buf.length) return buf;
    } catch {}
    return null;
}

module.exports = { isImageTarget, getImageBuffer };
