const {
    downloadContentFromMessage,
    prepareWAMessageMedia,
    generateWAMessageFromContent
} = require("@whiskeysockets/baileys");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const { Jimp } = require("jimp");

const TMP_DIR = path.join(__dirname, "../../tmp");

if (!fs.existsSync(TMP_DIR)) {
    fs.mkdirSync(TMP_DIR, { recursive: true });
}

function extractFrameAndDuration(inputPath, outputThumbPath) {
    return new Promise((resolve, reject) => {
        execFile(
            "ffmpeg",
            ["-y", "-i", inputPath, "-vframes", "1", "-q:v", "2", outputThumbPath],
            (err, stdout, stderr) => {
                if (err) {
                    return reject(new Error(err.message || "FFmpeg gagal memproses video."));
                }

                let durationSec = 0;
                const match = String(stderr || "").match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
                if (match) {
                    durationSec = Math.ceil(
                        Number(match[1]) * 3600 +
                        Number(match[2]) * 60 +
                        parseFloat(match[3])
                    );
                }

                resolve(durationSec);
            }
        );
    });
}

async function createMiniThumbnail(thumbBuffer) {
    const img = await Jimp.read(thumbBuffer);
    img.scaleToFit({ w: 100, h: 100 });
    return img.getBuffer("image/jpeg", { quality: 50 });
}

module.exports = {
    name: "Foto Live",
    command: ["potolive", "photolive", "fotolive"],
    category: "Tools",

    async run(sock, m, { prefix, command }) {
        const q = m.quoted ? m.quoted : m;
        const videoMsg = q.mtype === "videoMessage" ? q.msg : q.message?.videoMessage || null;
        const mime = videoMsg?.mimetype || "";

        if (!videoMsg || !mime.startsWith("video/")) {
            return m.reply(`Mana videonya? Kirim atau reply video dengan perintah *${prefix + command}*`);
        }

        await m.react("🕒");

        const stamp = `${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const tmpVideo = path.join(TMP_DIR, `lv_video_${stamp}.mp4`);
        const tmpThumb = path.join(TMP_DIR, `lv_thumb_${stamp}.jpg`);

        try {
            const stream = await downloadContentFromMessage(videoMsg, "video");
            const chunks = [];
            for await (const chunk of stream) {
                chunks.push(chunk);
            }
            const videoBuffer = Buffer.concat(chunks);

            fs.writeFileSync(tmpVideo, videoBuffer);

            const parsedDuration = await extractFrameAndDuration(tmpVideo, tmpThumb);
            const videoDuration = parsedDuration || Number(videoMsg.seconds) || 1;
            const thumbBuffer = fs.readFileSync(tmpThumb);
            const miniThumb = await createMiniThumbnail(thumbBuffer);

            const imageMedia = await prepareWAMessageMedia(
                { image: thumbBuffer },
                { upload: sock.waUploadToServer }
            );

            const videoMedia = await prepareWAMessageMedia(
                { video: videoBuffer },
                { upload: sock.waUploadToServer }
            );

            const photoMsg = generateWAMessageFromContent(
                m.chat,
                {
                    imageMessage: {
                        ...imageMedia.imageMessage,
                        jpegThumbnail: miniThumb,
                        contextInfo: {
                            pairedMediaType: 5,
                            statusSourceType: 0
                        }
                    }
                },
                { quoted: m.raw, userJid: sock.user?.id }
            );

            await sock.relayMessage(m.chat, photoMsg.message, {
                messageId: photoMsg.key.id
            });

            await sock.relayMessage(
                m.chat,
                {
                    videoMessage: {
                        ...videoMedia.videoMessage,
                        seconds: videoDuration,
                        jpegThumbnail: miniThumb,
                        contextInfo: {
                            pairedMediaType: 6,
                            statusSourceType: 0
                        }
                    },
                    messageContextInfo: {
                        messageAssociation: {
                            associationType: 12,
                            parentMessageKey: photoMsg.key
                        }
                    }
                },
                {}
            );

            await m.react("✅");
        } catch (e) {
            console.error("[POTOLIVE ERROR]", e);
            await m.react("❌");
            return m.reply(`❌ Gagal membuat foto live.\nAlasan: ${e.message}`);
        } finally {
            try { if (fs.existsSync(tmpVideo)) fs.unlinkSync(tmpVideo); } catch {}
            try { if (fs.existsSync(tmpThumb)) fs.unlinkSync(tmpThumb); } catch {}
        }
    }
};


