const dns = require("dns").promises;
const net = require("net");
const { getImageBuffer } = require("../../lib/waimage");

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const PRESETS = {
    pink: "Pink@Minimal",
    biru: "Royal-Blue@Minimal",
    ungu: "Tyrian-Purple@Minimal",
    merah: "Red@Minimal",
    hijau: "Emerald@Minimal",
    wa: "WhatsApp-Green@Minimal"
};
const SOLID_COLORS = {
    hitam: "#000000",
    putih: "#ffffff",
    kuning: "#ffeb3b",
    oren: "#ff9800",
    orange: "#ff9800"
};

function helpText(prefix) {
    return "🎨 *GANTI TEMA & WALLPAPER GRUP*\n\n" +
        `• *Warna Hex:* ${prefix}tema #ff69b4\n` +
        `• *Warna Cepat:* ${prefix}tema pink\n` +
        "  (pink, biru, ungu, hitam, hijau, merah,\n" +
        "  kuning, oren, putih)\n" +
        "• *Wallpaper Foto:* Reply/kirim foto, dokumen\n" +
        `  gambar, atau link foto + ${prefix}tema\n` +
        `• *Reset Bawaan:* ${prefix}tema reset`;
}

function imageTarget(m) {
    for (const target of [m.quoted, m]) {
        if (!target) continue;
        const mime = String(target.msg?.mimetype || "").toLowerCase();
        const mtype = String(target.mtype || "").toLowerCase();
        if (target.isImage || mtype === "imagemessage" || /^image\/(jpe?g|png|webp)$/.test(mime)) return target;
    }
    return null;
}

function declaredSize(target) {
    const raw = target?.msg?.fileLength ?? target?.message?.imageMessage?.fileLength ?? target?.message?.documentMessage?.fileLength;
    const size = Number(raw?.toString?.() || raw || 0);
    return Number.isFinite(size) ? size : 0;
}

function isImageBuffer(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true;
    if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") return true;
    return false;
}

function isPrivateIp(ip) {
    if (net.isIPv4(ip)) {
        const parts = ip.split(".").map(Number);
        return parts[0] === 10 || parts[0] === 127 || parts[0] === 0 ||
            (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
            (parts[0] === 192 && parts[1] === 168) ||
            (parts[0] === 169 && parts[1] === 254) ||
            (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127);
    }
    const lower = String(ip).toLowerCase();
    return lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("::ffff:127.") || lower.startsWith("::ffff:10.") || lower.startsWith("::ffff:192.168.");
}

async function assertPublicUrl(url) {
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Link harus http/https");
    const host = url.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("Link lokal tidak boleh");
    if (net.isIP(host)) {
        if (isPrivateIp(host)) throw new Error("Link lokal tidak boleh");
        return;
    }
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some((record) => isPrivateIp(record.address))) throw new Error("Link lokal tidak boleh");
}

async function downloadImageUrl(rawUrl) {
    let url = new URL(rawUrl);
    for (let redirect = 0; redirect <= 3; redirect++) {
        await assertPublicUrl(url);
        const response = await fetch(url, {
            redirect: "manual",
            signal: AbortSignal.timeout(20000),
            headers: { "user-agent": "ReyCodeBot/2.0" }
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get("location");
            if (!location || redirect === 3) throw new Error("Link foto terlalu banyak redirect");
            url = new URL(location, url);
            continue;
        }
        if (!response.ok) throw new Error(`Link foto error HTTP ${response.status}`);
        const contentType = String(response.headers.get("content-type") || "").toLowerCase();
        if (contentType && !contentType.startsWith("image/")) throw new Error("Link itu bukan foto");
        const declared = Number(response.headers.get("content-length") || 0);
        if (declared > MAX_IMAGE_BYTES) throw new Error("Foto maksimal 10MB");
        const chunks = [];
        let total = 0;
        for await (const chunk of response.body) {
            total += chunk.length;
            if (total > MAX_IMAGE_BYTES) throw new Error("Foto maksimal 10MB");
            chunks.push(chunk);
        }
        return Buffer.concat(chunks);
    }
    throw new Error("Link foto gagal diunduh");
}

module.exports = {
    name: "Tema Grup",
    command: ["tema", "theme"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,
    botAdminOnly: true,
    description: "Ganti tema & wallpaper grup: warna cepat, hex, reply foto/dokumen gambar/link foto, reset",

    async run(sock, m, { text, prefix, isBotAdmin } = {}) {
        const arg = String(text || "").trim();
        const lower = arg.toLowerCase();
        const target = imageTarget(m);
        if (!arg && !target) return m.reply(helpText(prefix || "."));
        if (!isBotAdmin) return m.reply("❌ Bot harus jadi *Admin grup* dulu, baru bisa ganti tema grup.");
        try {
            if (lower === "reset") {
                await sock.clearChatTheme(m.chat);
                return m.reply("✅ Tema grup direset ke bawaan.");
            }
            if (PRESETS[lower]) {
                await sock.setChatTheme(m.chat, PRESETS[lower]);
                return m.reply(`✅ Tema grup diganti jadi *${lower}*.`);
            }
            if (SOLID_COLORS[lower]) {
                await sock.setChatThemeColor(m.chat, SOLID_COLORS[lower]);
                return m.reply(`✅ Tema grup diganti jadi *${lower}*.`);
            }
            if (/^#[0-9a-f]{6}$/i.test(arg)) {
                await sock.setChatThemeColor(m.chat, arg);
                return m.reply(`✅ Tema grup diganti jadi *${arg.toLowerCase()}*.`);
            }
            let buffer = null;
            if (/^https?:\/\/\S+$/i.test(arg)) {
                buffer = await downloadImageUrl(arg);
            } else if (target && (!arg || lower === "wallpaper" || lower === "foto")) {
                if (declaredSize(target) > MAX_IMAGE_BYTES) return m.reply("❌ Foto maksimal 10MB.");
                buffer = await getImageBuffer(sock, target);
                if (!buffer) return m.reply("❌ Foto gagal diunduh, coba kirim ulang fotonya.");
            } else {
                return m.reply(helpText(prefix || "."));
            }
            if (buffer.length > MAX_IMAGE_BYTES) return m.reply("❌ Foto maksimal 10MB.");
            if (!isImageBuffer(buffer)) return m.reply("❌ File itu bukan foto JPG/PNG/WebP yang valid.");
            if (typeof sock.setChatWallpaper !== "function") return m.reply("❌ Fork Baileys bot belum update, wallpaper foto belum bisa dipakai.");
            await sock.setChatWallpaper(m.chat, buffer, { dimLevel: 0 });
            return m.reply("✅ Wallpaper grup diganti pakai foto itu.");
        } catch (err) {
            return m.reply(`❌ Gagal ganti tema: ${err?.message || err}`);
        }
    }
};
