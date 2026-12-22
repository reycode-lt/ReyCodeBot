const fs = require("fs")
const path = require("path")
const editam = require("../../lib/editam")
const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys")

const DB_FILE = path.join(__dirname, "..", "..", "database", "editam.json")
const commands = ["editam", "editam_select"]
const activeRenders = new Set()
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

function sessionKey(m) {
    return senderKey(m) + "|" + String(m.chat || "")
}

function getSession(m) {
    const db = readDb()
    const key = sessionKey(m)
    const legacyKey = senderKey(m)
    const session = db[key] || (!m.isGroup ? db[legacyKey] : null)
    if (!session) return null
    if (Date.now() - session.createdAt > 2 * 90 * 60 * 1000) {
        delete db[key]
        if (!m.isGroup) delete db[legacyKey]
        writeDb(db)
        return null
    }
    if (!db[key] && !m.isGroup) {
        db[key] = session
        delete db[legacyKey]
        writeDb(db)
    }
    return session
}

function saveSession(m, session) {
    const db = readDb()
    db[sessionKey(m)] = session
    if (!m.isGroup) delete db[senderKey(m)]
    writeDb(db)
}

function clearSession(m) {
    const db = readDb()
    delete db[sessionKey(m)]
    if (!m.isGroup) delete db[senderKey(m)]
    writeDb(db)
}

function helpText() {
    return "🎬 *EDIT AM*\nBisa di chat pribadi & grup ya 🤍\n\n" +
        "1. Kirim: *editam linkpreset*\n" +
        "Contoh: editam https://alightcreative.com/am/share/xxxxx\n" +
        "Atau link Google Drive XML/ZIP preset (maksimal 5MB)\n" +
        "2. Bot kasih tau butuh berapa foto\n" +
        "3. Kirim foto, lalu *reply foto itu* dengan *set1*. Foto berikutnya reply dengan *set2*, dst sesuai jumlah foto\n" +
        "4. Foto lengkap, bot render otomatis dan kirim videonya\n\n" +
        "Perintah lain:\n" +
        "• *editam status* — cek sesi/render\n" +
        "• *editam render* — render manual kalau foto sudah lengkap\n" +
        "• *editam hd* — render HD setelah preview jadi\n" +
        "• *editam batal* — batalin sesi"
}

function ratioLabel(width, height) {
    let a = Number(width) || 0
    let b = Number(height) || 0
    if (!a || !b) return "-"
    let x = a
    let y = b
    while (y) { const t = x % y; x = y; y = t }
    return (a / x) + ":" + (b / x)
}

async function sendVariantSelect(sock, m, session, prefix) {
    const rows = session.variants.map((v, i) => ({
        title: ratioLabel(v.width, v.height) + " • " + v.width + "x" + v.height,
        description: (v.title || "Preset AM").slice(0, 60) + " • " + v.slots.length + " foto",
        id: prefix + "editam_select " + (i + 1)
    }))
    const body = "🎬 *" + (session.title || "Preset AM") + "*\nPreset ini punya *" + rows.length + " varian*. Pilih ratio-nya dulu ya:"
    try {
        const msg = generateWAMessageFromContent(m.chat, {
            viewOnceMessage: { message: {
                messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                interactiveMessage: proto.Message.InteractiveMessage.create({
                    body: proto.Message.InteractiveMessage.Body.create({ text: body }),
                    footer: proto.Message.InteractiveMessage.Footer.create({ text: (global.botName || "ReyCodeBot") + " • Edit AM" }),
                    nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                        buttons: [{ name: "single_select", buttonParamsJson: JSON.stringify({ title: "Pilih Varian", sections: [{ title: "Varian Preset", rows }] }) }]
                    })
                })
            } }
        }, { quoted: m.raw })
        await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id })
    } catch {
        await m.reply(body + "\n\n" + rows.map((r, i) => (i + 1) + ". " + r.title + " — ketik: *" + prefix + "editam_select " + (i + 1) + "*").join("\n"))
    }
}

function progressBar(pct) {
    const filled = Math.max(0, Math.min(10, Math.round(pct / 10)))
    return "▓".repeat(filled) + "░".repeat(10 - filled)
}

function progressText(label, data, elapsedMs) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(data && data.progress) || 0)))
    let statusLine = "⚙️ Sedang render…"
    if (data && (data.status === "queued" || data.status === "queue" || data.status === "waiting")) {
        statusLine = "⏳ Nunggu antrean" + (data.queuePosition ? " ke-" + data.queuePosition : "") + "…"
    } else if (data && data.queuePosition) {
        statusLine = "⏳ Antrean ke-" + data.queuePosition + "…"
    } else if (data && data.status && data.status !== "rendering" && data.status !== "processing" && data.status !== "done") {
        statusLine = "⚙️ Status: " + data.status
    }
    const detik = Math.floor((elapsedMs || 0) / 1000)
    const waktu = detik >= 60 ? Math.floor(detik / 60) + "m " + (detik % 60) + "d" : detik + "d"
    return "🎬 Render " + label + "…\n" + progressBar(pct) + " " + pct + "%\n" + statusLine + "\n⏱️ " + waktu
}

function createProgressReporter(sock, m, label, opts) {
    const o = opts || {}
    const nowFn = o.nowFn || Date.now
    const minIntervalMs = o.minIntervalMs != null ? o.minIntervalMs : 20000
    const heartbeatMs = o.heartbeatMs != null ? o.heartbeatMs : 30000
    const startedAt = nowFn()
    let key = null
    let editBroken = false
    let lastEditAt = 0
    let lastPct = -1
    let lastStatus = ""
    let milestoneSent = 0
    async function start() {
        const sent = await sock.sendMessage(m.chat, { text: progressText(label, { progress: 0, status: "queued" }, 0) }, { quoted: m.raw })
        key = sent && sent.key ? sent.key : null
        if (!key) editBroken = true
        lastEditAt = nowFn()
        lastPct = 0
        lastStatus = "queued"
    }
    async function show(text) {
        if (key && !editBroken) {
            try {
                await sock.sendMessage(m.chat, { text, edit: key })
                return true
            } catch {
                editBroken = true
            }
        }
        return false
    }
    async function update(data) {
        const pct = Math.max(0, Math.min(100, Math.round(Number(data && data.progress) || 0)))
        const status = String((data && data.status) || "")
        const now = nowFn()
        const sinceEdit = now - lastEditAt
        if (editBroken || !key) {
            const milestone = [25, 50, 75, 100].filter((x) => pct >= x && x > milestoneSent).pop()
            if (milestone) {
                milestoneSent = milestone
                await sock.sendMessage(m.chat, { text: progressText(label, data, now - startedAt) }, { quoted: m.raw }).catch(() => {})
            }
            return
        }
        const pctJump = pct - lastPct >= 5
        const statusChanged = status && status !== lastStatus
        const due = (pctJump && sinceEdit >= minIntervalMs) || sinceEdit >= heartbeatMs || (statusChanged && sinceEdit >= 10000)
        if (!due) return
        const ok = await show(progressText(label, data, now - startedAt))
        if (ok) {
            lastEditAt = now
            lastPct = pct
            lastStatus = status
        } else {
            milestoneSent = [25, 50, 75, 100].filter((x) => pct >= x).pop() || 0
            if (milestoneSent) {
                await sock.sendMessage(m.chat, { text: progressText(label, data, now - startedAt) }, { quoted: m.raw }).catch(() => {})
            }
        }
    }
    async function finish(text) {
        const ok = await show(text)
        if (!ok) await sock.sendMessage(m.chat, { text }, { quoted: m.raw }).catch(() => {})
    }
    return { start, update, finish }
}

function readVideo(m, session, mode) {
    const file = editam.outputFile(session.id, senderKey(m), mode)
    if (!file) throw new Error("File hasil render belum tersedia")
    return fs.readFileSync(file)
}

async function renderAndSend(sock, m, session, mode) {
    const key = senderKey(m)
    if (activeRenders.has(key)) {
        return m.reply("⏳ Render kamu masih jalan, tunggu sampai selesai ya. Cek pakai *editam status*.")
    }
    activeRenders.add(key)
    try {
        return await renderAndSendInner(sock, m, session, mode)
    } finally {
        activeRenders.delete(key)
    }
}

async function renderAndSendInner(sock, m, session, mode) {
    const label = mode === "hd" ? "HD" : "preview"
    const started = editam.startRender(session.id, senderKey(m), mode)
    if (!started.ok) throw new Error(started.message)
    const reporter = createProgressReporter(sock, m, label)
    await reporter.start()
    const deadline = Date.now() + 90 * 60 * 1000
    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5000))
        let data
        try {
            const meta = editam.getSession(session.id, senderKey(m))
            if (!meta) throw new Error("Sesi tidak ditemukan")
            data = { ...meta, slots: meta.slots.length, filled: meta.slots.filter((x) => x.photo).length }
        } catch {
            continue
        }
        if (data.status === "done") {
            await reporter.finish("🎬 Render " + label + "…\n" + progressBar(100) + " 100%\n✅ Render selesai, videonya dikirim ya…")
            const video = readVideo(m, session, mode)
            const caption = "✅ Edit AM " + label + " jadi!\n" + (session.title || "Preset AM") +
                "\n\nDikirim sebagai dokumen biar nggak ke-compress WhatsApp, kualitas aslinya tetap jernih 🤍" +
                (mode === "preview" ? "\nPreview cepat 540p biar render nggak lama. Mau kualitas penuh? Kirim *editam hd*" : "")
            await sock.sendMessage(m.chat, { document: video, mimetype: "video/mp4", fileName: "editam-" + mode + ".mp4", caption }, { quoted: m.raw })
            return
        }
        if (data.status === "error" || data.status === "failed") {
            return reporter.finish("❌ Render " + label + " gagal: " + (data.error || "coba lagi ya") + "\nKirim *editam render* buat coba lagi.")
        }
        await reporter.update(data)
    }
    return reporter.finish("⏳ Render " + label + " masih jalan, cek pakai *editam status* ya.")
}

module.exports = {
    _progressText: progressText,
    _createProgressReporter: createProgressReporter,
    _sessionKey: sessionKey,
    _getSession: getSession,
    _saveSession: saveSession,
    _clearSession: clearSession,
    name: "editam",
    command: commands,
    category: "tools",
    async run(sock, m, { text, command, prefix }) {
        const cmd = String(command || "").toLowerCase()
        const arg = String(text || "").trim()
        try {
            if (cmd === "editam_select") {
                const session = getSession(m)
                if (!session) return m.reply("Belum ada sesi Edit AM. Kirim dulu: *editam linkpreset*")
                const index = Number(arg) - 1
                const r = editam.selectVariant(session.id, senderKey(m), index)
                if (!r.ok) return m.reply("❌ " + r.message)
                const v = r.meta.variants[index]
                saveSession(m, { ...session, title: r.meta.title, count: r.meta.slots.length, filled: [], variants: r.meta.variants, selectedVariant: index })
                return m.reply("✅ Varian *" + ratioLabel(v.width, v.height) + "* (" + v.width + "x" + v.height + ") dipilih.\n\nPreset ini butuh *" + r.meta.slots.length + " foto*.\nKirim foto, lalu *reply foto itu* dengan *set1*" + (r.meta.slots.length > 1 ? ". Foto berikutnya reply dengan *set2*" + (r.meta.slots.length > 2 ? " sampai *set" + r.meta.slots.length + "*" : "") : "") + " ya.")
            }
            if (cmd.startsWith("set")) {
                if (activeRenders.has(senderKey(m))) return m.reply("⏳ Render kamu masih jalan, tunggu sampai selesai ya. Cek pakai *editam status*.")
                const slot = Number(cmd.slice(3))
                const session = getSession(m)
                if (!session) return m.reply("Belum ada sesi Edit AM. Kirim dulu: *editam linkpreset*")
                if (session.variants && session.variants.length > 1 && (session.selectedVariant === null || session.selectedVariant === undefined)) return m.reply("Pilih varian preset dulu ya, tap tombol Pilih Varian di atas.")
                if (slot < 1 || slot > session.count) return m.reply("Preset ini butuh " + session.count + " foto, jadi set1 sampai set" + session.count + " ya.")
                const target = m.isImage ? m : m.quoted
                if (!target || !target.isImage) return m.reply("Kirim foto dulu, lalu *reply foto itu* dengan *" + cmd + "* ya.")
                if (m.isGroup && !m.isImage && target.senderNumber && target.senderNumber !== senderKey(m)) {
                    return m.reply("Di grup, *" + cmd + "* harus reply foto kamu sendiri ya, biar nggak ketuker sama foto orang lain 🙏")
                }
                await m.react("⏳")
                const buffer = await target.download()
                if (!buffer || !buffer.length) {
                    await m.react("❌")
                    return m.reply("❌ Gagal download foto dari WhatsApp, coba kirim ulang ya.")
                }
                const mime = String(target.msg?.mimetype || "image/jpeg").toLowerCase()
                const ext = mime.includes("png") ? ".png" : mime.includes("webp") ? ".webp" : ".jpg"
                const r = editam.savePhoto(session.id, senderKey(m), slot - 1, { originalname: "foto" + ext, buffer })
                if (!r.ok) throw new Error(r.message)
                if (!session.filled.includes(slot)) session.filled.push(slot)
                session.filled.sort((a, b) => a - b)
                saveSession(m, session)
                await m.react("✅")
                const filled = r.meta.slots.filter((x) => x.photo).length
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
                const meta = editam.getSession(session.id, senderKey(m))
                if (!meta) return m.reply("Sesi Edit AM tidak ditemukan, kirim lagi: *editam linkpreset*")
                const d = { ...meta, slots: meta.slots.length, filled: meta.slots.filter((x) => x.photo).length }
                if (d.status === "done") {
                    const mode = d.mode === "hd" ? "hd" : "preview"
                    const video = readVideo(m, session, mode)
                    const caption = "✅ Edit AM " + mode + " jadi!\n" + (d.title || session.title || "Preset AM")
                    await sock.sendMessage(m.chat, { document: video, mimetype: "video/mp4", fileName: "editam-" + mode + ".mp4", caption }, { quoted: m.raw })
                    return
                }
                return m.reply("🎬 *" + (d.title || session.title || "Preset AM") + "*\nFoto: " + d.filled + "/" + d.slots + "\nStatus: " + d.status + (d.queuePosition ? " (antrean " + d.queuePosition + ")" : "") + (d.progress ? "\nProgress: " + d.progress + "%" : "") + (d.error ? "\nError: " + d.error : ""))
            }
            if (sub === "render" || sub === "jadi" || sub === "hd") {
                const session = getSession(m)
                if (!session) return m.reply("Belum ada sesi Edit AM. Kirim: *editam linkpreset*")
                if (session.filled.length < session.count) return m.reply("Foto belum lengkap (" + session.filled.length + "/" + session.count + "), kirim sisanya dulu ya.")
                return renderAndSend(sock, m, session, sub === "hd" ? "hd" : "preview")
            }
            if (activeRenders.has(senderKey(m))) return m.reply("⏳ Render kamu masih jalan, tunggu sampai selesai ya. Cek pakai *editam status*.")
            const url = arg.match(/https?:\/\/\S+/)?.[0] || arg
            await m.react("⏳")
            const r = await editam.loadPreset(senderKey(m), url)
            if (!r.ok) throw new Error(r.message)
            const d = { ...r.meta, slots: r.meta.slots.length }
            saveSession(m, { id: d.id, title: d.title, count: d.slots, filled: [], variants: r.meta.variants, selectedVariant: r.meta.selectedVariant, createdAt: Date.now() })
            await m.react("✅")
            if (r.meta.variants.length > 1) {
                const pfx = prefix === "multi" || prefix === "none" ? "." : (prefix || ".")
                return sendVariantSelect(sock, m, r.meta, pfx)
            }
            const detik = d.totalTime ? Math.round(d.totalTime / 1000) + " detik, " : ""
            return m.reply("🎬 *" + (d.title || "Preset AM") + "*\n" + detik + d.width + "x" + d.height + "\n\nPreset ini butuh *" + d.slots + " foto*.\nKirim foto, lalu *reply foto itu* dengan *set1*" + (d.slots > 1 ? ". Foto berikutnya reply dengan *set2*" + (d.slots > 2 ? " sampai *set" + d.slots + "*" : "") : "") + " ya.")
        } catch (err) {
            await m.react("❌").catch(() => {})
            return m.reply("❌ " + err.message || String(err))
        }
    }
}




