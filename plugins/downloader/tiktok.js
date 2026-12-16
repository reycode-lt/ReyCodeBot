const { tikdown, searchTikTok } = require("../../lib/tikdown");
const { parseMentions } = require("../../system/helper");
const { Carousel, Button } = require("@whiskeysockets/baileys");

const processedLinks = new Map();
const COOLDOWN_MS = 15000;

function extractTikTokUrl(str = "") {
    const match = String(str || "").match(
        /https?:\/\/(?:[\w-]+\.)?tiktok\.com\/[^\s<>"']+/i
    );
    return match ? match[0].replace(/[),.;!?]+$/, "") : "";
}

async function sendCustomMessage(sock, jid, content, options = {}) {
    const isMedia = Boolean(content.video || content.image);

    const customContent = {
        ...content,
        mentions: content.mentions || parseMentions(content?.text || content?.caption || "")
    };

    if (isMedia) {
        customContent.streamingSidecar = Buffer.from("Omw4hLediba3yg==", "base64");

        customContent.annotations = [
            {
                polygonVertices: [
                    { x: 0, y: 0 },
                    { x: 1000, y: 0 },
                    { x: 1000, y: 1000 },
                    { x: 0, y: 1000 }
                ],
                shouldSkipConfirmation: true,
                embeddedContent: {
                    embeddedMusic: {
                        musicContentMediaId: "1409620227516822",
                        songId: "244215252974958",
                        author: global.ownerName || "ReyCodeDGTL",
                        title: global.botName || "ReyCodeBot",
                        artistAttribution: `https://wa.me/${String(global.owner?.[0] || "6281260512743").replace(/\D/g, "")}`,
                        countryBlocklist: "",
                        isExplicit: false
                    }
                },
                embeddedAction: true
            }
        ];
    }

    return sock.sendMessage(jid, customContent, options);
}


async function sendPhotoCarousel(sock, m, images, caption, title, uploader) {
    const chunks = [];
    for (let i = 0; i < images.length; i += 10) chunks.push(images.slice(i, i + 10));
    for (let c = 0; c < chunks.length; c++) {
        const carousel = new Carousel(sock);
        carousel.setBody(caption);
        carousel.setFooter(chunks.length > 1 ? `ReyCodeBot • Bagian ${c + 1}/${chunks.length}` : "ReyCodeBot");
        const cards = chunks[c].map((imgUrl, i) => {
            const index = c * 10 + i + 1;
            return new Button(sock)
                .setTitle(`Foto ${index}/${images.length}`)
                .setBody(title.length > 120 ? title.slice(0, 117) + "..." : title)
                .setFooter(uploader)
                .setImage(imgUrl)
                .addUrl("Buka Foto", imgUrl);
        });
        await carousel.addCard(cards);
        await carousel.send(m.chat);
    }
}

async function processTikTok(sock, m, rawInput, { silentNotFound = false } = {}) {
    const input = String(rawInput || "").trim();

    if (!input) {
        return m.reply(
            `Contoh penggunaan:\n\n` +
            `${(m.prefix || ".") + (m.command || "tt")} https://vt.tiktok.com/xxxx\n` +
            `${(m.prefix || ".") + (m.command || "tt")} ryo yamada edit`
        );
    }

    await m.react("⏳");

    try {
        let res = null;
        const isUrl = /^https?:\/\//i.test(input);

        if (!isUrl) {
            res = await searchTikTok(input);
            if (!res) throw new Error("Hasil pencarian tidak ditemukan.");
        } else {
            const ttUrl = extractTikTokUrl(input);
            if (!ttUrl) {
                throw new Error("URL TikTok tidak valid.");
            }
            res = await tikdown(ttUrl);
        }

        if (!res) throw new Error("Gagal mengambil data TikTok.");

        const title = (res.title || "-").replace(/\s+/g, " ").trim();
        const uploader = res.author || "-";

        const caption =
            `*\`TikTok Downloader\`*\n\n` +
            `✿ Judul : ${title}\n` +
            `✿ Uploader : ${uploader}`;

        const isImage = res.type === "image" || (Array.isArray(res.images) && res.images.length > 0);

        if (isImage) {
            try {
                await sendPhotoCarousel(sock, m, res.images, caption, title, uploader);
            } catch (carouselError) {
                console.error("[TIKTOK CAROUSEL ERROR]", carouselError);
                if (res.images.length === 1) {
                    await sendCustomMessage(sock, m.chat, { image: { url: res.images[0] }, caption }, { quoted: m.raw });
                } else {
                    const albumMedias = res.images.map((imgUrl, i) => ({
                        image: { url: imgUrl },
                        ...(i === 0 ? { caption } : {})
                    }));
                    try {
                        if (typeof sock.sendAlbum === "function") {
                            await sock.sendAlbum(m.chat, albumMedias, { quoted: m.raw, delay: 500 });
                        } else if (typeof sock.sendAlbumMessage === "function") {
                            await sock.sendAlbumMessage(m.chat, albumMedias, { quoted: m.raw, delay: 500 });
                        } else {
                            throw new Error("sendAlbum tidak tersedia");
                        }
                    } catch {
                        for (let i = 0; i < res.images.length; i++) {
                            await sendCustomMessage(sock, m.chat, { image: { url: res.images[i] }, ...(i === 0 ? { caption } : {}) }, { quoted: m.raw });
                        }
                    }
                }
            }

            if (res.audio) {
                await sock.sendMessage(
                    m.chat,
                    {
                        audio: { url: res.audio },
                        mimetype: "audio/mpeg"
                    },
                    { quoted: m.raw }
                ).catch(() => {});
            }

            await m.react("✅");
            return true;
        }

        const videoTarget =
            res.videoUrl ||
            (typeof res.video === "string"
                ? res.video
                : res.video?.fhd || res.video?.hd || res.video?.sd);

        if (videoTarget) {
            await sendCustomMessage(
                sock,
                m.chat,
                {
                    video: { url: videoTarget },
                    caption,
                    mimetype: "video/mp4"
                },
                { quoted: m.raw }
            );
        } else {
            throw new Error("Video tidak ditemukan.");
        }

        if (res.audio) {
            await sock.sendMessage(
                m.chat,
                {
                    audio: { url: res.audio },
                    mimetype: "audio/mpeg"
                },
                { quoted: m.raw }
            ).catch(() => {});
        }

        await m.react("✅");
        return true;
    } catch (e) {
        if (silentNotFound) {
            await m.react("❌").catch(() => {});
            return false;
        }
        console.error("[TIKTOK DOWNLOADER ERROR]", e);
        await m.react("❌");
        return m.reply(`Gagal memproses TikTok:\n${e.message || e}`);
    }
}

module.exports = {
    name: "TikTok Downloader",
    command: ["tt", "tiktok"],
    category: "Downloader",

    async before(sock, m) {
        try {
            if (m.fromMe || !m.body) return false;

            const trimmed = m.body.trim();
            if (!trimmed) return false;

            const activePrefix = global.prefix || ".";
            if (activePrefix !== "none" && activePrefix !== "multi" && trimmed.startsWith(activePrefix)) {
                return false;
            }
            if (/^(\.tt|\/tt|!tt|\.tiktok|\/tiktok|!tiktok)\b/i.test(trimmed)) {
                return false;
            }

            const ttUrl = extractTikTokUrl(trimmed);
            if (!ttUrl) return false;

            const now = Date.now();
            for (const [key, exp] of processedLinks.entries()) {
                if (exp <= now) processedLinks.delete(key);
            }

            const dedupKey = `${m.chat}:${ttUrl}`;
            if (processedLinks.has(dedupKey)) return false;
            processedLinks.set(dedupKey, now + COOLDOWN_MS);

            await processTikTok(sock, m, ttUrl, { silentNotFound: true });
            return false;
        } catch (err) {
            console.error("[TIKTOK AUTO BEFORE ERROR]", err);
            return false;
        }
    },

    async run(sock, m, { text, prefix, command }) {
        const input = (m.quoted?.text || text || "").trim();
        return processTikTok(sock, m, input, { silentNotFound: false });
    }
};


