const CHANNEL_LINK_REGEX = /(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([\w-]+)/i;
const CHANNEL_JID_REGEX = /(\d{10,}@newsletter)/i;

const STATUS_MAP = {
    ACTIVE: "Aktif",
    SUSPENDED: "Ditangguhkan",
    GEOSUSPENDED: "Diblokir di wilayah ini",
    DELETED: "Dihapus",
    NON_EXISTING: "Tidak ada"
};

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

async function fetchChannelMetadata(sock, type, key) {
    if (typeof sock.newsletterMetadata !== "function") {
        throw new Error("newsletterMetadata tidak tersedia di Baileys ini.");
    }
    let timer;
    try {
        return await Promise.race([
            sock.newsletterMetadata(type, key),
            new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error("Waktu habis, WhatsApp tidak merespons. Coba lagi ya.")),
                    20000
                );
            })
        ]);
    } finally {
        clearTimeout(timer);
    }
}

function normalizeJid(id, fallback = "") {
    const raw = String(id || fallback || "").trim();
    if (!raw) return "";
    if (raw.endsWith("@newsletter")) return raw;
    if (/^\d+$/.test(raw)) return `${raw}@newsletter`;
    return raw;
}

function normalizeChannelInfo(raw = {}, fallback = {}) {
    const meta = raw?.thread_metadata || raw || {};
    const subscribersRaw =
        meta.subscribers_count ?? meta.subscribers ?? raw?.subscribersCount ?? raw?.subscribers;
    const subscribers = Number(subscribersRaw);
    const description = meta.description?.text || meta.description || raw?.description || "";

    return {
        jid: normalizeJid(raw?.id || raw?.jid, fallback.jid),
        name: meta.name?.text || meta.name || raw?.name || fallback.name || "-",
        subscribersCount: Number.isFinite(subscribers) ? subscribers : null,
        verification: meta.verification || raw?.verification || "",
        state: raw?.state?.type || raw?.state || meta.state?.type || meta.state || "",
        creationTime: Number(meta.creation_time || raw?.creationTime || 0) || 0,
        invite: meta.invite || raw?.invite || fallback.invite || "",
        description: String(description).replace(/\s+/g, " ").trim()
    };
}

function formatChannelText(data) {
    const lines = [
        `🆔 *ID Saluran* : \`${data.jid}\``,
        `📛 *Nama* : ${data.name}`
    ];
    if (data.subscribersCount !== null) {
        lines.push(`👥 *Pengikut* : ${data.subscribersCount.toLocaleString("id-ID")}`);
    }
    if (data.verification) {
        lines.push(`✅ *Verifikasi* : ${String(data.verification).toUpperCase() === "VERIFIED" ? "Ya" : "Tidak"}`);
    }
    if (data.state) {
        lines.push(`📌 *Status* : ${STATUS_MAP[String(data.state).toUpperCase()] || data.state}`);
    }
    if (data.creationTime > 0) {
        const created = new Date(data.creationTime * 1000).toLocaleDateString("id-ID", {
            day: "numeric",
            month: "long",
            year: "numeric"
        });
        lines.push(`📅 *Dibuat* : ${created}`);
    }
    if (data.invite) {
        lines.push(`🔗 *Link* : https://whatsapp.com/channel/${data.invite}`);
    }
    if (data.description) {
        const desc = data.description.length > 150 ? data.description.slice(0, 150) + "..." : data.description;
        lines.push(`📝 *Deskripsi* : ${desc}`);
    }
    return `📢 *INFORMASI SALURAN WHATSAPP*\n\n${lines.join("\n")}`;
}

module.exports = {
    name: "Cek ID Channel",
    command: ["idch", "cekidch", "idsaluran"],
    category: "Tools",
    description: "Cek ID saluran WhatsApp dari link",

    async run(sock, m, { text, prefix, command }) {
        const input = String(text || "").trim() || String(m.quoted?.text || "").trim();
        const linkMatch = input.match(CHANNEL_LINK_REGEX);
        const jidMatch = input.match(CHANNEL_JID_REGEX);
        const quotedRaw =
            m.quoted?.message ||
            m.quoted?.msg ||
            m.raw?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const forwardedInfo = !linkMatch && !jidMatch ? findForwardedNewsletter(quotedRaw) : null;

        if (!linkMatch && !jidMatch && !forwardedInfo) {
            return m.reply(
                `📢 *CEK ID SALURAN WHATSAPP*\n\n` +
                `Contoh:\n` +
                `• *${prefix + command} https://whatsapp.com/channel/xxxxxxxxxxxx*\n` +
                `• *${prefix + command} 120363xxxxxxxxxx@newsletter*\n` +
                `• Reply pesan terusan dari saluran, lalu ketik *${prefix + command}*`
            );
        }

        await m.react("⏳").catch(() => {});

        try {
            let info = null;
            let fallback = {};
            if (forwardedInfo) {
                fallback = { jid: forwardedInfo.newsletterJid, name: forwardedInfo.newsletterName };
                try {
                    info = await fetchChannelMetadata(sock, "jid", fallback.jid);
                } catch {}
            } else {
                try {
                    info = linkMatch
                        ? await fetchChannelMetadata(sock, "invite", linkMatch[1])
                        : await fetchChannelMetadata(sock, "jid", jidMatch[1]);
                    if (linkMatch) fallback = { invite: linkMatch[1] };
                } catch (err) {
                    console.error("[CEKIDCH]", err?.message || err);
                    await m.react("❌").catch(() => {});
                    return m.reply(
                        `❌ Saluran tidak ditemukan sayang. Pastikan link-nya benar dan salurannya masih aktif ya.\n` +
                        `Contoh: *${prefix + command} https://whatsapp.com/channel/xxxxxxxxxxxx*`
                    );
                }
            }

            const data = normalizeChannelInfo(info || {}, fallback);
            if (!data.jid) {
                await m.react("❌").catch(() => {});
                return m.reply("❌ Data saluran tidak ditemukan, link-nya dicek lagi ya sayang.");
            }

            await m.reply(formatChannelText(data));
            await m.react("✅").catch(() => {});
        } catch (err) {
            console.error("[CEKIDCH ERROR]", err);
            await m.react("❌").catch(() => {});
            return m.reply(`❌ Gagal mengecek saluran: ${err.message || String(err)}`);
        }
    }
};
