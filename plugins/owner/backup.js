const fs = require("fs");
const path = require("path");

const ROOT_DIR = path.join(__dirname, "../..");
const TMP_DIR = path.join(ROOT_DIR, "tmp");
const TARGET_JID = "6281260512743@s.whatsapp.net";
const EXCLUDED_DIRS = new Set(["session", "session-backup", "node_modules", "tmp", ".cache", ".npm"]);
const EXCLUDED_FILES = new Set(["system/integrity.lock.json"]);

const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[n] = c;
    }
    return table;
})();

function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, base) {
    const out = [];
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const entry of entries) {
        const rel = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            if (EXCLUDED_DIRS.has(entry.name)) continue;
            out.push(...collectFiles(path.join(dir, entry.name), rel));
        } else if (entry.isFile()) {
            if (EXCLUDED_FILES.has(rel)) continue;
            out.push({ rel, full: path.join(dir, entry.name) });
        }
    }
    return out;
}

function dosDateTime(ms) {
    const d = new Date(ms);
    const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | (Math.floor(d.getSeconds() / 2) & 31);
    const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    return { time, date };
}

function buildZip(files) {
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const file of files) {
        let data;
        let stat;
        try {
            data = fs.readFileSync(file.full);
            stat = fs.statSync(file.full);
        } catch {
            continue;
        }
        const nameBuf = Buffer.from(file.rel, "utf8");
        const crc = crc32(data);
        const { time, date } = dosDateTime(stat.mtimeMs);
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(0x0800, 6);
        header.writeUInt16LE(0, 8);
        header.writeUInt16LE(time, 10);
        header.writeUInt16LE(date, 12);
        header.writeUInt32LE(crc, 14);
        header.writeUInt32LE(data.length, 18);
        header.writeUInt32LE(data.length, 22);
        header.writeUInt16LE(nameBuf.length, 26);
        header.writeUInt16LE(0, 28);
        chunks.push(header, nameBuf, data);
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0x0800, 8);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt16LE(time, 12);
        cd.writeUInt16LE(date, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(data.length, 20);
        cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt16LE(0, 30);
        cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34);
        cd.writeUInt16LE(0, 36);
        cd.writeUInt32LE(0, 38);
        cd.writeUInt32LE(offset, 42);
        central.push(cd, nameBuf);
        offset += header.length + nameBuf.length + data.length;
    }
    const cdStart = offset;
    let cdSize = 0;
    for (const c of central) cdSize += c.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(central.length / 2, 8);
    eocd.writeUInt16LE(central.length / 2, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(cdStart, 16);
    eocd.writeUInt16LE(0, 20);
    return Buffer.concat([...chunks, ...central, eocd]);
}

function formatBytes(bytes) {
    const val = Number(bytes) || 0;
    if (val <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const idx = Math.min(Math.floor(Math.log(val) / Math.log(1024)), units.length - 1);
    return `${(val / Math.pow(1024, idx)).toFixed(2)} ${units[idx]}`;
}

function wibStamp() {
    const d = new Date(Date.now() + 7 * 3600 * 1000);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
}

module.exports = {
    name: "Backup Bot",
    command: ["backup"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m) {
        await m.react("💾").catch(() => {});
        await m.reply("⏳ Membuat backup bot...");
        const files = collectFiles(ROOT_DIR, "");
        if (files.length === 0) {
            return m.reply("❌ Tidak ada file untuk di-backup.");
        }
        let zipBuffer;
        try {
            zipBuffer = buildZip(files);
        } catch (err) {
            return m.reply(`❌ Gagal membuat backup: ${err.message}`);
        }
        if (!fs.existsSync(TMP_DIR)) {
            fs.mkdirSync(TMP_DIR, { recursive: true });
        }
        const fileName = `ReyCodeBot-backup-${wibStamp()}.zip`;
        const zipPath = path.join(TMP_DIR, fileName);
        try {
            fs.writeFileSync(zipPath, zipBuffer);
            await sock.sendMessage(TARGET_JID, {
                document: zipBuffer,
                mimetype: "application/zip",
                fileName,
                caption:
                    `📦 *Backup ReyCodeBot*\n` +
                    `🕒 ${wibStamp()} WIB\n` +
                    `📁 ${files.length} file (${formatBytes(zipBuffer.length)})\n\n` +
                    `⚠️ Berisi config.js (API key) — jangan diteruskan ke orang lain.`
            });
        } catch (err) {
            return m.reply(`❌ Gagal mengirim backup: ${err.message}`);
        } finally {
            try {
                fs.unlinkSync(zipPath);
            } catch {}
        }
        return m.reply(
            `✅ Backup terkirim ke 6281260512743\n` +
            `📦 ${fileName}\n` +
            `📁 ${files.length} file\n` +
            `💾 ${formatBytes(zipBuffer.length)}\n\n` +
            `Tidak termasuk: session, session-backup, node_modules, tmp, integrity.lock.json`
        );
    }
};


