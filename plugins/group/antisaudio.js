const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { getGroupConfig, setGroupConfig } = require("../../lib/groub");
const { getFfmpegPath } = require("../../lib/webp");
const { downloadContentFromMessage } = require("@whiskeysockets/baileys");

const MAX_MEAN_DB = -14;
const MAX_PEAK_DB = -1;

function measureVolume(buffer) {
    return new Promise((resolve) => {
        const tmp = path.join(os.tmpdir(), `antisaudio-${Date.now()}-${Math.random().toString(36).slice(2)}.ogg`);
        fs.writeFileSync(tmp, buffer);
        execFile(getFfmpegPath(), ["-i", tmp, "-af", "volumedetect", "-f", "null", "-"], (err, stdout, stderr) => {
            try { fs.unlinkSync(tmp); } catch {}
            const text = String(stderr || "");
            const mean = text.match(/mean_volume:\s*(-?[\d.]+) dB/);
            const max = text.match(/max_volume:\s*(-?[\d.]+) dB/);
            resolve({
                mean: mean ? parseFloat(mean[1]) : null,
                max: max ? parseFloat(max[1]) : null
            });
        });
    });
}

module.exports = {
    name: "Anti Saudio",
    command: ["antisaudio"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,

    async run(sock, m, { text, prefix, command }) {
        const cfg = getGroupConfig(m.chat);
        const option = String(text || "").trim().toLowerCase();
        if (!option) {
            return m.reply(`Status *Anti Saudio*: ${cfg.antisaudio ? "aktif ✅" : "nonaktif ❌"}\nGunakan:\n${prefix + command} on / off`);
        }
        if (option === "on") {
            if (cfg.antisaudio) return m.reply("Anti Saudio sudah aktif.");
            setGroupConfig(m.chat, { antisaudio: true });
            return m.reply("✅ Anti Saudio berhasil diaktifkan. Voice note yang suaranya melebihi batas normal akan dihapus.");
        }
        if (option === "off") {
            if (!cfg.antisaudio) return m.reply("Anti Saudio sudah nonaktif.");
            setGroupConfig(m.chat, { antisaudio: false });
            return m.reply("❌ Anti Saudio berhasil dinonaktifkan.");
        }
        return m.reply(`Opsi tidak valid.\nGunakan:\n${prefix + command} on / off`);
    },

    async before(sock, m, { isAdmin, isBotAdmin, isOwner }) {
        if (!m.isGroup || !isBotAdmin) return;
        if (m.fromMe) return;
        const rawText = JSON.stringify(m.raw?.message || {});
        const isSaudio = m.mtype === "audioStickerMessage" || (m.isSticker && (rawText.includes("audioMessage") || rawText.includes("audioSticker")));
        if (!m.isAudio && !isSaudio) return;
        const cfg = getGroupConfig(m.chat);
        if (!cfg.antisaudio) return;
        let buffer;
        try {
            if (isSaudio) {
                const inner = m.raw?.message?.audioStickerMessage?.message?.stickerMessage?.audioMessage || m.message?.audioStickerMessage?.message?.stickerMessage?.audioMessage || m.raw?.message?.stickerMessage?.audioMessage;
                const audioObj = inner?.audioMessage || inner;
                if (!audioObj?.url && !audioObj?.directPath) return;
                const stream = await downloadContentFromMessage(audioObj, "audio");
                const chunks = [];
                for await (const chunk of stream) chunks.push(chunk);
                buffer = Buffer.concat(chunks);
            } else {
                buffer = await m.download();
            }
        } catch {
            return;
        }
        if (!buffer || !buffer.length) return;
        const volume = await measureVolume(buffer);
        if (volume.mean === null) return;
        const tooLoud = volume.mean > MAX_MEAN_DB && volume.max !== null && volume.max > MAX_PEAK_DB;
        if (!tooLoud) return;
        try {
            await sock.sendMessage(m.chat, {
                delete: {
                    remoteJid: m.chat,
                    fromMe: false,
                    id: m.key.id,
                    participant: m.key?.participant || m.sender
                }
            });
        } catch {}
        const senderId = m.sender || m.key?.participant || "";
        const tagUser = senderId ? `@${senderId.split("@")[0]}` : "Member";
        await sock.sendMessage(m.chat, {
            text: `*– Anti Saudio –*\n${tagUser}, stiker suara kamu dihapus karena suaranya melebihi batas normal.`,
            mentions: senderId ? [senderId] : []
        });
        return true;
    }
};

