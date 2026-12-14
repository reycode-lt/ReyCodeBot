const fs = require("fs")
const path = require("path")
const axios = require("axios")
const warung = require("../../lib/warung")

const DB_FILE = path.join(__dirname, "..", "..", "database", "editam.json")
const commands = ["editam"]
for (let i = 1; i <= 30; i++) commands.push("set" + i)

function readDb() {
    try {
        return JSON.parse(fs.readFileSync(DB_FILE, "utf8"))
    } catch {
        return {}
    }
}

function writeDb(db) {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true })
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8")
}

function senderKey(m) {
    return String(m.sender || "").split("@")[0].replace(/[^0-9]/g, "")
}

function getSession(m) {
    const db = readDb()
    const session = db[senderKey(m)]
    if (!session) return null
    if (Date.now() - session.createdAt > 2 * 60 * 60 * 1000) {
        delete db[senderKey(m)]
        writeDb(db)
        return null
    }
    return session
}

function saveSession(m, session) {
    const db = readDb()
    db[senderKey(m)] = session
    writeDb(db)
}

function clearSession(m) {
    const db = readDb()
    delete db[senderKey(m)]
    writeDb(db)
}

function helpText() {
    return "🎬 *EDIT AM*\n\n" +
        "1. Kirim: *editam linkpreset*\n" +
        "Contoh: editam https://alightcreative.com/am/share/xxxxx\n" +
        "2. Bot kasih tau butuh berapa foto\n" +
        "3. Kirim foto, lalu *reply foto itu* dengan *set1*. Foto berikutnya reply dengan *set2*, dst sesuai jumlah foto\n" +
        "4. Foto lengkap, bot render otomatis dan kirim videonya\n\n" +
        "Perintah lain:\n" +
        "• *editam status* — cek sesi/render\n" +
        "• *editam render* — render manual kalau foto sudah lengkap\n" +
        "• *editam hd* — render HD setelah preview jadi\n" +
        "• *editam batal* — batalin sesi"
}

async function fetchVideo(m, session, mode) {
    const base = global.warungPanelUrl || "https://warungpanel.monikalabs.web.id"
    const res = await axios.get(base + "/api/bot/editam/" + session.id + "/video/" + mode, {
        params: { wa: warung.waNumber(m) },
        headers: { "x-bot-secret": global.warungBotSecret || "" },
        responseType: "arraybuffer",
        timeout: 120000
    })
    return Buffer.from(res.data)
}

async function renderAndSend(sock, m, session, mode) {
    const label = mode === "hd" ? "HD" : "preview"
    await warung.post("/api/bot/editam/" + session.id + "/render", { wa: warung.waNumber(m), mode })
    await m.reply("⏳ Render " + label + " dimulai, tunggu ya. Nanti videonya mama kirim ke sini.")
    const deadline = Date.now() + 12 * 60 * 1000
    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5000))
        let data
        try {
            const r = await warung.get("/api/bot/editam/" + session.id, { wa: warung.waNumber(m) })
            data = r.data
        } catch {
            continue
        }
        if (data.status === "done") {
            const video = await fetchVideo(m, session, mode)
            const caption = "✅ Edit AM " + label + " jadi!\n" + (session.title || "Preset AM") +
                (mode === "preview" ? "\n\nMau kualitas HD? Kirim *editam hd*" : "")
            if (video.length > 60 * 1024 * 1024) {
                await sock.sendMessage(m.chat, { document: video, mimetype: "video/mp4", fileName: "editam-" + mode + ".mp4", caption }, { quoted: m.raw })
            } else {
                await sock.sendMessage(m.chat, { video, mimetype: "video/mp4", caption }, { quoted: m.raw })
            }
            return
        }
        if (data.status === "error" || data.status === "failed") {
            return m.reply("❌ Render gagal: " + (data.error || "coba lagi ya") + "\nKirim *editam render* buat coba lagi.")
        }
    }
    return m.reply("⏳ Render masih jalan, cek pakai *editam status* ya.")
}

module.exports = {
    name: "editam",
    command: commands,
    category: "tools",
    premiumOnly: true,
    async run(sock, m, { text, command }) {
        if (m.isGroup) {
            return m.reply("Edit AM di chat pribadi bot ya 🙏")
        }
        const cmd = String(command || "").toLowerCase()
        const arg = String(text || "").trim()
        try {
            if (cmd.startsWith("set")) {
                const slot = Number(cmd.slice(3))
                const session = getSession(m)
                if (!session) return m.reply("Belum ada sesi Edit AM. Kirim dulu: *editam linkpreset*")
                if (slot < 1 || slot > session.count) return m.reply("Preset ini butuh " + session.count + " foto, jadi set1 sampai set" + session.count + " ya.")
                const target = m.isImage ? m : m.quoted
                if (!target || !target.isImage) return m.reply("Kirim foto dulu, lalu *reply foto itu* dengan *" + cmd + "* ya.")
                await m.react("⏳")
                const buffer = await target.download()
                if (!buffer || !buffer.length) {
                    await m.react("❌")
                    return m.reply("❌ Gagal download foto dari WhatsApp, coba kirim ulang ya.")
                }
                const mime = String(target.msg?.mimetype || "image/jpeg").toLowerCase()
                const r = await warung.post("/api/bot/editam/" + session.id + "/photo/" + (slot - 1), {
                    wa: warung.waNumber(m),
                    imageBase64: buffer.toString("base64"),
                    mime
                })
                if (!session.filled.includes(slot)) session.filled.push(slot)
                session.filled.sort((a, b) => a - b)
                saveSession(m, session)
                await m.react("✅")
                const filled = r.data.filled
                if (filled >= session.count) {
                    await m.reply("✅ Foto lengkap " + filled + "/" + session.count + "!")
                    return renderAndSend(sock, m, session, "preview")
                }
                const missing = []
                for (let i = 1; i <= session.count; i++) if (!session.filled.includes(i)) missing.push("set" + i)
                return m.reply("✅ Foto " + slot + " masuk (" + filled + "/" + session.count + "). Lanjut kirim foto, lalu reply foto itu dengan *" + missing[0] + "* ya.")
            }
            const sub = arg.split(/\s+/)[0].toLowerCase()
            if (!arg) return m.reply(helpText())
            if (sub === "batal" || sub === "cancel") {
                clearSession(m)
                return m.reply("Sesi Edit AM dibatalin ya.")
            }
            if (sub === "status") {
                const session = getSession(m)
                if (!session) return m.reply("Belum ada sesi Edit AM. Kirim: *editam linkpreset*")
                const r = await warung.get("/api/bot/editam/" + session.id, { wa: warung.waNumber(m) })
                const d = r.data
                return m.reply("🎬 *" + (d.title || session.title || "Preset AM") + "*\nFoto: " + d.filled + "/" + d.slots + "\nStatus: " + d.status + (d.queuePosition ? " (antrean " + d.queuePosition + ")" : "") + (d.progress ? "\nProgress: " + d.progress + "%" : "") + (d.error ? "\nError: " + d.error : ""))
            }
            if (sub === "render" || sub === "jadi" || sub === "hd") {
                const session = getSession(m)
                if (!session) return m.reply("Belum ada sesi Edit AM. Kirim: *editam linkpreset*")
                if (session.filled.length < session.count) return m.reply("Foto belum lengkap (" + session.filled.length + "/" + session.count + "), kirim sisanya dulu ya.")
                return renderAndSend(sock, m, session, sub === "hd" ? "hd" : "preview")
            }
            const url = arg.match(/https?:\/\/\S+/)?.[0] || arg
            await m.react("⏳")
            const r = await warung.post("/api/bot/editam/load", { wa: warung.waNumber(m), url })
            const d = r.data
            saveSession(m, { id: d.id, title: d.title, count: d.slots, filled: [], createdAt: Date.now() })
            await m.react("✅")
            const detik = d.totalTime ? Math.round(d.totalTime / 1000) + " detik, " : ""
            return m.reply("🎬 *" + (d.title || "Preset AM") + "*\n" + detik + d.width + "x" + d.height + "\n\nPreset ini butuh *" + d.slots + " foto*.\nKirim foto, lalu *reply foto itu* dengan *set1*" + (d.slots > 1 ? ". Foto berikutnya reply dengan *set2*" + (d.slots > 2 ? " sampai *set" + d.slots + "*" : "") : "") + " ya.")
        } catch (err) {
            await m.react("❌").catch(() => {})
            return m.reply("❌ " + warung.errMessage(err))
        }
    }
}
