import fs from "fs"
import os from "os"
import path from "path"
import { spawn } from "child_process"

const dir = process.argv[2]
const mode = ["final", "hd"].includes(process.argv[3]) ? process.argv[3] : "preview"
const metaFile = path.join(dir, "meta.json")

function readMeta() {
    return JSON.parse(fs.readFileSync(metaFile, "utf8"))
}

function writeMeta(meta) {
    fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2), "utf8")
}

function nextInQueue() {
    const queueFile = path.join(path.dirname(dir), "queue.json")
    let queue = []
    try {
        queue = JSON.parse(fs.readFileSync(queueFile, "utf8"))
    } catch {}
    if (!Array.isArray(queue)) queue = []
    queue = queue.filter((j) => path.basename(dir) !== j.id)
    const next = queue.find((j) => j.status === "queued")
    if (next) {
        next.status = "rendering"
        const nextDir = path.join(path.dirname(dir), next.id)
        try {
            const nextMeta = JSON.parse(fs.readFileSync(path.join(nextDir, "meta.json"), "utf8"))
            nextMeta.status = "rendering"
            nextMeta.queuePosition = 0
            fs.writeFileSync(path.join(nextDir, "meta.json"), JSON.stringify(nextMeta, null, 2), "utf8")
        } catch {}
        const child = spawn(process.execPath, [new URL(import.meta.url).pathname, nextDir, next.mode], {
            detached: true,
            stdio: "ignore",
            cwd: path.join(path.dirname(dir), "..", "..")
        })
        child.unref()
    }
    queue.forEach((job, i) => {
        if (job.status !== "queued") return
        const jobDir = path.join(path.dirname(dir), job.id)
        try {
            const jobMeta = JSON.parse(fs.readFileSync(path.join(jobDir, "meta.json"), "utf8"))
            jobMeta.queuePosition = i + 1
            fs.writeFileSync(path.join(jobDir, "meta.json"), JSON.stringify(jobMeta, null, 2), "utf8")
        } catch {}
    })
    fs.writeFileSync(queueFile, JSON.stringify(queue, null, 2), "utf8")
}

const logFile = path.join(dir, "render.log")
function log(line) {
    try {
        fs.appendFileSync(logFile, String(line).slice(0, 500) + "\n", "utf8")
    } catch {}
}

const EGL_DEBS = [
    "pool/main/libg/libglvnd/libglvnd0_1.6.0-1_amd64.deb",
    "pool/main/libg/libglvnd/libegl1_1.6.0-1_amd64.deb",
    "pool/main/libg/libglvnd/libgles2_1.6.0-1_amd64.deb",
    "pool/main/libg/libglvnd/libglx0_1.6.0-1_amd64.deb",
    "pool/main/libg/libglvnd/libgl1_1.6.0-1_amd64.deb",
    "pool/main/m/mesa/libegl-mesa0_22.3.6-1+deb12u2_amd64.deb",
    "pool/main/m/mesa/libgbm1_22.3.6-1+deb12u2_amd64.deb",
    "pool/main/m/mesa/libgl1-mesa-dri_22.3.6-1+deb12u2_amd64.deb",
    "pool/main/m/mesa/libglx-mesa0_22.3.6-1+deb12u2_amd64.deb",
    "pool/main/m/mesa/libglapi-mesa_22.3.6-1+deb12u2_amd64.deb",
    "pool/main/libx/libxcb/libxcb-dri2-0_1.15-1_amd64.deb",
    "pool/main/libx/libxcb/libxcb-dri3-0_1.15-1_amd64.deb",
    "pool/main/libx/libxcb/libxcb-present0_1.15-1_amd64.deb",
    "pool/main/libx/libxcb/libxcb-sync1_1.15-1_amd64.deb",
    "pool/main/libx/libxcb/libxcb-xfixes0_1.15-1_amd64.deb",
    "pool/main/libx/libxcb/libxcb-randr0_1.15-1_amd64.deb",
    "pool/main/libx/libxcb/libxcb-shm0_1.15-1_amd64.deb",
    "pool/main/libd/libdrm/libdrm2_2.4.114-1+b1_amd64.deb",
    "pool/main/libd/libdrm/libdrm-common_2.4.114-1_all.deb",
    "pool/main/libd/libdrm/libdrm-amdgpu1_2.4.114-1+b1_amd64.deb",
    "pool/main/libd/libdrm/libdrm-radeon1_2.4.114-1+b1_amd64.deb",
    "pool/main/libd/libdrm/libdrm-intel1_2.4.114-1+b1_amd64.deb",
    "pool/main/libd/libdrm/libdrm-nouveau2_2.4.114-1+b1_amd64.deb",
    "pool/main/libp/libpciaccess/libpciaccess0_0.16-3_amd64.deb",
    "pool/main/w/wayland/libwayland-server0_1.21.0-1_amd64.deb",
    "pool/main/w/wayland/libwayland-client0_1.21.0-1_amd64.deb",
    "pool/main/w/wayland/libwayland-egl1_1.21.0-1_amd64.deb",
    "pool/main/libx/libx11/libx11-6_1.8.4-2+deb12u2_amd64.deb",
    "pool/main/libx/libx11/libx11-xcb1_1.8.4-2+deb12u2_amd64.deb",
    "pool/main/libx/libxcb/libxcb1_1.15-1_amd64.deb",
    "pool/main/libx/libxext/libxext6_1.3.4-1+b1_amd64.deb",
    "pool/main/libx/libxshmfence/libxshmfence1_1.3-1_amd64.deb",
    "pool/main/libx/libxxf86vm/libxxf86vm1_1.1.4-1+b2_amd64.deb",
    "pool/main/libx/libxfixes/libxfixes3_6.0.0-2_amd64.deb",
    "pool/main/libx/libxdamage/libxdamage1_1.1.5-2+b2_amd64.deb",
    "pool/main/libs/libsensors/libsensors5_3.6.0-7.1_amd64.deb",
    "pool/main/l/llvm-toolchain-15/libllvm15_15.0.6-4+b1_amd64.deb",
    "pool/main/libe/libelf/libelf1_0.188-2.1_amd64.deb",
    "pool/main/libz/libzstd/libzstd1_1.5.4+dfsg2-5_amd64.deb",
    "pool/main/e/expat/libexpat1_2.5.0-1+deb12u1_amd64.deb"
]

function extractDeb(buffer, dest) {
    let offset = 8
    while (offset < buffer.length) {
        const header = buffer.subarray(offset, offset + 60).toString("utf8")
        const name = header.slice(0, 16).trim()
        const size = parseInt(header.slice(48, 58).trim(), 10)
        const data = buffer.subarray(offset + 60, offset + 60 + size)
        if (name.startsWith("data.tar")) {
            const tarFile = path.join(dest, name)
            fs.writeFileSync(tarFile, data)
            const { execFileSync } = requireChild()
            execFileSync("tar", ["-xf", tarFile, "-C", dest])
            fs.unlinkSync(tarFile)
        }
        offset += 60 + size + (size % 2)
    }
}

function requireChild() {
    return { execFileSync: (cmd, args) => spawnSync(cmd, args) }
}

import { spawnSync } from "child_process"

async function ensureEgl() {
    const root = path.join(path.dirname(dir), "..", "..", "system", "egl-libs")
    const libDir = path.join(root, "usr", "lib", "x86_64-linux-gnu")
    if (!fs.existsSync(path.join(libDir, "libEGL_mesa.so.0"))) {
        fs.mkdirSync(root, { recursive: true })
        for (const deb of EGL_DEBS) {
            const res = await fetch("http://deb.debian.org/debian/" + deb)
            if (!res.ok) {
                log("egl deb gagal " + deb + " " + res.status)
                continue
            }
            extractDeb(Buffer.from(await res.arrayBuffer()), root)
            log("egl deb ok " + path.basename(deb))
        }
    }
    process.env.LD_LIBRARY_PATH = libDir + (process.env.LD_LIBRARY_PATH ? ":" + process.env.LD_LIBRARY_PATH : "")
    process.env.__EGL_VENDOR_LIBRARY_DIRS = path.join(root, "usr", "share", "glvnd", "egl_vendor.d")
    process.env.LIBGL_DRIVERS_PATH = path.join(libDir, "dri")
    process.env.GBM_BACKENDS_PATH = path.join(libDir, "gbm")
    process.env.LIBGL_ALWAYS_SOFTWARE = "1"
    process.env.EGL_PLATFORM = "surfaceless"
    process.env.MESA_LOADER_DRIVER_OVERRIDE = "llvmpipe"
    process.env.GALLIUM_DRIVER = "llvmpipe"
    process.env.LP_NUM_THREADS = String(Math.min(8, Math.max(2, os.cpus().length)))
    log("egl libs " + libDir + " lp_threads " + process.env.LP_NUM_THREADS)
}

function faststartMp4(file) {
    const tmp = file + ".fast.mp4"
    try {
        const ff = spawnSync("ffmpeg", ["-y", "-v", "error", "-i", file, "-c", "copy", "-movflags", "+faststart", tmp], { timeout: 120000 })
        if (ff.status === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
            fs.renameSync(tmp, file)
            return "ffmpeg"
        }
    } catch {}
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp) } catch {}
    const buf = fs.readFileSync(file)
    const boxes = []
    let offset = 0
    while (offset + 8 <= buf.length) {
        let size = buf.readUInt32BE(offset)
        const type = buf.toString("ascii", offset + 4, offset + 8)
        let header = 8
        if (size === 1) {
            size = Number(buf.readBigUInt64BE(offset + 8))
            header = 16
        } else if (size === 0) {
            size = buf.length - offset
        }
        if (size < header || offset + size > buf.length) return "skip-parse"
        boxes.push({ type, start: offset, size })
        offset += size
    }
    const moov = boxes.find((b) => b.type === "moov")
    const mdat = boxes.find((b) => b.type === "mdat")
    if (!moov || !mdat) return "skip-nomoov"
    if (moov.start < mdat.start) return "already"
    const moovBuf = Buffer.from(buf.subarray(moov.start, moov.start + moov.size))
    const before = boxes.filter((b) => b.start < mdat.start && b.type !== "moov")
    const newMdatStart = before.reduce((sum, b) => sum + b.size, 0) + moov.size
    const delta = newMdatStart - mdat.start
    const patch = (start, end) => {
        let pos = start
        while (pos + 8 <= end) {
            let size = moovBuf.readUInt32BE(pos)
            const type = moovBuf.toString("ascii", pos + 4, pos + 8)
            let header = 8
            if (size === 1) {
                size = Number(moovBuf.readBigUInt64BE(pos + 8))
                header = 16
            } else if (size === 0) {
                size = end - pos
            }
            if (size < header || pos + size > end) return
            if (type === "stco") {
                const count = moovBuf.readUInt32BE(pos + header + 4)
                for (let i = 0; i < count; i++) {
                    const at = pos + header + 8 + i * 4
                    moovBuf.writeUInt32BE(moovBuf.readUInt32BE(at) + delta, at)
                }
            } else if (type === "co64") {
                const count = moovBuf.readUInt32BE(pos + header + 4)
                for (let i = 0; i < count; i++) {
                    const at = pos + header + 8 + i * 8
                    moovBuf.writeBigUInt64BE(moovBuf.readBigUInt64BE(at) + BigInt(delta), at)
                }
            } else if (["trak", "mdia", "minf", "stbl", "edts", "dinf", "mvex", "moof", "traf"].includes(type)) {
                patch(pos + header, pos + size)
            }
            pos += size
        }
    }
    patch(8, moovBuf.length)
    const parts = []
    for (const box of boxes) {
        if (box.type === "moov") continue
        if (box.type === "mdat") parts.push(moovBuf)
        parts.push(buf.subarray(box.start, box.start + box.size))
    }
    const out = Buffer.concat(parts)
    if (out.length !== buf.length) return "skip-size"
    fs.writeFileSync(tmp, out)
    fs.renameSync(tmp, file)
    return "js"
}

try {
    const meta = readMeta()
    meta.pid = process.pid
    meta.heartbeatAt = Date.now()
    writeMeta(meta)
    log("start " + mode + " node " + process.version)
    await ensureEgl()
    const { createAM, setupNative } = await import("am-render")
    await setupNative({ engine: "js", onLog: log })
    log("setup done")
    const am = createAM({ cacheDir: path.join(path.dirname(dir), "shared-cache") })
    am.onLog(log)
    try {
        const variant = Array.isArray(meta.variants) ? meta.variants[meta.selectedVariant || 0] : null
        await am.loadPreset(meta.source === "drive-xml" ? path.join(dir, "project.xml") : meta.url, variant ? variant.name : undefined)
        const slots = am.getMediaSlots()
        log("slots " + JSON.stringify(slots).slice(0, 900))
        for (const slot of meta.slots) {
            const target = slots.find((s) => JSON.stringify(s).includes(slot.fill.split("?")[0])) || slots[slot.index]
            if (target) await am.applyMedia(target.id, path.join(dir, slot.photo))
        }
        const nativeShort = Math.min(meta.width || 1080, meta.height || 1920)
        const fps = Math.min(30, meta.fps || 30)
        const settings = mode === "hd"
            ? { resolution: nativeShort, fps, quality: "high", crf: 15, preset: "veryfast" }
            : mode === "final"
                ? { resolution: Math.min(720, nativeShort), fps, quality: "high", crf: 16, preset: "veryfast" }
                : { resolution: Math.min(540, nativeShort), fps, quality: "medium", crf: 19, preset: "superfast" }
        log("render settings " + JSON.stringify(settings))
        const renderStartedAt = Date.now()
        let lastProgressWriteAt = 0
        let lastProgressPct = -1
        const result = await am.renderVideo({
            resolution: settings.resolution,
            fps: settings.fps,
            quality: settings.quality,
            crf: settings.crf,
            preset: settings.preset,
            outputFile: path.join(dir, mode + ".mp4"),
            overwrite: true,
            onProgress: (p) => {
                const pct = Math.round(p.progressPct || 0)
                const now = Date.now()
                if (pct !== 100 && pct - lastProgressPct < 2 && now - lastProgressWriteAt < 5000) return
                lastProgressPct = pct
                lastProgressWriteAt = now
                const current = readMeta()
                current.progress = pct
                current.heartbeatAt = now
                writeMeta(current)
            }
        })
        log("render done " + Math.round((Date.now() - renderStartedAt) / 1000) + "s frames " + (result && result.frameCount))
        try {
            log("faststart " + faststartMp4(path.join(dir, mode + ".mp4")))
        } catch (err) {
            log("faststart gagal " + String(err && err.message ? err.message : err))
        }
        try { fs.unlinkSync(path.join(dir, "hasil.mp4")) } catch {}
        try {
            fs.linkSync(path.join(dir, mode + ".mp4"), path.join(dir, "hasil.mp4"))
        } catch {
            fs.copyFileSync(path.join(dir, mode + ".mp4"), path.join(dir, "hasil.mp4"))
        }
        const done = readMeta()
        done.status = "done"
        done.progress = 100
        done[mode + "Size"] = fs.statSync(path.join(dir, mode + ".mp4")).size
        done.hasilSize = fs.statSync(path.join(dir, "hasil.mp4")).size
        writeMeta(done)
    } finally {
        await am.close()
    }
} catch (err) {
    log("ERROR " + (err && err.stack ? err.stack : err))
    const meta = readMeta()
    meta.status = "error"
    meta.error = String(err && err.message ? err.message : err).slice(0, 300)
    writeMeta(meta)
} finally {
    nextInQueue()
}


