const { getCachedMessage, unwrapMessage, isViewOnceWrapper } = require("../../system/helper");

function sanitize(value, seen = new Set()) {
    if (value === null || value === undefined) return value ?? null;
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "function") return "[Function]";
    if (Buffer.isBuffer(value)) {
        return { __type: "Buffer", length: value.length, base64: value.toString("base64") };
    }
    if (value instanceof Uint8Array) {
        const buf = Buffer.from(value);
        return { __type: "Uint8Array", length: buf.length, base64: buf.toString("base64") };
    }
    if (value instanceof Date) return value.toISOString();
    if (typeof value !== "object") return value;
    if (value.type === "Buffer" && Array.isArray(value.data)) {
        const buf = Buffer.from(value.data);
        return { __type: "Buffer", length: buf.length, base64: buf.toString("base64") };
    }
    if (typeof value.toNumber === "function" && "low" in value && "high" in value) {
        try {
            return value.toString();
        } catch {}
    }
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    let out;
    if (Array.isArray(value)) {
        out = value.map((item) => sanitize(item, seen));
    } else {
        out = {};
        for (const [key, item] of Object.entries(value)) {
            if (item === undefined || typeof item === "function") continue;
            out[key] = sanitize(item, seen);
        }
    }
    seen.delete(value);
    return out;
}

function findContextInfo(node, seen = new Set(), depth = 0) {
    if (!node || typeof node !== "object" || depth > 10 || seen.has(node)) return null;
    seen.add(node);
    if (node.contextInfo && typeof node.contextInfo === "object" && (node.contextInfo.stanzaId || node.contextInfo.quotedMessage || node.contextInfo.mentionedJid)) {
        return node.contextInfo;
    }
    for (const item of Object.values(node)) {
        if (item && typeof item === "object") {
            const found = findContextInfo(item, seen, depth + 1);
            if (found) return found;
        }
    }
    return null;
}

function contentType(message) {
    const unwrapped = unwrapMessage(message || {});
    if (!unwrapped || typeof unwrapped !== "object") return "";
    return Object.keys(unwrapped).find((key) => key !== "messageContextInfo" && key !== "senderKeyDistributionMessage") || "";
}

function toSeconds(value) {
    if (!value) return null;
    if (typeof value === "object" && typeof value.toNumber === "function") {
        try {
            return value.toNumber();
        } catch {}
    }
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : null;
}

function wibTime(seconds) {
    if (!seconds) return null;
    try {
        return new Intl.DateTimeFormat("id-ID", {
            timeZone: "Asia/Jakarta",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false
        }).format(new Date(seconds * 1000)) + " WIB";
    } catch {
        return null;
    }
}

async function mapLid(sock, jid) {
    if (!jid || !String(jid).endsWith("@lid")) return null;
    try {
        const mapped = await sock?.signalRepository?.lidMapping?.getPNForLID?.(jid);
        return mapped || null;
    } catch {
        return null;
    }
}

module.exports = {
    name: "Get Message Metadata",
    command: ["getmsg", "getmetadata", "metawa"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m) {
        if (!m.isOwner) {
            return m.reply("❌ Command ini khusus owner.");
        }
        const target = m.quoted;
        if (!target) {
            return m.reply("Reply pesan yang ingin diambil metadata lengkapnya, lalu ketik *getmsg*.");
        }
        try {
            await m.react("⚡");
            const commandContext = findContextInfo(m.raw?.message) || {};
            const stanzaId = commandContext.stanzaId || target.id || target.key?.id || "";
            const cachedRaw = target.raw || (stanzaId ? getCachedMessage(stanzaId) : null);
            const quotedStub = commandContext.quotedMessage || null;
            const targetMessage = cachedRaw?.message || quotedStub || target.message || {};
            const targetKey = cachedRaw?.key || target.key || {};
            const targetContext = findContextInfo(targetMessage) || {};
            const mtype = contentType(targetMessage) || target.mtype || "unknown";
            const participant = targetKey.participant || commandContext.participant || "";
            const participantAlt = targetKey.participantAlt || commandContext.participantAlt || "";
            const remoteJidAlt = targetKey.remoteJidAlt || "";
            const senderLid = [participant, targetKey.remoteJid, participantAlt, remoteJidAlt, target.sender].find((jid) => String(jid || "").endsWith("@lid")) || null;
            const senderPn = [participantAlt, remoteJidAlt, participant, targetKey.remoteJid, target.sender].find((jid) => String(jid || "").endsWith("@s.whatsapp.net")) || await mapLid(sock, senderLid);
            const timestamp = toSeconds(cachedRaw?.messageTimestamp);
            const chat = targetKey.remoteJid || m.chat || "";
            const metadata = {
                summary: {
                    type: mtype,
                    id: targetKey.id || stanzaId || null,
                    chat,
                    sender: target.sender || participant || chat || null,
                    senderLid,
                    senderPn,
                    pushName: cachedRaw?.pushName || null,
                    messageTimestamp: timestamp,
                    timeWIB: wibTime(timestamp),
                    fromMe: Boolean(targetKey.fromMe),
                    isViewOnce: Boolean(target.isViewOnce || isViewOnceWrapper(targetMessage)),
                    isGroup: String(chat).endsWith("@g.us"),
                    isStatus: chat === "status@broadcast",
                    isBroadcast: String(chat).endsWith("@broadcast"),
                    cachedRawAvailable: Boolean(cachedRaw),
                    quotedStubAvailable: Boolean(quotedStub)
                },
                target: {
                    key: targetKey,
                    stanzaId: stanzaId || null,
                    chat,
                    sender: {
                        resolved: target.sender || null,
                        lid: senderLid,
                        pn: senderPn,
                        participant: participant || null,
                        participantAlt: participantAlt || null,
                        remoteJidAlt: remoteJidAlt || null,
                        pushName: cachedRaw?.pushName || null
                    },
                    messageTimestamp: timestamp,
                    timeWIB: wibTime(timestamp),
                    mtype,
                    isViewOnce: Boolean(target.isViewOnce || isViewOnceWrapper(targetMessage)),
                    contextInfo: targetContext,
                    message: targetMessage,
                    quotedStub,
                    cachedRaw: cachedRaw || null
                },
                command: {
                    key: m.key || m.raw?.key || null,
                    chat: m.chat || null,
                    sender: m.sender || null,
                    pushName: m.pushName || m.raw?.pushName || null,
                    messageTimestamp: toSeconds(m.messageTimestamp || m.raw?.messageTimestamp),
                    timeWIB: wibTime(toSeconds(m.messageTimestamp || m.raw?.messageTimestamp)),
                    contextInfo: commandContext,
                    message: m.raw?.message || null
                }
            };
            const clean = sanitize(metadata);
            const json = JSON.stringify(clean, null, 2);
            const s = clean.summary;
            const summaryText =
                `# 🔍 GETMSG METADATA\n` +
                `• *Type* : ${s.type}\n` +
                `• *ID* : ${s.id || "-"}\n` +
                `• *Chat* : ${s.chat || "-"}\n` +
                `• *Sender* : ${s.senderPn || s.senderLid || s.sender || "-"}\n` +
                `• *PushName* : ${s.pushName || "-"}\n` +
                `• *Waktu* : ${s.timeWIB || "-"}\n` +
                `• *ViewOnce* : ${s.isViewOnce ? "ya" : "tidak"}\n` +
                `• *Raw Cache* : ${s.cachedRawAvailable ? "ada" : "tidak ada, pakai quoted stub"}`;
            const richLimit = 6000;
            if (json.length <= richLimit) {
                try {
                    await sock.sendMessage(m.chat, {
                        richResponse: { text: summaryText, code: json, language: "json" }
                    }, { quoted: m.raw });
                } catch (richErr) {
                    console.error("[GETMSG RICH ERROR]", richErr);
                    await sock.sendMessage(m.chat, {
                        document: Buffer.from(json, "utf8"),
                        fileName: `getmsg-${s.id || Date.now()}.json`,
                        mimetype: "application/json",
                        caption: summaryText.replace(/^# /, "")
                    }, { quoted: m.raw });
                }
            } else {
                try {
                    await sock.sendMessage(m.chat, {
                        richResponse: {
                            text: summaryText + `\n• *JSON* : ${json.length} karakter, dikirim sebagai file getmsg-${s.id || "metadata"}.json biar lengkap tidak terpotong`,
                            code: JSON.stringify(clean.summary, null, 2),
                            language: "json"
                        }
                    }, { quoted: m.raw });
                } catch (richErr) {
                    console.error("[GETMSG RICH ERROR]", richErr);
                }
                await sock.sendMessage(m.chat, {
                    document: Buffer.from(json, "utf8"),
                    fileName: `getmsg-${s.id || Date.now()}.json`,
                    mimetype: "application/json",
                    caption: `🔍 *GETMSG METADATA*\n• *Type* : ${s.type}\n• *ID* : ${s.id || "-"}\n• *Chat* : ${s.chat || "-"}`
                }, { quoted: m.raw });
            }
            await m.react("✅");
        } catch (err) {
            console.error("[GETMSG ERROR]", err);
            try {
                await m.react("❌");
            } catch {}
            return m.reply(`❌ Gagal ambil metadata:\n${err.message || String(err)}`);
        }
    }
};
