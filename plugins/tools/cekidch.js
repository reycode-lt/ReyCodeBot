const CHANNEL_LINK_REGEX = /(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([\w-]+)/i;
const CHANNEL_JID_REGEX = /(\d+@newsletter)/i;

const STATUS_MAP = {
    ACTIVE: "Aktif",
    SUSPENDED: "Ditangguhkan",
    GEOSUSPENDED: "Diblokir di wilayah ini",
    DELETED: "Dihapus",
    NON_EXISTING: "Tidak ada"
};

const MAX_DESC_LENGTH = 100;

function findForwardedNewsletter(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 6) return null;
    if (obj.forwardedNewsletterMessageInfo?.newsletterJid) {
        return obj.forwardedNewsletterMessageInfo;
    }
    for (const val of Object.values(obj)) {
        const found = findForwardedNewsletter(val, depth + 1);
        if (found) return found;
    }
    return null;
}

function truncateDescription(text) {
    const singleLine = String(text || "").replace(/\s+/g, " ").trim();
    if (singleLine.length <= MAX_DESC_LENGTH) return singleLine;
    const sliced = singleLine.slice(0, MAX_DESC_LENGTH);
    const lastSpace = sliced.lastIndexOf(" ");
    return (lastSpace > MAX_DESC_LENGTH * 0.6 ? sliced.slice(0, lastSpace) : sliced) + "...";
}

async function fetchChannelMetadata(sock, type, key) {
    if (typeof sock.newsletterMetadata !== "function") {
        throw new Error("Metode newsletterMetadata tidak tersedia di koneksi Baileys ini.");
    }
    return await sock.newsletterMetadata(type, key);
}

function normalizeChannelInfo(raw = {}, fallback = {}) {
    const meta = raw?.thread_metadata || raw;
    const jid = raw?.id || raw?.jid || fallback.jid || "-";
    const name = meta?.name?.text || meta?.name || raw?.name || fallback.name || "-";
    const subscribers =
        typeof meta?.subscribers_count === "number"
            ? meta.subscribers_count
            : typeof raw?.subscribersCount === "number"
              ? raw.subscribersCount
              : Number(meta?.subscribers_count ?? raw?.subscribersCount);
    const verification = meta?.verification || raw?.verification || "";
    const state = raw?.state?.type || raw?.state || "";
    const creationTime = meta?.creation_time || raw?.creationTime || 0;
    const invite = meta?.invite || raw?.invite || "";
    const description = meta?.description?.text || meta?.description || raw?.description || "";

    return {
        jid,
        name,
        subscribersCount: Number.isFinite(subscribers) ? subscribers : null,
        verification,
        state,
        creationTime: Number(creationTime) || 0,
        invite,
        description
    };
}

function formatChannelText(data) {
    const lines = [
        `🆔 *ID Saluran* : \`${data.jid}\``,
        `📛 *Nama*       : ${data.name}`
    ];

    if (data.subscribersCount !== null) {
        lines.push(`👥 *Pengikut*   : ${data.subscribersCount.toLocaleString("id-ID")}`);
    }
    if (data.verification) {
        lines.push(`✅ *Verifikasi* : ${String(data.verification).toUpperCase() === "VERIFIED" ? "Ya" : "Tidak"}`);
    }
    if (data.state) {
        const stateKey = String(data.state).toUpperCase();
        lines.push(`📌 *Status*     : ${STATUS_MAP[stateKey] || data.state}`);
    }
    if (data.creationTime > 0) {
        const createdDate = new Date(data.creationTime * 1000).toLocaleDateString("id-ID", {
            day: "numeric",
            month: "long",
            year: "numeric"
        });
        lines.push(`📅 *Dibuat*     : ${createdDate}`);
    }
    if (data.invite) {
        lines.push(`🔗 *Link*       : https://whatsapp.com/channel/${data.invite}`);
    }
    if (data.description) {
        lines.push(`📝 *Deskripsi*  : ${truncateDescription(data.description)}`);
    }

    return `📢 *INFORMASI SALURAN WHATSAPP*\n\n${lines.join("\n")}`;
}

async function sendChannelResult(sock, m, data) {
    const bodyText = formatChannelText(data);
    const copyValue = String(data.jid || "").trim();

    if (!copyValue || copyValue === "-") {
        return await m.reply(bodyText);
    }

    const nativeButtons = [
        {
            name: "cta_copy",
            buttonParamsJson: JSON.stringify({
                display_text: "📋 Salin ID Saluran",
                id: `copy_${copyValue}`,
                copy_code: copyValue
            })
        }
    ];

    if (data.invite) {
        nativeButtons.push({
            name: "cta_url",
            buttonParamsJson: JSON.stringify({
                display_text: "🔗 Buka Saluran",
                url: `https://whatsapp.com/channel/${data.invite}`,
                merchant_url: `https://whatsapp.com/channel/${data.invite}`
            })
        });
    }

    try {
        await sock.sendMessage(
            m.chat,
            {
                text: bodyText,
                footer: "ReyCodeBot v1.6.0 • Channel Info",
                interactiveButtons: nativeButtons
            },
            { quoted: m.raw }
        );
    } catch {
        try {
            await sock.sendMessage(
                m.chat,
                {
                    text: bodyText,
                    footer: "ReyCodeBot v1.6.0 • Channel Info",
                    buttons: [
                        {
                            buttonId: copyValue,
                            buttonText: { displayText: "📋 Salin ID Saluran" },
                            type: 1
                        }
                    ]
                },
                { quoted: m.raw }
            );
        } catch {
            await m.reply(bodyText);
        }
    }
}

module.exports = {
    name: "Cek ID Channel",
    command: ["idch", "cekidch", "idsaluran"],
    category: "Tools",

    async run(sock, m, { text, prefix, command }) {
        const input = String(text || m.quoted?.text || "").trim();

        const linkMatch = input.match(CHANNEL_LINK_REGEX);
        const jidMatch = input.match(CHANNEL_JID_REGEX);

        const quotedRaw =
            m.quoted?.raw ||
            m.quoted?.msg ||
            m.raw?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const forwardedInfo = !linkMatch && !jidMatch ? findForwardedNewsletter(quotedRaw) : null;

        if (!linkMatch && !jidMatch && !forwardedInfo) {
            return m.reply(
                `📢 *CEK ID SALURAN WHATSAPP*\n\n` +
                `Contoh penggunaan:\n` +
                `• *${prefix + command} https://whatsapp.com/channel/xxxxxxxxxxxx*\n` +
                `• *${prefix + command} 120363xxxxxxxxxx@newsletter*\n` +
                `• Reply pesan terusan dari saluran lalu ketik *${prefix + command}*`
            );
        }

        await m.react("⏳");

        try {
            if (forwardedInfo) {
                const fallback = {
                    jid: forwardedInfo.newsletterJid,
                    name: forwardedInfo.newsletterName
                };
                let info = {};
                try {
                    info = await fetchChannelMetadata(sock, "jid", fallback.jid);
                } catch (err) {
                    console.warn("[CEKIDCH] Detail saluran terusan gagal diambil:", err.message);
                }

                const data = normalizeChannelInfo(info, fallback);
                await sendChannelResult(sock, m, data);
                await m.react("✅");
                return;
            }

            let info = null;
            try {
                info = linkMatch
                    ? await fetchChannelMetadata(sock, "invite", linkMatch[1])
                    : await fetchChannelMetadata(sock, "jid", jidMatch[1]);
            } catch (err) {
                console.warn("[CEKIDCH] Saluran tidak ditemukan:", err.message);
                await m.react("❌");
                return m.reply(
                    "❌ Saluran tidak ditemukan. Pastikan link atau ID saluran benar dan salurannya masih aktif."
                );
            }

            const data = normalizeChannelInfo(info);
            if (!data.jid || data.jid === "-") {
                await m.react("❌");
                return m.reply("❌ Data saluran tidak ditemukan.");
            }

            await sendChannelResult(sock, m, data);
            await m.react("✅");
        } catch (err) {
            console.error("[CEKIDCH ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal mengecek saluran:\n${err.message || String(err)}`);
        }
    }
};


