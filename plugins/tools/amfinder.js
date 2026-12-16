const https = require("https");
const amfinder = require("../../lib/amfinder");
const { proto, generateWAMessageFromContent, prepareWAMessageMedia } = require("@whiskeysockets/baileys");

const sessions = new Map();

function fetchBuffer(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(
            url,
            {
                timeout: 20000,
                headers: {
                    "User-Agent": "Mozilla/5.0"
                }
            },
            (res) => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                    return resolve(fetchBuffer(res.headers.location));
                }
                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => {
                    const buffer = Buffer.concat(chunks);
                    if (res.statusCode < 200 || res.statusCode >= 300 || !buffer.length) {
                        return reject(new Error(`HTTP ${res.statusCode}`));
                    }
                    resolve(buffer);
                });
            }
        );
        req.on("timeout", () => req.destroy(new Error("Download thumbnail timeout.")));
        req.on("error", reject);
    });
}

function extractUrl(input = "") {
    const match = String(input).match(/https?:\/\/[^\s]+/i);
    return match ? match[0] : null;
}

function sessionKey(m) {
    return `${m.chat}|${m.sender || m.chat}`;
}

function getSession(m) {
    const key = sessionKey(m);
    const session = sessions.get(key);
    if (!session) return null;
    if (Date.now() > session.expires) {
        sessions.delete(key);
        return null;
    }
    return session;
}

function pastedPresets(text, author) {
    if (!amfinder.extractPresetLinks) return [];
    return amfinder.extractPresetLinks(String(text || ""), {
        title: "Preset Alight Motion",
        source: "Komentar creator",
        detail: author ? `@${author}` : "Paste komentar",
        byAuthor: true,
        username: author || ""
    });
}

async function sendPresets(sock, m, author, presets, scannedText) {
    let caption =
        `╭━━━〔 *AM PRESET FINDER* 〕━━━╮\n` +
        `┃ 👤 *Author*   : @${author || "-"}\n` +
        (scannedText ? `┃ 💬 *Dipindai* : ${scannedText}\n` : "") +
        `┃ 📦 *Ditemukan*: ${presets.length} Preset\n` +
        `╰━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n`;
    presets.forEach((p, idx) => {
        const tags = [];
        if (p.byAuthor) tags.push("By Author");
        if (p.pinned) tags.push("Pinned");
        const tagStr = tags.length ? ` [${tags.join(", ")}]` : "";
        caption +=
            `*${idx + 1}. ${p.title || "Preset Alight Motion"}*${tagStr}\n` +
            `• *Tipe:* ${p.type ? p.type.toUpperCase() : "-"}${p.size ? ` (${p.size})` : ""}\n` +
            `• *Sumber:* ${p.detail || p.source || "-"}\n` +
            `• *Link:* ${p.url}\n\n`;
    });
    caption = caption.trim();
    const firstPreset = presets[0];
    let headerObj = { hasMediaAttachment: false };
    if (firstPreset?.thumb) {
        try {
            const thumbBuffer = await fetchBuffer(firstPreset.thumb);
            const media = await prepareWAMessageMedia(
                { image: thumbBuffer },
                { upload: sock.waUploadToServer }
            );
            if (media?.imageMessage) {
                headerObj = {
                    hasMediaAttachment: true,
                    imageMessage: media.imageMessage
                };
            }
        } catch {}
    }
    const buttons = presets.slice(0, 3).map((p, idx) => ({
        name: "cta_url",
        buttonParamsJson: JSON.stringify({
            display_text: presets.length === 1 ? "Buka Preset AM" : `Buka Preset #${idx + 1}`,
            url: p.url,
            merchant_url: p.url
        })
    }));
    if (firstPreset?.url) {
        buttons.push({
            name: "cta_copy",
            buttonParamsJson: JSON.stringify({
                display_text: "Salin Link Preset",
                copy_code: firstPreset.url
            })
        });
    }
    try {
        const interactiveMsg = generateWAMessageFromContent(
            m.chat,
            {
                viewOnceMessage: {
                    message: {
                        messageContextInfo: {
                            deviceListMetadata: {},
                            deviceListMetadataVersion: 2
                        },
                        interactiveMessage: proto.Message.InteractiveMessage.create({
                            header: headerObj,
                            body: { text: caption },
                            footer: {
                                text: `${global.botName || "ReyCodeBot"} • Alight Motion Finder`
                            },
                            nativeFlowMessage: {
                                buttons
                            }
                        })
                    }
                }
            },
            { quoted: m.raw }
        );
        await sock.relayMessage(m.chat, interactiveMsg.message, {
            messageId: interactiveMsg.key.id
        });
    } catch {
        await m.reply(caption);
    }
    await m.react("✅");
}

module.exports = {
    name: "Alight Motion Preset Finder",
    command: ["amfinder", "presetam", "caripreset", "am"],
    category: "Tools",

    async before(sock, m) {
        if (!m || m.fromMe || !m.body) return false;
        const session = getSession(m);
        if (!session) return false;
        const body = String(m.body).trim();
        if (/^[.!/]?(amfinder|presetam|caripreset|am|editam)\b/i.test(body)) return false;
        if (/^(batal|cancel)$/i.test(body)) {
            sessions.delete(sessionKey(m));
            await m.reply("✅ Sesi amfinder dibatalin ya.");
            return true;
        }
        const presets = pastedPresets(body, session.author);
        if (!presets.length) return false;
        sessions.delete(sessionKey(m));
        await sendPresets(sock, m, session.author, presets, "");
        return true;
    },

    async run(sock, m, { text, prefix, command }) {
        try {
            const rawInput = text || m.quoted?.text || "";
            const targetUrl = extractUrl(rawInput);
            if (!targetUrl) {
                return m.reply(
                    `🎬 *ALIGHT MOTION PRESET FINDER*\n\n` +
                    `Mencari link preset AM dari deskripsi, komentar creator, dan link bio creator TikTok/YouTube, otomatis.\n\n` +
                    `Contoh penggunaan:\n` +
                    `• *${prefix + command} https://vt.tiktok.com/ZSsYHr47J/*\n` +
                    `• Reply pesan yang berisi link TikTok dengan *${prefix + command}*\n` +
                    `• Reply komentar creator yang berisi link preset dengan *${prefix + command}*`
                );
            }
            if (!/tiktok\.com|youtube\.com|youtu\.be/i.test(targetUrl)) {
                const presets = pastedPresets(rawInput, "");
                if (presets.length) return sendPresets(sock, m, "-", presets, "");
                return m.reply("⚠️ Link itu bukan TikTok/YouTube dan tidak ada link preset yang dikenali.");
            }
            await m.react("🔍");
            const d = await amfinder(targetUrl);
            const presets = Array.isArray(d.presetLinks) ? d.presetLinks : [];
            const scannedComments = d.scanned?.comments ?? d.video?.stats?.comments ?? 0;
            const scannedReplies = d.scanned?.replies ?? 0;
            if (presets.length) {
                return sendPresets(sock, m, d.author, presets, `${scannedComments} komen • ${scannedReplies} balasan`);
            }
            sessions.set(sessionKey(m), { author: d.author || "", expires: Date.now() + 5 * 60 * 1000 });
            await m.react("⚠️");
            const bioLine = d.creator?.bioLink ? `\n🔗 *Link bio creator:* ${d.creator.bioLink}\n` : "";
            const reason = d.blocked
                ? `TikTok memblokir pengambilan komentar dari server bot, jadi komentar creator tidak bisa dibaca langsung.`
                : `Tidak ditemukan link preset di deskripsi, komentar, dan link bio creator.`;
            return m.reply(
                `⚠️ *Preset Belum Ketemu*\n\n` +
                `• *Author:* @${d.author || "-"}\n` +
                `• *Dipindai:* ${scannedComments} komentar & ${scannedReplies} balasan\n` +
                bioLine +
                `\n${reason}\n\n` +
                `Cara lain yang pasti bisa:\n` +
                `1. Buka video itu di aplikasi TikTok\n` +
                `2. Buka komentar creator yang berisi link preset, lalu copy komentarnya\n` +
                `3. Paste komentarnya di sini, tidak perlu reply, dalam 5 menit\n\n` +
                `Bot langsung ambil link presetnya. Batalin pakai *batal*.`
            );
        } catch (err) {
            console.error("[AMFINDER ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal mencari preset Alight Motion.\nAlasan: ${err.message}`);
        }
    }
};
