const fs = require("fs")
const path = require("path")
const crypto = require("crypto")
const { spawn } = require("child_process")
const zlib = require("zlib")

const DB_DIR = path.join(__dirname, "..", "database", "editam")
const XML_API = "https://am.zervida.my.id/api/project-xml?url="
const MAX_XML_BYTES = 5 * 1024 * 1024

function ensureDir(dir) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

function sessionDir(id) {
    return path.join(DB_DIR, String(id).replace(/[^a-zA-Z0-9-]/g, ""))
}

function readMeta(id) {
    const file = path.join(sessionDir(id), "meta.json")
    if (!fs.existsSync(file)) return null
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"))
    } catch {
        return null
    }
}

function writeMeta(id, meta) {
    ensureDir(sessionDir(id))
    fs.writeFileSync(path.join(sessionDir(id), "meta.json"), JSON.stringify(meta, null, 2), "utf8")
}

function parseSlots(xml) {
    const mediaTypes = new Map()
    const mediaRe = /<media[^>]*uri="([^"]+)"[^>]*type="([^"]+)"/g
    let mm
    while ((mm = mediaRe.exec(xml)) !== null) mediaTypes.set(mm[1].replace(/&amp;/g, "&"), mm[2])
    const groups = new Map()
    const re = /<shape[^>]*startTime="(\d+)" endTime="(\d+)"[^>]*fillType="media"[^>]*fillImage="([^"]+)"/g
    let m
    while ((m = re.exec(xml)) !== null) {
        const fill = m[3].replace(/&amp;/g, "&")
        if (!groups.has(fill)) groups.set(fill, { fill, layers: 0, firstStart: Number(m[1]) })
        groups.get(fill).layers += 1
    }
    const all = [...groups.values()].sort((a, b) => a.firstStart - b.firstStart)
    const samples = all.filter((g) => g.fill.startsWith("sample:"))
    const picked = samples.length ? samples : all.filter((g) => {
        const type = mediaTypes.get(g.fill) || ""
        return !type.startsWith("video/") && !type.startsWith("audio/") && !/\.(mp4|mov|webm|mkv|mp3|wav|m4a)(\?|$)/i.test(g.fill)
    })
    return picked.map((g, i) => ({
        index: i,
        fill: g.fill,
        layers: g.layers
    }))
}

function driveFileId(url) {
    let parsed
    try {
        parsed = new URL(url)
    } catch {
        return null
    }
    if (!["drive.google.com", "docs.google.com", "drive.usercontent.google.com"].includes(parsed.hostname)) return null
    const fromPath = parsed.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/)
    const id = fromPath ? fromPath[1] : parsed.searchParams.get("id")
    return id && /^[A-Za-z0-9_-]{10,}$/.test(id) ? id : null
}

async function downloadDrive(id) {
    let res
    try {
        res = await fetch("https://drive.google.com/uc?export=download&confirm=t&id=" + encodeURIComponent(id), { signal: AbortSignal.timeout(30000) })
    } catch {
        return { ok: false, message: "File Google Drive tidak bisa diunduh, cek link-nya" }
    }
    if (!res.ok || !res.body) return { ok: false, message: "File Google Drive tidak bisa diunduh, pastikan link-nya publik" }
    if (String(res.headers.get("content-type") || "").includes("text/html")) {
        return { ok: false, message: "File Google Drive belum publik, ubah aksesnya jadi siapa saja yang punya link" }
    }
    const declared = Number(res.headers.get("content-length") || 0)
    if (declared > MAX_XML_BYTES) return { ok: false, message: "File XML/ZIP maksimal 5MB" }
    const chunks = []
    let total = 0
    const reader = res.body.getReader()
    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.length
        if (total > MAX_XML_BYTES) {
            await reader.cancel().catch(() => {})
            return { ok: false, message: "File XML/ZIP maksimal 5MB" }
        }
        chunks.push(Buffer.from(value))
    }
    if (!total) return { ok: false, message: "File Google Drive kosong" }
    return { ok: true, buffer: Buffer.concat(chunks) }
}

function zipXmlEntries(buffer) {
    let eocd = -1
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65558); i--) {
        if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
    }
    if (eocd < 0) return []
    const count = buffer.readUInt16LE(eocd + 10)
    let offset = buffer.readUInt32LE(eocd + 16)
    const entries = []
    for (let i = 0; i < count && offset + 46 <= buffer.length; i++) {
        if (buffer.readUInt32LE(offset) !== 0x02014b50) break
        const method = buffer.readUInt16LE(offset + 10)
        const compressedSize = buffer.readUInt32LE(offset + 20)
        const size = buffer.readUInt32LE(offset + 24)
        const nameLength = buffer.readUInt16LE(offset + 28)
        const extraLength = buffer.readUInt16LE(offset + 30)
        const commentLength = buffer.readUInt16LE(offset + 32)
        const localOffset = buffer.readUInt32LE(offset + 42)
        const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8")
        if (/\.xml$/i.test(name) && size > 0 && size <= MAX_XML_BYTES && localOffset + 30 <= buffer.length && buffer.readUInt32LE(localOffset) === 0x04034b50) {
            const localNameLength = buffer.readUInt16LE(localOffset + 26)
            const localExtraLength = buffer.readUInt16LE(localOffset + 28)
            const start = localOffset + 30 + localNameLength + localExtraLength
            const compressed = buffer.subarray(start, start + compressedSize)
            if (compressed.length === compressedSize) {
                try {
                    const data = method === 0 ? Buffer.from(compressed) : method === 8 ? zlib.inflateRawSync(compressed, { maxOutputLength: MAX_XML_BYTES }) : null
                    if (data && data.length === size) entries.push({ name, xml: data.toString("utf8") })
                } catch {}
            }
        }
        offset += 46 + nameLength + extraLength + commentLength
    }
    return entries
}

function extractXml(buffer) {
    if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
        const entries = zipXmlEntries(buffer).filter((e) => /<scene[\s>]/.test(e.xml))
        if (!entries.length) return { ok: false, message: "Di dalam ZIP tidak ada file XML preset Alight Motion" }
        return { ok: true, xml: entries[0].xml, projects: entries.length, entries }
    }
    const xml = buffer.toString("utf8").replace(/^\uFEFF/, "")
    if (!/<scene[\s>]/.test(xml)) return { ok: false, message: "File itu bukan XML preset Alight Motion" }
    return { ok: true, xml, projects: 1, entries: [{ name: "project.xml", xml }] }
}

function parseScene(xml) {
    const m = xml.match(/<scene[^>]*title="([^"]*)"[^>]*width="(\d+)"[^>]*height="(\d+)"[^>]*totalTime="(\d+)"[^>]*fps="(\d+)"/)
    if (!m) return { title: "Preset AM", width: 1080, height: 1920, totalTime: 0, fps: 30 }
    return { title: m[1], width: Number(m[2]), height: Number(m[3]), totalTime: Number(m[4]), fps: Number(m[5]) }
}

async function loadPreset(username, url) {
    const clean = String(url || "").trim()
    let variants = []
    let source = "alight"
    const fileId = driveFileId(clean)
    if (/^https:\/\/alightcreative\.com\/am\/share\//.test(clean)) {
        const res = await fetch(XML_API + encodeURIComponent(clean))
        if (!res.ok) return { ok: false, message: "Preset tidak bisa diunduh, cek link-nya" }
        const data = await res.json()
        if (!data || !data.xml) return { ok: false, message: "Preset tidak ditemukan" }
        const projects = Array.isArray(data.projects) && data.projects.length ? data.projects.slice(0, 12) : [{ name: data.xmlName || "project.xml", title: null }]
        const match = clean.match(/\/u\/([^/]+)\/p\/([^/?#]+)/)
        for (const project of projects) {
            let xml = project.name === data.xmlName ? data.xml : null
            if (!xml && match) {
                try {
                    const direct = "https://am.zervida.my.id/api/link/" + encodeURIComponent(match[2]) + "/media/" + encodeURIComponent(project.name) + "?user=" + encodeURIComponent(match[1])
                    const vr = await fetch(direct, { signal: AbortSignal.timeout(30000) })
                    if (vr.ok) {
                        const text = await vr.text()
                        if (text.length <= MAX_XML_BYTES && /<scene[\s>]/.test(text)) xml = text
                    }
                } catch {}
            }
            if (xml) variants.push({ name: project.name, xml })
        }
        if (!variants.length) variants = [{ name: data.xmlName || "project.xml", xml: data.xml }]
    } else if (fileId) {
        const downloaded = await downloadDrive(fileId)
        if (!downloaded.ok) return downloaded
        const extracted = extractXml(downloaded.buffer)
        if (!extracted.ok) return extracted
        variants = extracted.entries.slice(0, 12).map((e) => ({ name: e.name, xml: e.xml }))
        source = "drive-xml"
    } else {
        return { ok: false, message: "Link preset harus dari alightcreative.com atau Google Drive (XML/ZIP maksimal 5MB)" }
    }
    const parsed = variants.map((v, index) => {
        const scene = parseScene(v.xml)
        const slots = parseSlots(v.xml)
        return { index, name: v.name, xml: v.xml, title: scene.title, width: scene.width, height: scene.height, totalTime: scene.totalTime, fps: scene.fps, slots }
    }).filter((v) => v.slots.length)
    if (!parsed.length) return { ok: false, message: "Preset ini tidak punya slot foto" }
    parsed.forEach((v, i) => { v.index = i })
    const id = crypto.randomUUID()
    ensureDir(sessionDir(id))
    parsed.forEach((v) => fs.writeFileSync(path.join(sessionDir(id), "project-" + v.index + ".xml"), v.xml, "utf8"))
    const selected = parsed.length === 1 ? 0 : null
    const first = parsed[0]
    fs.writeFileSync(path.join(sessionDir(id), "project.xml"), first.xml, "utf8")
    const meta = {
        id,
        username,
        url: clean,
        source,
        projects: parsed.length,
        variants: parsed.map((v) => ({ index: v.index, name: v.name, title: v.title, width: v.width, height: v.height, totalTime: v.totalTime, fps: v.fps, slots: v.slots })),
        selectedVariant: selected,
        title: first.title,
        width: first.width,
        height: first.height,
        totalTime: first.totalTime,
        fps: first.fps,
        slots: first.slots.map((x) => ({ ...x, photo: null })),
        status: selected === null ? "waiting-variant" : "waiting-photo",
        progress: 0,
        createdAt: new Date().toISOString()
    }
    writeMeta(id, meta)
    return { ok: true, meta }
}

function selectVariant(id, username, index) {
    const meta = readMeta(id)
    if (!meta || meta.username !== username) return { ok: false, message: "Sesi tidak ditemukan" }
    const variant = (meta.variants || [])[Number(index)]
    if (!variant) return { ok: false, message: "Varian tidak ditemukan" }
    const xmlFile = path.join(sessionDir(id), "project-" + variant.index + ".xml")
    if (fs.existsSync(xmlFile)) fs.copyFileSync(xmlFile, path.join(sessionDir(id), "project.xml"))
    meta.selectedVariant = variant.index
    meta.title = variant.title
    meta.width = variant.width
    meta.height = variant.height
    meta.totalTime = variant.totalTime
    meta.fps = variant.fps
    meta.slots = variant.slots.map((x) => ({ ...x, photo: null }))
    meta.status = "waiting-photo"
    meta.progress = 0
    meta.error = null
    writeMeta(id, meta)
    return { ok: true, meta }
}

function savePhoto(id, username, slotIndex, file) {
    const meta = readMeta(id)
    if (!meta || meta.username !== username) return { ok: false, message: "Sesi tidak ditemukan" }
    if (meta.selectedVariant === null || meta.selectedVariant === undefined) return { ok: false, message: "Pilih varian preset dulu ya" }
    const slot = meta.slots[Number(slotIndex)]
    if (!slot) return { ok: false, message: "Slot foto tidak ada" }
    const ext = path.extname(file.originalname || "").toLowerCase()
    if (![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) return { ok: false, message: "Foto harus JPG, PNG, atau WebP" }
    const name = "photo-" + slot.index + ext
    fs.writeFileSync(path.join(sessionDir(id), name), file.buffer)
    slot.photo = name
    meta.status = meta.slots.every((s) => s.photo) ? "ready" : "waiting-photo"
    writeMeta(id, meta)
    return { ok: true, meta }
}

const QUEUE_FILE = path.join(DB_DIR, "queue.json")
const MAX_PARALLEL = 1

function readQueue() {
    ensureDir(DB_DIR)
    try {
        const data = JSON.parse(fs.readFileSync(QUEUE_FILE, "utf8"))
        return Array.isArray(data) ? data : []
    } catch {
        return []
    }
}

function writeQueue(queue) {
    ensureDir(DB_DIR)
    fs.writeFileSync(QUEUE_FILE, JSON.stringify(queue, null, 2), "utf8")
}

function spawnWorker(id, mode) {
    const worker = path.join(__dirname, "editam-worker.mjs")
    const child = spawn(process.execPath, [worker, sessionDir(id), mode], {
        detached: true,
        stdio: "ignore",
        cwd: path.join(__dirname, "..")
    })
    child.unref()
}

function processQueue() {
    const queue = readQueue()
    const running = queue.filter((j) => j.status === "rendering").length
    let slots = MAX_PARALLEL - running
    let changed = false
    for (const job of queue) {
        if (slots <= 0) break
        if (job.status !== "queued") continue
        job.status = "rendering"
        slots -= 1
        changed = true
        const meta = readMeta(job.id)
        if (meta) {
            meta.status = "rendering"
            meta.queuePosition = 0
            writeMeta(job.id, meta)
        }
        spawnWorker(job.id, job.mode)
    }
    queue.forEach((job, i) => {
        if (job.status !== "queued") return
        const meta = readMeta(job.id)
        if (meta && meta.queuePosition !== i + 1) {
            meta.queuePosition = i + 1
            writeMeta(job.id, meta)
        }
    })
    if (changed) writeQueue(queue)
}

const STUCK_MS = 3 * 60 * 1000

function checkStuck() {
    const queue = readQueue()
    let changed = false
    for (const job of [...queue]) {
        if (job.status !== "rendering") continue
        const meta = readMeta(job.id)
        const heartbeat = meta && meta.heartbeatAt ? meta.heartbeatAt : Date.parse(job.queuedAt || 0)
        if (Date.now() - heartbeat < STUCK_MS) continue
        if (meta) {
            if (meta.pid) {
                try { process.kill(meta.pid, "SIGKILL") } catch {}
            }
            meta.status = "failed"
            meta.error = "Render stuck dan dihapus otomatis, coba lagi ya"
            meta.queuePosition = 0
            writeMeta(job.id, meta)
        }
        queue.splice(queue.indexOf(job), 1)
        changed = true
    }
    if (changed) {
        writeQueue(queue)
        processQueue()
    }
}

setInterval(checkStuck, 30000)

function finishJob(id) {
    const queue = readQueue().filter((j) => j.id !== id)
    writeQueue(queue)
    processQueue()
}

function startRender(id, username, mode) {
    const meta = readMeta(id)
    if (!meta || meta.username !== username) return { ok: false, message: "Sesi tidak ditemukan" }
    if (meta.selectedVariant === null || meta.selectedVariant === undefined) return { ok: false, message: "Pilih varian preset dulu ya" }
    if (!meta.slots.every((s) => s.photo)) return { ok: false, message: "Foto belum lengkap" }
    if (meta.status === "rendering" || meta.status === "queued") return { ok: false, message: "Masih di antrean/rendering, tunggu ya" }
    meta.mode = ["final", "hd"].includes(mode) ? mode : "preview"
    meta.progress = 0
    meta.error = null
    meta.heartbeatAt = Date.now()
    meta.status = "queued"
    writeMeta(id, meta)
    const queue = readQueue()
    queue.push({ id, mode: meta.mode, status: "queued", queuedAt: new Date().toISOString() })
    writeQueue(queue)
    processQueue()
    return { ok: true, meta: readMeta(id) }
}

function getSession(id, username) {
    const meta = readMeta(id)
    if (!meta || meta.username !== username) return null
    return meta
}

function outputFile(id, username, mode) {
    const meta = getSession(id, username)
    if (!meta) return null
    const name = mode === "final" ? "final.mp4" : mode === "hd" ? "hd.mp4" : "preview.mp4"
    const file = path.join(sessionDir(id), name)
    if (!fs.existsSync(file)) return null
    const hasil = path.join(sessionDir(id), "hasil.mp4")
    try {
        const src = fs.statSync(file)
        const dst = fs.existsSync(hasil) ? fs.statSync(hasil) : null
        if (!dst || dst.size !== src.size || dst.mtimeMs < src.mtimeMs) {
            try { fs.unlinkSync(hasil) } catch {}
            try { fs.linkSync(file, hasil) } catch { fs.copyFileSync(file, hasil) }
        }
        return hasil
    } catch {
        return file
    }
}

function listQueue() {
    return readQueue().map((job, i) => {
        const meta = readMeta(job.id)
        return {
            position: i + 1,
            status: job.status,
            mode: job.mode,
            title: meta ? meta.title : "Preset AM",
            username: meta ? meta.username : "",
            progress: meta ? meta.progress || 0 : 0,
            queuedAt: job.queuedAt
        }
    })
}

module.exports = { loadPreset, selectVariant, savePhoto, startRender, getSession, outputFile, listQueue, _extractXml: extractXml, _parseScene: parseScene, _parseSlots: parseSlots }
