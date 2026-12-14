const { downloadContentFromMessage, downloadMediaMessage } = require("@whiskeysockets/baileys");

function unwrapQuotedMessage(quoted) {
    let msg = quoted?.message || quoted?.msg || {};
    for (let i = 0; i < 10 && msg; i++) {
        if (msg.viewOnceMessage?.message) {
            msg = msg.viewOnceMessage.message;
            continue;
        }
        if (msg.viewOnceMessageV2?.message) {
            msg = msg.viewOnceMessageV2.message;
            continue;
        }
        if (msg.viewOnceMessageV2Extension?.message) {
            msg = msg.viewOnceMessageV2Extension.message;
            continue;
        }
        if (msg.ephemeralMessage?.message) {
            msg = msg.ephemeralMessage.message;
            continue;
        }
        break;
    }
    return msg || {};
}

async function downloadViewOnceBuffer(sock, quoted, innerMsg) {
    if (typeof quoted?.download === "function") {
        try {
            const buf = await quoted.download();
            if (Buffer.isBuffer(buf) && buf.length > 0) return buf;
        } catch {}
    }

    const mediaMap = [
        { prop: innerMsg?.imageMessage, type: "image" },
        { prop: innerMsg?.videoMessage, type: "video" },
        { prop: innerMsg?.audioMessage, type: "audio" },
        { prop: innerMsg?.documentMessage, type: "document" }
    ];

    for (const item of mediaMap) {
        if (item.prop && (item.prop.directPath || item.prop.url) && item.prop.mediaKey) {
            try {
                const stream = await downloadContentFromMessage(item.prop, item.type);
                const chunks = [];
                for await (const chunk of stream) chunks.push(chunk);
                const buf = Buffer.concat(chunks);
                if (buf.length > 0) return buf;
            } catch {}
        }
    }

    const realMsg = quoted?.raw || {
        key: quoted?.key || {},
        message: quoted?.message || innerMsg || {}
    };
    const buf = await downloadMediaMessage(
        realMsg,
        "buffer",
        {},
        { reuploadRequest: sock?.updateMediaMessage }
    );
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
        throw new Error("Gagal download media");
    }
    return buf;
}

module.exports = {
    name: "Read View Once",
    command: ["rvo", "readvo", "readviewonce", "readview"],
    category: "Tools",

    async run(sock, m, { prefix, command }) {
        const quoted = m.quoted;
        if (!quoted) {
            return m.reply(
                `Reply pesan sekali lihat (view once) untuk membukanya.\n\nContoh: *${prefix + command}* (reply pesan view once)`
            );
        }

        const innerMsg = unwrapQuotedMessage(quoted);
        const mediaObj =
            innerMsg.imageMessage ||
            innerMsg.videoMessage ||
            innerMsg.audioMessage ||
            innerMsg.documentMessage ||
            null;

        const hasViewOnceFlag = Boolean(
            quoted.isViewOnce ||
            quoted.msg?.viewOnce ||
            quoted.message?.viewOnceMessage ||
            quoted.message?.viewOnceMessageV2 ||
            quoted.message?.viewOnceMessageV2Extension ||
            mediaObj?.viewOnce
        );

        if (!hasViewOnceFlag && !quoted.isMedia && !mediaObj) {
            return m.reply("❌ Reply pesan view once (sekali lihat) untuk membukanya.");
        }

        await m.react("⏱️");

        try {
            const originalCaption =
                mediaObj?.caption ||
                quoted.message?.[quoted.type]?.caption ||
                quoted.body ||
                "";

            const buffer = await downloadViewOnceBuffer(sock, quoted, innerMsg);
            const caption = originalCaption ? `\`Pesan :\`\n> ${originalCaption}` : "";

            if (quoted.isImage || innerMsg.imageMessage) {
                await sock.sendMessage(
                    m.chat,
                    {
                        image: buffer,
                        caption
                    },
                    { quoted: m.raw }
                );
            } else if (quoted.isVideo || innerMsg.videoMessage) {
                await sock.sendMessage(
                    m.chat,
                    {
                        video: buffer,
                        caption
                    },
                    { quoted: m.raw }
                );
            } else if (quoted.isAudio || innerMsg.audioMessage) {
                const audioProp = innerMsg.audioMessage || quoted.message?.[quoted.type] || {};
                await sock.sendMessage(
                    m.chat,
                    {
                        audio: buffer,
                        mimetype: audioProp.mimetype || "audio/mpeg",
                        ptt: Boolean(audioProp.ptt)
                    },
                    { quoted: m.raw }
                );
            } else {
                const docProp = innerMsg.documentMessage || quoted.message?.[quoted.type] || {};
                const rawMime = docProp.mimetype || "application/octet-stream";
                const ext =
                    docProp.fileName?.split(".").pop() ||
                    rawMime.split("/")[1] ||
                    quoted.type?.replace("Message", "").toLowerCase() ||
                    "bin";

                await sock.sendMessage(
                    m.chat,
                    {
                        document: buffer,
                        fileName: docProp.fileName || `rvo_${Date.now()}.${ext}`,
                        mimetype: rawMime,
                        caption: caption || "📎 View once media"
                    },
                    { quoted: m.raw }
                );
            }

            await m.react("✅");
        } catch (e) {
            await m.react("☢");
            let msg = e.message || String(e);
            if (
                msg.includes("Gagal download") ||
                msg.includes("decrypt") ||
                msg.includes("download") ||
                msg.includes("Timeout") ||
                msg.includes("404") ||
                msg.includes("Gone")
            ) {
                msg =
                    "Media sudah kadaluarsa atau sudah dihapus dari server WhatsApp.\n\n_Pesan View Once yang terlalu lama atau sering dibuka biasanya akan otomatis hangus dari sistem WhatsApp dan tidak bisa diunduh lagi._";
            }
            return m.reply(`❌ *Gagal Membuka View Once*\n\n> ${msg}`);
        }
    }
};


