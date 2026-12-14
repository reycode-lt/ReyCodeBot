const { parseMentions } = require("../../system/helper");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = {
    name: "Fake Message Edit",
    command: ["fakemsg", "fmsg", "fakedmsg"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        if (!m.quoted) {
            return m.reply(`❌ Reply pesan target terlebih dahulu.\n\nContoh: *${prefix + command} teks palsu*`);
        }

        if (!text) {
            return m.reply(`❌ Masukkan teks pengganti!\n\nContoh: *${prefix + command} Halo semuanya*`);
        }

        const stanzaId = m.quoted.id;
        if (!stanzaId) {
            return m.reply("❌ ID pesan yang di-reply tidak ditemukan.");
        }

        await m.react("⏳");

        try {
            const temp = await sock.relayMessage(
                m.chat,
                {
                    extendedTextMessage: {
                        text: "\u200B"
                    }
                },
                {}
            );

            const tempId = temp?.key?.id || temp;
            const mentions = parseMentions(text);

            const edited = await sock.relayMessage(
                m.chat,
                {
                    protocolMessage: {
                        key: {
                            remoteJid: m.chat,
                            fromMe: Boolean(m.quoted.fromMe),
                            id: stanzaId,
                            ...(m.isGroup && !m.quoted.fromMe && m.quoted.sender
                                ? { participant: m.quoted.sender }
                                : {})
                        },
                        type: 14,
                        editedMessage: {
                            extendedTextMessage: {
                                text,
                                ...(mentions.length
                                    ? { contextInfo: { mentionedJid: mentions } }
                                    : {})
                            }
                        }
                    }
                },
                {
                    messageId: tempId
                }
            );

            const tempId2 = edited?.key?.id || edited;
            await delay(150);

            const cleanTasks = [];
            if (tempId) {
                cleanTasks.push(
                    sock.sendMessage(m.chat, {
                        delete: {
                            remoteJid: m.chat,
                            id: tempId,
                            fromMe: true
                        }
                    })
                );
            }
            if (tempId2 && tempId2 !== tempId) {
                cleanTasks.push(
                    sock.sendMessage(m.chat, {
                        delete: {
                            remoteJid: m.chat,
                            id: tempId2,
                            fromMe: true
                        }
                    })
                );
            }

            if (cleanTasks.length) {
                await Promise.allSettled(cleanTasks);
            }

            await m.react("✅");
        } catch (e) {
            console.error("[FAKEMSG ERROR]", e);
            await m.react("❌");
            return m.reply(`❌ Gagal memproses fakemsg:\n${e?.message || String(e)}`);
        }
    }
};


