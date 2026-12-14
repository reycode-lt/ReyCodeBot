const crypto = require("crypto");
const {
    downloadContentFromMessage,
    downloadMediaMessage,
    generateMessageIDV2
} = require("@whiskeysockets/baileys");

const ENDPOINTS = [
    {
        key: "quax",
        label: "Qu.ax",
        api: "https://apiii-xrina.my.id/upload/quax?url="
    },
    {
        key: "top4top",
        label: "Top4Top",
        api: "https://apiii-xrina.my.id/upload/top4top?url="
    },
    {
        key: "uguu",
        label: "Uguu.se",
        api: "https://apiii-xrina.my.id/upload/uguu?url="
    }
];

function formatBytes(bytes) {
    const num = Number(bytes || 0);
    if (!num) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const idx = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
    return `${(num / Math.pow(1024, idx)).toFixed(2)} ${units[idx]}`;
}

function getExtensionFromMime(mime = "", filename = "") {
    if (filename && filename.includes(".")) {
        const ext = filename.split(".").pop().toLowerCase().replace(/[^a-z0-9]/g, "");
        if (ext) return ext;
    }
    const clean = String(mime).split(";")[0].trim().toLowerCase();
    const map = {
        "image/jpeg": "jpg",
        "image/jpg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
        "video/mp4": "mp4",
        "video/3gpp": "3gp",
        "audio/mpeg": "mp3",
        "audio/ogg": "ogg",
        "audio/mp4": "m4a",
        "audio/wav": "wav",
        "application/pdf": "pdf",
        "application/zip": "zip"
    };
    return map[clean] || clean.split("/")[1] || "bin";
}

async function getMediaBuffer(sock, target) {
    if (!target) return null;

    if (typeof target.download === "function") {
        try {
            const buf = await target.download();
            if (buf && Buffer.isBuffer(buf) && buf.length > 0) return buf;
        } catch {}
    }

    const rawMsg = target.message || target.msg || target;
    let mtype = String(target.mtype || target.type || "").replace(/message/i, "").toLowerCase();
    if (/sticker|webp/.test(mtype)) mtype = "sticker";
    else if (/video|gif/.test(mtype)) mtype = "video";
    else if (/audio|ptt/.test(mtype)) mtype = "audio";
    else if (/document/.test(mtype)) mtype = "document";
    else if (/image|jpg|jpeg|png/.test(mtype)) mtype = "image";

    const innerMedia =
        rawMsg?.[`${mtype}Message`] ||
        rawMsg?.imageMessage ||
        rawMsg?.videoMessage ||
        rawMsg?.audioMessage ||
        rawMsg?.stickerMessage ||
        rawMsg?.documentMessage ||
        target.msg ||
        rawMsg;

    if (innerMedia && (innerMedia.directPath || innerMedia.url) && innerMedia.mediaKey) {
        try {
            const stream = await downloadContentFromMessage(
                innerMedia,
                ["image", "video", "audio", "sticker", "document"].includes(mtype) ? mtype : "document"
            );
            const chunks = [];
            for await (const chunk of stream) chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf && buf.length > 0) return buf;
        } catch {}
    }

    try {
        const realMsg = target.raw || { message: rawMsg, key: target.key || {} };
        const buf = await downloadMediaMessage(
            realMsg,
            "buffer",
            {},
            { reuploadRequest: sock?.updateMediaMessage }
        );
        if (buf && Buffer.isBuffer(buf) && buf.length > 0) return buf;
    } catch {}

    return null;
}

async function stageBufferToTempUrl(buffer, filename, mimetype) {
    try {
        const form = new FormData();
        form.append("file", new Blob([buffer], { type: mimetype }), filename);

        const res = await fetch("https://u.pone.rs/upload", {
            method: "POST",
            body: form,
            headers: { "User-Agent": "Mozilla/5.0" }
        });
        const text = await res.text();
        try {
            const json = JSON.parse(text);
            const url = json?.url || json?.data?.url || json?.file?.url;
            if (url && /^https?:\/\//i.test(url)) return url.trim();
        } catch {
            const match = text.match(/https?:\/\/u\.pone\.rs\/[^\s"'<>]+/i);
            if (match) return match[0];
        }
    } catch {}

    const form2 = new FormData();
    form2.append("file", new Blob([buffer], { type: mimetype }), filename);

    const res2 = await fetch("https://tmpfiles.org/api/v1/upload", {
        method: "POST",
        body: form2,
        headers: { "User-Agent": "Mozilla/5.0" }
    });
    if (!res2.ok) {
        throw new Error(`Staging server gagal (HTTP ${res2.status})`);
    }
    const data2 = await res2.json();
    const rawPageUrl = data2?.data?.url;
    if (!rawPageUrl) {
        throw new Error("Gagal mendapatkan direct URL sementara untuk upload.");
    }
    return rawPageUrl.replace("tmpfiles.org/", "tmpfiles.org/dl/");
}

async function uploadToEndpoint(endpoint, sourceUrl) {
    const reqUrl = `${endpoint.api}${encodeURIComponent(sourceUrl)}`;
    const res = await fetch(reqUrl, {
        headers: {
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json"
        }
    });

    if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
    }

    const json = await res.json();
    if (!json?.status || !json?.data?.url) {
        throw new Error(json?.message || "Respons API tidak valid");
    }

    return {
        key: endpoint.key,
        label: endpoint.label,
        url: json.data.url,
        filename: json.data.filename || "-",
        size: json.data.size || 0
    };
}

function buildQuotedContext(m) {
    const contextInfo = {
        stanzaId: m.id || m.key?.id,
        participant: m.sender || m.key?.participant,
        quotedMessage: m.message || m.raw?.message || { conversation: m.body || "" }
    };
    if (m.isGroup) {
        contextInfo.remoteJid = m.chat;
    }
    return contextInfo;
}

module.exports = {
    name: "Media To URL",
    command: ["tourl", "upload"],
    category: "Tools",

    async run(sock, m, { text, prefix, command }) {
        const urlMatch = String(text || "").trim().match(/https?:\/\/[^\s]+/i);
        const inputUrl = urlMatch ? urlMatch[0] : null;

        const target = m.quoted || m;
        const mime = String(target.msg?.mimetype || target.mtype || "").toLowerCase();
        const isMedia =
            target.isImage ||
            target.isVideo ||
            target.isAudio ||
            target.isSticker ||
            target.isDocument ||
            /image|video|audio|sticker|document|webp|octet-stream/.test(mime);

        if (!inputUrl && !isMedia) {
            return m.reply(
                `☁️ *MEDIA TO URL UPLOADER*\n\n` +
                `Cara penggunaan:\n` +
                `• Kirim atau reply media (foto, video, audio, stiker, dokumen) dengan *${prefix + command}*\n` +
                `• Atau masukkan URL file langsung:\n` +
                `  *${prefix + command} https://u.pone.rs/zyxucfzj.png*`
            );
        }

        await m.react("⏳");

        try {
            let sourceUrl = inputUrl;

            if (!sourceUrl) {
                const buffer = await getMediaBuffer(sock, target);
                if (!buffer || !buffer.length) {
                    await m.react("❌");
                    return m.reply("❌ Gagal mengunduh media dari WhatsApp. Pastikan media belum expired.");
                }

                const rawMime = target.msg?.mimetype || "application/octet-stream";
                const origName = target.msg?.fileName || "";
                const ext = getExtensionFromMime(rawMime, origName);
                const filename = origName || `reycode_${Date.now()}.${ext}`;

                sourceUrl = await stageBufferToTempUrl(buffer, filename, rawMime);
            }

            const settled = await Promise.allSettled(
                ENDPOINTS.map((ep) => uploadToEndpoint(ep, sourceUrl))
            );

            const successes = [];
            const failures = [];

            settled.forEach((res, idx) => {
                const label = ENDPOINTS[idx].label;
                if (res.status === "fulfilled") {
                    successes.push(res.value);
                } else {
                    failures.push(`• *${label}:* Gagal (${res.reason?.message || "Error"})`);
                }
            });

            if (!successes.length) {
                await m.react("❌");
                return m.reply(`❌ Semua server upload gagal merespons:\n\n${failures.join("\n")}`);
            }

            const sample = successes[0];
            const linkLines = successes.map(
                (item) => `• *${item.label}:*\n  ${item.url}`
            );

            let bodyText =
                `📄 *File:* ${sample.filename}\n` +
                `📦 *Ukuran:* ${formatBytes(sample.size)}\n\n` +
                `🔗 *Direct Link:*\n` +
                linkLines.join("\n\n");

            if (failures.length) {
                bodyText += `\n\n⚠️ *Host Gagal:*\n${failures.join("\n")}`;
            }

            const copyButtons = successes.map((item) => ({
                name: "cta_copy",
                buttonParamsJson: JSON.stringify({
                    display_text: `📋 Copy ${item.label}`,
                    id: `copy_${item.key}`,
                    copy_code: item.url
                })
            }));

            try {
                const messageId = typeof generateMessageIDV2 === "function"
                    ? generateMessageIDV2(sock.user?.id)
                    : undefined;

                await sock.relayMessage(
                    m.chat,
                    {
                        messageContextInfo: {
                            messageSecret: crypto.randomBytes(32)
                        },
                        interactiveMessage: {
                            header: {
                                title: "✅ UPLOAD BERHASIL",
                                hasMediaAttachment: false
                            },
                            body: {
                                text: bodyText
                            },
                            footer: {
                                text: `© ${global.botName || "ReyCodeBot"} • Klik tombol untuk menyalin URL`
                            },
                            nativeFlowMessage: {
                                buttons: copyButtons
                            },
                            contextInfo: buildQuotedContext(m)
                        }
                    },
                    messageId ? { messageId } : {}
                );
            } catch {
                // Fallback ke teks biasa jika interactiveMessage tidak didukung
                await m.reply(`✅ *UPLOAD BERHASIL*\n\n${bodyText}`);
            }

            await m.react("✅");
        } catch (err) {
            console.error("[TOURL ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal memproses upload:\n${err.message || String(err)}`);
        }
    }
};


