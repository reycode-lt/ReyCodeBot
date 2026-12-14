const { downloadContentFromMessage, downloadMediaMessage } = require("@whiskeysockets/baileys");
const { img2img, CONFIG } = require("../../lib/img2img");

const withTimeout = (promise, ms, msg = "Timeout") =>
    Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(msg)), ms))]);

async function getSafeImageBuffer(sock, target) {
    if (!target) return null;

    if (typeof target.download === "function") {
        try {
            const buf = await withTimeout(target.download(), 15000, "Download gambar timeout");
            if (Buffer.isBuffer(buf) && buf.length > 0) return buf;
        } catch {}
    }

    const rawMsg = target.message || target.msg || target;
    const innerImg = rawMsg?.imageMessage || target.msg || rawMsg;

    if (innerImg && (innerImg.directPath || innerImg.url) && innerImg.mediaKey) {
        try {
            const stream = await downloadContentFromMessage(innerImg, "image");
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf.length > 0) return buf;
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
        if (Buffer.isBuffer(buf) && buf.length > 0) return buf;
    } catch {}

    return null;
}

module.exports = {
    name: "Image to Image AI",
    command: ["img2img", "i2i", "editfoto"],
    category: "Maker",

    async run(sock, m, { text, prefix, command }) {
        const target = m.quoted || m;
        const mime = String(target.msg?.mimetype || target.mtype || "").toLowerCase();
        const isImage = target.isImage || /image\/(jpe?g|png|webp)/.test(mime);

        if (!isImage) {
            return m.reply(
                `🎨 *IMAGE TO IMAGE AI*\n\n` +
                `Reply atau kirim gambar dengan prompt:\n` +
                `• *${prefix + command} ubah warna rambutnya jadi putih*\n` +
                `• *${prefix + command} gaya anime cyberpunk neon*\n\n` +
                `_Jika prompt dikosongkan, akan memakai prompt default:_ *"${CONFIG.defaultPrompt}"*`
            );
        }

        const prompt = String(text || "").trim() || CONFIG.defaultPrompt;

        await m.react("⏳");

        try {
            const inputBuffer = await getSafeImageBuffer(sock, target);
            if (!inputBuffer || !inputBuffer.length) {
                await m.react("❌");
                return m.reply("❌ Gagal mengunduh gambar dari WhatsApp.");
            }

            const res = await img2img(inputBuffer, prompt);
            const proxyInfo = res.proxy?.url
                ? `${res.proxy.url} (${res.proxy.country || "-"}, ${res.proxy.speed || "-"})`
                : "Direct / Tanpa Proxy";

            await sock.sendMessage(
                m.chat,
                {
                    image: res.buffer,
                    caption:
                        `🎨 *IMAGE TO IMAGE SELESAI*\n\n` +
                        `📝 *Prompt* : ${res.prompt}\n` +
                        `🌐 *Proxy*  : ${proxyInfo}\n` +
                        `🆔 *Job ID* : \`${res.job_id}\``
                },
                { quoted: m.raw }
            );

            await m.react("✅");
        } catch (err) {
            console.error("[IMG2IMG ERROR]", err);
            await m.react("❌");
            const rawMsg = err?.message || String(err);
            const friendlyMsg = /usage limit has been reached|code":403/i.test(rawMsg)
                ? "Kuota harian server AI sudah habis untuk hari ini, silakan coba lagi besok."
                : rawMsg;
            return m.reply(`❌ Gagal memproses gambar:\n${friendlyMsg}`);
        }
    }
};


