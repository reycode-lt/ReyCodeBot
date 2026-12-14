const https = require("https");

const API_URL = "https://apiii-xrina.my.id/canvas/ttkomen";

function fetchBuffer(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(
            url,
            {
                timeout: 30000,
                headers: {
                    "User-Agent": "Mozilla/5.0"
                }
            },
            (res) => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                    return resolve(fetchBuffer(res.headers.location));
                }

                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => {
                    const buffer = Buffer.concat(chunks);
                    if (res.statusCode < 200 || res.statusCode >= 300) {
                        return reject(new Error(`HTTP ${res.statusCode}`));
                    }
                    resolve(buffer);
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Request timeout.")));
        req.on("error", reject);
    });
}

async function uploadImageToCatbox(buffer) {
    const boundary = `----ReyCodeBoundary${Date.now()}`;
    const header = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="reqtype"\r\n\r\n` +
        `fileupload\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="fileToUpload"; filename="avatar_${Date.now()}.jpg"\r\n` +
        `Content-Type: image/jpeg\r\n\r\n`,
        "utf8"
    );
    const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
    const body = Buffer.concat([header, buffer, footer]);

    return new Promise((resolve, reject) => {
        const req = https.request(
            {
                hostname: "catbox.moe",
                path: "/user/api.php",
                method: "POST",
                timeout: 30000,
                headers: {
                    "Content-Type": `multipart/form-data; boundary=${boundary}`,
                    "Content-Length": body.length,
                    "User-Agent": "Mozilla/5.0"
                }
            },
            (res) => {
                let data = "";
                res.on("data", (chunk) => {
                    data += chunk;
                });
                res.on("end", () => {
                    const url = data.trim();
                    if (res.statusCode === 200 && /^https?:\/\//i.test(url)) {
                        resolve(url);
                    } else {
                        reject(new Error("Gagal upload foto ke server sementara."));
                    }
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Upload foto timeout.")));
        req.on("error", reject);
        req.write(body);
        req.end();
    });
}

async function resolveSenderAvatarUrl(sock, m) {
    const candidates = [
        m.sender,
        m.senderPn,
        m.participant,
        m.key?.participant
    ].filter((v) => typeof v === "string" && v.trim());

    for (const rawJid of candidates) {
        let jid = rawJid.trim();
        if (jid.endsWith("@lid") && sock?.signalRepository?.lidMapping?.getPNForLID) {
            try {
                const pn = await sock.signalRepository.lidMapping.getPNForLID(jid);
                if (pn) jid = pn;
            } catch {}
        }

        try {
            const ppUrl = await sock.profilePictureUrl(jid, "image");
            if (ppUrl && /^https?:\/\//i.test(ppUrl)) {
                try {
                    const ppBuf = await fetchBuffer(ppUrl);
                    if (ppBuf && ppBuf.length > 0) {
                        return await uploadImageToCatbox(ppBuf);
                    }
                } catch {}
                return ppUrl;
            }
        } catch {}
    }

    return null;
}

module.exports = {
    name: "TikTok Comment Maker",
    command: ["ttcomment", "ttkomen", "tt-comment"],
    category: "Maker",

    async run(sock, m, { text, prefix, command }) {
        try {
            if (!text || !text.includes("|")) {
                return m.reply(
                    `💬 *TIKTOK COMMENT MAKER*\n\n` +
                    `Format:\n` +
                    `• *${prefix + command} username|komentar|like|badge|url_foto*\n\n` +
                    `Contoh:\n` +
                    `• *${prefix + command} Reyz|Mantap banget bang kontennya*\n` +
                    `• *${prefix + command} Reyz|Keren abis!|1,2K|true*\n` +
                    `• Reply foto lalu ketik *${prefix + command} Reyz|Auto fyp sih ini*`
                );
            }

            const parts = text.split("|").map((v) => v.trim());
            const username = parts[0];
            const commentText = parts[1];
            const like = parts[2] || "1,2K";
            const badgeRaw = (parts[3] || "true").toLowerCase();
            const badge = badgeRaw === "false" || badgeRaw === "0" || badgeRaw === "no" ? "false" : "true";
            let avatarUrl = parts[4] || "";

            if (!username || !commentText) {
                return m.reply(`❌ Username dan teks komentar wajib diisi!\nContoh: *${prefix + command} Reyz|Mantap banget bang*`);
            }

            await m.react("⏳");

            if (!avatarUrl) {
                const isQuotedImage = m.quoted?.isImage || m.quoted?.mtype === "imageMessage";
                const isDirectImage = m.isImage || m.mtype === "imageMessage";

                if (isQuotedImage || isDirectImage) {
                    const imgBuffer = isQuotedImage
                        ? await m.quoted.download()
                        : await m.download();
                    avatarUrl = await uploadImageToCatbox(imgBuffer);
                } else {
                    avatarUrl = await resolveSenderAvatarUrl(sock, m);
                }
            }

            if (!avatarUrl) {
                await m.react("❌");
                return m.reply(
                    "❌ Foto profil WhatsApp tidak ditemukan atau privat.\n" +
                    "Silakan reply/kirim gambar atau sertakan URL foto di parameter terakhir."
                );
            }

            const query = new URLSearchParams({
                username,
                text: commentText,
                url: avatarUrl,
                like,
                badge
            }).toString();

            const fullUrl = `${API_URL}?${query}`;
            const imageBuffer = await fetchBuffer(fullUrl);

            if (!imageBuffer || !imageBuffer.length) {
                throw new Error("Gambar gagal dimuat dari API.");
            }

            await sock.sendMessage(
                m.chat,
                {
                    image: imageBuffer,
                    caption: `✅ *TikTok Comment Berhasil Dibuat*\n• *User:* ${username}\n• *Like:* ${like} | *Badge:* ${badge === "true" ? "Aktif" : "Nonaktif"}`
                },
                { quoted: m.raw }
            );

            await m.react("✅");
        } catch (err) {
            console.error("[TT-COMMENT ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal membuat komentar TikTok.\nAlasan: ${err.message}`);
        }
    }
};


