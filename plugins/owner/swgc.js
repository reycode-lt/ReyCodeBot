const { downloadContentFromMessage, prepareWAMessageMedia, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const crypto = require("crypto");

module.exports = {
    name: "SWGC",
    command: ["swgb", "swgc", "swgch"],
    category: "Owner",
    ownerOnly: true,
    groupOnly: true,

    async run(sock, m, { text, prefix, command, isOwner }) {
        const Reply = (txt) => m.reply(txt);
        const reaction = async (emoji) => {
            try {
                await sock.sendMessage(m.chat, { react: { text: emoji, key: m.key } });
            } catch (e) {}
        };

        if (!isOwner) return Reply("❌ Khusus owner!");
        if (!m.isGroup) return Reply("❌ Fitur ini hanya dapat digunakan di dalam grup!");

        const q = m.quoted ? m.quoted : null;
        const botJid = sock.user?.id ? sock.user.id.split(":")[0] + "@s.whatsapp.net" : sock.user?.jid;
        const mime = q ? ((q.msg || q).mimetype || "") : "";
        const mtype = q ? (q.mtype || "") : "";

        const isImage = /image/i.test(mime) || mtype === "imageMessage";
        const isVideo = /video/i.test(mime) || mtype === "videoMessage";
        const isAudio = /audio/i.test(mime) || mtype === "audioMessage";
        const isMedia = isImage || isVideo || isAudio;

        if (!isMedia) {
            let statusText = text ? text.trim() : (q ? (q.text || "") : "");

            if (!statusText) {
                return Reply(`❌ Masukkan teks atau reply ke foto/video/audio!\n\n*Contoh:* ${prefix}${command} Halo warga grup!`);
            }

            try {
                await reaction("⏳");
                const messageSecret = crypto.randomBytes(32);

                const waMsg = generateWAMessageFromContent(
                    m.chat,
                    {
                        messageContextInfo: { messageSecret },
                        groupStatusMessageV2: {
                            message: {
                                extendedTextMessage: {
                                    text: statusText,
                                    font: 6,
                                    textArgb: 0xffffffff,
                                    backgroundArgb: 0xff505050,
                                    contextInfo: {
                                        forwardingScore: 0,
                                        featureEligibilities: {
                                            canBeReshared: true,
                                            canReceiveMultiReact: true
                                        },
                                        statusSourceType: "TEXT",
                                        statusAttributions: [{ type: 10 }],
                                        statusAudienceMetadata: {
                                            audienceType: "CLOSE_FRIENDS"
                                        }
                                    }
                                }
                            }
                        }
                    },
                    { userJid: botJid }
                );

                await sock.relayMessage(m.chat, waMsg.message, { messageId: waMsg.key.id });

                await reaction("✅");
                return Reply(`✅ Status grup teks (Rounded Font) berhasil di-upload!\n\n*Isi Teks:* ${statusText}`);

            } catch (err) {
                console.error("[ERROR SWGB TEXT]", err);
                await reaction("❌");
                return Reply("❌ Gagal upload status teks: " + (err.message || "Error internal"));
            }
        }

        let mediaType = isImage ? "image" : isVideo ? "video" : "audio";
        let mediaMessage = q.msg || q;
        if (q.message) {
            let rawMsg = q.message;
            if (rawMsg.viewOnceMessage?.message) rawMsg = rawMsg.viewOnceMessage.message;
            if (rawMsg.viewOnceMessageV2?.message) rawMsg = rawMsg.viewOnceMessageV2.message;
            if (rawMsg.ephemeralMessage?.message) rawMsg = rawMsg.ephemeralMessage.message;

            if (mediaType === "image" && rawMsg.imageMessage) mediaMessage = rawMsg.imageMessage;
            if (mediaType === "video" && rawMsg.videoMessage) mediaMessage = rawMsg.videoMessage;
            if (mediaType === "audio" && rawMsg.audioMessage) mediaMessage = rawMsg.audioMessage;
        }

        try {
            await reaction("⏳");
            let buffer;
            if (typeof q.download === "function") {
                buffer = await q.download();
            } else {
                const stream = await downloadContentFromMessage(mediaMessage, mediaType);
                let buffers = [];
                for await (const chunk of stream) {
                    buffers.push(chunk);
                }
                buffer = Buffer.concat(buffers);
            }

            if (!buffer || buffer.length === 0) throw new Error("Gagal mengunduh media dari pesan");

            let mediaContent = {};
            if (mediaType === "image") {
                mediaContent = { image: buffer };
            } else if (mediaType === "video") {
                mediaContent = { video: buffer, mimetype: "video/mp4" };
            } else if (mediaType === "audio") {
                mediaContent = { audio: buffer, mimetype: "audio/mp4" };
            }

            const prepared = await prepareWAMessageMedia(mediaContent, {
                upload: sock.waUploadToServer
            });

            let userCaption = text ? text.trim() : "";
            if (userCaption.includes("|")) {
                userCaption = userCaption.split("|")[1].trim();
            }
            const finalCaption = userCaption || mediaMessage.caption || q.text || "";

            let messagePayload;
            if (mediaType === "image") {
                messagePayload = {
                    imageMessage: {
                        ...prepared.imageMessage,
                        caption: finalCaption,
                        contextInfo: {
                            forwardingScore: 0,
                            featureEligibilities: {
                                canBeReshared: true,
                                canReceiveMultiReact: true
                            },
                            statusSourceType: "IMAGE",
                            statusAttributions: [{ type: 10 }],
                            statusAudienceMetadata: {
                                audienceType: "CLOSE_FRIENDS"
                            }
                        }
                    }
                };
            } else if (mediaType === "video") {
                messagePayload = {
                    videoMessage: {
                        ...prepared.videoMessage,
                        caption: finalCaption,
                        mimetype: "video/mp4",
                        contextInfo: {
                            forwardingScore: 0,
                            featureEligibilities: {
                                canBeReshared: true,
                                canReceiveMultiReact: true
                            },
                            statusSourceType: "VIDEO",
                            statusAttributions: [{ type: 10 }],
                            statusAudienceMetadata: {
                                audienceType: "CLOSE_FRIENDS"
                            }
                        }
                    }
                };
            } else if (mediaType === "audio") {
                messagePayload = {
                    audioMessage: {
                        ...prepared.audioMessage,
                        mimetype: "audio/mp4",
                        ptt: false,
                        contextInfo: {
                            forwardingScore: 0,
                            featureEligibilities: {
                                canBeReshared: true,
                                canReceiveMultiReact: true
                            },
                            statusSourceType: "AUDIO",
                            statusAttributions: [{ type: 10 }],
                            statusAudienceMetadata: {
                                audienceType: "CLOSE_FRIENDS"
                            }
                        }
                    }
                };
            }

            const messageSecret = crypto.randomBytes(32);
            const waMsg = generateWAMessageFromContent(
                m.chat,
                {
                    messageContextInfo: { messageSecret },
                    groupStatusMessageV2: {
                        message: messagePayload
                    }
                },
                {
                    userJid: botJid
                }
            );

            await sock.relayMessage(
                m.chat,
                waMsg.message,
                {
                    messageId: waMsg.key.id
                }
            );

            await reaction("✅");
        } catch (err) {
            console.error("[ERROR SWGB MEDIA]", err);
            await reaction("❌");
            Reply("❌ Gagal upload media: " + (err.message || "Error internal"));
        }
    }
};
