const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);
const DEFAULT_CHANNEL = "120363421096003443@newsletter";
const MAX_MEDIA_BYTES = 64 * 1024 * 1024;

function generateWaveform(length = 64) {
    const buf = Buffer.alloc(length);
    for (let i = 0; i < length; i++) {
        buf[i] = Math.floor(20 + Math.random() * 80);
    }
    return buf;
}

function parseInput(text) {
    let raw = String(text || "").trim();
    let targetCh = DEFAULT_CHANNEL;
    const flag = raw.match(/(?:^|\s)--ch\s+(\d{10,}(?:@newsletter)?)\s*$/i);
    if (flag) {
        targetCh = flag[1].includes("@") ? flag[1] : `${flag[1]}@newsletter`;
        raw = raw.slice(0, flag.index).trim();
        return { body: raw, targetCh };
    }
    const comma = raw.match(/^(.*?),\s*(\d{10,}(?:@newsletter)?)\s*$/s);
    if (comma) {
        targetCh = comma[2].includes("@") ? comma[2] : `${comma[2]}@newsletter`;
        raw = comma[1].trim();
    }
    return { body: raw, targetCh };
}

function ffmpegPath() {
    try {
        return require("ffmpeg-static") || "ffmpeg";
    } catch {
        return "ffmpeg";
    }
}

function isOggOpus(buf) {
    return Buffer.isBuffer(buf) && buf.slice(0, 4).toString() === "OggS";
}

async function toOpus(buf) {
    if (isOggOpus(buf)) return buf;
    const tmpBase = path.join(os.tmpdir(), `sendch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    const inFile = `${tmpBase}.in`;
    const outFile = `${tmpBase}.opus`;
    try {
        fs.writeFileSync(inFile, buf);
        await execFileAsync(ffmpegPath(), [
            "-y", "-i", inFile,
            "-vn", "-c:a", "libopus", "-b:a", "64k", "-ar", "48000", "-ac", "1",
            outFile
        ], { timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
        const out = fs.readFileSync(outFile);
        if (!isOggOpus(out)) throw new Error("Hasil konversi bukan ogg/opus asli.");
        return out;
    } catch (err) {
        throw new Error(`Gagal mengubah audio menjadi opus: ${err.message || String(err)}`);
    } finally {
        fs.promises.unlink(inFile).catch(() => {});
        fs.promises.unlink(outFile).catch(() => {});
    }
}

function findAudioSticker(target) {
    const candidates = [
        target?.raw?.message,
        target?.message,
        target?.raw?.message?.ephemeralMessage?.message,
        target?.message?.ephemeralMessage?.message
    ];
    for (const msg of candidates) {
        if (msg?.audioStickerMessage?.message?.stickerMessage) {
            return JSON.parse(JSON.stringify({ audioStickerMessage: msg.audioStickerMessage }));
        }
    }
    return null;
}

function mediaKind(target) {
    if (!target) return "";
    if (findAudioSticker(target)) return "audioSticker";
    if (target.isImage || target.mtype === "imageMessage") return "image";
    if (target.isVideo || target.mtype === "videoMessage") return "video";
    if (target.isAudio || target.mtype === "audioMessage") return "audio";
    if (target.isSticker || target.mtype === "stickerMessage") return "sticker";
    if (target.isDocument || target.mtype === "documentMessage") return "document";
    return "";
}

async function sendMedia(sock, targetCh, target, kind, caption, preserveCaption = true) {
    if (kind === "audioSticker") {
        const payload = findAudioSticker(target);
        const sticker = payload.audioStickerMessage.message.stickerMessage;
        delete sticker.contextInfo;
        if (sticker.audioMessage) delete sticker.audioMessage.contextInfo;
        await sock.relayMessage(targetCh, payload, {});
        if (caption) await sock.sendMessage(targetCh, { text: caption });
        return "stiker audio";
    }
    const buf = await target.download();
    if (!buf || !buf.length) throw new Error("Media yang di-reply kosong atau gagal diunduh.");
    if (buf.length > MAX_MEDIA_BYTES) throw new Error("Media melebihi batas 64MB.");
    const msg = target.msg || {};
    const finalCaption = caption || (preserveCaption ? msg.caption || "" : "");
    if (kind === "image") {
        await sock.sendMessage(targetCh, { image: buf, caption: finalCaption });
        return "foto";
    }
    if (kind === "video") {
        await sock.sendMessage(targetCh, {
            video: buf,
            caption: finalCaption,
            mimetype: msg.mimetype || "video/mp4",
            ...(msg.gifPlayback ? { gifPlayback: true } : {})
        });
        return "video";
    }
    if (kind === "audio") {
        const opus = await toOpus(buf);
        const seconds = Number(msg.seconds) || 0;
        await sock.sendMessage(targetCh, {
            audio: opus,
            mimetype: "audio/ogg; codecs=opus",
            ptt: true,
            ...(seconds > 0 ? { seconds } : {}),
            waveform: Buffer.isBuffer(msg.waveform) && msg.waveform.length ? msg.waveform : generateWaveform(64)
        });
        if (caption) await sock.sendMessage(targetCh, { text: caption });
        return "audio";
    }
    if (kind === "sticker") {
        await sock.sendMessage(targetCh, { sticker: buf });
        if (caption) await sock.sendMessage(targetCh, { text: caption });
        return "stiker";
    }
    if (kind === "document") {
        await sock.sendMessage(targetCh, {
            document: buf,
            fileName: msg.fileName || "file",
            mimetype: msg.mimetype || "application/octet-stream",
            caption: finalCaption
        });
        return "dokumen";
    }
    throw new Error("Tipe media tidak didukung.");
}

module.exports = {
    name: "Send Channel",
    command: ["sendch", "sendchannel", "kirimch"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        if (!m.isOwner) {
            return m.reply("❌ Command ini khusus owner.");
        }
        const { body, targetCh } = parseInput(text);
        const quotedKind = mediaKind(m.quoted);
        const selfKind = !quotedKind ? mediaKind(m) : "";
        const target = quotedKind ? m.quoted : selfKind ? m : null;
        const kind = quotedKind || selfKind;
        if (!target && !body) {
            return m.reply(
                `📢 *SEND CHANNEL* 📢\n\n` +
                `*Cara Penggunaan:*\n` +
                `• *${prefix + command} <teks>* — Kirim teks ke channel default\n` +
                `• *${prefix + command} <teks>, <id_ch>* — Kirim ke channel tertentu\n` +
                `• Reply foto/video/audio/stiker/dokumen lalu *${prefix + command}* atau *${prefix + command} <caption>*\n` +
                `• Kirim foto/video dengan caption *${prefix + command} <caption>*`
            );
        }
        if (!/^\d+@newsletter$/.test(targetCh)) {
            return m.reply("❌ ID channel tidak valid. Contoh: *sendch halo, 120363421096003443@newsletter*");
        }
        await m.react("⏳").catch(() => {});
        try {
            let label;
            if (target) {
                label = await sendMedia(sock, targetCh, target, kind, body, Boolean(quotedKind));
            } else {
                await sock.sendMessage(targetCh, { text: body });
                label = "teks";
            }
            await m.react("✅").catch(() => {});
            return m.reply(`✅ *${label[0].toUpperCase() + label.slice(1)} terkirim ke channel!* (${targetCh})`);
        } catch (err) {
            console.error("[SENDCH ERROR]", err);
            await m.react("❌").catch(() => {});
            return m.reply(`❌ Gagal mengirim ke channel: ${err.message || String(err)}`);
        }
    }
};

module.exports._test = { parseInput, mediaKind, findAudioSticker, isOggOpus, generateWaveform, sendMedia, DEFAULT_CHANNEL };
