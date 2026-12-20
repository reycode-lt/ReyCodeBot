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
const RATIOS = [
    { id: "1:1", label: "1:1 Kotak", description: "Persegi, cocok buat profil/feed" },
    { id: "16:9", label: "16:9 Landscape", description: "Lebar, cocok buat wallpaper/banner" },
    { id: "9:16", label: "9:16 Portrait", description: "Tegak, cocok buat story/status" },
    { id: "4:3", label: "4:3 Landscape", description: "Lebar klasik" },
    { id: "3:4", label: "3:4 Portrait", description: "Tegak klasik" },
    { id: "3:2", label: "3:2 Landscape", description: "Lebar foto kamera" },
    { id: "2:3", label: "2:3 Portrait", description: "Tegak foto kamera" }
];
const QUALITIES = [
    { id: "1K", label: "1K Standar", description: "Cepat, ukuran standar" },
    { id: "2K", label: "2K HD", description: "Lebih tajam, proses lebih lama" },
    { id: "4K", label: "4K Ultra", description: "Paling tajam, proses paling lama" }
];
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
        if (RATIOS.some((item) => item.id === value)) aspectRatio = value;
        return "";
    });
    prompt = prompt.replace(/--quality\s+(1K|2K|4K)/i, (_, value) => {
        quality = value.toUpperCase();
        return "";
    });
    return { prompt: prompt.replace(/\s+/g, " ").trim(), aspectRatio, quality };
}

async function sendSelect(sock, m, caption, title, sectionTitle, rows, fallbackCommands) {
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
                                        title,
                                        sections: [{ title: sectionTitle, rows }]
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
        await m.reply(caption + "\n\n" + fallbackCommands.map((cmd) => `• *${cmd}*`).join("\n"));
    }
}

async function sendModelSelect(sock, m, session) {
    const caption =
        `🍌 *NANO BANANA*\n\n` +
        `Mode: *${session.mode === "editimg" ? "Edit Gambar" : "Text to Image"}*\n` +
        `Prompt: _${session.prompt.slice(0, 180)}_\n\n` +
        `1️⃣ Pilih modelnya dulu ya, tap tombol di bawah.`;
    const rows = MODELS.map((model) => ({
        title: `🍌 ${model.label}`,
        description: model.description,
        id: `nanobanana pilih ${model.id}`
    }));
    return sendSelect(sock, m, caption, "🍌 Pilih Model", "Model NanoBanana", rows, MODELS.map((model) => `nanobanana pilih ${model.id}`));
}

async function sendRatioSelect(sock, m, session) {
    const caption =
        `🍌 *NANO BANANA*\n\n` +
        `Model: *${session.model}*\n` +
        `Prompt: _${session.prompt.slice(0, 180)}_\n\n` +
        `2️⃣ Pilih Aspect Ratio-nya ya, tap tombol di bawah.`;
    const rows = RATIOS.map((ratio) => ({
        title: `📐 ${ratio.label}`,
        description: ratio.description,
        id: `nanobanana ratio ${ratio.id}`
    }));
    return sendSelect(sock, m, caption, "📐 Pilih Aspect Ratio", "Aspect Ratio", rows, RATIOS.map((ratio) => `nanobanana ratio ${ratio.id}`));
}

async function sendQualitySelect(sock, m, session) {
    const caption =
        `🍌 *NANO BANANA*\n\n` +
        `Model: *${session.model}*\n` +
        `Aspect Ratio: *${session.aspectRatio}*\n` +
        `Prompt: _${session.prompt.slice(0, 180)}_\n\n` +
        `3️⃣ Terakhir pilih Quality-nya ya, tap tombol di bawah.`;
    const rows = QUALITIES.map((quality) => ({
        title: `✨ Quality ${quality.label}`,
        description: quality.description,
        id: `nanobanana quality ${quality.id}`
    }));
    return sendSelect(sock, m, caption, "✨ Pilih Quality", "Quality", rows, QUALITIES.map((quality) => `nanobanana quality ${quality.id}`));
}

async function generate(sock, m, session, model) {
    model = model || session.model;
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
    description: "Bikin/edit gambar AI NanoBanana pakai ReyCode API, pilih model, aspect ratio, quality single select",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw.split(/\s+/);
        const stage = String(parts[0] || "").toLowerCase();
        if (["pilih", "ratio", "quality"].includes(stage)) {
            const key = sessionKey(m);
            const session = sessions.get(key);
            if (!session || Date.now() > session.expires) {
                sessions.delete(key);
                return m.reply(`⚠️ Sesinya sudah habis, kirim ulang ya.\nContoh: *${prefix + command} kucing lucu pakai kacamata*`);
            }
            if (stage === "pilih") {
                const model = String(parts[1] || "").toLowerCase();
                if (!MODELS.some((item) => item.id === model)) return m.reply("⚠️ Modelnya nggak dikenal ya.");
                session.model = model;
                session.expires = Date.now() + 5 * 60 * 1000;
                sessions.set(key, session);
                if (session.ratioChosen) return sendQualitySelect(sock, m, session);
                return sendRatioSelect(sock, m, session);
            }
            if (stage === "ratio") {
                const ratio = String(parts[1] || "");
                if (!RATIOS.some((item) => item.id === ratio)) return m.reply("⚠️ Aspect Ratio-nya nggak dikenal ya.");
                session.aspectRatio = ratio;
                session.ratioChosen = true;
                session.expires = Date.now() + 5 * 60 * 1000;
                sessions.set(key, session);
                if (!session.model) return sendModelSelect(sock, m, session);
                if (session.qualityChosen) {
                    sessions.delete(key);
                    return generate(sock, m, session, session.model);
                }
                return sendQualitySelect(sock, m, session);
            }
            const quality = String(parts[1] || "").toUpperCase();
            if (!QUALITIES.some((item) => item.id === quality)) return m.reply("⚠️ Quality-nya nggak dikenal ya.");
            session.quality = quality;
            session.qualityChosen = true;
            sessions.delete(key);
            return generate(sock, m, session, session.model);
        }
        const directModel = MODELS.find((item) => item.id === String(parts[0] || "").toLowerCase());
        const promptRaw = directModel ? raw.slice(parts[0].length).trim() : raw;
        const options = parseOptions(promptRaw);
        if (!options.prompt) {
            return m.reply(
                `🍌 *NANO BANANA*\n\n` +
                `Text to Image:\n• *${prefix + command} kucing lucu pakai kacamata*\n\n` +
                `Edit Gambar:\n• Reply/kirim foto dengan caption *${prefix + command} ubah jadi gaya anime*\n\n` +
                `Habis itu pilih Model, Aspect Ratio, dan Quality dari single select.\n` +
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
            ratioChosen: /--ratio\s/i.test(promptRaw),
            qualityChosen: /--quality\s/i.test(promptRaw),
            aspectRatio: options.aspectRatio,
            quality: options.quality,
            mode: hasImage ? "editimg" : "text2img",
            imageBuffer,
            expires: Date.now() + 5 * 60 * 1000
        };
        if (directModel) session.model = directModel.id;
        sessions.set(sessionKey(m), session);
        if (!session.model) return sendModelSelect(sock, m, session);
        if (!session.ratioChosen) return sendRatioSelect(sock, m, session);
        if (!session.qualityChosen) return sendQualitySelect(sock, m, session);
        sessions.delete(sessionKey(m));
        return generate(sock, m, session, session.model);
    }
};
