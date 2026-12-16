const { getCachedMessage } = require("../../system/helper");

function sanitize(value, seen = new Set()) {
    if (value === null || value === undefined) return value ?? null;
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "function") return "[Function]";
    if (Buffer.isBuffer(value)) return value.toString("base64");
    if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
    if (value instanceof Date) return value.toISOString();
    if (typeof value !== "object") return value;
    if (value.type === "Buffer" && Array.isArray(value.data)) {
        return Buffer.from(value.data).toString("base64");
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
    if (node.contextInfo && typeof node.contextInfo === "object" && (node.contextInfo.stanzaId || node.contextInfo.quotedMessage)) {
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

module.exports = {
    name: "Get Message Code",
    command: ["getmsg", "getmetadata", "metawa"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m) {
        if (!m.isOwner) {
            return m.reply("❌ Command ini khusus owner.");
        }
        const target = m.quoted;
        if (!target) {
            return m.reply("Reply pesan yang ingin diambil isi code-nya, lalu ketik *getmsg*.");
        }
        try {
            await m.react("⚡");
            const commandContext = findContextInfo(m.raw?.message) || {};
            const stanzaId = commandContext.stanzaId || target.id || target.key?.id || "";
            const cachedRaw = target.raw || (stanzaId ? getCachedMessage(stanzaId) : null);
            const rawMessage = cachedRaw?.message || commandContext.quotedMessage || target.message || {};
            const json = JSON.stringify(sanitize(rawMessage), null, 2)
                .split("\n")
                .map((line) => `  ${line}`)
                .join("\n");
            const code =
                `await sock.relayMessage(\n` +
                `  m.chat,\n` +
                `${json},\n` +
                `  {}\n` +
                `);`;
            const richLimit = 6000;
            if (code.length <= richLimit) {
                try {
                    await sock.sendMessage(m.chat, {
                        richResponse: { code, language: "javascript" }
                    }, { quoted: m.raw });
                } catch (richErr) {
                    console.error("[GETMSG RICH ERROR]", richErr);
                    await sock.sendMessage(m.chat, {
                        document: Buffer.from(code, "utf8"),
                        fileName: `getmsg-${stanzaId || Date.now()}.js`,
                        mimetype: "application/javascript"
                    }, { quoted: m.raw });
                }
            } else {
                await sock.sendMessage(m.chat, {
                    document: Buffer.from(code, "utf8"),
                    fileName: `getmsg-${stanzaId || Date.now()}.js`,
                    mimetype: "application/javascript"
                }, { quoted: m.raw });
            }
            await m.react("✅");
        } catch (err) {
            console.error("[GETMSG ERROR]", err);
            try {
                await m.react("❌");
            } catch {}
            return m.reply(`❌ Gagal ambil isi code pesan:\n${err.message || String(err)}`);
        }
    }
};
