const { getJson } = require("./reycodeapi");

function num(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString("id-ID") : String(value);
}

function yesNo(value) {
    if (value === null || value === undefined) return null;
    return value ? "Ya" : "Tidak";
}

function dateText(value) {
    if (!value) return null;
    const d = typeof value === "number" ? new Date(value > 9999999999 ? value : value * 1000) : new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "long", year: "numeric" });
}

function cleanUser(input, hostPattern) {
    let raw = String(input || "").trim();
    if (hostPattern) {
        const match = raw.match(hostPattern);
        if (match) return match[1];
    }
    return raw.replace(/^@+/, "").split(/[\s/?#]+/)[0];
}

function box(title, rows, extra) {
    const lines = rows.filter((row) => row[1] !== null && row[1] !== undefined && row[1] !== "").map((row) => `┃ ${row[0]} : ${row[1]}`);
    let text = `╭━━━〔 *${title}* 〕━━━╮\n` + lines.join("\n") + `\n╰━━━━━━━━━━━━━━━━━━━━╯`;
    if (extra) text += "\n\n" + extra;
    return text;
}

async function sendResult(sock, m, caption, imageUrl) {
    if (imageUrl && /^https?:\/\//i.test(imageUrl)) {
        try {
            await sock.sendMessage(m.chat, { image: { url: imageUrl }, caption }, { quoted: m.raw });
            return;
        } catch {}
    }
    await m.reply(caption);
}

const TYPES = {
    tiktok: {
        title: "TIKTOK STALKER",
        usage: "username",
        example: "reycode_bukandev",
        parse(text) {
            const username = cleanUser(text, /tiktok\.com\/@([A-Za-z0-9._]+)/i);
            return username ? { params: { username } } : null;
        },
        render(d) {
            return {
                image: d.avatar,
                caption: box(this.title, [
                    ["👤 *Nickname*", d.nickname],
                    ["🆔 *Username*", d.username ? "@" + d.username : null],
                    ["🔢 *User ID*", d.id],
                    ["📅 *Dibuat*", dateText(d.createTime)],
                    ["👥 *Followers*", num(d.followers)],
                    ["👤 *Following*", num(d.following)],
                    ["❤️ *Total Like*", num(d.likes)],
                    ["🎬 *Total Video*", num(d.videos)],
                    ["✅ *Verified*", yesNo(d.verified)],
                    ["🔒 *Privat*", yesNo(d.private)]
                ], `📝 *Bio:*\n${d.bio || "_Tidak ada bio_"}` + (d.bioLink ? `\n🔗 *Bio Link:* ${d.bioLink}` : "") + (d.profileUrl ? `\n🌐 *Profil:* ${d.profileUrl}` : ""))
            };
        }
    },
    x: {
        title: "X STALKER",
        usage: "username",
        example: "elonmusk",
        parse(text) {
            const username = cleanUser(text, /(?:x|twitter)\.com\/([A-Za-z0-9_]+)/i);
            return username ? { params: { username } } : null;
        },
        render(d) {
            return {
                image: d.avatar || d.banner,
                caption: box(this.title, [
                    ["👤 *Nama*", d.name],
                    ["🆔 *Username*", d.username ? "@" + d.username : null],
                    ["📍 *Lokasi*", d.location],
                    ["📅 *Bergabung*", dateText(d.created_at)],
                    ["👥 *Followers*", num(d.followers_count)],
                    ["👤 *Following*", num(d.following_count)],
                    ["📝 *Postingan*", num(d.statuses_count)],
                    ["🖼️ *Media*", num(d.media_count)],
                    ["❤️ *Disukai*", num(d.favourites_count)],
                    ["✅ *Verified*", yesNo(d.verified || d.is_blue_verified)],
                    ["🔒 *Privat*", yesNo(d.protected)]
                ], `📝 *Bio:*\n${d.description || "_Tidak ada bio_"}` + (d.profileUrl ? `\n🌐 *Profil:* ${d.profileUrl}` : ""))
            };
        }
    },
    threads: {
        title: "THREADS STALKER",
        usage: "username",
        example: "zuck",
        parse(text) {
            const username = cleanUser(text, /threads\.(?:com|net)\/@([A-Za-z0-9._]+)/i);
            return username ? { params: { username } } : null;
        },
        render(d) {
            return {
                image: d.avatar,
                caption: box(this.title, [
                    ["👤 *Nama*", d.full_name || d.name],
                    ["🆔 *Username*", d.username ? "@" + d.username : null],
                    ["🔢 *User ID*", d.user_id || d.pk],
                    ["👥 *Followers*", num(d.followers_count ?? d.followers)],
                    ["🧵 *Threads*", num(d.threads_count)],
                    ["✅ *Verified*", yesNo(d.verified ?? d.is_verified)],
                    ["🔒 *Privat*", yesNo(d.private ?? d.is_private)]
                ], `📝 *Bio:*\n${d.bio || "_Tidak ada bio_"}` + (d.external_link ? `\n🔗 *Link:* ${d.external_link}` : "") + (d.profile_url ? `\n🌐 *Profil:* ${d.profile_url}` : ""))
            };
        }
    },
    instagram: {
        title: "INSTAGRAM STALKER",
        usage: "username",
        example: "reycode_dgtl",
        parse(text) {
            const username = cleanUser(text, /instagram\.com\/([A-Za-z0-9._]+)/i);
            return username ? { params: { username } } : null;
        },
        render(d) {
            const posts = Array.isArray(d.posts) ? d.posts.slice(0, 3) : [];
            let extra = `📝 *Bio:*\n${d.bio || "_Tidak ada bio_"}`;
            if (d.external_link) extra += `\n🔗 *Link:* ${d.external_link}`;
            if (posts.length) {
                extra += "\n\n🖼️ *Postingan Terbaru:*";
                for (const post of posts) {
                    extra += `\n• ${post.url || "-"}${post.likes !== null && post.likes !== undefined ? ` | ❤️ ${num(post.likes)}` : ""}${post.comments !== null && post.comments !== undefined ? ` | 💬 ${num(post.comments)}` : ""}`;
                }
            }
            if (d.profile_url) extra += `\n🌐 *Profil:* ${d.profile_url}`;
            return {
                image: d.avatar,
                caption: box(this.title, [
                    ["👤 *Nama*", d.full_name || d.name],
                    ["🆔 *Username*", d.username ? "@" + d.username : null],
                    ["🔢 *User ID*", d.user_id],
                    ["🏷️ *Kategori*", d.category],
                    ["👥 *Followers*", num(d.followers_count ?? d.followers)],
                    ["👤 *Following*", num(d.following_count ?? d.following)],
                    ["🖼️ *Postingan*", num(d.posts_count)],
                    ["✅ *Verified*", yesNo(d.verified ?? d.is_verified)],
                    ["🔒 *Privat*", yesNo(d.private ?? d.is_private)],
                    ["💼 *Bisnis*", yesNo(d.is_business)]
                ], extra)
            };
        }
    },
    ff: {
        title: "FREE FIRE STALKER",
        usage: "id [region]",
        example: "123456789 ID",
        parse(text) {
            const parts = String(text || "").trim().split(/\s+/).filter(Boolean);
            if (!parts[0]) return null;
            return { params: { id: parts[0], region: (parts[1] || "ID").toUpperCase() } };
        },
        render(d) {
            const br = d.battle_royale || {};
            const cs = d.clash_squad || {};
            return {
                image: d.avatar_url || d.banner_url,
                caption: box(this.title, [
                    ["👤 *Nickname*", d.nickname || d.name],
                    ["🔢 *UID*", d.uid || d.id],
                    ["🌍 *Region*", d.region_name || d.region],
                    ["⭐ *Level*", num(d.level)],
                    ["❤️ *Likes*", num(d.likes)],
                    ["🏆 *Rank BR*", br.rank || br.current_rank || d.br_rank],
                    ["🏆 *Rank CS*", cs.rank || cs.current_rank || d.cs_rank],
                    ["👥 *Guild*", d.guild && d.guild.name],
                    ["🐾 *Pet*", d.pet && d.pet.name],
                    ["📅 *Dibuat*", dateText(d.created_at)],
                    ["🕐 *Login Terakhir*", dateText(d.last_login)]
                ], d.bio || d.signature ? `📝 *Bio:*\n${d.bio || d.signature}` : (d.message || ""))
            };
        }
    },
    roblox: {
        title: "ROBLOX STALKER",
        usage: "username",
        example: "acuyykernzz",
        parse(text) {
            const username = cleanUser(text, /roblox\.com\/users\/(\d+)/i);
            return username ? { params: { username } } : null;
        },
        render(d) {
            return {
                image: d.avatar || d.avatar_full,
                caption: box(this.title, [
                    ["👤 *Display Name*", d.display_name || d.displayName],
                    ["🆔 *Username*", d.username ? "@" + d.username : null],
                    ["🔢 *User ID*", d.id || d.user_id],
                    ["📅 *Bergabung*", dateText(d.created_at)],
                    ["🎂 *Umur Akun*", d.account_age_days !== null && d.account_age_days !== undefined ? num(d.account_age_days) + " hari" : null],
                    ["👥 *Followers*", num(d.followers_count)],
                    ["👤 *Following*", num(d.following_count)],
                    ["🤝 *Friends*", num(d.friends_count)],
                    ["👥 *Groups*", num(d.groups_count)],
                    ["🎮 *Games*", num(d.games_count)],
                    ["✅ *Verified*", yesNo(d.verified ?? d.has_verified_badge)],
                    ["💎 *Premium*", yesNo(d.premium)],
                    ["🚫 *Banned*", yesNo(d.is_banned ?? d.banned)]
                ], `📝 *Bio:*\n${d.bio || d.description || "_Tidak ada bio_"}` + (d.profile_url ? `\n🌐 *Profil:* ${d.profile_url}` : ""))
            };
        }
    },
    ml: {
        title: "MOBILE LEGENDS STALKER",
        usage: "id zone",
        example: "1725473274 1234",
        parse(text) {
            const raw = String(text || "").trim();
            const match = raw.match(/(\d{5,15})\s*(?:\(|\s|,|\|)?\s*(\d{3,6})\)?/);
            if (!match) return null;
            return { params: { id: match[1], zone: match[2] } };
        },
        render(d) {
            const extra = Array.isArray(d.first_topup_double_available) && d.first_topup_double_available.length
                ? "💎 *Diamond Ganda Tersedia:*\n" + d.first_topup_double_available.map((item) => "• " + item).join("\n")
                : "";
            return {
                image: d.avatar_url || d.avatar,
                caption: box(this.title, [
                    ["👤 *Nickname*", d.nickname || d.name],
                    ["🔢 *ID*", d.id || d.uid],
                    ["🌐 *Zone*", d.zone_id || d.server_id],
                    ["🌍 *Region*", d.region || d.country],
                    ["⭐ *Level*", num(d.level)],
                    ["🏆 *Rank*", d.rank || d.tier],
                    ["🦸 *Hero Favorit*", d.favorite_hero],
                    ["👥 *Squad*", d.squad || d.guild]
                ], extra)
            };
        }
    }
};

async function runStalker(type, sock, m, { text, prefix, command }) {
    const config = TYPES[type];
    const input = text || m.quoted?.text || "";
    const parsed = config.parse(input);
    if (!parsed) {
        return m.reply(`🔍 *${config.title}*\n\nContoh penggunaan:\n• *${prefix + command} ${config.example}*`);
    }
    try {
        await m.react("🔍");
        const result = await getJson("/stalker/" + type, parsed.params, 90000);
        if (!result || typeof result !== "object") throw new Error("Data tidak ditemukan.");
        const rendered = config.render(result);
        await sendResult(sock, m, rendered.caption, rendered.image);
        await m.react("✅");
    } catch (err) {
        console.error("[" + type.toUpperCase() + "STALK ERROR]", err.message);
        await m.react("❌");
        return m.reply(`❌ Gagal mengambil data ${config.title.toLowerCase()}.\nAlasan: ${err.message}`);
    }
}

module.exports = { runStalker };
