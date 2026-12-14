const https = require("https");
const { proto, generateWAMessageFromContent, prepareWAMessageMedia } = require("@whiskeysockets/baileys");

const API_URL = "https://apiii-xrina.my.id/search/amfinder";

function requestJSON(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(
            url,
            {
                timeout: 45000,
                headers: {
                    Accept: "application/json",
                    "User-Agent": "Mozilla/5.0"
                }
            },
            (res) => {
                let data = "";
                res.on("data", (chunk) => {
                    data += chunk;
                });
                res.on("end", () => {
                    try {
                        const json = JSON.parse(data);
                        if (res.statusCode < 200 || res.statusCode >= 300) {
                            return reject(new Error(`HTTP ${res.statusCode}`));
                        }
                        resolve(json);
                    } catch {
                        reject(new Error("Respons API tidak valid."));
                    }
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Request timeout.")));
        req.on("error", reject);
    });
}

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

module.exports = {
    name: "Alight Motion Preset Finder",
    command: ["amfinder", "presetam", "caripreset", "am"],
    category: "Tools",

    async run(sock, m, { text, prefix, command }) {
        try {
            const rawInput = text || m.quoted?.text || "";
            const targetUrl = extractUrl(rawInput);

            if (!targetUrl) {
                return m.reply(
                    `🎬 *ALIGHT MOTION PRESET FINDER*\n\n` +
                    `Mencari link preset AM dari komentar/balasan video TikTok.\n\n` +
                    `Contoh penggunaan:\n` +
                    `• *${prefix + command} https://vt.tiktok.com/ZSsYHr47J/*\n` +
                    `• Reply pesan yang berisi link TikTok dengan *${prefix + command}*`
                );
            }

            await m.react("🔍");

            const response = await requestJSON(`${API_URL}?url=${encodeURIComponent(targetUrl)}`);

            if (!response.status || !response.data) {
                await m.react("❌");
                return m.reply("❌ Gagal memindai komentar video tersebut. Pastikan link valid dan tidak privat.");
            }

            const d = response.data;
            const presets = Array.isArray(d.presetLinks) ? d.presetLinks : [];
            const scannedComments = d.scanned?.comments ?? d.video?.stats?.comments ?? 0;
            const scannedReplies = d.scanned?.replies ?? 0;

            if (!presets.length) {
                await m.react("❌");
                return m.reply(
                    `⚠️ *Preset Tidak Ditemukan*\n\n` +
                    `• *Author:* @${d.author || "-"}\n` +
                    `• *Dipindai:* ${scannedComments} komentar & ${scannedReplies} balasan\n\n` +
                    `_Tidak ditemukan link preset Alight Motion di kolom komentar video ini._`
                );
            }

            let caption =
                `╭━━━〔 *AM PRESET FINDER* 〕━━━╮\n` +
                `┃ 👤 *Author*   : @${d.author || "-"}\n` +
                `┃ 💬 *Dipindai* : ${scannedComments} komen • ${scannedReplies} balasan\n` +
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

            await m.react("✅");
        } catch (err) {
            console.error("[AMFINDER ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal mencari preset Alight Motion.\nAlasan: ${err.message}`);
        }
    }
};


