const { getCachedMessage, unwrapMessage } = require("../../system/helper");

function safeJsonReplacer(_key, value) {
    if (Buffer.isBuffer(value)) {
        return `<Buffer base64:${value.toString("base64")}>`;
    }
    if (value && value.type === "Buffer" && Array.isArray(value.data)) {
        return `<Buffer base64:${Buffer.from(value.data).toString("base64")}>`;
    }
    if (value instanceof Uint8Array) {
        return `<Uint8Array base64:${Buffer.from(value).toString("base64")}>`;
    }
    if (typeof value === "bigint") {
        return Number(value);
    }
    return value;
}

module.exports = {
    name: "Inspect Message",
    command: ["^", "inspect", "getmsg"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m) {
        try {
            const target = m.quoted;
            if (!target) {
                return m.reply("❌ Reply pesan yang ingin di-inspect struktur proto-nya.");
            }

            await m.react("⚡");

            const chatJid = m.chat;
            const senderNum = (target.sender || "").split("@")[0].replace(/\D/g, "") || "-";

            // 1. Prioritaskan raw message lengkap dari cache jika tersedia
            const cachedRaw = target.id ? getCachedMessage(target.id) : null;
            const contextQuoted =
                m.raw?.message?.extendedTextMessage?.contextInfo?.quotedMessage ||
                m.message?.extendedTextMessage?.contextInfo?.quotedMessage;

            const rawStructure =
                cachedRaw?.message ||
                contextQuoted ||
                target.message ||
                (target.fakeObj && target.fakeObj.message) ||
                target.msg ||
                {};

            const unwrapped =
                rawStructure && typeof rawStructure === "object"
                    ? unwrapMessage(rawStructure)
                    : {};

            let realType = target.mtype || "unknown";
            if (unwrapped && typeof unwrapped === "object") {
                const keys = Object.keys(unwrapped).filter(
                    (k) => isNaN(k) && k !== "messageContextInfo"
                );
                if (keys.length > 0) {
                    realType = keys[0];
                }
            }

            let finalCodeOutput = "";

            if (
                (realType === "pollCreationMessageV3" || realType === "pollCreationMessage") &&
                unwrapped?.[realType]
            ) {
                const pollData = unwrapped[realType];
                const optionsArray = Array.isArray(pollData.options)
                    ? pollData.options.map((opt) => opt.optionName)
                    : [];
                const sCount = pollData.selectableOptionsCount;
                const finalSelectableCount = typeof sCount === "number" ? sCount : 1;

                const pollTemplate = {
                    poll: {
                        name: pollData.name || "Polling",
                        values: optionsArray,
                        selectableCount: finalSelectableCount
                    }
                };

                finalCodeOutput = `await sock.sendMessage(\n  m.chat,\n  ${JSON.stringify(pollTemplate, safeJsonReplacer, 2)}\n);`;
            } else {
                const targetObj =
                    rawStructure && typeof rawStructure === "object" && Object.keys(rawStructure).length > 0
                        ? rawStructure
                        : { [realType]: target.text || "" };

                const formattedJson = JSON.stringify(targetObj, safeJsonReplacer, 2);
                finalCodeOutput = `await sock.relayMessage(\n  m.chat,\n  ${formattedJson},\n  {}\n);`;
            }

            const summaryText =
                `• *Type* : ${realType}\n` +
                `• *Chat* : ${chatJid}\n` +
                `• *Sender* : ${senderNum}`;

            try {
                await sock.sendMessage(
                    m.chat,
                    {
                        richMessage: {
                            title: "🔍 WHATSAPP INSPECT",
                            text: summaryText,
                            editrich: {
                                title: "WhatsApp Proto Code",
                                text: summaryText,
                                code: {
                                    language: "javascript",
                                    code: finalCodeOutput
                                },
                                suggestions: [`Tipe: ${realType}`, "WhatsAppCode"],
                                footer: `© ${global.botName || "ReyCodeBot"}`
                            }
                        }
                    },
                    { quoted: m.raw }
                );
            } catch {
                if (finalCodeOutput.length <= 3500) {
                    await m.reply(
                        `🔍 *INSPECT MESSAGE*\n${summaryText}\n\n` +
                        `\`\`\`javascript\n${finalCodeOutput}\n\`\`\``
                    );
                } else {
                    await sock.sendMessage(
                        m.chat,
                        {
                            document: Buffer.from(finalCodeOutput, "utf8"),
                            fileName: `inspect_${realType}_${Date.now()}.js`,
                            mimetype: "application/javascript",
                            caption: `🔍 *INSPECT MESSAGE*\n${summaryText}`
                        },
                        { quoted: m.raw }
                    );
                }
            }

            await m.react("✅");
        } catch (err) {
            console.error("[INSPECT ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal inspect pesan:\n${err.message || String(err)}`);
        }
    }
};

