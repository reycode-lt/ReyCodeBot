const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const { postForm, getJson, downloadResult } = require("./reycodeapi");
const { isImageTarget, getImageBuffer } = require("./waimage");

const active = new Set();
const cooldown = new Map();

function sessionKey(m) {
    return `${m.chat}|${m.sender || m.chat}`;
}

function errorMessage(err) {
    if (err && err.status === 401) return "API key ReyCode tidak valid atau belum dipasang di config bot.";
    if (err && err.status === 429) return "Kuota ReyCode API hari ini habis, coba lagi besok ya.";
    return (err && err.message) || String(err);
}

async function guard(m, label) {
    const sender = m.sender || m.chat;
    if (active.has(sender)) {
        await m.reply(`⏳ Sabar ya, ${label} sebelumnya masih diproses.`);
        return null;
    }
    const last = cooldown.get(sender) || 0;
    if (Date.now() - last < 5000) {
        await m.reply("⏳ Tunggu sebentar, baru saja pakai fitur ini.");
        return null;
    }
    cooldown.set(sender, Date.now());
    active.add(sender);
    return sender;
}

function release(sender) {
    if (sender) active.delete(sender);
}

async function photoBuffer(sock, m) {
    const target = m.quoted || m;
    if (!isImageTarget(target)) return null;
    const buffer = await getImageBuffer(sock, target);
    if (!buffer || !buffer.length) throw new Error("Gagal mengunduh gambar dari WhatsApp.");
    if (buffer.length > 10 * 1024 * 1024) throw new Error("Gambar maksimal 10 MB ya.");
    return buffer;
}

async function sendCanvasImage(sock, m, options) {
    const sender = await guard(m, options.label);
    if (!sender) return;
    try {
        await m.react("⏳");
        const result = await postForm(options.path, options.fields || {}, options.file || null, options.extraFiles || null);
        const buffer = await downloadResult(result);
        if (!buffer || !buffer.length) throw new Error("Hasil gambar dari API kosong.");
        await sock.sendMessage(m.chat, { image: buffer, caption: options.caption }, { quoted: m.raw });
        await m.react("✅");
        return result;
    } catch (err) {
        console.error(`[${options.label.toUpperCase()} ERROR]`, err);
        await m.react("❌");
        return m.reply(`❌ Gagal ${options.label}:\n${errorMessage(err)}`);
    } finally {
        release(sender);
    }
}

async function sendCanvasGetImage(sock, m, options) {
    const sender = await guard(m, options.label);
    if (!sender) return;
    try {
        await m.react("⏳");
        const result = await getJson(options.path, options.params || {}, options.timeoutMs || 120000);
        const buffer = await downloadResult(result);
        if (!buffer || !buffer.length) throw new Error("Hasil gambar dari API kosong.");
        await sock.sendMessage(m.chat, { image: buffer, caption: options.caption }, { quoted: m.raw });
        await m.react("✅");
        return result;
    } catch (err) {
        console.error(`[${options.label.toUpperCase()} ERROR]`, err);
        await m.react("❌");
        return m.reply(`❌ Gagal ${options.label}:\n${errorMessage(err)}`);
    } finally {
        release(sender);
    }
}

async function sendSelect(sock, m, options) {
    try {
        const interactiveMsg = generateWAMessageFromContent(
            m.chat,
            {
                viewOnceMessage: {
                    message: {
                        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                        interactiveMessage: proto.Message.InteractiveMessage.create({
                            header: { hasMediaAttachment: false },
                            body: { text: options.caption },
                            footer: { text: `Powered by ${global.ownerName || "ReyCodeDGTL"}` },
                            nativeFlowMessage: {
                                buttons: [{
                                    name: "single_select",
                                    buttonParamsJson: JSON.stringify({
                                        title: options.title,
                                        sections: [{ title: options.section, rows: options.rows }]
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
        console.error("[CANVAS SELECT ERROR]", err);
        await m.reply(options.caption + "\n\n" + options.fallback.map((cmd) => `• *${cmd}*`).join("\n"));
    }
}

module.exports = { sessionKey, errorMessage, guard, release, photoBuffer, sendCanvasImage, sendCanvasGetImage, sendSelect };
