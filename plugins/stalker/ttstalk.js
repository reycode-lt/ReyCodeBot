const https = require("https");

const API_URL = "https://apiii-xrina.my.id/stalker/stalk-tiktok";

function requestJSON(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(
            url,
            {
                timeout: 30000,
                headers: {
                    Accept: "application/json",
                    "User-Agent": "Mozilla/5.0"
                }
            },
            (res) => {
                let data = "";
                res.on("data", (chunk) => {
                    data += chunk;
                });
                res.on("end", () => {
                    try {
                        const json = JSON.parse(data);
                        if (res.statusCode < 200 || res.statusCode >= 300) {
                            return reject(new Error(`HTTP ${res.statusCode}`));
                        }
                        resolve(json);
                    } catch {
                        reject(new Error("Respons API tidak valid."));
                    }
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Request timeout.")));
        req.on("error", reject);
    });
}

function fetchBuffer(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(
            url,
            {
                timeout: 20000,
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
                    if (res.statusCode < 200 || res.statusCode >= 300 || !buffer.length) {
                        return reject(new Error(`HTTP ${res.statusCode}`));
                    }
                    resolve(buffer);
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Download avatar timeout.")));
        req.on("error", reject);
    });
}

function formatNumber(num) {
    return Number(num || 0).toLocaleString("id-ID");
}

function formatUnixWIB(unixSec) {
    if (!unixSec) return "-";
    return new Date(Number(unixSec) * 1000).toLocaleDateString("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "numeric",
        month: "long",
        year: "numeric"
    });
}

function cleanUsername(input = "") {
    let raw = String(input).trim();
    const urlMatch = raw.match(/tiktok\.com\/@([a-zA-Z0-9._]+)/i);
    if (urlMatch) return urlMatch[1];
    return raw.replace(/^@+/, "").split(/\s+/)[0];
}

module.exports = {
    name: "TikTok Stalker",
    command: ["ttstalk", "tiktokstalk", "stalktt"],
    category: "Stalker",

    async run(sock, m, { text, prefix, command }) {
        try {
            const rawInput = text || m.quoted?.text || "";
            const username = cleanUsername(rawInput);

            if (!username) {
                return m.reply(
                    `🔍 *TIKTOK STALKER*\n\n` +
                    `Contoh penggunaan:\n` +
                    `• *${prefix + command} reycode_bukandev*\n` +
                    `• *${prefix + command} @reycode_bukandev*\n` +
                    `• *${prefix + command} https://www.tiktok.com/@reycode_bukandev*`
                );
            }

            await m.react("🔍");

            const response = await requestJSON(`${API_URL}?username=${encodeURIComponent(username)}`);

            if (!response.status || !response.data) {
                await m.react("❌");
                return m.reply(`❌ Akun TikTok *@${username}* tidak ditemukan.`);
            }

            const d = response.data;
            const latest = d.latestVideo || null;

            let caption =
                `╭━━━〔 *TIKTOK STALKER* 〕━━━╮\n` +
                `┃ 👤 *Nickname*   : ${d.nickname || "-"}\n` +
                `┃ 🆔 *Username*   : @${d.username || username}\n` +
                `┃ 🔢 *User ID*    : ${d.id || "-"}\n` +
                `┃ 📅 *Dibuat*     : ${formatUnixWIB(d.createTime)}\n` +
                `┣━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
                `┃ 👥 *Followers*  : ${formatNumber(d.followers)}\n` +
                `┃ 👤 *Following*  : ${formatNumber(d.following)}\n` +
                `┃ 🤝 *Teman*      : ${formatNumber(d.friends)}\n` +
                `┃ ❤️ *Total Like* : ${formatNumber(d.likes)}\n` +
                `┃ 🎬 *Total Video*: ${formatNumber(d.videosCount)}\n` +
                `┃ 💖 *Disukai*    : ${formatNumber(d.diggCount)}\n` +
                `┣━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
                `┃ ✅ *Verified*   : ${d.verified ? "Ya" : "Tidak"}\n` +
                `┃ 🔒 *Privat*     : ${d.isPrivate ? "Ya" : "Tidak"}\n` +
                `┃ 🔴 *Sedang Live*: ${d.isLive ? "Ya" : "Tidak"}\n` +
                `┃ 🏪 *Akun Seller*: ${d.isSeller ? "Ya" : "Tidak"}\n` +
                `╰━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                `📝 *Bio:*\n${d.bio ? d.bio : "_Tidak ada bio_"}\n` +
                (d.bioLink ? `\n🔗 *Bio Link:* ${d.bioLink}` : "") +
                `\n🌐 *Profil:* ${d.profile_url || `https://www.tiktok.com/@${d.username || username}`}`;

            if (latest && latest.id) {
                caption +=
                    `\n\n🎬 *VIDEO TERBARU:*\n` +
                    `• *Caption:* ${latest.desc || "-"}\n` +
                    `• *Rilis:* ${formatUnixWIB(latest.createTime)}\n` +
                    `• *Stats:* ▶️ ${formatNumber(latest.plays)} | ❤️ ${formatNumber(latest.likes)} | 💬 ${formatNumber(latest.comments)} | 🔁 ${formatNumber(latest.shares)}\n` +
                    `• *Link:* ${latest.url || "-"}`;
            }

            let avatarBuffer = null;
            if (d.avatar) {
                try {
                    avatarBuffer = await fetchBuffer(d.avatar);
                } catch {}
            }

            if (avatarBuffer) {
                await sock.sendMessage(
                    m.chat,
                    {
                        image: avatarBuffer,
                        caption
                    },
                    { quoted: m.raw }
                );
            } else {
                await m.reply(caption);
            }

            await m.react("✅");
        } catch (err) {
            console.error("[TTSTALK ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal mengambil data profil TikTok.\nAlasan: ${err.message}`);
        }
    }
};


