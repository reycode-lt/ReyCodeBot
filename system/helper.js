const fs = require("fs");
const path = require("path");
const {
    getContentType,
    jidNormalizedUser,
    downloadMediaMessage,
    downloadContentFromMessage
} = require("@whiskeysockets/baileys");

const DATABASE_DIR = path.join(__dirname, "../database");
const msgCache = new Map();
const lidToPnCache = new Map();

if (!fs.existsSync(DATABASE_DIR)) {
    fs.mkdirSync(DATABASE_DIR, { recursive: true });
}

function cacheMessage(rawMsg) {
    const id = rawMsg?.key?.id;
    if (!id || !rawMsg?.message) return;

    // Simpan pemetaan LID <-> PN secara otomatis dari setiap pesan masuk
    const pLid = rawMsg.key?.participant || rawMsg.key?.remoteJid || "";
    const pAlt = rawMsg.key?.participantAlt || rawMsg.key?.remoteJidAlt || "";
    if (pLid.endsWith("@lid") && pAlt.endsWith("@s.whatsapp.net")) {
        lidToPnCache.set(jidNormalizedUser(pLid), jidNormalizedUser(pAlt));
    } else if (pAlt.endsWith("@lid") && pLid.endsWith("@s.whatsapp.net")) {
        lidToPnCache.set(jidNormalizedUser(pAlt), jidNormalizedUser(pLid));
    }

    msgCache.set(id, {
        raw: rawMsg,
        time: Date.now()
    });

    if (msgCache.size > 1000) {
        const oldestKey = msgCache.keys().next().value;
        msgCache.delete(oldestKey);
    }
}

function getCachedMessage(id) {
    const item = msgCache.get(id);
    if (!item) return null;
    if (Date.now() - item.time > 24 * 60 * 60 * 1000) {
        msgCache.delete(id);
        return null;
    }
    return item.raw;
}

function readDB(filename, defaultData = {}) {
    const filePath = path.join(DATABASE_DIR, filename);
    try {
        if (!fs.existsSync(filePath)) {
            fs.writeFileSync(filePath, JSON.stringify(defaultData, null, 2), "utf8");
            return structuredClone(defaultData);
        }
        const raw = fs.readFileSync(filePath, "utf8");
        return raw.trim() ? JSON.parse(raw) : structuredClone(defaultData);
    } catch (err) {
        console.error(`[DB READ ERROR] ${filename}:`, err.message);
        return structuredClone(defaultData);
    }
}

function writeDB(filename, data) {
    const filePath = path.join(DATABASE_DIR, filename);
    const tempPath = `${filePath}.tmp`;
    try {
        fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), "utf8");
        fs.renameSync(tempPath, filePath);
        return true;
    } catch (err) {
        if (fs.existsSync(tempPath)) {
            try {
                fs.unlinkSync(tempPath);
            } catch {}
        }
        console.error(`[DB WRITE ERROR] ${filename}:`, err.message);
        return false;
    }
}

function updateDB(filename, updater, defaultData = {}) {
    const current = readDB(filename, defaultData);
    const updated = updater(current) || current;
    writeDB(filename, updated);
    return updated;
}

function isViewOnceWrapper(message) {
    if (!message || typeof message !== "object") return false;
    return Boolean(
        message.viewOnceMessage ||
        message.viewOnceMessageV2 ||
        message.viewOnceMessageV2Extension ||
        message.ephemeralMessage?.message?.viewOnceMessage ||
        message.ephemeralMessage?.message?.viewOnceMessageV2 ||
        message.ephemeralMessage?.message?.viewOnceMessageV2Extension
    );
}

function unwrapMessage(message) {
    let current = message;
    for (let i = 0; i < 15 && current; i++) {
        if (current.ephemeralMessage?.message) {
            current = current.ephemeralMessage.message;
            continue;
        }
        if (current.viewOnceMessage?.message) {
            current = current.viewOnceMessage.message;
            continue;
        }
        if (current.viewOnceMessageV2?.message) {
            current = current.viewOnceMessageV2.message;
            continue;
        }
        if (current.viewOnceMessageV2Extension?.message) {
            current = current.viewOnceMessageV2Extension.message;
            continue;
        }
        if (current.documentWithCaptionMessage?.message) {
            current = current.documentWithCaptionMessage.message;
            continue;
        }
        if (current.editedMessage?.message) {
            current = current.editedMessage.message;
            continue;
        }
        if (current.associatedChildMessage?.message) {
            current = current.associatedChildMessage.message;
            continue;
        }
        break;
    }
    return current || {};
}

function getMessageText(content) {
    const type = getContentType(content);
    if (!type) return "";
    const msg = content[type];
    if (!msg) return "";

    switch (type) {
        case "conversation":
            return typeof msg === "string" ? msg : "";
        case "extendedTextMessage":
            return msg.text || "";
        case "imageMessage":
        case "videoMessage":
        case "documentMessage":
            return msg.caption || "";
        case "buttonsResponseMessage":
            return msg.selectedButtonId || msg.selectedDisplayText || "";
        case "listResponseMessage":
            return msg.singleSelectReply?.selectedRowId || msg.title || "";
        case "templateButtonReplyMessage":
            return msg.selectedId || msg.selectedDisplayText || "";
        case "interactiveResponseMessage": {
            try {
                const params = JSON.parse(msg.nativeFlowResponseMessage?.paramsJson || "{}");
                return params.id || params.cmd || params.command || params.action || "";
            } catch {
                return "";
            }
        }
        case "reactionMessage":
            return msg.text || "";
        default:
            return "";
    }
}

function parseMentions(text = "") {
    return [...String(text).matchAll(/@(\d{5,16})/g)].map((m) => `${m[1]}@s.whatsapp.net`);
}

function toJid(input = "") {
    const raw = String(input || "").trim();
    if (!raw) return "";
    if (raw.endsWith("@g.us") || raw.endsWith("@newsletter") || raw.endsWith("@lid")) {
        return jidNormalizedUser(raw);
    }
    const clean = raw.split("@")[0].replace(/\D/g, "");
    if (!clean) return "";
    if (clean.startsWith("08")) return `62${clean.slice(1)}@s.whatsapp.net`;
    if (clean.startsWith("8")) return `62${clean}@s.whatsapp.net`;
    return `${clean}@s.whatsapp.net`;
}

function resolveUserJid(sock, rawJid = "", altJid = "") {
    const primary = jidNormalizedUser(rawJid || "");
    if (primary.endsWith("@s.whatsapp.net")) return primary;

    const alt = jidNormalizedUser(altJid || "");
    if (alt.endsWith("@s.whatsapp.net")) {
        if (primary.endsWith("@lid")) {
            lidToPnCache.set(primary, alt);
        }
        return alt;
    }

    if (primary.endsWith("@lid")) {
        if (lidToPnCache.has(primary)) {
            return lidToPnCache.get(primary);
        }
        if (sock?.signalRepository?.lidMapping?.getPNForLID) {
            try {
                const mapped = sock.signalRepository.lidMapping.getPNForLID(primary);
                if (mapped) {
                    const normalized = jidNormalizedUser(mapped);
                    lidToPnCache.set(primary, normalized);
                    return normalized;
                }
            } catch {}
        }
    }

    return primary;
}

function getRoleNumbers(role) {
    const fileMap = {
        owner: "owner.json",
        premium: "premium.json",
        reseller: "reseller.json"
    };
    const filename = fileMap[role];
    const dbData = filename ? readDB(filename, []) : [];
    const dbList = Array.isArray(dbData) ? dbData : [];
    const globalList = Array.isArray(global[role]) ? global[role] : [];

    return Array.from(
        new Set(
            [...globalList, ...dbList]
                .map((n) => String(n).split("@")[0].replace(/\D/g, ""))
                .filter(Boolean)
        )
    );
}

async function downloadMediaBuffer(sock, msgContent, msgType, fallbackTarget) {
    const mediaKind = String(msgType || "").replace(/message/i, "").toLowerCase();
    const validKinds = ["image", "video", "audio", "sticker", "document"];

    if (
        validKinds.includes(mediaKind) &&
        msgContent &&
        (msgContent.directPath || msgContent.url) &&
        msgContent.mediaKey
    ) {
        try {
            const stream = await downloadContentFromMessage(msgContent, mediaKind);
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf && buf.length > 0) return buf;
        } catch {}
    }

    return downloadMediaMessage(
        fallbackTarget,
        "buffer",
        {},
        sock?.updateMediaMessage ? { reuploadRequest: sock.updateMediaMessage } : {}
    );
}

function extractContextInfo(content, msgObj) {
    if (msgObj?.contextInfo && typeof msgObj.contextInfo === "object") {
        return msgObj.contextInfo;
    }
    if (content && typeof content === "object") {
        for (const val of Object.values(content)) {
            if (val && typeof val === "object" && val.contextInfo) {
                return val.contextInfo;
            }
        }
    }
    return {};
}

async function serialize(sock, rawMsg) {
    cacheMessage(rawMsg);

    const m = {
        raw: rawMsg,
        key: rawMsg.key,
        id: rawMsg.key?.id || "",
        chat: rawMsg.key?.remoteJid || "",
        fromMe: Boolean(rawMsg.key?.fromMe),
        pushName: rawMsg.pushName || "User",
        messageTimestamp: rawMsg.messageTimestamp || Math.floor(Date.now() / 1000)
    };

    m.isGroup = m.chat.endsWith("@g.us");
    m.isBot = m.id.startsWith("BAE5") || m.id.startsWith("3EB0");

    const botJid = jidNormalizedUser(sock.user?.id || "");
    const botNumber = botJid.split("@")[0].replace(/\D/g, "");

    const senderRaw = m.fromMe
        ? botJid
        : m.isGroup
            ? rawMsg.key?.participant || ""
            : m.chat;
    const senderAlt = m.isGroup
        ? rawMsg.key?.participantAlt || ""
        : rawMsg.key?.remoteJidAlt || "";

    m.sender = resolveUserJid(sock, senderRaw, senderAlt);
    m.senderNumber = m.sender.split("@")[0].replace(/\D/g, "");

    const ownerNumbers = getRoleNumbers("owner");
    const premiumNumbers = getRoleNumbers("premium");
    const resellerNumbers = getRoleNumbers("reseller");

    m.isOwner = m.fromMe || m.senderNumber === botNumber || ownerNumbers.includes(m.senderNumber);
    m.isPremium = m.isOwner || premiumNumbers.includes(m.senderNumber);
    m.isReseller = m.isOwner || resellerNumbers.includes(m.senderNumber);

    const content = unwrapMessage(rawMsg.message);
    const msgType = getContentType(content) || "";
    const msgObj = msgType ? content[msgType] : {};

    m.message = content;
    m.mtype = msgType;
    m.type = msgType;
    m.msg = msgObj;
    m.body = getMessageText(content).trim();
    m.isViewOnce = isViewOnceWrapper(rawMsg.message) || Boolean(msgObj?.viewOnce);
    m.isImage = msgType === "imageMessage";
    m.isVideo = msgType === "videoMessage";
    m.isAudio = msgType === "audioMessage";
    m.isSticker = msgType === "stickerMessage";
    m.isDocument = msgType === "documentMessage";
    m.isMedia = m.isImage || m.isVideo || m.isAudio || m.isSticker || m.isDocument;

    const contextInfo = extractContextInfo(content, msgObj);
    const rawMentions = Array.isArray(contextInfo.mentionedJid) ? contextInfo.mentionedJid : [];
    m.mentionedJid = [
        ...new Set(
            [...rawMentions, ...parseMentions(m.body)].map((j) => resolveUserJid(sock, j))
        )
    ];

    m.download = async () => {
        if (!m.isMedia) throw new Error("Pesan ini tidak mengandung media.");
        return downloadMediaBuffer(sock, msgObj, msgType, {
            key: m.key,
            message: content
        });
    };

    const rawQuoted = contextInfo?.quotedMessage || null;
    const cachedRaw = contextInfo?.stanzaId ? getCachedMessage(contextInfo.stanzaId) : null;
    const effectiveRawQuoted = cachedRaw?.message || rawQuoted;
    const quotedMsg = effectiveRawQuoted ? unwrapMessage(effectiveRawQuoted) : null;

    if (quotedMsg) {
        const qType = getContentType(quotedMsg) || "";
        const qContent = qType ? quotedMsg[qType] : {};
        const qSender = resolveUserJid(
            sock,
            contextInfo.participant || cachedRaw?.key?.participant || "",
            contextInfo.participantAlt || cachedRaw?.key?.participantAlt || ""
        );
        const qText = getMessageText(quotedMsg).trim();

        const quotedKey = cachedRaw?.key || {
            remoteJid: m.chat,
            fromMe: qSender === botJid,
            id: contextInfo.stanzaId || "",
            participant: contextInfo.participant || undefined
        };

        m.quoted = {
            key: quotedKey,
            message: quotedMsg,
            raw: cachedRaw || null,
            mtype: qType,
            type: qType,
            msg: qContent,
            id: contextInfo.stanzaId || "",
            sender: qSender,
            senderNumber: qSender.split("@")[0].replace(/\D/g, ""),
            fromMe: qSender === botJid,
            text: qText,
            body: qText,
            isViewOnce: isViewOnceWrapper(effectiveRawQuoted) || Boolean(qContent?.viewOnce),
            isImage: qType === "imageMessage",
            isVideo: qType === "videoMessage",
            isAudio: qType === "audioMessage",
            isSticker: qType === "stickerMessage",
            isDocument: qType === "documentMessage",
            isMedia: ["imageMessage", "videoMessage", "audioMessage", "stickerMessage", "documentMessage"].includes(qType),
            download: async () => {
                const targetMsg = cachedRaw || {
                    key: {
                        remoteJid: m.chat,
                        id: contextInfo.stanzaId,
                        participant: contextInfo.participant
                    },
                    message: quotedMsg
                };
                return downloadMediaBuffer(sock, qContent, qType, targetMsg);
            },
            delete: () =>
                sock.sendMessage(m.chat, { delete: quotedKey })
        };
    } else {
        m.quoted = null;
    }

    m.targetJid = m.mentionedJid[0] || m.quoted?.sender || "";
    m.targetNumber = m.targetJid ? m.targetJid.split("@")[0].replace(/\D/g, "") : "";

    m.reply = (text, options = {}) => {
        const mentions = options.mentions || parseMentions(text);
        return sock.sendMessage(
            m.chat,
            { text: String(text), ...(mentions.length ? { mentions } : {}), ...options },
            { quoted: rawMsg }
        );
    };

    m.react = (emoji) =>
        sock.sendMessage(m.chat, { react: { text: String(emoji), key: m.key } });

    m.delete = () =>
        sock.sendMessage(m.chat, { delete: m.key });

    m.edit = (newText) =>
        sock.sendMessage(m.chat, { text: String(newText), edit: m.key });

    m.typing = (state = "composing") =>
        sock.sendPresenceUpdate(state, m.chat);

    m.sendImage = (bufferOrUrl, caption = "", options = {}) => {
        const image = Buffer.isBuffer(bufferOrUrl) ? bufferOrUrl : { url: bufferOrUrl };
        return sock.sendMessage(m.chat, { image, caption: String(caption), ...options }, { quoted: rawMsg });
    };

    m.sendVideo = (bufferOrUrl, caption = "", options = {}) => {
        const video = Buffer.isBuffer(bufferOrUrl) ? bufferOrUrl : { url: bufferOrUrl };
        return sock.sendMessage(m.chat, { video, caption: String(caption), ...options }, { quoted: rawMsg });
    };

    m.sendAudio = (bufferOrUrl, ptt = false, options = {}) => {
        const audio = Buffer.isBuffer(bufferOrUrl) ? bufferOrUrl : { url: bufferOrUrl };
        return sock.sendMessage(m.chat, { audio, mimetype: "audio/mp4", ptt, ...options }, { quoted: rawMsg });
    };

    m.sendSticker = (bufferOrUrl, options = {}) => {
        const sticker = Buffer.isBuffer(bufferOrUrl) ? bufferOrUrl : { url: bufferOrUrl };
        return sock.sendMessage(m.chat, { sticker, ...options }, { quoted: rawMsg });
    };

    m.sendDocument = (bufferOrUrl, fileName = "file.txt", mimetype = "application/octet-stream", caption = "", options = {}) => {
        const document = Buffer.isBuffer(bufferOrUrl) ? bufferOrUrl : { url: bufferOrUrl };
        return sock.sendMessage(
            m.chat,
            { document, fileName, mimetype, caption: String(caption), ...options },
            { quoted: rawMsg }
        );
    };

    return m;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatRuntime(seconds) {
    seconds = Math.max(0, Number(seconds) || 0);
    const d = Math.floor(seconds / (3600 * 24));
    const h = Math.floor((seconds % (3600 * 24)) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    const parts = [];
    if (d > 0) parts.push(`${d}d`);
    if (h > 0) parts.push(`${h}h`);
    if (m > 0) parts.push(`${m}m`);
    parts.push(`${s}s`);
    return parts.join(" ");
}

function formatBytes(bytes) {
    const num = Number(bytes) || 0;
    if (num <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB", "PB"];
    const i = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
    return `${(num / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
}

function pickRandom(list = []) {
    return Array.isArray(list) && list.length ? list[Math.floor(Math.random() * list.length)] : null;
}

function isUrl(text = "") {
    try {
        const parsed = new URL(String(text).trim());
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

module.exports = {
    serialize,
    cacheMessage,
    getCachedMessage,
    readDB,
    writeDB,
    updateDB,
    isViewOnceWrapper,
    unwrapMessage,
    getMessageText,
    parseMentions,
    toJid,
    resolveUserJid,
    getRoleNumbers,
    sleep,
    formatRuntime,
    formatBytes,
    pickRandom,
    isUrl
};

