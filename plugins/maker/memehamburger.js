const { postForm, getJson, downloadResult } = require("../../lib/reycodeapi");
const { guard, release, errorMessage } = require("../../lib/canvasapi");
const { isImageTarget, getImageBuffer } = require("../../lib/waimage");

const sessions = new Map();
const EXPIRY_MS = 10 * 60 * 1000;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function senderKey(m) {
    return String(m.sender || "").split("@")[0].replace(/[^0-9]/g, "");
}

function sessionKey(m) {
    return senderKey(m) + "|" + String(m.chat || "");
}

function getSession(m) {
    const key = sessionKey(m);
    const session = sessions.get(key);
    if (!session) return null;
    if (Date.now() - session.createdAt > EXPIRY_MS) {
        sessions.delete(key);
        return null;
    }
    return session;
}

function helpText(prefix) {
    const p = prefix === "multi" || prefix === "none" ? "." : (prefix || ".");
    return `🍔 *MEME HAMBURGER*\n\n` +
        `Cara pakai kayak Edit AM:\n` +
        `1. Kirim foto pembeli, lalu *reply foto itu* dengan *${p}hamburger1*\n` +
        `2. Kirim foto penjual, lalu *reply foto itu* dengan *${p}hamburger2*\n` +
        `3. Dua foto lengkap, video langsung dibuat dan dikirim 🍔\n\n` +
        `Urutan bebas, yang penting dua-duanya masuk. Foto tersimpan 10 menit.\n` +
        `Batal: *${p}hamburgerbatal*`;
}

async function renderAndSend(sock, m, session) {
    const sender = await guard(m, "Meme Hamburger");
    if (!sender) return;
    try {
        await m.react("⏳");
        await m.reply("✅ Foto lengkap 2/2! ⏳ Meme hamburger lagi dibuat, tunggu sebentar ya...");
        let result = await postForm("/canvas/meme-hamburger", {}, null, { pembeli: session.pembeli, kasir: session.kasir });
        const statusUrl = result && (result.statusUrl || result.status_url);
        if (statusUrl && !(result.video || result.downloadUrl)) {
            const path = new URL(statusUrl, "https://restapi.reycode.loc.cc").pathname;
            const deadline = Date.now() + 180000;
            while (Date.now() < deadline) {
                await sleep(5000);
                const status = await getJson(path, {}, 30000);
                const state = String(status.status || status.state || "").toLowerCase();
                if (state === "error" || state === "failed") throw new Error(status.message || status.error || "Render meme hamburger gagal.");
                if (status.video || status.downloadUrl || state === "done" || state === "success" || state === "completed") {
                    result = status;
                    break;
                }
            }
            if (!(result.video || result.downloadUrl)) throw new Error("Render meme hamburger timeout, coba lagi sebentar lagi ya.");
        }
        const buffer = await downloadResult(result);
        if (!buffer || !buffer.length) throw new Error("Hasil video dari API kosong.");
        await sock.sendMessage(m.chat, { video: buffer, mimetype: "video/mp4", caption: "✅ *Meme Hamburger selesai!* 🍔" }, { quoted: m.raw });
        await m.react("✅");
    } catch (err) {
        console.error("[MEME HAMBURGER ERROR]", err);
        await m.react("❌");
        return m.reply(`❌ Gagal Meme Hamburger:\n${errorMessage(err)}`);
    } finally {
        sessions.delete(sessionKey(m));
        release(sender);
    }
}

module.exports = {
    name: "Meme Hamburger",
    command: ["memehamburger", "hamburger", "memeham", "hamburger1", "hamburger2", "hamburgerbatal"],
    category: "Maker",
    description: "Video meme hamburger: reply foto pembeli .hamburger1, reply foto penjual .hamburger2",

    async run(sock, m, { prefix, command }) {
        const cmd = String(command || "").toLowerCase();
        const p = prefix === "multi" || prefix === "none" ? "." : (prefix || ".");
        if (cmd === "hamburgerbatal") {
            sessions.delete(sessionKey(m));
            return m.reply("Sesi Meme Hamburger dibatalin ya 🍔");
        }
        if (cmd !== "hamburger1" && cmd !== "hamburger2") {
            return m.reply(helpText(prefix));
        }
        const slot = cmd === "hamburger1" ? "pembeli" : "kasir";
        const label = slot === "pembeli" ? "pembeli" : "penjual";
        const otherCmd = slot === "pembeli" ? "hamburger2" : "hamburger1";
        const otherLabel = slot === "pembeli" ? "penjual" : "pembeli";
        const target = m.isImage ? m : m.quoted;
        if (!target || !isImageTarget(target)) {
            return m.reply(`Kirim foto ${label} dulu, lalu *reply foto itu* dengan *${p + cmd}* ya 🍔\n\n${helpText(prefix)}`);
        }
        if (m.isGroup && !m.isImage && target.senderNumber && target.senderNumber !== senderKey(m)) {
            return m.reply(`Di grup, *${p + cmd}* harus reply foto kamu sendiri ya, biar nggak ketuker sama foto orang lain 🙏`);
        }
        let buffer;
        try {
            await m.react("⏳");
            buffer = await getImageBuffer(sock, target);
            if (!buffer || !buffer.length) throw new Error("Gagal download foto dari WhatsApp, coba kirim ulang ya.");
            if (buffer.length > 10 * 1024 * 1024) throw new Error("Gambar maksimal 10 MB ya.");
        } catch (err) {
            await m.react("❌").catch(() => {});
            return m.reply(`❌ ${err.message}`);
        }
        let session = getSession(m);
        if (!session) {
            session = { pembeli: null, kasir: null, createdAt: Date.now() };
            sessions.set(sessionKey(m), session);
        }
        session[slot] = buffer;
        session.createdAt = Date.now();
        await m.react("✅");
        if (session.pembeli && session.kasir) {
            return renderAndSend(sock, m, session);
        }
        return m.reply(`✅ Foto ${label} masuk (1/2). Lanjut kirim foto ${otherLabel}, lalu reply foto itu dengan *${p + otherCmd}* ya 🍔`);
    }
};
