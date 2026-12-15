const crypto = require("crypto");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAX_TEXT = 2000;
const CAPTION_TYPES = ["imageMessage", "videoMessage", "documentMessage"];

function parseMentions(text) {
    const found = String(text || "").match(/@(\d{8,15})/g) || [];
    return [...new Set(found.map((item) => `${item.slice(1)}@s.whatsapp.net`))];
}

function normalizeNumber(value) {
    let number = String(value || "").replace(/\D/g, "");
    if (number.startsWith("0")) number = `62${number.slice(1)}`;
    return number;
}

function isNumber(value) {
    const number = normalizeNumber(value);
    return number.length >= 9 && number.length <= 15 && /^[\d+\s.-]+$/.test(String(value || "").trim());
}

function clone(value) {
    if (!value || typeof value !== "object") return value;
    try {
        return structuredClone(value);
    } catch {
        return JSON.parse(JSON.stringify(value));
    }
}

function randomStanzaId() {
    return crypto.randomBytes(16).toString("hex").toUpperCase();
}

function usage(prefix, command) {
    const cmd = prefix + command;
    return [
        "🎭 *FakeMsg*",
        "",
        `1. Reply teks/foto/video/dokumen lalu *${cmd} teks/caption baru*`,
        `2. Reply stiker/audio lalu *${cmd} balasan*`,
        `3. Tanpa reply: *${cmd} 62812xxxx|isi quote|balasan*`,
        `4. Pakai nama: *${cmd} 62812xxxx|Nama|isi quote|balasan*`,
        "",
        "Reply foto/stiker juga bisa digabung cara 3/4, media aslinya jadi quote dan caption foto diganti isi quote.",
        "Khusus owner, bisa di grup dan chat pribadi."
    ].join("\n");
}

function parseCustom(text) {
    const parts = String(text || "").split("|").map((item) => item.trim());
    if (parts.length < 3 || !isNumber(parts[0])) return null;
    if (parts.length >= 4) {
        return {
            number: normalizeNumber(parts[0]),
            name: parts[1].slice(0, 60),
            quoteText: parts[2],
            replyText: parts.slice(3).join("|").trim()
        };
    }
    return {
        number: normalizeNumber(parts[0]),
        name: "",
        quoteText: parts[1],
        replyText: parts[2]
    };
}

function buildQuotedMessage(m, quoteText, name) {
    const quoted = m.quoted;
    if (quoted?.message && quoted.mtype) {
        const message = clone(quoted.message);
        const content = message[quoted.mtype];
        if (content && typeof content === "object") {
            delete content.contextInfo;
            if (CAPTION_TYPES.includes(quoted.mtype)) content.caption = quoteText;
            if (quoted.mtype === "extendedTextMessage") content.text = quoteText;
            if (quoted.mtype === "conversation") message.conversation = quoteText;
        }
        return message;
    }
    const label = name ? `*${name}:* ${quoteText}` : quoteText;
    return { conversation: label };
}

async function sendFakeQuote(sock, m, custom) {
    const participant = `${custom.number}@s.whatsapp.net`;
    const mentions = parseMentions(custom.replyText);
    const contextInfo = {
        stanzaId: randomStanzaId(),
        participant,
        quotedMessage: buildQuotedMessage(m, custom.quoteText, custom.name),
        ...(m.isGroup ? { remoteJid: m.chat } : {}),
        ...(mentions.length ? { mentionedJid: mentions } : {})
    };
    return sock.relayMessage(
        m.chat,
        {
            extendedTextMessage: {
                text: custom.replyText,
                contextInfo
            }
        },
        {}
    );
}

async function sendFakeEdit(sock, m, text) {
    const quoted = m.quoted;
    const mentions = parseMentions(text);
    let editedMessage;
    if (CAPTION_TYPES.includes(quoted.mtype)) {
        const content = clone(quoted.msg || {});
        delete content.contextInfo;
        content.caption = text;
        if (mentions.length) content.contextInfo = { mentionedJid: mentions };
        editedMessage = { [quoted.mtype]: content };
    } else {
        editedMessage = {
            extendedTextMessage: {
                text,
                ...(mentions.length ? { contextInfo: { mentionedJid: mentions } } : {})
            }
        };
    }
    const temp = await sock.relayMessage(
        m.chat,
        { extendedTextMessage: { text: "\u200B" } },
        {}
    );
    const tempId = temp?.key?.id || temp;
    try {
        const edited = await sock.relayMessage(
            m.chat,
            {
                protocolMessage: {
                    key: {
                        remoteJid: m.chat,
                        fromMe: Boolean(quoted.fromMe),
                        id: quoted.id,
                        ...(m.isGroup && !quoted.fromMe && quoted.sender
                            ? { participant: quoted.sender }
                            : {})
                    },
                    type: 14,
                    editedMessage
                }
            },
            { messageId: tempId }
        );
        const editedId = edited?.key?.id || edited;
        await delay(150);
        const tasks = [];
        if (tempId) {
            tasks.push(sock.sendMessage(m.chat, {
                delete: { remoteJid: m.chat, id: tempId, fromMe: true }
            }));
        }
        if (editedId && editedId !== tempId) {
            tasks.push(sock.sendMessage(m.chat, {
                delete: { remoteJid: m.chat, id: editedId, fromMe: true }
            }));
        }
        if (tasks.length) await Promise.allSettled(tasks);
    } catch (error) {
        if (tempId) {
            await sock.sendMessage(m.chat, {
                delete: { remoteJid: m.chat, id: tempId, fromMe: true }
            }).catch(() => {});
        }
        throw error;
    }
}

module.exports = {
    name: "Fake Message",
    command: ["fakemsg", "fmsg", "fakedmsg"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        const input = String(text || "").trim();
        if (!input || /^(help|menu|cara)$/i.test(input)) {
            return m.reply(usage(prefix, command));
        }
        if (input.length > MAX_TEXT) {
            return m.reply(`❌ Teks kepanjangan, maksimal ${MAX_TEXT} karakter.`);
        }
        const custom = parseCustom(input);
        if (custom && (!custom.quoteText || !custom.replyText)) {
            return m.reply(usage(prefix, command));
        }
        if (!custom && !m.quoted) {
            return m.reply(usage(prefix, command));
        }
        if (!custom && !m.quoted.id) {
            return m.reply("❌ ID pesan yang di-reply tidak ditemukan.");
        }
        await m.react("⏳");
        try {
            if (custom) {
                await sendFakeQuote(sock, m, custom);
            } else if (m.quoted.isSticker || m.quoted.isAudio) {
                const senderNumber = normalizeNumber(m.quoted.senderNumber || m.quoted.sender);
                await sendFakeQuote(sock, m, {
                    number: senderNumber,
                    name: "",
                    quoteText: "",
                    replyText: input
                });
            } else {
                await sendFakeEdit(sock, m, input);
            }
            await m.react("✅");
        } catch (error) {
            console.error("[FAKEMSG ERROR]", error);
            await m.react("❌");
            return m.reply(`❌ Gagal memproses fakemsg:\n${error?.message || String(error)}`);
        }
    }
};
