/**
* =============================================================
*  NAME       : PLAYCALL VOIP
*  AUTHOR     : Mommy Kyuu
*  CHANNEL    : https://whatsapp.com/channel/0029VbDO8tI2phHLTSN2ed0U
*  TELEGRAM   : @kyuumasihcowo
* =============================================================
*  NOTE:
*  JANGAN DI CLAIM ASU
*  - Plugin WhatsApp Voice Call lagu via baileys-voip.
*  - Scraper audio standalone (YouTube + savetube / ytmp3.ing / azbry).
* =============================================================
*/
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { getJson } = require("../../lib/reycodeapi");

const YT_URL_RE = /(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([\w-]{11})/i;
const SAVETUBE_AES_KEY = "C5D58EF67A7584E4A29F6C35BBC4EB12";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const managerMap = new WeakMap();
const activeCalls = new Map();
let voipLoader = null;
let audioResolver = null;

async function fetchWithTimeout(url, opts = {}, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (opts.signal) opts.signal.addEventListener("abort", () => controller.abort(), { once: true });
    try {
        return await fetch(url, { ...opts, signal: controller.signal, headers: { "user-agent": UA, ...(opts.headers || {}) } });
    } finally {
        clearTimeout(timer);
    }
}

function pickAuralysAudio(result) {
    const list = [];
    if (result?.audio?.url) list.push(result.audio);
    if (Array.isArray(result?.formats)) {
        for (const item of result.formats) {
            if (item?.url && !list.some((x) => x.url === item.url)) list.push(item);
        }
    }
    const rank = (item) => {
        const mime = String(item.mimeType || item.mimetype || "").toLowerCase();
        if (mime.startsWith("audio/mp4")) return 0;
        if (mime.startsWith("audio/mpeg")) return 1;
        if (mime.startsWith("audio/ogg")) return 2;
        if (mime.startsWith("audio/")) return 3;
        return 4;
    };
    return list.sort((a, b) => rank(a) - rank(b))[0] || null;
}

async function auralysProvider(query) {
    const result = await getJson("/search/auralys", { mode: "detail", query }, 60000);
    const audio = pickAuralysAudio(result);
    if (!audio?.url) throw new Error("Auralys tidak memberi URL audio");
    return { title: result.title || query, downloadUrl: audio.url };
}

async function searchYoutube(query, signal) {
    const directId = query.match(YT_URL_RE)?.[1];
    if (directId) return { id: directId, url: `https://www.youtube.com/watch?v=${directId}`, title: null };
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&gl=US`;
    const res = await fetchWithTimeout(url, {
        signal,
        headers: {
            accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "accept-language": "en-US,en;q=0.9",
            cookie: "CONSENT=YES+1; PREF=hl=en&gl=US;"
        }
    }, 12000);
    if (!res.ok) throw new Error(`YouTube search HTTP ${res.status}`);
    const html = await res.text();
    const match = html.match(/var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s) ||
        html.match(/var ytInitialData\s*=\s*(\{.+?\});/s) ||
        html.match(/window\["ytInitialData"\]\s*=\s*(\{.+?\});/s);
    if (!match) throw new Error("YouTube search results not found");
    const json = JSON.parse(match[1]);
    const contents = json?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents || [];
    for (const item of contents) {
        const v = item?.videoRenderer;
        if (!v?.videoId) continue;
        const title = v.title?.runs?.map((r) => r.text).join("") || v.title?.simpleText || null;
        return { id: v.videoId, url: `https://www.youtube.com/watch?v=${v.videoId}`, title };
    }
    throw new Error("No YouTube video found");
}

function decryptSavetube(base64) {
    const raw = Buffer.from(base64, "base64");
    const iv = raw.subarray(0, 16);
    const encrypted = raw.subarray(16);
    const key = Buffer.from(SAVETUBE_AES_KEY, "hex");
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
    return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8"));
}

async function savetubeProvider(videoUrl, signal) {
    const cdnRes = await fetchWithTimeout("https://media.savetube.vip/api/random-cdn", { signal }, 10000);
    const cdnData = await cdnRes.json();
    const cdn = cdnData?.cdn;
    if (!cdn) throw new Error("No savetube CDN");
    const infoRes = await fetchWithTimeout(`https://${cdn}/v2/info`, {
        method: "POST",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: videoUrl })
    }, 20000);
    const infoJson = await infoRes.json();
    if (!infoJson?.status) throw new Error(infoJson?.message || "savetube info failed");
    const info = decryptSavetube(infoJson.data);
    const dlRes = await fetchWithTimeout(`https://${cdn}/download`, {
        method: "POST",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ downloadType: "audio", quality: "128", key: info.key })
    }, 25000);
    const dl = await dlRes.json();
    const downloadUrl = dl?.data?.downloadUrl;
    if (!downloadUrl) throw new Error("savetube empty downloadUrl");
    return { title: info.title || null, downloadUrl };
}

async function ytmp3ingProvider(videoUrl, signal) {
    const homeRes = await fetchWithTimeout("https://ytmp3.ing/", { signal }, 10000);
    if (homeRes.status !== 200) throw new Error(`ytmp3ing status ${homeRes.status}`);
    const html = await homeRes.text();
    const cookie = (homeRes.headers.getSetCookie?.() || [homeRes.headers.get("set-cookie")].filter(Boolean)).join("; ");
    const csrf = html.match(/value="([^"]+)"/)?.[1];
    if (!csrf) throw new Error("ytmp3ing CSRF not found");
    const boundary = "----WebKitFormBoundaryPlayCall";
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="url"\r\n\r\n${videoUrl}\r\n--${boundary}--\r\n`;
    const audioRes = await fetchWithTimeout("https://ytmp3.ing/audio", {
        method: "POST",
        signal,
        headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-csrftoken": csrf, cookie },
        body
    }, 25000);
    if (audioRes.status !== 200) throw new Error(`ytmp3ing /audio ${audioRes.status}`);
    const res = await audioRes.json();
    if (!res?.url) throw new Error("ytmp3ing empty url");
    return { title: res.filename || null, downloadUrl: Buffer.from(res.url, "base64").toString("utf8") };
}

async function azbryProvider(query, signal) {
    const url = `https://api.azbry.com/api/download/ytplay2?q=${encodeURIComponent(query)}`;
    const res = await fetchWithTimeout(url, { signal }, 20000);
    const json = await res.json();
    if (!json?.status || !json?.result?.download) throw new Error(json?.result?.message || json?.message || "azbry no result");
    return { title: json.result.title || null, downloadUrl: json.result.download };
}

async function youtubeProvider(query) {
    const isUrl = YT_URL_RE.test(query);
    let found = null;
    try { found = await searchYoutube(query); } catch {}
    if (found?.url) {
        const controllers = [new AbortController(), new AbortController()];
        try {
            const result = await Promise.any([
                savetubeProvider(found.url, controllers[0].signal).then((r) => { controllers[1].abort(); return r; }),
                ytmp3ingProvider(found.url, controllers[1].signal).then((r) => { controllers[0].abort(); return r; })
            ]);
            return { title: found.title || result.title || query, downloadUrl: result.downloadUrl };
        } catch {}
    }
    if (isUrl) throw new Error("Gagal mengambil audio dari link YouTube tersebut.");
    const fallback = await azbryProvider(query);
    return { title: fallback.title || query, downloadUrl: fallback.downloadUrl };
}

async function resolveAudioTrack(query) {
    if (audioResolver) return audioResolver(query);
    try {
        return await auralysProvider(query);
    } catch (err) {
        console.error("[PLAYGRUP AURALYS FALLBACK]", err?.message || err);
        return youtubeProvider(query);
    }
}

async function downloadAudioBuffer(url) {
    const res = await fetchWithTimeout(url, {}, 45000);
    if (!res.ok) throw new Error(`Download audio HTTP ${res.status}`);
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html")) throw new Error("Provider returned HTML instead of audio");
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new Error("Audio buffer kosong");
    if (buf.length > 40 * 1024 * 1024) throw new Error("Audio terlalu besar, maksimal 40MB");
    return buf;
}

async function loadVoip() {
    if (voipLoader) return voipLoader();
    if (!process.env.FFMPEG_PATH) {
        try {
            const ffmpegInstaller = require("@ffmpeg-installer/ffmpeg");
            if (ffmpegInstaller?.path && fs.existsSync(ffmpegInstaller.path)) process.env.FFMPEG_PATH = ffmpegInstaller.path;
        } catch {}
    }
    if (!process.env.FFMPEG_PATH) {
        try {
            const ffmpegStatic = require("ffmpeg-static");
            if (ffmpegStatic && fs.existsSync(ffmpegStatic)) process.env.FFMPEG_PATH = ffmpegStatic;
        } catch {}
    }
    return import("baileys-voip");
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function joinHeldCallLink(calls, voip) {
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
        let call = null;
        try {
            const link = await calls.createCallLink("audio");
            const preview = await calls.previewCallLink(link.url, "audio").catch(() => null);
            console.log("[PLAYGRUP LINK]", { attempt, waitingRoomEnabled: preview?.waitingRoomEnabled, isAdmin: preview?.isAdmin });
            await sleep(750 * attempt);
            call = await calls.joinCallLink(link.token || link.url, { media: "audio", video: false });
            const admitted = new Set();
            const admitWaiting = async (room) => {
                for (const user of room?.users || []) {
                    if (user?.jid && !admitted.has(user.jid)) {
                        admitted.add(user.jid);
                        await call.admit(user.jid).catch(() => {});
                    }
                }
            };
            call.on("waitingRoom", admitWaiting);
            if (call.status === voip.CallStatus.Waiting || preview?.waitingRoomEnabled) {
                await call.setApprovalRequired(false).catch((err) => console.error("[PLAYGRUP APPROVAL OFF]", err?.message || err));
                await admitWaiting(call.waitingRoom);
            }
            const started = Date.now();
            while (Date.now() - started < 20000) {
                if (call.status === voip.CallStatus.Ended) throw new Error("call-link ended before admission");
                if ([voip.CallStatus.Connecting, voip.CallStatus.Active].includes(call.status)) break;
                if (call.status === voip.CallStatus.Waiting) await admitWaiting(call.waitingRoom);
                await sleep(500);
            }
            if (call.status === voip.CallStatus.Ended) throw new Error("call-link ended before admission");
            console.log("[PLAYGRUP JOINED]", { attempt, status: call.status });
            return { call, link };
        } catch (err) {
            lastError = err;
            console.error("[PLAYGRUP JOIN RETRY]", attempt, err?.message || err);
            await call?.hangup().catch(() => {});
            if (!/ended before admission|media offer/i.test(String(err?.message || err)) || attempt === 3) throw err;
            await sleep(1500 * attempt);
        }
    }
    throw lastError || new Error("Gagal masuk voice chat");
}

function getCallManager(sock, voip) {
    if (managerMap.has(sock)) return managerMap.get(sock);
    const origRepo = sock.signalRepository;
    const wrappedRepo = origRepo ? new Proxy(origRepo, {
        get(target, prop) {
            if (prop === "encryptMessage") {
                return async ({ jid, data }) => {
                    try {
                        return await target.encryptMessage({ jid, data: Buffer.isBuffer(data) ? data : Buffer.from(data) });
                    } catch (err) {
                        console.error("[PLAYGRUP ENCRYPT ERR]", jid, err?.message || err);
                        throw err;
                    }
                };
            }
            const val = target[prop];
            return typeof val === "function" ? val.bind(target) : val;
        }
    }) : origRepo;
    const wrappedSock = new Proxy(sock, {
        get(target, prop) {
            if (prop === "getStatus") return () => (target.ws?.isOpen ? "open" : "close");
            if (prop === "signalRepository") return wrappedRepo;
            if (prop === "onUnexpectedError") {
                return (err, ctx) => {
                    console.error("[PLAYGRUP UNEXPECTED ERR]", ctx, err?.message || err);
                    return target.onUnexpectedError?.(err, ctx);
                };
            }
            const val = target[prop];
            return typeof val === "function" ? val.bind(target) : val;
        }
    });
    const manager = voip.createCallManager(wrappedSock);
    managerMap.set(sock, manager);
    return manager;
}

module.exports = {
    name: "Play Grup",
    command: ["playgrup", "playgroup", "stopgrup", "stopgroup"],
    category: "Group",
    description: "Putar lagu di voice chat grup",
    groupOnly: true,
    adminOnly: true,
    _setVoipLoader(loader) { voipLoader = loader; },
    _setAudioResolver(resolver) { audioResolver = resolver; },
    _activeCalls: activeCalls,

    async run(sock, m, { text, prefix, command }) {
        const cmd = String(command || "").toLowerCase();
        const query = String(text || "").trim();
        if (cmd === "stopgrup" || cmd === "stopgroup") {
            const entry = activeCalls.get(m.chat);
            if (!entry) return m.reply("Tidak ada playgrup aktif di grup ini.");
            await entry.call?.hangup().catch(() => {});
            await entry.cleanup();
            return m.reply("Playgrup dihentikan.");
        }
        if (!query) {
            return m.reply(`*PLAY GRUP*\n\n• ${prefix}playgrup <judul / link YouTube>\n• ${prefix}stopgrup\n\nContoh: ${prefix}playgrup Meu Amor`);
        }
        if (activeCalls.has(m.chat)) return m.reply(`Masih ada playgrup aktif. Ketik ${prefix}stopgrup dulu.`);
        await m.react("⏳");
        const audioPath = path.join(os.tmpdir(), `playgrup-${process.pid}-${Date.now()}.mp3`);
        let call = null;
        let player = null;
        let cleaned = false;
        const cleanup = async () => {
            if (cleaned) return;
            cleaned = true;
            activeCalls.delete(m.chat);
            try { player?.stop(); } catch {}
            await fs.promises.unlink(audioPath).catch(() => {});
        };
        try {
            const track = await resolveAudioTrack(query);
            const audioBuffer = track.buffer || await downloadAudioBuffer(track.downloadUrl);
            await fs.promises.writeFile(audioPath, audioBuffer);
            const voip = await loadVoip();
            const calls = getCallManager(sock, voip);
            await calls.ready;
            const joined = await joinHeldCallLink(calls, voip);
            call = joined.call;
            const link = joined.link;
            activeCalls.set(m.chat, { call, cleanup, link });
            player = voip.createAudioPlayer();
            const resource = voip.createAudioResource(audioPath);
            call.subscribe(player);
            player.play(resource);
            await m.reply(`Voice chat tertahan aktif, lagu langsung diputar walau belum ada yang gabung.\nLagu: ${track.title || query}\nGabung: ${link.url}\nBerhenti: ${prefix}stopgrup`);
            await m.react("✅");
            player.once(voip.AudioPlayerStatus.Idle, async () => {
                await call?.hangup().catch(() => {});
                await cleanup();
            });
            call.on("stateChange", async (_from, to) => {
                if (to.status === voip.CallStatus.Ended) await cleanup();
            });
        } catch (err) {
            await call?.hangup().catch(() => {});
            await cleanup();
            console.error("[PLAYGRUP ERROR]", err);
            await m.react("❌");
            return m.reply(`Gagal playgrup: ${err?.message || err}`);
        }
    }
};
