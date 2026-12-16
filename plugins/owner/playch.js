const axios = require("axios");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);
const DEFAULT_CHANNEL = "120363421096003443@newsletter";
const PLAY2_API = "https://apiii-xrina.my.id/download/play-spotify";
const MAX_SECONDS = 900;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
let ytDlpCheck = null;

function generateWaveform(length = 64) {
    const buf = Buffer.alloc(length);
    for (let i = 0; i < length; i++) {
        buf[i] = Math.floor(20 + Math.random() * 80);
    }
    return buf;
}

function parseInput(text) {
    const raw = String(text || "").trim();
    const parts = raw.split(",");
    const query = (parts[0] || "").trim();
    let targetCh = (parts.slice(1).join(",") || "").trim() || DEFAULT_CHANNEL;
    if (targetCh && !targetCh.includes("@")) targetCh = `${targetCh}@newsletter`;
    return { query, targetCh };
}

function parseDurationText(txt) {
    const parts = String(txt || "").split(":").map(Number);
    if (parts.some((n) => Number.isNaN(n))) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
}

function formatDuration(seconds) {
    const total = Math.floor(Number(seconds) || 0);
    if (!total) return "-";
    const min = Math.floor(total / 60);
    const sec = total % 60;
    return `${min}:${String(sec).padStart(2, "0")}`;
}

function parseYouTubeSearch(html, query) {
    const match = String(html || "").match(/var ytInitialData = (\{.*?\});<\/script>/s);
    if (!match) throw new Error("Gagal mengambil data pencarian YouTube.");
    const json = JSON.parse(match[1]);
    const contents = json?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents || [];
    const video = contents.find((c) => c.videoRenderer?.videoId)?.videoRenderer;
    if (!video) throw new Error("Video tidak ditemukan di YouTube.");
    const thumbs = video.thumbnail?.thumbnails || [];
    return {
        videoId: video.videoId,
        url: `https://www.youtube.com/watch?v=${video.videoId}`,
        title: video.title?.runs?.map((r) => r.text).join("") || query,
        author: video.ownerText?.runs?.[0]?.text || "YouTube",
        thumbnail: thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`,
        duration: parseDurationText(video.lengthText?.simpleText)
    };
}

async function searchYouTube(query) {
    const { data } = await axios.get("https://www.youtube.com/results", {
        params: { search_query: query },
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" },
        timeout: 15000
    });
    return parseYouTubeSearch(data, query);
}

async function hasYtDlp() {
    if (!ytDlpCheck) {
        ytDlpCheck = execFileAsync("yt-dlp", ["--version"], { timeout: 10000 })
            .then(() => true)
            .catch(() => false);
    }
    return ytDlpCheck;
}

function ffmpegPath() {
    try {
        return require("ffmpeg-static") || "ffmpeg";
    } catch {
        return "ffmpeg";
    }
}

async function downloadBuffer(url, timeout = 60000) {
    const { data } = await axios.get(url, {
        responseType: "arraybuffer",
        timeout,
        maxContentLength: MAX_AUDIO_BYTES,
        headers: { "User-Agent": "Mozilla/5.0" }
    });
    const buf = Buffer.from(data);
    if (!buf.length) throw new Error("File yang diunduh kosong.");
    return buf;
}

async function fetchViaYtDlp(query, tmpBase) {
    const yt = await searchYouTube(query);
    if (yt.duration > MAX_SECONDS) throw new Error(`Durasi lagu ${formatDuration(yt.duration)} melebihi batas 15 menit.`);
    await execFileAsync("yt-dlp", [
        "-x",
        "--audio-format", "opus",
        "--no-playlist",
        "-o", `${tmpBase}.%(ext)s`,
        yt.url
    ], { timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
    const opusFile = `${tmpBase}.opus`;
    if (!fs.existsSync(opusFile)) throw new Error("Gagal mengunduh audio dari YouTube.");
    return {
        title: yt.title,
        author: yt.author,
        duration: yt.duration,
        thumbnailUrl: yt.thumbnail,
        opusFile,
        source: "YouTube"
    };
}

async function fetchViaPlay2(query, tmpBase) {
    const { data } = await axios.get(PLAY2_API, {
        params: { query },
        timeout: 30000,
        headers: { "User-Agent": "Mozilla/5.0" }
    });
    const search = data?.data?.search || {};
    const result = data?.data?.result || {};
    if (!data?.status || !result.download) throw new Error(data?.message || "Lagu tidak ditemukan.");
    const duration = parseDurationText(search.duration) || Number(result.duration) || 0;
    if (duration > MAX_SECONDS) throw new Error(`Durasi lagu ${formatDuration(duration)} melebihi batas 15 menit.`);
    const audioBuffer = await downloadBuffer(result.download, 60000);
    const inFile = `${tmpBase}.mp3`;
    const opusFile = `${tmpBase}.opus`;
    fs.writeFileSync(inFile, audioBuffer);
    await execFileAsync(ffmpegPath(), [
        "-y", "-i", inFile,
        "-vn", "-c:a", "libopus", "-b:a", "64k", "-ar", "48000", "-ac", "1",
        opusFile
    ], { timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
    if (!fs.existsSync(opusFile)) throw new Error("Gagal mengubah audio menjadi opus.");
    return {
        title: result.title || search.title || query,
        author: result.artist || search.artist || "Unknown Artist",
        duration,
        thumbnailUrl: result.cover || search.cover || "",
        opusFile,
        source: "Spotify"
    };
}

module.exports = {
    name: "Play Channel",
    command: ["playch"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        if (!m.isOwner) {
            return m.reply("❌ Command ini khusus owner.");
        }
        const { query, targetCh } = parseInput(text);
        if (!query) {
            return m.reply(
                `🎵 *PLAY CHANNEL* 🎵\n\n` +
                `*Cara Penggunaan:*\n` +
                `• *${prefix + command} <nama lagu>* — Kirim ke channel default\n` +
                `• *${prefix + command} <nama lagu>, <id_ch>* — Kirim ke channel tertentu`
            );
        }
        if (!/^\d+@newsletter$/.test(targetCh)) {
            return m.reply("❌ ID channel tidak valid. Contoh: *playch clbk, 120363421096003443@newsletter*");
        }

        await m.react("⏳").catch(() => {});
        await m.reply(`🔍 *Mencari & mengirim "${query}" ke channel...*`);

        const tmpBase = path.join(os.tmpdir(), `playch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
        try {
            const song = await hasYtDlp()
                ? await fetchViaYtDlp(query, tmpBase)
                : await fetchViaPlay2(query, tmpBase);
            const audioBuffer = fs.readFileSync(song.opusFile);
            if (!audioBuffer.length) throw new Error("Audio hasil unduhan kosong.");
            if (audioBuffer.slice(0, 4).toString() !== "OggS") throw new Error("Audio hasil konversi bukan ogg/opus asli, dibatalkan biar tidak error saat diputar.");
            if (audioBuffer.length > MAX_AUDIO_BYTES) throw new Error("Audio melebihi batas 25MB.");

            let thumbNote = "";
            if (song.thumbnailUrl) {
                try {
                    let thumbBuffer = await downloadBuffer(song.thumbnailUrl, 15000);
                    if (!(thumbBuffer[0] === 0xff && thumbBuffer[1] === 0xd8)) {
                        const thumbIn = `${tmpBase}-thumb-in`;
                        const thumbOut = `${tmpBase}-thumb.jpg`;
                        fs.writeFileSync(thumbIn, thumbBuffer);
                        await execFileAsync(ffmpegPath(), ["-y", "-i", thumbIn, "-frames:v", "1", "-q:v", "3", thumbOut], { timeout: 30000 });
                        thumbBuffer = fs.readFileSync(thumbOut);
                        fs.promises.unlink(thumbIn).catch(() => {});
                        fs.promises.unlink(thumbOut).catch(() => {});
                    }
                    await sock.sendMessage(targetCh, {
                        image: thumbBuffer,
                        caption: `🎧 *${song.title}*\n🎤 ${song.author}\n⏱️ ${formatDuration(song.duration)}`
                    });
                } catch (thumbErr) {
                    console.error("[PLAYCH THUMB ERROR]", thumbErr.message);
                    thumbNote = " Thumbnail gagal terkirim, audio tetap dikirim.";
                }
            }

            await sock.sendMessage(targetCh, {
                audio: audioBuffer,
                mimetype: "audio/ogg; codecs=opus",
                ptt: true,
                ...(song.duration > 0 ? { seconds: song.duration } : {}),
                waveform: generateWaveform(64)
            });

            await m.react("✅").catch(() => {});
            return m.reply(`✅ *Berhasil mengirim "${song.title}" ke channel!* (${targetCh})${thumbNote}`);
        } catch (err) {
            console.error("[PLAYCH ERROR]", err);
            await m.react("❌").catch(() => {});
            return m.reply(`❌ Gagal mengirim ke channel: ${err.message || String(err)}`);
        } finally {
            for (const ext of [".opus", ".mp3", ".webm", ".m4a", ".ogg"]) {
                fs.promises.unlink(`${tmpBase}${ext}`).catch(() => {});
            }
        }
    }
};

module.exports._test = { generateWaveform, parseInput, parseYouTubeSearch, parseDurationText };
