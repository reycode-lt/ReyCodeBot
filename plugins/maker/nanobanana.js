const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const { postForm, downloadResult } = require("../../lib/reycodeapi");
const { isImageTarget, getImageBuffer } = require("../../lib/waimage");

const MODELS = [
    { id: "nano-banana", label: "Nano Banana", description: "Model standar, cepat" },
    { id: "nano-banana-pro", label: "Nano Banana Pro", description: "Model pro, hasil lebih detail" },
    { id: "nano-banana-2", label: "Nano Banana 2", description: "Generasi 2" },
    { id: "nano-banana-2-lite", label: "Nano Banana 2 Lite", description: "Generasi 2 versi lite" },
    { id: "nano-banana-2.1", label: "Nano Banana 2.1", description: "Generasi 2.1" },
    { id: "nano-banana-3", label: "Nano Banana 3", description: "Generasi 3 terbaru" }
];
const RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"];
const sessions = new Map();
const active = new Set();

function sessionKey(m) {
    return `${m.chat}|${m.sender || m.chat}`;
}

function parseOptions(raw) {
    let prompt = String(raw || "").trim();
    let aspectRatio = "1:1";
    let quality = "1K";
    prompt = prompt.replace(/--ratio\s+(\S+)/i, (_, value) => {
        if (RATIOS.includes(value)) aspectRatio = value;
        return "";
    });
    prompt = prompt.replace(/--quality\s+(1K|2K|4K)/i, (_, value) => {
        quality = value.toUpperCase();
        return "";
    });
    return { prompt: prompt.replace(/\s+/g, " ").trim(), aspectRatio, quality };
}

async function sendModelSelect(sock, m, session) {
    const caption =
        `🍌 *NANO BANANA*\n\n` +
        `Mode: *${session.mode === "editimg" ? "Edit Gambar" : "Text to Image"}*\n` +
        `Prompt: _${session.prompt.slice(0, 180)}_\n\n` +
        `Pilih modelnya ya, tap tombol di bawah.`;
    const rows = MODELS.map((model) => ({
        title: `🍌 ${model.label}`,
        description: model.description,
        id: `nanobanana pilih ${model.id}`
    }));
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
                                        title: "🍌 Pilih Model",
                                        sections: [{ title: "Model NanoBanana", rows }]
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
        console.error("[NANOBANANA SELECT ERROR]", err);
        await m.reply(caption + "\n\n" + MODELS.map((model) => `• *nanobanana pilih ${model.id}*`).join("\n"));
    }
}

async function generate(sock, m, session, model) {
    const sender = m.sender || m.chat;
    if (active.has(sender)) return m.reply("⏳ Sabar ya, NanoBanana sebelumnya masih diproses.");
    active.add(sender);
    try {
        await m.react("⏳");
        await sock.sendMessage(m.chat, { text: `⏳ Lagi bikin gambar pakai *${model}*, tunggu 30-120 detik ya...` }, { quoted: m.raw });
        const result = await postForm("/canvas/nanobanana", {
            prompt: session.prompt,
            mode: session.mode,
            model,
            aspectRatio: session.aspectRatio,
            quality: session.quality
        }, session.mode === "editimg" ? session.imageBuffer : null);
        const buffer = await downloadResult(result);
        await sock.sendMessage(m.chat, {
            image: buffer,
            caption:
                `✅ *NanoBanana selesai!*\n` +
                `🍌 Model: ${result.model || model}\n` +
                `🖼️ Mode: ${session.mode === "editimg" ? "Edit Gambar" : "Text to Image"}\n` +
                `📐 Rasio: ${result.aspectRatio || session.aspectRatio} • Quality: ${result.quality || session.quality}\n` +
                `✏️ Prompt: ${session.prompt.slice(0, 300)}`
        }, { quoted: m.raw });
        await m.react("✅");
    } catch (err) {
        console.error("[NANOBANANA ERROR]", err);
        await m.react("❌");
        return m.reply(`❌ Gagal NanoBanana:\n${err.message || String(err)}`);
    } finally {
        active.delete(sender);
    }
}

module.exports = {
    name: "NanoBanana",
    command: ["nanobanana", "nano", "nb"],
    category: "Maker",
    description: "Bikin/edit gambar AI NanoBanana pakai ReyCode API, pilih model single select",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw.split(/\s+/);
        if (parts[0] && parts[0].toLowerCase() === "pilih") {
            const model = String(parts[1] || "").toLowerCase();
            if (!MODELS.some((item) => item.id === model)) {
                return m.reply("⚠️ Modelnya nggak dikenal ya.");
            }
            const key = sessionKey(m);
            const session = sessions.get(key);
            if (!session || Date.now() > session.expires) {
                sessions.delete(key);
                return m.reply(`⚠️ Sesinya sudah habis, kirim ulang ya.\nContoh: *${prefix + command} kucing lucu pakai kacamata*`);
            }
            sessions.delete(key);
            return generate(sock, m, session, model);
        }
        const directModel = MODELS.find((item) => item.id === String(parts[0] || "").toLowerCase());
        const promptRaw = directModel ? raw.slice(parts[0].length).trim() : raw;
        const options = parseOptions(promptRaw);
        if (!options.prompt) {
            return m.reply(
                `🍌 *NANO BANANA*\n\n` +
                `Text to Image:\n• *${prefix + command} kucing lucu pakai kacamata*\n\n` +
                `Edit Gambar:\n• Reply/kirim foto dengan caption *${prefix + command} ubah jadi gaya anime*\n\n` +
                `Habis itu pilih modelnya dari single select.\n` +
                `Opsi: *--ratio 9:16* dan *--quality 2K*`
            );
        }
        const target = m.quoted || m;
        const hasImage = isImageTarget(target);
        let imageBuffer = null;
        if (hasImage) {
            imageBuffer = await getImageBuffer(sock, target);
            if (!imageBuffer || !imageBuffer.length) return m.reply("❌ Gagal mengunduh gambar dari WhatsApp.");
            if (imageBuffer.length > 10 * 1024 * 1024) return m.reply("⚠️ Gambar maksimal 10 MB ya.");
        }
        const session = {
            prompt: options.prompt,
            aspectRatio: options.aspectRatio,
            quality: options.quality,
            mode: hasImage ? "editimg" : "text2img",
            imageBuffer,
            expires: Date.now() + 5 * 60 * 1000
        };
        if (directModel) return generate(sock, m, session, directModel.id);
        sessions.set(sessionKey(m), session);
        return sendModelSelect(sock, m, session);
    }
};
