const fs = require("fs");
const path = require("path");
const axios = require("axios");
const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");

const BASE = "https://reycode.loc.cc";
const DOMAINS = ["monikalabs.web.id", "reycode.loc.cc", "reycode.my.id", "reycode.web.id", "web-api.my.id"];
const DB_FILE = path.join(__dirname, "..", "..", "database", "tempmail.json");
const cooldown = new Map();

function loadDb() {
    try {
        return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    } catch {
        return {};
    }
}

function saveDb(db) {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    const tmp = DB_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
}

function userKey(m) {
    return String(m.sender || m.chat);
}

function getAddress(m) {
    const db = loadDb();
    return db[userKey(m)]?.address || null;
}

function setAddress(m, address) {
    const db = loadDb();
    db[userKey(m)] = { address, updatedAt: Date.now() };
    saveDb(db);
}

function checkCooldown(m, ms, kind) {
    const key = kind + "|" + userKey(m);
    const now = Date.now();
    if (cooldown.has(key) && now - cooldown.get(key) < ms) return false;
    cooldown.set(key, now);
    return true;
}

function validName(name) {
    return /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name);
}

async function apiCreate(name, domain) {
    const body = {};
    if (name) body.name = name;
    if (domain) body.domain = domain;
    const { data } = await axios.post(BASE + "/api/create", body, { timeout: 15000 });
    if (!data?.ok || !data.address) throw new Error(data?.error || "Gagal membuat alamat");
    return data.address;
}

async function apiInbox(address) {
    const { data } = await axios.get(BASE + "/api/inbox", { params: { address }, timeout: 15000 });
    if (!data?.ok) throw new Error(data?.error || "Gagal membaca inbox");
    return data.mails || [];
}

async function apiMail(address, id) {
    const { data } = await axios.get(BASE + "/api/mail", { params: { address, id }, timeout: 15000 });
    if (!data?.ok || !data.mail) throw new Error(data?.error || "Gagal membaca email");
    return data.mail;
}

function stripHtml(html) {
    return String(html || "")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/p>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/[ \t]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

function findOtp(text) {
    const match = String(text || "").match(/\b(\d{4,8})\b/);
    return match ? match[1] : null;
}

async function sendSelect(sock, m, caption, title, rows, fallback) {
    try {
        const interactiveMsg = generateWAMessageFromContent(
            m.chat,
            {
                viewOnceMessage: {
                    message: {
                        messageContextInfo: {
                            deviceListMetadata: {},
                            deviceListMetadataVersion: 2
                        },
                        interactiveMessage: proto.Message.InteractiveMessage.create({
                            header: { hasMediaAttachment: false },
                            body: { text: caption },
                            footer: { text: `Powered by ${global.ownerName || "ReyCodeDGTL"}` },
                            nativeFlowMessage: {
                                buttons: [
                                    {
                                        name: "single_select",
                                        buttonParamsJson: JSON.stringify({
                                            title,
                                            sections: [{ title: "Pilihan", rows }]
                                        })
                                    }
                                ]
                            },
                            contextInfo: { mentionedJid: [m.sender] }
                        })
                    }
                }
            },
            { quoted: m.raw }
        );
        await sock.relayMessage(m.chat, interactiveMsg.message, {
            messageId: interactiveMsg.key.id
        });
    } catch (err) {
        console.error("[TEMPMAIL SELECT ERROR]", err);
        await m.reply(fallback);
    }
}

async function sendDomainSelect(sock, m, name) {
    const rows = [];
    if (!name) {
        rows.push({
            title: "🎲 Auto",
            description: "Nama dan domain acak, langsung jadi",
            id: "tempmail auto"
        });
    }
    for (const domain of DOMAINS) {
        rows.push({
            title: `📧 @${domain}`,
            description: name ? `${name}@${domain}` : `Nama acak @${domain}`,
            id: name ? `tempmail buat ${name}@${domain}` : `tempmail buat @${domain}`
        });
    }
    const caption = name
        ? `📧 *REYCODE TEMPMAIL*\n\nNama custom: *${name}*\nPilih domainnya ya, tap tombol di bawah.`
        : `📧 *REYCODE TEMPMAIL*\n\nPilih domainnya ya, tap tombol di bawah.\nAuto = nama dan domain acak langsung jadi.\n\nMau nama sendiri? Ketik *tempmail <nama>*`;
    const fallback = caption + "\n\n" + rows.map((r) => `• *${r.id}*`).join("\n");
    await sendSelect(sock, m, caption, "📧 Pilih Domain", rows, fallback);
}

async function createAndSend(sock, m, name, domain) {
    if (!checkCooldown(m, 5000, "create")) return m.reply("⏳ Sabar ya, tunggu 5 detik dulu.");
    await m.react("⏳");
    try {
        const address = await apiCreate(name, domain);
        setAddress(m, address);
        const caption =
            `📧 *TEMPMAIL JADI*\n\n` +
            `Alamat kamu:\n*${address}*\n\n` +
            `Pakai alamat ini buat daftar atau terima kode.\n` +
            `Email tersimpan permanen selama domain aktif.\n\n` +
            `Tap tombol di bawah buat cek inbox, atau ketik *cekinbox*.`;
        const rows = [
            { title: "📥 Cek Inbox", description: `Lihat email masuk ${address}`, id: "cekinbox" },
            { title: "🔄 Buat Lagi", description: "Pilih domain dan buat alamat baru", id: "tempmail" }
        ];
        await sendSelect(sock, m, caption, "📧 TempMail", rows, caption);
        await m.react("✅");
    } catch (err) {
        console.error("[TEMPMAIL CREATE ERROR]", err);
        await m.react("❌");
        return m.reply(`⚠️ Gagal membuat alamat: ${err.response?.data?.error || err.message || String(err)}`);
    }
}

async function checkInbox(sock, m, addressArg) {
    let address = addressArg || getAddress(m);
    if (!address) {
        return m.reply("📭 Belum ada alamat TempMail.\nBuat dulu pakai *tempmail* ya.");
    }
    address = String(address).trim().toLowerCase();
    const parts = address.split("@");
    if (parts.length !== 2 || !validName(parts[0]) || !DOMAINS.includes(parts[1])) {
        return m.reply("⚠️ Alamat tidak valid. Domain harus salah satu dari:\n" + DOMAINS.map((d) => `• ${d}`).join("\n"));
    }
    if (!checkCooldown(m, 3000, "inbox")) return m.reply("⏳ Sabar ya, tunggu 3 detik dulu.");
    setAddress(m, address);
    await m.react("⏳");
    try {
        const mails = await apiInbox(address);
        if (!mails.length) {
            await m.react("✅");
            const caption =
                `📭 *INBOX KOSONG*\n\n` +
                `Alamat: *${address}*\n` +
                `Belum ada email masuk. Tunggu sebentar lalu cek lagi ya.`;
            const rows = [
                { title: "🔄 Refresh Inbox", description: "Cek lagi email masuk", id: "cekinbox" },
                { title: "📧 Buat Alamat Baru", description: "Pilih domain lagi", id: "tempmail" }
            ];
            return sendSelect(sock, m, caption, "📭 Inbox", rows, caption + "\n\nKetik *cekinbox* buat refresh.");
        }
        const lines = mails.slice(0, 10).map((mail, i) => {
            const subject = String(mail.subject || "(tanpa subjek)").slice(0, 80);
            const from = String(mail.from || "-").slice(0, 60);
            return `${i + 1}. *${subject}*\n   Dari: ${from}`;
        });
        let caption =
            `📥 *INBOX TEMPMAIL*\n\n` +
            `Alamat: *${address}*\n` +
            `Total: ${mails.length} email\n\n` +
            lines.join("\n\n");
        const latest = mails[0];
        try {
            const mail = await apiMail(address, latest.id);
            const bodyText = (mail.text && String(mail.text).trim()) || stripHtml(mail.html);
            const otp = findOtp((mail.subject || "") + " " + bodyText);
            if (otp) caption += `\n\n🔑 *Kode terdeteksi: ${otp}*`;
            if (bodyText) {
                caption += `\n\n📄 *Isi email terbaru:*\n${bodyText.slice(0, 1500)}${bodyText.length > 1500 ? "\n...(dipotong)" : ""}`;
            }
        } catch {}
        const rows = [
            { title: "🔄 Refresh Inbox", description: "Cek lagi email masuk", id: "cekinbox" },
            { title: "📧 Buat Alamat Baru", description: "Pilih domain lagi", id: "tempmail" }
        ];
        await sendSelect(sock, m, caption, "📥 Inbox", rows, caption + "\n\nKetik *cekinbox* buat refresh.");
        await m.react("✅");
    } catch (err) {
        console.error("[TEMPMAIL INBOX ERROR]", err);
        await m.react("❌");
        return m.reply(`⚠️ Gagal membaca inbox: ${err.response?.data?.error || err.message || String(err)}`);
    }
}

module.exports = {
    name: "ReyCode TempMail",
    command: ["tempmail", "tempemail", "email", "cekinbox"],
    category: "Tools",
    description: "Buat email sementara ReyCode: tempmail, pilih domain, cekinbox",

    async run(sock, m, { command, text }) {
        const cmd = String(command || "").toLowerCase();
        const arg = String(text || "").trim().toLowerCase();
        if (cmd === "cekinbox") {
            return checkInbox(sock, m, arg || null);
        }
        if (!arg) return sendDomainSelect(sock, m, null);
        if (arg === "auto") {
            const domain = DOMAINS[Math.floor(Math.random() * DOMAINS.length)];
            return createAndSend(sock, m, null, domain);
        }
        if (arg.startsWith("buat ")) {
            const target = arg.slice(5).trim();
            if (target.startsWith("@")) {
                const domain = target.slice(1);
                if (!DOMAINS.includes(domain)) return m.reply("⚠️ Domain tidak valid.");
                return createAndSend(sock, m, null, domain);
            }
            const parts = target.split("@");
            if (parts.length !== 2 || !validName(parts[0]) || !DOMAINS.includes(parts[1])) {
                return m.reply("⚠️ Format salah. Contoh: *tempmail nama@reycode.loc.cc*");
            }
            return createAndSend(sock, m, parts[0], parts[1]);
        }
        if (arg.includes("@")) {
            const parts = arg.split("@");
            if (parts.length !== 2 || !validName(parts[0]) || !DOMAINS.includes(parts[1])) {
                return m.reply(
                    "⚠️ Alamat tidak valid. Nama hanya huruf kecil, angka, titik, strip, underscore.\n" +
                    "Domain harus salah satu dari:\n" + DOMAINS.map((d) => `• ${d}`).join("\n") +
                    "\n\nContoh: *tempmail nama@reycode.loc.cc*"
                );
            }
            return createAndSend(sock, m, parts[0], parts[1]);
        }
        if (!validName(arg)) {
            return m.reply(
                "⚠️ Nama tidak valid. Pakai huruf kecil, angka, titik, strip, atau underscore, maksimal 64 karakter.\n" +
                "Contoh: *tempmail namakamu*"
            );
        }
        return sendDomainSelect(sock, m, arg);
    }
};
