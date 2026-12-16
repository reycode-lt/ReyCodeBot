const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const lyricMotion = require("../../lib/lyricsmotion");

const COOLDOWN_MS = 30000;
const MAX_QUEUE = 5;
const queue = [];
const queuedSenders = new Set();
const cooldownUntil = new Map();
let rendering = false;
let renderer = (input, outputPath) => lyricMotion.renderLyricDev(input, outputPath);

function validateInput(text) {
    const input = String(text || "").trim();
    if (!input) return { error: "" };
    const { query, start, end } = lyricMotion._motion.parseClipRange(input);
    if (!query) return { error: "Judul lagunya kosong." };
    if (start !== null) {
        const lengthError = lyricMotion._motion.checkClipLength(start, end);
        if (lengthError) {
            if (/at most/.test(lengthError)) return { error: `Rentang maksimal ${lyricMotion._motion.MAX_CLIP_SECONDS} detik. Contoh: lyricdev judul lagu 0:30-1:00` };
            if (/at least/.test(lengthError)) return { error: `Rentang minimal ${lyricMotion._motion.MIN_CLIP_SECONDS} detik. Contoh: lyricdev judul lagu 0:30-1:00` };
            return { error: "Rentang waktunya salah. Waktu akhir harus lebih besar dari waktu mulai, contoh 0:30-1:00." };
        }
    }
    return { input, query, start, end };
}

function usageText(prefix, command) {
    return (
        `🎵 *LYRICDEV — VIDEO LIRIK GAYA CODE* 🎵\n\n` +
        `*Cara pakai:*\n` +
        `• \`${prefix}${command} <judul lagu> <start-end>\`\n` +
        `• Contoh: \`${prefix}${command} seize the day avenged sevenfold 0:58-1:25\`\n` +
        `• Tanpa rentang waktu, diambil 30 detik pertama liriknya:\n` +
        `  \`${prefix}${command} about you the 1975\`\n\n` +
        `Rentang waktu 5-60 detik. Render sekitar 1 menit, antre satu-satu ya.`
    );
}

async function processQueue() {
    if (rendering) return;
    const job = queue.shift();
    if (!job) return;
    rendering = true;
    const { sock, m, input } = job;
    const outputPath = path.join(os.tmpdir(), `lyricdev-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.mp4`);
    try {
        if (job.progressKey) {
            try {
                await sock.sendMessage(m.chat, { text: "⏳ Lagi cari lagu + lirik, terus render videonya... sekitar 1 menit ya.", edit: job.progressKey });
            } catch {}
        }
        const result = await renderer(input, outputPath);
        const stat = await fs.promises.stat(outputPath);
        if (!stat.size) throw new Error("Hasil render kosong.");
        const title = result.artist ? `${result.title} — ${result.artist}` : result.title;
        const caption =
            `🎵 *${title}*\n` +
            `⏱️ ${lyricMotion._motion.formatClock(result.clipStart)}-${lyricMotion._motion.formatClock(result.clipEnd)} (${Math.round(result.duration)} detik)\n` +
            `🎬 Lyricdev ReyCodeBot`;
        const video = await fs.promises.readFile(outputPath);
        await sock.sendMessage(
            m.chat,
            {
                document: video,
                mimetype: "video/mp4",
                fileName: `lyricdev-${String(result.title || "lagu").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "lagu"}.mp4`,
                caption
            },
            { quoted: m.raw }
        );
        if (job.progressKey) {
            try {
                await sock.sendMessage(m.chat, { text: "✅ Lyricdev selesai, videonya di bawah ya 👇", edit: job.progressKey });
            } catch {}
        }
        await m.react("✅").catch(() => {});
    } catch (err) {
        console.error("[LYRICDEV ERROR]", err);
        await m.react("❌").catch(() => {});
        await m.reply(`❌ Gagal lyricdev:\n${err.message || String(err)}`).catch(() => {});
    } finally {
        fs.promises.unlink(outputPath).catch(() => {});
        queuedSenders.delete(job.sender);
        if (!m.isOwner) cooldownUntil.set(job.sender, Date.now() + COOLDOWN_MS);
        rendering = false;
        processQueue();
    }
}

module.exports = {
    name: "Lyricdev",
    command: ["lyricdev", "lyricsmotion", "lyricsdev"],
    category: "Tools",
    description: "Bikin video lirik gaya code editor. lyricdev <judul lagu> [start-end], bisa di chat pribadi & grup",

    async run(sock, m, { text, prefix, command }) {
        const checked = validateInput(text);
        if (!checked.input) {
            if (checked.error) return m.reply(`❌ ${checked.error}`);
            return m.reply(usageText(prefix || "", command || "lyricdev"));
        }
        const sender = m.sender || m.chat;
        if (queuedSenders.has(sender)) {
            return m.reply("⏳ Lyricdev kamu masih antre/render. Tunggu selesai dulu ya.");
        }
        const wait = (cooldownUntil.get(sender) || 0) - Date.now();
        if (wait > 0 && !m.isOwner) {
            return m.reply(`⏳ Tunggu ${Math.ceil(wait / 1000)} detik lagi ya.`);
        }
        if (queue.length >= MAX_QUEUE) {
            return m.reply("⏳ Antrean lyricdev lagi penuh. Coba lagi sebentar lagi ya.");
        }
        queuedSenders.add(sender);
        await m.react("⏳").catch(() => {});
        const position = queue.length + (rendering ? 1 : 0);
        let progressKey = null;
        try {
            const sent = await sock.sendMessage(
                m.chat,
                { text: position > 0 ? `⏳ Masuk antrean lyricdev posisi ${position + 1}. Render sekitar 1 menit per lagu ya.` : "⏳ Lagi cari lagu + lirik, terus render videonya... sekitar 1 menit ya." },
                { quoted: m.raw }
            );
            progressKey = sent?.key || null;
        } catch {}
        queue.push({ sock, m, input: checked.input, sender, progressKey });
        processQueue();
    }
};

module.exports._test = {
    validateInput,
    usageText,
    queue,
    queuedSenders,
    cooldownUntil,
    setRenderer(fn) {
        renderer = fn;
    },
    resetRenderer() {
        renderer = (input, outputPath) => lyricMotion.renderLyricDev(input, outputPath);
    }
};
