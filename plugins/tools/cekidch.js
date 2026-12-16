const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");

const CHANNEL_LINK_REGEX = /(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([\w-]+)/i;
const CHANNEL_JID_REGEX = /(\d{10,}@newsletter)/i;
const QUERY_ID = "6563316087068696";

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

function parseChannelPayload(raw) {
    const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw || "");
    let meta = null;
    try {
        const parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
        meta = parsed?.data?.xwa2_newsletter || parsed?.data?.newsletter || parsed?.xwa2_newsletter || null;
    } catch {}
    const metaId = meta?.id ? String(meta.id) : "";
    const id = metaId || (text.match(/120363\d{10,}/) || [])[0] || "";
    let name = meta?.thread_metadata?.name?.text || meta?.thread_metadata?.name || meta?.name?.text || meta?.name || "";
    if (!name) {
        const match =
            text.match(/ACTIVE[^A-Za-z0-9]{0,4}\d{9,11}([A-Za-z][A-Za-z0-9 _.\-']{1,60}?)(?=\d{9,}|\/m\d+\/|https?:\/\/|$)/) ||
            text.match(/\d{10}([A-Z][A-Za-z0-9 ]{2,50}?)(?=\d{13,}|\/m\d+\/)/);
        if (match) name = match[1].trim();
    }
    const subsRaw = meta?.thread_metadata?.subscribers_count ?? meta?.thread_metadata?.subscribers ?? meta?.subscribers_count ?? meta?.subscribers;
    const subsNumber = Number(subsRaw);
    return {
        id,
        jid: id ? (id.includes("@") ? id : `${id}@newsletter`) : "",
        name: name || "Tidak Diketahui",
        subscribers: Number.isFinite(subsNumber) && subsRaw !== undefined && subsRaw !== null && subsRaw !== ""
            ? subsNumber.toLocaleString("id-ID")
            : "-"
    };
}

async function fetchChannelByInvite(sock, code) {
    if (typeof sock.query !== "function" || typeof sock.generateMessageTag !== "function") {
        throw new Error("Query MEX tidak tersedia di Baileys ini.");
    }
    const vars = {
        input: { key: code, type: "INVITE", view_role: "GUEST" },
        fetch_viewer_metadata: true,
        fetch_full_image: true,
        fetch_creation_time: true
    };
    let timer;
    let res;
    try {
        res = await Promise.race([
            sock.query({
                tag: "iq",
                attrs: { id: sock.generateMessageTag(), type: "get", xmlns: "w:mex", to: "s.whatsapp.net" },
                content: [{
                    tag: "query",
                    attrs: { query_id: QUERY_ID },
                    content: Buffer.from(JSON.stringify({ variables: vars }))
                }]
            }),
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
    const child = (Array.isArray(res?.content) ? res.content : []).find((c) => c.tag === "result");
    if (!child) {
        throw new Error("Respons WhatsApp kosong, saluran tidak ditemukan.");
    }
    return parseChannelPayload(child.content);
}

async function sendChannelInfo(sock, m, data) {
    const caption =
        `◈ *Nama Channel:* ${data.name}\n` +
        `◈ *ID Channel:* \`${data.jid}\`\n` +
        `◈ *Pengikut:* ${data.subscribers}`;
    try {
        const msg = generateWAMessageFromContent(
            m.chat,
            {
                viewOnceMessage: {
                    message: {
                        interactiveMessage: proto.Message.InteractiveMessage.create({
                            body: proto.Message.InteractiveMessage.Body.create({ text: caption }),
                            footer: proto.Message.InteractiveMessage.Footer.create({ text: "ReyCodeBot" }),
                            nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                                buttons: [{
                                    name: "cta_copy",
                                    buttonParamsJson: JSON.stringify({
                                        display_text: "copy",
                                        id: "copy_channel_id",
                                        copy_code: data.jid
                                    })
                                }]
                            })
                        })
                    }
                }
            },
            { userJid: sock.user?.id, quoted: m }
        );
        await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
    } catch {
        await m.reply(caption);
    }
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
                `📢 *CEK ID CHANNEL WHATSAPP*\n\n` +
                `Contoh:\n` +
                `• *${prefix + command} https://whatsapp.com/channel/xxxxxxxxxxxx*\n` +
                `• *${prefix + command} 120363xxxxxxxxxx@newsletter*\n` +
                `• Reply pesan terusan dari channel, lalu ketik *${prefix + command}*`
            );
        }

        await m.react("⏳").catch(() => {});

        try {
            let data = null;
            if (linkMatch) {
                data = await fetchChannelByInvite(sock, linkMatch[1]);
            } else if (forwardedInfo) {
                data = {
                    jid: forwardedInfo.newsletterJid,
                    name: forwardedInfo.newsletterName || "Tidak Diketahui",
                    subscribers: "-"
                };
            } else {
                data = {
                    jid: jidMatch[1],
                    name: "Tidak Diketahui",
                    subscribers: "-"
                };
            }

            if (!data?.jid) {
                await m.react("❌").catch(() => {});
                return m.reply(
                    `❌ Channel tidak ditemukan. Pastikan link-nya benar dan channel-nya masih aktif ya.\n` +
                    `Contoh: *${prefix + command} https://whatsapp.com/channel/xxxxxxxxxxxx*`
                );
            }

            await sendChannelInfo(sock, m, data);
            await m.react("✅").catch(() => {});
        } catch (err) {
            console.error("[CEKIDCH ERROR]", err?.message || err);
            await m.react("❌").catch(() => {});
            return m.reply(`❌ Gagal mengecek channel: ${err.message || String(err)}`);
        }
    }
};
