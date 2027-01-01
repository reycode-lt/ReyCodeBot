/*
 * Nama Plugins: lirikvid
 * Creator: Revinza
 * Type: Plugins Universal (CJS)
 * note: sesuaikan sendiri kalau ada yang kurang
 * bantu share ke group/saluran kalian
 * sumber: https://whatsapp.com/channel/0029VbAA2N8LikgGzgo5Nu1c
 * snippets: https://raw.githubusercontent.com/vinzxyz/snippets/main/lirikvid.js
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const axios = {
  async get(url, opts = {}) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(opts.params || {})) u.searchParams.set(k, v);
    const res = await fetch(u, {
      headers: opts.headers || {},
      signal: AbortSignal.timeout(opts.timeout || 30000)
    });
    let data = opts.responseType === "arraybuffer" ? Buffer.from(await res.arrayBuffer()) : await res.text();
    if (typeof data === "string" && String(res.headers.get("content-type") || "").includes("json")) {
      try {
        data = JSON.parse(data);
      } catch {}
    }
    if (!res.ok && !opts.validateStatus) throw new Error("HTTP " + res.status);
    return {
      data,
      status: res.status,
      headers: Object.fromEntries(res.headers)
    };
  },
  async post(url, body, opts = {}) {
    const res = await fetch(url, {
      method: "POST",
      headers: opts.headers || {},
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeout || 30000)
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    if (!res.ok && !opts.validateStatus) throw new Error("HTTP " + res.status);
    return {
      data,
      status: res.status,
      headers: Object.fromEntries(res.headers)
    };
  }
};
const YOUTUBE_ID_REGEX = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/;
let CACHE_DIR = path.join(process.cwd(), "database", "cache", "audio");
try {
  fs.mkdirSync(CACHE_DIR, {
    recursive: true
  });
} catch {
  CACHE_DIR = path.join(require("os").tmpdir(), "lirikvid-cache");
  try {
    fs.mkdirSync(CACHE_DIR, {
      recursive: true
    });
  } catch {}
}
const CACHE_MAX_FILES = 50;
const CACHE_MAX_BYTES = 150 * 1024 * 1024;
const CACHE_MAX_ITEM = 25 * 1024 * 1024;
const CACHE_MIN_ITEM = 10 * 1024;
const CACHE_ALIAS_TTL = 30 * 24 * 3600 * 1000;
const audioCache = (() => {
  const P = (...a) => path.join(CACHE_DIR, ...a);
  const safe = k => String(k || "").replace(/[^\w-]/g, "");
  const norm = q => String(q).toLowerCase().replace(/\s+/g, " ").trim();
  const aliasPath = (ns, q) => P(`q-${crypto.createHash("sha1").update(`${ns}|${norm(q)}`).digest("hex").slice(0, 24)}.json`);
  const readJson = async f => {
    try {
      return JSON.parse(await fs.promises.readFile(f, "utf8"));
    } catch {
      return null;
    }
  };
  const rm = (...files) => Promise.all(files.map(f => fs.promises.unlink(f).catch(() => null)));
  const rmKey = key => rm(P(`${key}.mp3`), P(`${key}.json`), P(`${key}.jpg`));
  async function get(key) {
    key = safe(key);
    if (!key) return null;
    const meta = await readJson(P(`${key}.json`));
    if (!meta) return null;
    try {
      const audio = await fs.promises.readFile(P(`${key}.mp3`));
      if (audio.length < CACHE_MIN_ITEM) throw new Error("cache rusak");
      const now = new Date();
      fs.promises.utimes(P(`${key}.mp3`), now, now).catch(() => null);
      const thumb = await fs.promises.readFile(P(`${key}.jpg`)).catch(() => null);
      return {
        key,
        meta,
        audio,
        thumb
      };
    } catch {
      await rmKey(key);
      return null;
    }
  }
  async function alias(ns, q, key) {
    key = safe(key);
    if (!key || !norm(q)) return;
    await fs.promises.writeFile(aliasPath(ns, q), JSON.stringify({
      key
    }));
  }
  async function findByQuery(ns, q) {
    if (!norm(q)) return null;
    const a = await readJson(aliasPath(ns, q));
    if (!a?.key) return null;
    const hit = await get(a.key);
    if (!hit) await rm(aliasPath(ns, q));
    return hit;
  }
  async function prune() {
    const names = await fs.promises.readdir(CACHE_DIR).catch(() => []);
    const now = Date.now();
    const items = [];
    for (const f of names) {
      const st = await fs.promises.stat(P(f)).catch(() => null);
      if (!st) continue;
      if (f.startsWith("q-")) {
        if (now - st.mtimeMs > CACHE_ALIAS_TTL) await rm(P(f));
        continue;
      }
      if (f.endsWith(".mp3")) {
        items.push({
          key: f.slice(0, -4),
          size: st.size,
          t: st.mtimeMs
        });
      }
    }
    items.sort((a, b) => a.t - b.t);
    let total = items.reduce((n, i) => n + i.size, 0);
    let count = items.length;
    for (const it of items) {
      if (count <= CACHE_MAX_FILES && total <= CACHE_MAX_BYTES) break;
      await rmKey(it.key);
      total -= it.size;
      count--;
    }
  }
  async function save({
    ns,
    key,
    meta,
    audio,
    thumb,
    queries = []
  }) {
    key = safe(key);
    if (!key || !Buffer.isBuffer(audio) || audio.length < CACHE_MIN_ITEM || audio.length > CACHE_MAX_ITEM) {
      return false;
    }
    const tmp = P(`${key}.mp3.tmp-${process.pid}-${Date.now()}`);
    await fs.promises.writeFile(tmp, audio);
    await fs.promises.rename(tmp, P(`${key}.mp3`));
    if (Buffer.isBuffer(thumb) && thumb.length > 1000) {
      await fs.promises.writeFile(P(`${key}.jpg`), thumb);
    }
    await fs.promises.writeFile(P(`${key}.json`), JSON.stringify(meta || {}));
    for (const q of queries) await alias(ns, q, key);
    await prune();
    return true;
  }
  return {
    get,
    alias,
    findByQuery,
    save
  };
})();
const ytKey = id => id ? `yt-${id}` : null;
function extractVideoId(url) {
  return String(url || "").match(YOUTUBE_ID_REGEX)?.[1] || null;
}
function formatNumber(num = 0) {
  if (num >= 1e9) return (num / 1e9).toFixed(1) + "B";
  if (num >= 1e6) return (num / 1e6).toFixed(1) + "M";
  if (num >= 1e3) return (num / 1e3).toFixed(1) + "K";
  return String(num);
}
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MIN_AUDIO_BYTES = 50 * 1024;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const sleep = ms => new Promise(r => setTimeout(r, ms));
function audioMagicOk(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  const head = buf.subarray(0, 4).toString("latin1");
  if (head === "ID3" || head === "OggS" || head === "RIFF") return true;
  if (buf.subarray(4, 8).toString("latin1") === "ftyp") return true;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  return false;
}
function validateAudio(buf, {
  min = MIN_AUDIO_BYTES
} = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < min) throw new Error("audio kosong/terlalu kecil");
  if (buf.length > MAX_AUDIO_BYTES) throw new Error("audio kegedean (>25 MB)");
  if (!audioMagicOk(buf)) throw new Error("hasil download bukan audio");
  return buf;
}
async function withRetry(name, fn, attempts = 2) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < attempts - 1) await sleep(800 * (i + 1));
    }
  }
  throw new Error(`${name}: ${String(last?.message || last).slice(0, 140)}`);
}
function extractPageJson(html, markers) {
  for (const marker of markers) {
    let from = 0;
    while (true) {
      const i = html.indexOf(marker, from);
      if (i < 0) break;
      const start = html.indexOf("{", i + marker.length);
      if (start < 0) break;
      let depth = 0,
        inStr = false,
        esc = false,
        done = false;
      for (let j = start; j < html.length; j++) {
        const c = html[j];
        if (inStr) {
          if (esc) esc = false;else if (c === "\\") esc = true;else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;else if (c === "{") depth++;else if (c === "}") {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(start, j + 1));
            } catch {
              break;
            }
          }
        }
      }
      if (done) break;
      from = i + marker.length;
    }
  }
  return null;
}
function textOf(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (node.simpleText) return node.simpleText;
  if (Array.isArray(node.runs)) return node.runs.map(r => r.text || "").join("");
  return "";
}
function parseDuration(ts) {
  const parts = String(ts || "").split(":").map(n => parseInt(n, 10));
  if (parts.some(n => Number.isNaN(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}
async function searchYouTubeScrape(query) {
  const {
    data: html
  } = await axios.get("https://www.youtube.com/results", {
    family: 4,
    params: {
      search_query: query
    },
    timeout: 30000,
    headers: {
      "User-Agent": UA,
      "Accept-Language": "id-ID,id;q=0.9,en;q=0.8"
    }
  });
  const data = extractPageJson(String(html), ["var ytInitialData =", "ytInitialData ="]);
  const found = [];
  const seen = new Set();
  (function walk(node) {
    if (!node || typeof node !== "object" || found.length >= 20) return;
    const v = node.videoRenderer;
    if (v?.videoId && !seen.has(v.videoId)) {
      seen.add(v.videoId);
      const timestamp = (textOf(v.lengthText) || "-").replace(/\.(?=\d{2}\b)/g, ":");
      found.push({
        videoId: v.videoId,
        title: textOf(v.title) || query,
        author: textOf(v.ownerText) || textOf(v.longBylineText) || "-",
        timestamp,
        seconds: parseDuration(timestamp),
        views: parseInt(String(textOf(v.viewCountText)).replace(/[^\d]/g, ""), 10) || 0,
        ago: textOf(v.publishedTimeText) || "-",
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
        thumbnail: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`
      });
    }
    for (const child of Object.values(node)) walk(child);
  })(data);
  if (found.length) return found.slice(0, 20);
  const ids = [...new Set([...String(html).matchAll(/"videoId":"([\w-]{11})"/g)].map(m => m[1]))].slice(0, 8);
  return ids.map(id => ({
    videoId: id,
    title: query,
    author: "-",
    timestamp: "-",
    seconds: 0,
    views: 0,
    ago: "-",
    url: `https://www.youtube.com/watch?v=${id}`,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
  }));
}
async function scrapeWatchPage(videoId) {
  const {
    data: html
  } = await axios.get("https://www.youtube.com/watch", {
    family: 4,
    params: {
      v: videoId
    },
    timeout: 30000,
    headers: {
      "User-Agent": UA,
      "Accept-Language": "en-US,en;q=0.9"
    }
  });
  const pr = extractPageJson(String(html), ["var ytInitialPlayerResponse =", "ytInitialPlayerResponse ="]);
  if (!pr) throw new Error("halaman watch tidak terbaca (mungkin YouTube minta verifikasi IP ini)");
  const status = pr.playabilityStatus?.status;
  if (status && status !== "OK" && status !== "LOGIN_REQUIRED") {
    throw new Error(`video tidak bisa diputar dari server ini (${status})`);
  }
  const d = pr.videoDetails || {};
  return {
    visitorData: String(html).match(/"visitorData":"([^"]+)"/)?.[1] || null,
    title: d.title || null,
    author: d.author || null,
    seconds: parseInt(d.lengthSeconds, 10) || 0,
    audioFormats: (pr.streamingData?.adaptiveFormats || []).filter(f => String(f.mimeType || "").startsWith("audio/")).map(f => ({
      itag: f.itag,
      mimeType: f.mimeType,
      bitrate: f.bitrate,
      contentLength: Number(f.contentLength) || null
    }))
  };
}
const PLAYER_CLIENTS = [{
  name: "3",
  version: "20.10.38",
  context: {
    clientName: "ANDROID",
    clientVersion: "20.10.38",
    androidSdkVersion: 30,
    osName: "Android",
    osVersion: "11",
    hl: "en",
    gl: "US"
  }
}, {
  name: "5",
  version: "20.10.4",
  context: {
    clientName: "IOS",
    clientVersion: "20.10.4",
    deviceModel: "iPhone16,2",
    osName: "iOS",
    osVersion: "18.3.2.22D82",
    hl: "en",
    gl: "US"
  }
}];
async function downloadStreamChunked(url, total) {
  const parts = [];
  let offset = 0;
  let knownTotal = total || null;
  while (knownTotal === null || offset < knownTotal) {
    const akhir = knownTotal === null ? offset + 512 * 1024 - 1 : Math.min(offset + 512 * 1024 - 1, knownTotal - 1);
    let buf = null;
    for (let attempt = 0; attempt < 2 && !buf; attempt++) {
      const res = await axios.get(url, {
        family: 4,
        timeout: 60000,
        responseType: "arraybuffer",
        validateStatus: () => true,
        headers: {
          "User-Agent": UA,
          Range: `bytes=${offset}-${akhir}`
        }
      });
      if (res.status === 200 && offset === 0) return validateAudio(Buffer.from(res.data));
      if (res.status !== 206) {
        if (attempt === 0) continue;
        throw new Error(`CDN YouTube menolak stream (HTTP ${res.status}), IP server mungkin dibatasi`);
      }
      const cocok = String(res.headers["content-range"] || "").match(/bytes (\d+)-(\d+)\/(\d+)/);
      if (cocok) knownTotal = Number(cocok[3]);
      buf = Buffer.from(res.data);
      if (!buf.length) buf = null;
    }
    if (!buf) throw new Error("stream kosong");
    parts.push(buf);
    offset += buf.length;
    if (offset > MAX_AUDIO_BYTES) throw new Error("audio kegedean (>25 MB)");
    if (knownTotal === null && buf.length < 512 * 1024) break;
  }
  const audio = Buffer.concat(parts);
  if (knownTotal !== null && audio.length !== knownTotal) throw new Error("audio tidak terunduh utuh");
  return validateAudio(audio);
}
async function youtubeDirectAudio(video) {
  const watch = await scrapeWatchPage(video.videoId);
  if (watch.seconds > 900) throw new Error("lagu kepanjangan (>15 menit)");
  let lastErr = null;
  const clients = PLAYER_CLIENTS;
  for (const client of clients) {
    try {
      const {
        data: j
      } = await axios.post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        context: {
          client: {
            ...client.context,
            ...(watch.visitorData ? {
              visitorData: watch.visitorData
            } : {})
          }
        },
        videoId: video.videoId,
        playbackContext: {
          contentPlaybackContext: {
            html5Preference: "HTML5_PREF_WANTS"
          }
        },
        contentCheckOk: true,
        racyCheckOk: true
      }, {
        family: 4,
        timeout: 30000,
        headers: {
          "User-Agent": UA,
          "Content-Type": "application/json",
          "X-YouTube-Client-Name": client.name,
          "X-YouTube-Client-Version": client.version,
          ...(watch.visitorData ? {
            "X-Goog-Visitor-Id": watch.visitorData
          } : {}),
          Origin: "https://www.youtube.com"
        }
      });
      if (j?.playabilityStatus?.status && j.playabilityStatus.status !== "OK") {
        throw new Error(`YouTube menolak (${j.playabilityStatus.status})`);
      }
      const formats = (j?.streamingData?.adaptiveFormats || []).filter(f => String(f.mimeType || "").startsWith("audio/") && f.url).filter(f => !f.contentLength || Number(f.contentLength) <= MAX_AUDIO_BYTES).sort((a, b) => {
        const mp4 = f => String(f.mimeType).includes("mp4") ? 1 : 0;
        if (mp4(b) !== mp4(a)) return mp4(b) - mp4(a);
        return Math.min(Number(b.bitrate || 0), 192000) - Math.min(Number(a.bitrate || 0), 192000);
      });
      if (!formats.length) throw new Error("stream audio tidak tersedia dari YouTube");
      let fmtErr = null;
      for (const format of formats.slice(0, 3)) {
        try {
          const audio = await downloadStreamChunked(format.url, Number(format.contentLength) || null);
          return {
            audio,
            title: watch.title || j.videoDetails?.title,
            author: watch.author,
            provider: "scrape YouTube langsung"
          };
        } catch (e) {
          fmtErr = e;
          if (/HTTP 403/.test(e?.message || "")) break;
        }
      }
      throw fmtErr || new Error("semua format audio ditolak CDN YouTube");
    } catch (e) {
      lastErr = e;
      if (/HTTP 403/.test(e?.message || "")) break;
    }
  }
  throw lastErr || new Error("gagal mengambil audio dari YouTube");
}
async function getAudioBuffer(video) {
  return youtubeDirectAudio(video);
}
async function getThumb(video) {
  const urls = [video.videoId ? `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg` : null, video.thumbnail].filter(Boolean);
  for (const u of urls) {
    try {
      const res = await axios.get(u, {
        family: 4,
        responseType: "arraybuffer",
        timeout: 15000
      });
      const buf = Buffer.from(res.data);
      if (buf.length > 1000) return buf;
    } catch {}
  }
  return null;
}
const QUERY_STOPWORDS = new Set(["lagu", "music", "musik", "official", "audio", "video", "lirik", "lyrics", "lyric", "full", "bass", "viral", "tiktok", "terbaru", "download", "mp3", "hd", "hq", "yang", "dan", "the", "a", "an"]);
const JUNK_TITLE_WORDS = ["challenge", "gift", "unboxing", "reaction", "prank", "gameplay", "tutorial", "shorts", "karaoke", "instrumental", "sped up", "nightcore", "ringtone", "meme", "compilation funny"];
function titleTokens(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(t => t.length >= 2);
}
function queryTokens(query) {
  const all = titleTokens(query);
  const meaningful = all.filter(t => !QUERY_STOPWORDS.has(t));
  return meaningful.length ? meaningful : all;
}
function relevance(query, video) {
  const wanted = [...new Set(queryTokens(query))];
  if (!wanted.length) return 1;
  const author = typeof video?.author === "string" ? video.author : video?.author?.name;
  const haystack = new Set([...titleTokens(video?.title), ...titleTokens(author)]);
  const matched = wanted.filter(t => haystack.has(t)).length;
  return matched / wanted.length;
}
function scoreVideo(query, video, index, wantLong) {
  const rel = relevance(query, video);
  let score = rel * 100 - index * 1.5;
  const title = String(video?.title || "").toLowerCase();
  const wanted = new Set(queryTokens(query));
  for (const junk of JUNK_TITLE_WORDS) {
    if (title.includes(junk) && ![...wanted].some(t => junk.includes(t))) {
      score -= 25;
    }
  }
  if (/\b(official audio|official music video|official video|audio only)\b/.test(title)) {
    score += 6;
  }
  const seconds = Number(video?.seconds) || 0;
  if (wantLong) {
    if (seconds >= 600) score += 8;else if (seconds > 0 && seconds < 120) score -= 15;
  } else if (seconds >= 60 && seconds <= 600) {
    score += 8;
  } else if (seconds > 900) {
    score -= 20;
  } else if (seconds > 0 && seconds < 45) {
    score -= 20;
  }
  score += Math.min(5, Math.log10((Number(video?.views) || 0) + 1));
  return score;
}
function pickVideos(query, videos, limit = 3) {
  const wantLong = /\b(dj|mix|mixtape|full album|nonstop)\b/i.test(query);
  return [...videos].map((video, index) => ({
    video,
    score: scoreVideo(query, video, index, wantLong)
  })).sort((a, b) => b.score - a.score).slice(0, limit).map(x => x.video);
}
function pickVideo(query, videos) {
  return pickVideos(query, videos, 1)[0];
}
function buildCaption(info) {
  return `🎵 *NOW PLAYING*\n\n` + `📌 *Judul:* ${info.title}\n` + `👤 *Channel:* ${info.author || "-"}\n` + `⏱️ *Durasi:* ${info.timestamp || "-"}\n` + `👀 *Views:* ${formatNumber(info.views)}\n` + `📅 *Upload:* ${info.ago || "-"}\n\n` + `🔗 *YouTube:* ${info.url}`;
}
async function fetchYouTube(query, deps = {}) {
  const cache = deps.audioCache || audioCache;
  const linkedId = extractVideoId(query);
  let hit = linkedId ? null : await cache.findByQuery("yt", query);
  if (hit && queryTokens(query).length >= 1 && relevance(query, hit.meta) < 0.34) hit = null;
  if (hit) {
    const info = {
      source: "youtube",
      ...hit.meta
    };
    return {
      info,
      audio: hit.audio,
      thumb: hit.thumb,
      caption: buildCaption(info)
    };
  }
  let candidates;
  if (linkedId) {
    candidates = [{
      videoId: linkedId,
      title: query,
      author: "-",
      timestamp: "-",
      url: `https://www.youtube.com/watch?v=${linkedId}`,
      thumbnail: `https://i.ytimg.com/vi/${linkedId}/hqdefault.jpg`
    }];
  } else {
    const searchFn = deps.searchYouTubeScrape || searchYouTubeScrape;
    const queries = [...new Set([query, query + " audio"])];
    const byId = new Map();
    for (const q of queries) {
      try {
        for (const v of await searchFn(q)) if (v.videoId && !byId.has(v.videoId)) byId.set(v.videoId, v);
      } catch {}
      if (byId.size >= 16) break;
    }
    const videos = [...byId.values()];
    if (!videos.length) throw new Error("Lagu/video tidak ditemukan");
    candidates = pickVideos(query, videos, 3);
  }
  let lastError;
  for (const video of candidates) {
    const info = {
      source: "youtube",
      videoId: video.videoId,
      title: video.title,
      author: video.author?.name || video.author || "-",
      timestamp: video.timestamp || "-",
      views: video.views || 0,
      ago: video.ago || "-",
      url: video.url || `https://www.youtube.com/watch?v=${video.videoId}`,
      thumbnail: video.thumbnail
    };
    const key = ytKey(info.videoId);
    const cached = key ? await cache.get(key) : null;
    if (cached) {
      cache.alias("yt", query, key).catch(() => null);
      const hitInfo = {
        source: "youtube",
        ...cached.meta
      };
      return {
        info: hitInfo,
        audio: cached.audio,
        thumb: cached.thumb,
        caption: buildCaption(hitInfo)
      };
    }
    try {
      const [result, thumb] = await Promise.all([(deps.getAudioBuffer || getAudioBuffer)(video), (deps.getThumb || getThumb)(video)]);
      if (key) {
        cache.save({
          ns: "yt",
          key,
          meta: info,
          audio: result.audio,
          thumb,
          queries: [query]
        }).catch(e => console.error("[PLAY CACHE]", e.message));
      }
      return {
        info,
        audio: result.audio,
        thumb,
        caption: buildCaption(info),
        provider: result.provider
      };
    } catch (e) {
      console.error("[PLAY kandidat]", video.videoId, e?.message || e);
      lastError = e;
    }
  }
  throw lastError || new Error("Gagal mengambil audio.");
}
let scClientIdCache = null;
async function soundCloudClientId() {
  if (scClientIdCache) return scClientIdCache;
  const {
    data: html
  } = await axios.get("https://soundcloud.com/", {
    timeout: 30000,
    headers: {
      "User-Agent": UA
    }
  });
  const scripts = [...String(html).matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js/g)].map(m => m[0]).reverse();
  for (const src of scripts) {
    try {
      const {
        data: js
      } = await axios.get(src, {
        timeout: 30000,
        headers: {
          "User-Agent": UA
        }
      });
      const m = String(js).match(/client_id:"([a-zA-Z0-9]{32})"/);
      if (m) {
        scClientIdCache = m[1];
        return m[1];
      }
    } catch {}
  }
  throw new Error("client SoundCloud tidak ketemu");
}
async function fetchCanonical(query) {
  try {
    const res = await fetch("https://itunes.apple.com/search?media=music&entity=song&limit=10&term=" + encodeURIComponent(query), {
      headers: {
        "User-Agent": UA
      }
    });
    if (!res.ok) return null;
    const j = await res.json();
    const items = (j.results || []).filter(i => i.trackName && i.artistName).map(i => ({
      i,
      score: relevance(query, {
        title: i.trackName,
        author: i.artistName
      }) * 100 - (/acoustic|live|remix|cover|karaoke|instrumental/i.test(`${i.trackName} ${i.collectionName || ""}`) ? 30 : 0)
    })).sort((a, b) => b.score - a.score);
    if (!items.length || items[0].score < 50) return null;
    const i = items[0].i;
    return {
      title: i.trackName,
      artist: i.artistName,
      duration: Number(i.trackTimeMillis) > 0 ? Number(i.trackTimeMillis) / 1000 : 0
    };
  } catch {
    return null;
  }
}
async function fetchSoundCloudCandidates(query, limit = 4) {
  const cid = await soundCloudClientId();
  const searches = [query];
  const byId = new Map();
  for (const q2 of searches) {
    const {
      data: j2
    } = await axios.get("https://api-v2.soundcloud.com/search/tracks", {
      timeout: 30000,
      headers: {
        "User-Agent": UA
      },
      params: {
        q: q2,
        client_id: cid,
        limit: 20
      }
    }).catch(() => ({
      data: {}
    }));
    for (const t of j2.collection || []) if (!byId.has(t.id)) byId.set(t.id, t);
  }
  const j = {
    collection: [...byId.values()]
  };
  const q = String(query || "").toLowerCase();
  const junk = ["remix", "slowed", "reverb", "sped up", "nightcore", "karaoke", "instrumental", "backing track", "cover", "live", "acoustic", "dj ", "breakbeat", "funkot", "koplo", "keroncong", "guitar", "acapella", "edit audio", "looped", "chip", "pitched", "demo", "music video", "official video", "rearrangement", "mashup", "tribute"];
  const cands = (j.collection || []).filter(t => t.duration >= 60000 && t.duration <= 900000).map(t => {
    const plain = (t.media?.transcodings || []).filter(x => x.format?.protocol === "hls" || x.format?.protocol === "progressive");
    let score = relevance(query, {
      title: t.title,
      author: ""
    }) * 100 + relevance(query, {
      title: "",
      author: t.user?.username
    }) * 10;
    const name = `${t.title || ""} ${t.user?.username || ""}`.toLowerCase();
    for (const w of junk) if (name.includes(w) && !q.includes(w)) score -= 35;
    return {
      t,
      plain,
      score
    };
  }).filter(c => c.plain.length && c.score >= 40).sort((a, b) => b.score - a.score).slice(0, 6);
  const results = [];
  let lastErr = null;
  for (const {
    t,
    plain,
    score
  } of cands) {
    if (results.length >= limit) break;
    try {
      const tr = plain.find(x => x.format.protocol === "progressive") || plain.find(x => x.quality === "sq" && String(x.format.mime_type).includes("mp4")) || plain.find(x => String(x.format.mime_type).includes("mp4")) || plain[0];
      const sep = tr.url.includes("?") ? "&" : "?";
      const {
        data: resolved
      } = await axios.get(`${tr.url}${sep}client_id=${cid}`, {
        timeout: 30000,
        headers: {
          "User-Agent": UA
        }
      });
      if (!resolved?.url) throw new Error("stream SoundCloud tidak tersedia");
      let audio;
      if (tr.format.protocol === "progressive") {
        const {
          data
        } = await axios.get(resolved.url, {
          timeout: 120000,
          responseType: "arraybuffer",
          headers: {
            "User-Agent": UA
          }
        });
        audio = validateAudio(Buffer.from(data));
      } else {
        const {
          data: m3u
        } = await axios.get(resolved.url, {
          timeout: 30000,
          headers: {
            "User-Agent": UA
          }
        });
        const lines = String(m3u).split(/\r?\n/);
        const segs = [];
        for (const line of lines) {
          const map = line.match(/#EXT-X-MAP:URI="([^"]+)"/);
          if (map) segs.push(new URL(map[1], resolved.url).href);else if (line && !line.startsWith("#")) segs.push(new URL(line.trim(), resolved.url).href);
        }
        if (!segs.length) throw new Error("segmen HLS kosong");
        const parts = [];
        for (const seg of segs) {
          const {
            data
          } = await axios.get(seg, {
            timeout: 60000,
            responseType: "arraybuffer",
            headers: {
              "User-Agent": UA
            }
          });
          parts.push(Buffer.from(data));
          if (parts.reduce((a, b) => a + b.length, 0) > MAX_AUDIO_BYTES) {
            throw new Error("audio kegedean (>25 MB)");
          }
        }
        audio = validateAudio(Buffer.concat(parts));
      }
      const secs = Math.round(t.duration / 1000);
      const info = {
        source: "soundcloud",
        title: t.title,
        author: t.user?.username || "-",
        channel: t.user?.username || "-",
        timestamp: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`,
        views: t.playback_count || 0,
        ago: "-",
        url: t.permalink_url || "",
        thumbnail: t.artwork_url ? t.artwork_url.replace("-large", "-t500x500") : null
      };
      let thumb = null;
      if (info.thumbnail) {
        const tRes = await fetch(info.thumbnail).catch(() => null);
        if (tRes?.ok) thumb = Buffer.from(await tRes.arrayBuffer());
      }
      results.push({
        info,
        audio,
        thumb,
        caption: buildCaption(info),
        provider: "SoundCloud publik",
        score
      });
    } catch (e) {
      lastErr = e;
    }
  }
  if (!results.length) throw lastErr || new Error("SoundCloud tidak punya versi full yang cocok");
  return results;
}
async function fetchPreviewFallback(query) {
  const res = await fetch("https://itunes.apple.com/search?media=music&entity=song&limit=10&term=" + encodeURIComponent(query), {
    headers: {
      "User-Agent": UA
    }
  });
  if (!res.ok) throw new Error("preview tidak tersedia");
  const j = await res.json();
  const q = String(query || "").toLowerCase();
  const items = (j.results || []).filter(item => item.previewUrl).map(item => {
    let score = relevance(query, {
      title: item.trackName,
      author: item.artistName
    }) * 100;
    const name = `${item.trackName || ""} ${item.collectionName || ""}`.toLowerCase();
    for (const junk of ["acoustic", "live", "remix", "cover", "karaoke", "instrumental", "sped up", "nightcore"]) {
      if (name.includes(junk) && !q.includes(junk)) score -= 30;
    }
    return {
      item,
      score
    };
  }).sort((a, b) => b.score - a.score).map(o => o.item);
  for (const item of items) {
    try {
      const a = await fetch(item.previewUrl, {
        headers: {
          "User-Agent": UA
        }
      });
      if (!a.ok) continue;
      const audio = Buffer.from(await a.arrayBuffer());
      validateAudio(audio, {
        min: 50 * 1024
      });
      let thumb = null;
      const art = String(item.artworkUrl100 || "").replace("100x100", "600x600");
      if (art) {
        const t = await fetch(art).catch(() => null);
        if (t?.ok) thumb = Buffer.from(await t.arrayBuffer());
      }
      const info = {
        source: "preview",
        title: item.trackName || query,
        author: item.artistName || "-",
        channel: item.artistName || "-",
        timestamp: "0:30",
        views: 0,
        ago: "-",
        url: item.trackViewUrl || "",
        thumbnail: art || null,
        fullDuration: Number(item.trackTimeMillis) > 0 ? Number(item.trackTimeMillis) / 1000 : 0
      };
      return {
        info,
        audio,
        thumb,
        caption: buildCaption(info),
        provider: "preview publik",
        preview: true
      };
    } catch {}
  }
  throw new Error("preview tidak tersedia");
}
async function fetchSoundCloud(query) {
  return (await fetchSoundCloudCandidates(query, 1))[0];
}
async function fetchPlayCandidates(query, deps = {}) {
  query = String(query || "").trim();
  try {
    return [await fetchYouTube(query, deps)];
  } catch (e) {
    console.error("[PLAY YouTube gagal, coba SoundCloud]", e?.message || e);
  }
  try {
    return await fetchSoundCloudCandidates(query, 8);
  } catch (e) {
    console.error("[PLAY fallback preview]", e?.message || e);
  }
  return [await fetchPreviewFallback(query)];
}
async function fetchPlay(query, deps = {}) {
  query = String(query || "").trim();
  try {
    return await fetchYouTube(query, deps);
  } catch (e) {
    console.error("[PLAY YouTube gagal, coba SoundCloud]", e?.message || e);
    try {
      return await fetchSoundCloud(query);
    } catch (e2) {
      console.error("[PLAY fallback preview]", e2?.message || e2);
    }
    try {
      return await fetchPreviewFallback(query);
    } catch {
      throw new Error("Lagunya lagi nggak bisa diambil. Coba judul + nama artisnya ya.");
    }
  }
}
const os = require("os");
const {
  execFile
} = require("child_process");
function ffmpegBin() {
  if (process.env.LIRIKVID_FFMPEG_BIN) return process.env.LIRIKVID_FFMPEG_BIN;
  try {
    return require("ffmpeg-static") || "ffmpeg";
  } catch {
    return "ffmpeg";
  }
}
let ffmpegCapsCache = null;
function ffmpegCaps() {
  if (ffmpegCapsCache) return ffmpegCapsCache;
  ffmpegCapsCache = (async () => {
    const probe = args => new Promise(resolve => {
      execFile(ffmpegBin(), args, { timeout: 30000, maxBuffer: 8 * 1024 * 1024 }, (e, stdout) => resolve(String(stdout || "")));
    });
    const [filtersText, encodersText] = await Promise.all([
      probe(["-hide_banner", "-filters"]),
      probe(["-hide_banner", "-encoders"])
    ]);
    const filters = new Set();
    for (const line of filtersText.split(/\r?\n/)) {
      const m = line.match(/^\s*[A-Z.]{2,3}\s+(\S+)\s/);
      if (m) filters.add(m[1]);
    }
    const encoders = new Set();
    for (const line of encodersText.split(/\r?\n/)) {
      const m = line.match(/^\s*[A-Z.]{6}\s+(\S+)\s/);
      if (m) encoders.add(m[1]);
    }
    if (process.env.LIRIKVID_FORCE_BASIC === "1") {
      for (const f of ["geq", "drawtext", "vignette", "gblur", "drawbox", "eq", "ass", "subtitles", "rotate"]) filters.delete(f);
    }
    return { filters, encoders };
  })();
  return ffmpegCapsCache;
}
function friendlyError(e) {
  const msg = String(e?.message || e || "");
  if (/filter|ffmpeg|encoder|libx264|invalid argument|no such filter|error initializing|conversion failed/i.test(msg)) {
    return "Render videonya lagi bermasalah di server. Coba lagi sebentar ya.";
  }
  if (msg.length > 180) return "Gagal membuat video lirik. Coba judul + nama artisnya ya.";
  return msg || "Gagal membuat video lirik.";
}
function run(cmd, args, timeoutMs = 600000) {
  return new Promise((resolve, reject) => {
    execFile(cmd === "ffmpeg" ? ffmpegBin() : cmd, args, {
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024
    }, (e, stdout, stderr) => {
      if (e) reject(new Error(String(stderr || e.message).slice(-800)));else resolve(stdout);
    });
  });
}
function parseLrc(lrc) {
  let offsetMs = 0;
  const entries = [];
  for (const raw of String(lrc || "").split(/\r?\n/)) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) {
      offsetMs = Number(off[1]) || 0;
      continue;
    }
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").replace(/<\d+:\d+(?:\.\d+)?>/g, "").trim();
    for (const m of stamps) {
      entries.push({
        t: Number(m[1]) * 60 + Number(m[2]),
        text
      });
    }
  }
  entries.sort((a, b) => a.t - b.t);
  const lines = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.text) continue;
    const nextT = i + 1 < entries.length ? entries[i + 1].t : e.t + 5;
    lines.push({
      t: Math.max(0, e.t - offsetMs / 1000),
      end: Math.max(0, nextT - offsetMs / 1000),
      text: e.text
    });
  }
  return lines;
}
function cleanTitle(title) {
  return String(title || "").replace(/\[[^\]]*\]|\([^)]*(official|video|audio|lyrics?|mv|hd)[^)]*\)/gi, " ").replace(/\s+/g, " ").trim();
}
function stripFeat(text) {
  return String(text || "").replace(/\b(feat\.?|ft\.?|featuring)\b.*$/i, " ").replace(/\s+/g, " ").trim();
}
function cleanLyricText(text) {
  return stripFeat(String(text || "").replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, " ").replace(/#\S+/g, " ").replace(/["“”]/g, " ")).replace(/\s+/g, " ").trim();
}
function titleParts(title) {
  const clean = cleanLyricText(cleanTitle(title));
  const parts = clean.split(/\s+[-–—|:]\s+/).map(x => cleanLyricText(x)).filter(x => x.length >= 3);
  const sorted = [...parts].sort((a, b) => titleTokens(b).length - titleTokens(a).length);
  return [...new Set([...sorted, clean].filter(Boolean))];
}
function tokenCoverage(wantedText, hayText) {
  const wanted = [...new Set(queryTokens(wantedText))];
  if (!wanted.length) return 0;
  const hay = new Set(titleTokens(hayText));
  return wanted.filter(t => hay.has(t)).length / wanted.length;
}
function lyricSearchUrls(query, title, artist) {
  const parts = titleParts(title);
  const clean = parts[0] || "";
  const q = cleanLyricText(query);
  const qTokens = q.split(" ").filter(Boolean);
  const qShort = qTokens.length > 3 ? qTokens.slice(0, -1).join(" ") : "";
  const urls = [];
  const seen = new Set();
  const add = url => {
    if (url && !seen.has(url) && urls.length < 10) {
      seen.add(url);
      urls.push(url);
    }
  };
  const byTrack = (track, art) => {
    if (!track) return;
    const u = new URL("https://lrclib.net/api/search");
    u.searchParams.set("track_name", track);
    if (art) u.searchParams.set("artist_name", art);
    add(u.href);
  };
  const byQuery = text => {
    if (text) add("https://lrclib.net/api/search?q=" + encodeURIComponent(text));
  };
  byTrack(clean, artist);
  byTrack(clean, "");
  if (artist && clean) byQuery(`${artist} ${clean}`);
  byQuery(clean);
  for (const part of parts.slice(1)) byTrack(part, "");
  byQuery(q);
  byQuery(qShort);
  if (artist && q) byQuery(`${q} ${artist}`);
  byTrack(q, artist);
  byTrack(qShort, "");
  return urls;
}
const lrclibCache = new Map();
async function lrclibSearch(url) {
  const hit = lrclibCache.get(url);
  if (hit && Date.now() - hit.at < 600000) return hit.list;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "lirikvid"
      },
      signal: AbortSignal.timeout(15000)
    }).catch(() => null);
    if (res && res.ok) {
      const list = await res.json().catch(() => []);
      const arr = Array.isArray(list) ? list : [];
      lrclibCache.set(url, { at: Date.now(), list: arr });
      return arr;
    }
    if (res && res.status !== 429 && res.status < 500) return [];
    if (attempt === 0) await sleep(1200);
  }
  return [];
}
async function fetchLyrics(query, title, opts = {}) {
  const artist = String(opts.artist || "").trim();
  const audioDuration = Number(opts.audioDuration) || 0;
  const clean = cleanTitle(title);
  const byId = new Map();
  const scoreOf = x => {
    const synced = Boolean(x.syncedLyrics);
    const plain = Boolean(x.plainLyrics);
    if (!synced && !plain) return null;
    const titleCov = tokenCoverage(clean || query, x.trackName);
    const trackCov = tokenCoverage(x.trackName, `${clean} ${query} ${artist}`);
    const queryCov = tokenCoverage(query, `${x.trackName} ${x.artistName}`);
    const artistCov = artist ? tokenCoverage(artist, x.artistName) : 0;
    const trackWeight = Math.min(1, titleTokens(x.trackName).length / 4);
    const rel = Math.max(titleCov * 0.95 + artistCov * 0.05, queryCov * 0.75, trackCov * trackWeight * 0.95, (titleCov + queryCov) / 2);
    let score = rel * 100 + (synced ? 30 : 8) + artistCov * 10;
    const candDur = Number(x.duration) || 0;
    let durationDiff = null;
    if (audioDuration > 40 && candDur >= 20) {
      durationDiff = Math.abs(candDur - audioDuration);
      score += durationDiff <= 3 ? 25 : durationDiff <= 8 ? 20 : durationDiff <= 15 ? 14 : durationDiff <= 30 ? 7 : durationDiff <= 60 ? 0 : durationDiff <= 120 ? -15 : -30;
    } else if (audioDuration > 40) {
      score -= 5;
    }
    const name = `${x.trackName || ""} ${x.albumName || ""}`.toLowerCase();
    const wantedText = `${query} ${title}`.toLowerCase();
    for (const junk of ["acoustic", "live", "remix", "cover", "karaoke", "instrumental"]) {
      if (name.includes(junk) && !wantedText.includes(junk)) score -= 15;
    }
    return { x, score, rel, synced, durationDiff };
  };
  for (const url of lyricSearchUrls(query, title, artist)) {
    const list = await lrclibSearch(url);
    for (const x of Array.isArray(list) ? list : []) {
      const key = x.id ?? `${x.trackName}|${x.artistName}|${x.duration}`;
      if (!byId.has(key)) byId.set(key, x);
    }
    const good = [...byId.values()].map(scoreOf).filter(Boolean).some(c => c.rel >= 0.8 && (c.durationDiff === null || c.durationDiff <= 15));
    if (good) break;
  }
  const ranked = [...byId.values()].map(scoreOf).filter(Boolean).sort((a, b) => b.score - a.score);
  for (const best of ranked) {
    if (best.rel < 0.34) continue;
    const x = best.x;
    if (best.synced) {
      const lines = parseLrc(x.syncedLyrics);
      if (lines.length >= 4) {
        return {
          lines,
          trackName: x.trackName,
          artistName: x.artistName,
          synced: true,
          duration: Number(x.duration) || 0,
          durationDiff: best.durationDiff,
          rel: best.rel,
          score: best.score
        };
      }
    }
    const raw = String(x.plainLyrics || "").split(/\r?\n/).map(t => t.trim()).filter(t => t && !/^\[[^\]]+\]$/.test(t)).slice(0, 100);
    if (raw.length >= 4) {
      const dur = audioDuration > 40 ? audioDuration : Number(x.duration) || raw.length * 4;
      const step = Math.max(2, dur / raw.length);
      const lines = raw.map((text, i) => ({
        t: i * step,
        end: (i + 1) * step,
        text
      }));
      return {
        lines,
        trackName: x.trackName,
        artistName: x.artistName,
        synced: false,
        duration: Number(x.duration) || 0,
        durationDiff: best.durationDiff,
        rel: best.rel,
        score: best.score
      };
    }
  }
  throw new Error("Liriknya nggak ketemu buat lagu itu. Coba judul + nama artisnya ya.");
}
const ID_WORDS = new Set(["aku", "kamu", "kau", "dia", "kita", "kami", "mereka", "dan", "yang", "tidak", "tak", "akan", "sudah", "belum", "masih", "lagi", "cinta", "sayang", "hati", "hidup", "pergi", "datang", "kembali", "selamanya", "untuk", "dengan", "tanpa", "di", "ke", "dari", "ini", "itu", "ada", "bisa", "ingin", "mau", "jangan", "semua", "karena", "saat", "ketika", "malam", "pagi", "rindu", "luka", "air", "mata", "dunia", "bersama", "sendiri", "terus", "hanya", "juga", "atau", "tapi", "namun", "bila", "jika", "agar", "sama", "seperti", "dalam", "atas", "bawah", "jauh", "dekat", "baru", "lama", "indah", "sedih", "bahagia"]);
const EN_WORDS = new Set(["i", "you", "he", "she", "we", "they", "the", "and", "will", "would", "love", "heart", "forever", "never", "always", "tonight", "baby", "girl", "boy", "my", "your", "me", "am", "are", "is", "was", "were", "be", "been", "have", "has", "had", "do", "does", "did", "can", "could", "should", "all", "this", "that", "with", "without", "for", "from", "into", "over", "under", "again", "away", "back", "home", "life", "world", "time", "night", "day", "feel", "feeling", "know", "want", "need", "miss", "cry", "tears", "pain", "stay", "leave", "come", "go", "gone"]);
function looksIndonesian(lines) {
  const text = lines.map(l => l.text).join(" ");
  const letters = [...text].filter(ch => /\p{L}/u.test(ch));
  if (!letters.length) return true;
  const foreign = letters.filter(ch => /[\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u0900-\u097f\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]/u.test(ch)).length;
  if (foreign / letters.length > 0.08) return false;
  const tokens = text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z]+/).filter(Boolean);
  let idHits = 0;
  let enHits = 0;
  for (const token of tokens) {
    if (ID_WORDS.has(token)) idHits++;
    if (EN_WORDS.has(token)) enHits++;
  }
  return idHits >= 4 && idHits >= enHits * 1.5;
}
async function googleTranslateId(text) {
  const url = "https://translate.googleapis.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=id&q=" + encodeURIComponent(text);
  const res = await fetch(url, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) throw new Error("translate HTTP " + res.status);
  const data = await res.json();
  if (Array.isArray(data) && Array.isArray(data[0]) && typeof data[0][0] === "string") {
    return { text: data[0][0], lang: data[0][1] || "" };
  }
  if (Array.isArray(data) && Array.isArray(data[0])) {
    return { text: data[0].map(part => Array.isArray(part) ? part[0] || "" : "").join(""), lang: data[2] || "" };
  }
  throw new Error("translate response tidak dikenal");
}
async function translateChunk(texts) {
  const marked = texts.map((text, i) => `⟦${i + 1}⟧ ${text}`).join("\n");
  const result = await googleTranslateId(marked);
  if (result.lang === "id") return { texts, lang: result.lang };
  const found = new Map();
  const pattern = /⟦\s*(\d+)\s*⟧\s*([\s\S]*?)(?=⟦\s*\d+\s*⟧|$)/g;
  for (const match of result.text.matchAll(pattern)) {
    const index = Number(match[1]) - 1;
    const value = match[2].replace(/\s+/g, " ").trim();
    if (index >= 0 && index < texts.length && value) found.set(index, value);
  }
  if (found.size === texts.length) return { texts: texts.map((text, i) => found.get(i) || text), lang: result.lang };
  const out = [];
  for (const text of texts) {
    try {
      const single = await googleTranslateId(text);
      out.push(single.lang === "id" ? text : single.text.replace(/\s+/g, " ").trim() || text);
    } catch {
      out.push(text);
    }
  }
  return { texts: out, lang: result.lang };
}
async function translateLyrics(lines) {
  if (!lines?.length || looksIndonesian(lines)) return { lines, translated: false, lang: "id" };
  const unique = [...new Set(lines.map(l => String(l.text || "").trim()).filter(text => /\p{L}/u.test(text)))];
  if (!unique.length) return { lines, translated: false, lang: "" };
  const cacheDir = path.join(path.dirname(CACHE_DIR), "translations");
  const cacheKey = crypto.createHash("sha1").update(unique.join("\n")).digest("hex").slice(0, 24);
  const cachePath = path.join(cacheDir, cacheKey + ".json");
  let map = null;
  let lang = "";
  try {
    const cached = JSON.parse(await fs.promises.readFile(cachePath, "utf8"));
    if (cached?.map && unique.every(text => typeof cached.map[text] === "string")) {
      map = cached.map;
      lang = cached.lang || "";
    }
  } catch {}
  if (!map) {
    map = {};
    const chunks = [];
    let chunk = [];
    let chunkChars = 0;
    for (const text of unique) {
      if (chunk.length && (chunk.length >= 25 || chunkChars + text.length > 1200)) {
        chunks.push(chunk);
        chunk = [];
        chunkChars = 0;
      }
      chunk.push(text);
      chunkChars += text.length + 8;
    }
    if (chunk.length) chunks.push(chunk);
    for (const part of chunks) {
      try {
        const result = await translateChunk(part);
        lang = lang || result.lang;
        part.forEach((text, i) => {
          map[text] = result.texts[i] || text;
        });
      } catch (e) {
        console.error("[LIRIKVID translate]", e?.message || e);
        part.forEach(text => {
          map[text] = text;
        });
      }
    }
    try {
      await fs.promises.mkdir(cacheDir, { recursive: true });
      await fs.promises.writeFile(cachePath, JSON.stringify({ lang, map }));
      const names = await fs.promises.readdir(cacheDir);
      if (names.length > 300) {
        const stats = await Promise.all(names.map(async name => ({ name, t: (await fs.promises.stat(path.join(cacheDir, name)).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
        stats.sort((a, b) => a.t - b.t);
        for (const old of stats.slice(0, names.length - 300)) await fs.promises.unlink(path.join(cacheDir, old.name)).catch(() => null);
      }
    } catch {}
  }
  const translated = unique.some(text => map[text] && map[text] !== text);
  return {
    lines: lines.map(l => ({ ...l, text: map[String(l.text || "").trim()] || l.text })),
    translated,
    lang
  };
}
function assTime(sec) {
  sec = Math.max(0, sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec % 3600 / 60);
  const s = sec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}
function assEscape(text) {
  return String(text).replace(/[{}\\]/g, " ").replace(/\s+/g, " ").trim();
}
function charUnits(ch) {
  const code = ch.codePointAt(0) || 0;
  if (code >= 0x300 && code <= 0x36f) return 0;
  if ((code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60) || (code >= 0x20000 && code <= 0x2fffd)) return 2;
  return 1;
}
function textUnits(text) {
  return [...String(text || "")].reduce((n, ch) => n + charUnits(ch), 0);
}
function wrapRows(text, maxUnits) {
  const words = assEscape(text).split(" ").filter(Boolean);
  const rows = [];
  let cur = "";
  const pushWord = word => {
    let rest = [...word];
    while (rest.length) {
      const room = maxUnits - textUnits(cur) - (cur ? 1 : 0);
      if (room <= 0) {
        rows.push(cur);
        cur = "";
        continue;
      }
      let take = 0;
      let units = 0;
      while (take < rest.length && units + charUnits(rest[take]) <= room) {
        units += charUnits(rest[take]);
        take++;
      }
      if (!take) take = 1;
      const part = rest.slice(0, take).join("");
      cur = cur ? cur + " " + part : part;
      rest = rest.slice(take);
      if (rest.length) {
        rows.push(cur);
        cur = "";
      }
    }
  };
  for (const w of words) {
    if (cur && textUnits(cur) + 1 + textUnits(w) > maxUnits && textUnits(w) <= maxUnits) {
      rows.push(cur);
      cur = w;
    } else pushWord(w);
  }
  if (cur) rows.push(cur);
  return rows;
}
function lyricBlock(text) {
  const sizes = [{
    fs: 46,
    maxUnits: 21
  }, {
    fs: 42,
    maxUnits: 23
  }, {
    fs: 38,
    maxUnits: 25
  }, {
    fs: 34,
    maxUnits: 28
  }, {
    fs: 30,
    maxUnits: 32
  }];
  for (const opt of sizes) {
    const rows = wrapRows(text, opt.maxUnits);
    if (rows.length * opt.fs * 1.18 <= 188) {
      return {
        text: rows.join("\\N"),
        fs: opt.fs
      };
    }
  }
  const rows = wrapRows(text, 34);
  return {
    text: rows.join("\\N"),
    fs: 28
  };
}
function assFontFor(text) {
  const t = String(text || "");
  if (/[\uac00-\ud7a3\u1100-\u11ff]/.test(t)) return "Noto Sans KR";
  if (/[\u3040-\u30ff\u31f0-\u31ff]/.test(t)) return "Noto Sans JP";
  if (/[\u0e00-\u0e7f]/.test(t)) return "Noto Sans Thai";
  if (/[\u0600-\u06ff\u0750-\u077f]/.test(t)) return "Noto Sans Arabic";
  if (/[\u0900-\u097f]/.test(t)) return "Noto Sans Devanagari";
  if (/[\u0590-\u05ff]/.test(t)) return "Noto Sans Hebrew";
  if (/[\u3400-\u9fff\uf900-\ufaff]/.test(t)) return "Noto Sans SC";
  return "Noto Sans";
}
function buildAss(lines, duration, waveFrames = []) {
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Lirik,Noto Sans,46,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Titik,Noto Sans,26,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Wave,Noto Sans,10,&H14FFFFFF,&H14FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const shown = lines.filter(l => l.t < duration);
  const events = [];
  const ikonMusik = (start, end) => {
    if (end - start < 0.8) return;
    for (let t0 = start; t0 < end; t0 += 1.2) {
      const t1 = Math.min(t0 + 1.2, end);
      for (let i = 0; i < 3; i++) {
        const x = 88 + i * 30;
        const a = i * 200,
          b = a + 400;
        events.push(`Dialogue: 0,${assTime(t0)},${assTime(t1)},Titik,,0,0,0,,{\\pos(${x},448)\\alpha&H66&\\t(${a},${b},\\alpha&H00&)\\t(${b},${b + 400},\\alpha&H66&)}●`);
      }
    }
  };
  if (!shown.length) ikonMusik(0, duration);else if (shown[0].t > 1.5) ikonMusik(0, shown[0].t);
  for (let i = 0; i < shown.length; i++) {
    const l = shown[i];
    let end = Math.min(l.end, duration);
    if (end - l.t > 9) end = l.t + 7;
    {
      const b = lyricBlock(l.text);
      events.push(`Dialogue: 0,${assTime(l.t)},${assTime(end)},Lirik,,0,0,0,,{\\fn${assFontFor(l.text)}\\move(88,480,88,448,0,520)\\fs${b.fs}\\fscx97\\fscy97\\t(0,520,\\fscx100\\fscy100)\\fad(380,280)}${b.text}`);
    }
    const next = shown[i + 1];
    if (next && next.t - end > 2) ikonMusik(end, next.t);else if (!next && duration - end > 2) ikonMusik(end, duration);
  }
  const waveFps = 15;
  for (let f = 0; f < waveFrames.length; f++) {
    const t0 = f / waveFps;
    if (t0 >= duration) break;
    const t1 = Math.min(t0 + 1 / waveFps, duration);
    let d = "";
    const bars = waveFrames[f];
    for (let i = 0; i < bars.length; i++) {
      const x = i * 8;
      const h = Math.max(3, Math.round(bars[i] * 30));
      d += `m ${x} 0 l ${x} ${-h + 3} b ${x} ${-h} ${x + 5} ${-h} ${x + 5} ${-h + 3} l ${x + 5} 0 `;
    }
    events.push(`Dialogue: 1,${assTime(t0)},${assTime(t1)},Wave,,0,0,0,,{\\pos(489,848)\\p1}${d}{\\p0}`);
  }
  return head + events.join("\n") + "\n";
}
function fitText(text, maxChars) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  return t.length > maxChars ? t.slice(0, maxChars - 1).trimEnd() + "…" : t;
}
function fontFile(bold) {
  const cands = bold ? ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"] : ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"];
  return cands.find(p => fs.existsSync(p)) || null;
}
const FONT_FAMILY_DEFS = [
  { family: "Noto Sans", alias: "LirikNoto", test: null },
  { family: "Noto Sans SC", alias: "LirikNotoSC", test: /[\u3400-\u9fff\uf900-\ufaff]/ },
  { family: "Noto Sans TC", alias: "LirikNotoTC", test: /[\u3400-\u9fff\uf900-\ufaff]/ },
  { family: "Noto Sans JP", alias: "LirikNotoJP", test: /[\u3040-\u30ff\u31f0-\u31ff\u3400-\u9fff]/ },
  { family: "Noto Sans KR", alias: "LirikNotoKR", test: /[\uac00-\ud7a3\u1100-\u11ff]/ },
  { family: "Noto Sans Thai", alias: "LirikNotoThai", test: /[\u0e00-\u0e7f]/ },
  { family: "Noto Sans Arabic", alias: "LirikNotoArabic", test: /[\u0600-\u06ff\u0750-\u077f]/ },
  { family: "Noto Sans Devanagari", alias: "LirikNotoDevanagari", test: /[\u0900-\u097f]/ },
  { family: "Noto Sans Hebrew", alias: "LirikNotoHebrew", test: /[\u0590-\u05ff]/ }
];
async function downloadFontSubset(family, weight, chars) {
  const cacheDir = path.join(path.dirname(CACHE_DIR), "fonts");
  const hash = crypto.createHash("sha1").update(`${family}|${weight}|${chars}`).digest("hex").slice(0, 24);
  const cachePath = path.join(cacheDir, `${hash}.ttf`);
  try {
    const cached = await fs.promises.readFile(cachePath);
    if (cached.length > 1000) return cached;
  } catch {}
  const cssUrl = "https://fonts.googleapis.com/css2?family=" + encodeURIComponent(family) + ":wght@" + weight + "&text=" + encodeURIComponent(chars);
  const cssRes = await fetch(cssUrl, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
  if (!cssRes.ok) throw new Error("font css HTTP " + cssRes.status);
  const css = await cssRes.text();
  const match = css.match(/url\((https:[^)]+)\)/);
  if (!match) throw new Error("font url tidak ketemu");
  const fontRes = await fetch(match[1], { signal: AbortSignal.timeout(20000) });
  if (!fontRes.ok) throw new Error("font HTTP " + fontRes.status);
  const buf = Buffer.from(await fontRes.arrayBuffer());
  const magic = buf.subarray(0, 4);
  const okMagic = (magic[0] === 0 && magic[1] === 1 && magic[2] === 0 && magic[3] === 0) || magic.toString("latin1") === "OTTO" || magic.toString("latin1") === "true";
  if (buf.length < 1000 || buf.length > 5 * 1024 * 1024 || !okMagic) throw new Error("font subset tidak valid");
  try {
    await fs.promises.mkdir(cacheDir, { recursive: true });
    await fs.promises.writeFile(cachePath, buf);
    const names = await fs.promises.readdir(cacheDir);
    if (names.length > 200) {
      const stats = await Promise.all(names.map(async name => ({ name, t: (await fs.promises.stat(path.join(cacheDir, name)).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
      stats.sort((a, b) => a.t - b.t);
      for (const old of stats.slice(0, names.length - 200)) await fs.promises.unlink(path.join(cacheDir, old.name)).catch(() => null);
    }
  } catch {}
  return buf;
}
async function ensureUnicodeFonts(text, dir) {
  const chars = [...new Set(String(text || "").replace(/\s/g, ""))].slice(0, 900).join("");
  const fallback = { dir: null, stack: "LirikSans, sans-serif", stackRegular: "LirikSansRegular, LirikSans, sans-serif", keys: [] };
  if (!chars) return fallback;
  const defs = FONT_FAMILY_DEFS.filter(def => !def.test || def.test.test(chars));
  const fontsDir = path.join(dir, "fonts");
  await fs.promises.mkdir(fontsDir, { recursive: true });
  const suffix = crypto.randomBytes(4).toString("hex");
  const jobs = [];
  for (const def of defs) {
    for (const weight of [700, 400]) {
      jobs.push((async () => {
        const buf = await downloadFontSubset(def.family, weight, chars);
        const file = path.join(fontsDir, `${def.alias}-${weight}.ttf`);
        await fs.promises.writeFile(file, buf);
        return { def, weight, file };
      })().catch(() => null));
    }
  }
  const done = (await Promise.all(jobs)).filter(Boolean);
  if (!done.length) return fallback;
  const lib = canvasLib();
  const keys = [];
  const boldAliases = [];
  const regularAliases = [];
  for (const item of done) {
    const alias = item.def.alias + suffix + (item.weight === 400 ? "Regular" : "");
    if (lib) {
      try {
        const key = lib.GlobalFonts.registerFromPath(item.file, alias);
        if (key) keys.push(key);
      } catch {}
    }
    if (item.weight === 700) boldAliases.push(alias);
    else regularAliases.push(alias);
  }
  return {
    dir: fontsDir,
    stack: [...boldAliases, "LirikSans", "sans-serif"].join(", "),
    stackRegular: [...regularAliases, ...boldAliases, "LirikSansRegular", "LirikSans", "sans-serif"].join(", "),
    keys
  };
}
function releaseUnicodeFonts(fonts) {
  const lib = canvasLib();
  if (!lib || !fonts?.keys?.length) return;
  for (const key of fonts.keys) {
    try {
      lib.GlobalFonts.remove(key);
    } catch {}
  }
}
async function probeAudioDuration(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lirikvid-probe-"));
  try {
    const file = path.join(dir, "audio.bin");
    fs.writeFileSync(file, buffer);
    return await audioDuration(file);
  } catch {
    return 0;
  } finally {
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  }
}
async function audioDuration(file) {
  try {
    const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], 30000);
    const dur = Number(out.trim()) || 0;
    if (dur) return dur;
  } catch {}
  const errText = await new Promise((resolve) => {
    execFile(ffmpegBin(), ["-hide_banner", "-i", file], { timeout: 30000 }, (e, stdout, stderr) => resolve(String(stderr || "")));
  });
  const match = errText.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}
function runBuffer(cmd, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile(cmd === "ffmpeg" ? ffmpegBin() : cmd, args, {
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      encoding: "buffer"
    }, (e, stdout, stderr) => {
      if (e) reject(new Error(String(stderr || e.message).slice(-400)));else resolve(stdout);
    });
  });
}
async function analyzeWaveBars(audioPath, duration) {
  const SR = 16000,
    WIN = 1024,
    FPS = 15,
    BARS = 18;
  const pcm = await runBuffer("ffmpeg", ["-v", "error", "-i", audioPath, "-t", String(duration), "-ac", "1", "-ar", String(SR), "-f", "s16le", "-"]);
  const total = Math.floor(pcm.length / 2);
  if (total < WIN) return [];
  const samples = new Float32Array(total);
  let sumSq = 0;
  for (let i = 0; i < total; i++) {
    const v = pcm.readInt16LE(i * 2) / 32768;
    samples[i] = v;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / total) || 1e-4;
  const hann = new Float32Array(WIN);
  for (let i = 0; i < WIN; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1));
  const bands = [];
  for (let b = 0; b < BARS; b++) {
    const freq = 70 * Math.pow(6000 / 70, b / (BARS - 1));
    const w = 2 * Math.PI * freq / SR;
    bands.push({
      coeff: 2 * Math.cos(w),
      cos: Math.cos(w),
      sin: Math.sin(w)
    });
  }
  const frames = Math.max(1, Math.floor(duration * FPS));
  const rawDb = [];
  for (let f = 0; f < frames; f++) {
    const center = Math.floor((f + 0.5) / FPS * SR);
    const start = Math.min(Math.max(center - WIN / 2, 0), Math.max(total - WIN, 0));
    const row = new Float32Array(BARS);
    for (let b = 0; b < BARS; b++) {
      const {
        coeff,
        cos,
        sin
      } = bands[b];
      let s1 = 0,
        s2 = 0;
      for (let i = 0; i < WIN; i++) {
        const s0 = samples[start + i] * hann[i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = Math.max(s1 * s1 + s2 * s2 - coeff * s1 * s2, 0);
      const amp = 2 * Math.sqrt(power) / (WIN * 0.5);
      row[b] = 20 * Math.log10(amp / rms + 1e-6);
    }
    rawDb.push(row);
  }
  const all = [];
  for (const row of rawDb) for (const v of row) all.push(v);
  all.sort((a, b) => a - b);
  const globalPeakDb = all[Math.floor(all.length * 0.95)] ?? 0;
  const peakDb = new Float32Array(BARS);
  for (let b = 0; b < BARS; b++) {
    const col = rawDb.map(row => row[b]).sort((a, c) => a - c);
    const bandPeak = col[Math.floor(col.length * 0.95)] ?? globalPeakDb;
    peakDb[b] = Math.max(bandPeak, globalPeakDb - 18);
  }
  let prev = new Float32Array(BARS);
  const out = [];
  for (const row of rawDb) {
    const level = new Float32Array(BARS);
    for (let b = 0; b < BARS; b++) {
      level[b] = Math.min(1, Math.max(0, (row[b] - (peakDb[b] - 28)) / 28));
      level[b] = Math.pow(level[b], 1.15);
    }
    const spatial = new Float32Array(BARS);
    for (let b = 0; b < BARS; b++) {
      const l = level[Math.max(b - 1, 0)],
        r = level[Math.min(b + 1, BARS - 1)];
      spatial[b] = 0.25 * l + 0.5 * level[b] + 0.25 * r;
    }
    const smooth = new Float32Array(BARS);
    for (let b = 0; b < BARS; b++) {
      const target = spatial[b];
      const k = target > prev[b] ? 0.45 : 0.14;
      let v = prev[b] + (target - prev[b]) * k;
      v = Math.min(prev[b] + 0.22, Math.max(prev[b] - 0.08, v));
      smooth[b] = Math.min(1, Math.max(0, v));
    }
    prev = smooth;
    out.push(smooth);
  }
  return out;
}
function makeVinylPam(file) {
  const S = 256,
    C = 128,
    R = 124;
  const head = `P7\nWIDTH ${S}\nHEIGHT ${S}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`;
  const px = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = x - C + 0.5,
        dy = y - C + 0.5;
      const r = Math.hypot(dx, dy);
      const i = (y * S + x) * 4;
      if (r > R) continue;
      const ang = Math.atan2(dy, dx);
      let v = 16 + 7 * Math.sin(r * 1.35);
      const shine = Math.pow(Math.max(0, Math.cos(ang - 0.75)), 6) + Math.pow(Math.max(0, Math.cos(ang - 0.75 - Math.PI)), 6);
      v += shine * 34 * Math.min(1, Math.max(0, (r - 46) / 30));
      if (r > R - 3) v = 92;else if (r >= 42 && r <= 46) v = 150;else if (r < 42) v = 28;
      const a = r > R - 1.5 ? Math.round(255 * (R - r + 0.5)) : 255;
      px[i] = px[i + 1] = px[i + 2] = Math.max(0, Math.min(255, Math.round(v)));
      px[i + 3] = Math.max(0, Math.min(255, a));
    }
  }
  fs.writeFileSync(file, Buffer.concat([Buffer.from(head, "ascii"), px]));
}
async function detectLeadingSilence(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lirikvid-sil-"));
  try {
    const file = path.join(dir, "audio.bin");
    fs.writeFileSync(file, buffer);
    const pcm = await runBuffer("ffmpeg", ["-v", "error", "-i", file, "-t", "15", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], 60000);
    const win = 800;
    const total = Math.floor(pcm.length / 2);
    let quiet = 0;
    for (let start = 0; start + win <= total; start += win) {
      let sum = 0;
      for (let i = 0; i < win; i++) {
        const v = pcm.readInt16LE((start + i) * 2) / 32768;
        sum += v * v;
      }
      const db = 10 * Math.log10(sum / win + 1e-12);
      if (db < -45) {
        quiet = start + win;
        continue;
      }
      break;
    }
    const secs = quiet / 16000;
    return secs >= 0.4 && secs <= 10 ? secs : 0;
  } catch {
    return 0;
  } finally {
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  }
}

let canvasFontReady = false;
function canvasLib() {
  try {
    const lib = require("@napi-rs/canvas");
    if (!canvasFontReady) {
      canvasFontReady = true;
      const bold = fontFile(true);
      const regular = fontFile(false);
      try {
        if (bold) lib.GlobalFonts.registerFromPath(bold, "LirikSans");
      } catch {}
      try {
        if (regular) lib.GlobalFonts.registerFromPath(regular, "LirikSansRegular");
      } catch {}
    }
    return lib;
  } catch {
    return null;
  }
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawCoverCrop(ctx, img, x, y, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (img.width - sw) / 2;
  const sy = (img.height - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}
async function loadCoverImage(lib, cover) {
  if (!cover?.length) return null;
  try {
    return await lib.loadImage(cover);
  } catch {
    return null;
  }
}
async function makeBackgroundPng(cover, title, artist, fonts) {
  const lib = canvasLib();
  if (!lib) return null;
  const img = await loadCoverImage(lib, cover);
  const canvas = lib.createCanvas(720, 1280);
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 720, 1280);
  grad.addColorStop(0, "#2b2135");
  grad.addColorStop(1, "#101018");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 720, 1280);
  if (img) {
    ctx.imageSmoothingEnabled = true;
    drawCoverCrop(ctx, img, 0, 0, 720, 1280);
    ctx.fillStyle = "rgba(0,0,0,0.42)";
    ctx.fillRect(0, 0, 720, 1280);
    const shade = ctx.createLinearGradient(0, 0, 0, 1280);
    shade.addColorStop(0, "rgba(0,0,0,0.08)");
    shade.addColorStop(0.55, "rgba(0,0,0,0.22)");
    shade.addColorStop(1, "rgba(0,0,0,0.58)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 720, 1280);
  }
  const vig = ctx.createRadialGradient(360, 640, 300, 360, 640, 860);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.38)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, 720, 1280);
  roundRectPath(ctx, 48, 400, 624, 480, 46);
  ctx.fillStyle = "rgba(18,18,22,0.58)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fillRect(88, 680, 544, 2);
  if (img) {
    ctx.save();
    roundRectPath(ctx, 88, 712, 104, 104, 14);
    ctx.clip();
    drawCoverCrop(ctx, img, 88, 712, 104, 104);
    ctx.restore();
  } else {
    roundRectPath(ctx, 88, 712, 104, 104, 14);
    ctx.fillStyle = "#223344";
    ctx.fill();
  }
  ctx.textBaseline = "top";
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 28px ${fonts?.stack || "LirikSans, sans-serif"}`;
  ctx.fillText(title, 272, 724);
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.font = `24px ${fonts?.stackRegular || "LirikSansRegular, LirikSans, sans-serif"}`;
  ctx.fillText(artist, 272, 764);
  return canvas.toBuffer("image/png");
}
async function makeVinylPng(cover) {
  const lib = canvasLib();
  if (!lib) return null;
  const img = await loadCoverImage(lib, cover);
  const canvas = lib.createCanvas(256, 256);
  const ctx = canvas.getContext("2d");
  ctx.beginPath();
  ctx.arc(128, 128, 124, 0, Math.PI * 2);
  ctx.fillStyle = "#111114";
  ctx.fill();
  for (let r = 52; r < 120; r += 7) {
    ctx.beginPath();
    ctx.arc(128, 128, r, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(128, 128, 42, 0, Math.PI * 2);
  ctx.clip();
  if (img) drawCoverCrop(ctx, img, 86, 86, 84, 84);
  else {
    ctx.fillStyle = "#223344";
    ctx.fillRect(86, 86, 84, 84);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(128, 128, 8, 0, Math.PI * 2);
  ctx.fillStyle = "#0c0c0e";
  ctx.fill();
  return canvas.toBuffer("image/png");
}
function makeLyricPng(text, dots, fonts) {
  const lib = canvasLib();
  if (!lib) return null;
  const canvas = lib.createCanvas(720, 1280);
  const ctx = canvas.getContext("2d");
  ctx.textBaseline = "top";
  ctx.fillStyle = "#ffffff";
  if (dots) {
    ctx.font = `700 26px ${fonts?.stack || "LirikSans, sans-serif"}`;
    ctx.fillText("●  ●  ●", 88, 448);
    return canvas.toBuffer("image/png");
  }
  const block = lyricBlock(text);
  const rows = block.text.split("\\N");
  ctx.font = `700 ${block.fs}px ${fonts?.stack || "LirikSans, sans-serif"}`;
  rows.forEach((row, i) => ctx.fillText(row, 88, 448 + i * block.fs * 1.18));
  return canvas.toBuffer("image/png");
}
function lyricSegments(displayLines, duration) {
  const shown = displayLines.filter(l => l.t < duration);
  const segments = [];
  const addDots = (start, end) => {
    if (end - start >= 0.8) segments.push({ start, end, text: "", dots: true });
  };
  if (!shown.length) addDots(0, duration);
  else if (shown[0].t > 1.5) addDots(0, shown[0].t);
  for (let i = 0; i < shown.length; i++) {
    const l = shown[i];
    let end = Math.min(l.end, duration);
    if (end - l.t > 9) end = l.t + 7;
    if (end > l.t) segments.push({ start: l.t, end, text: l.text, dots: false });
    const next = shown[i + 1];
    if (next && next.t - end > 2) addDots(end, next.t);
    else if (!next && duration - end > 2) addDots(end, duration);
  }
  return segments.slice(0, 120);
}
async function renderLirikVideo({
  title,
  artist,
  cover,
  audio,
  lines,
  maxSeconds = 0,
  synced = true,
  preview = false
}) {
  if (!audio?.length) throw new Error("Audionya kosong.");
  if (!lines?.length) throw new Error("Liriknya kosong.");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lirikvid-"));
  let fonts = null;
  try {
    const audioPath = path.join(dir, "audio.bin");
    const coverPath = path.join(dir, "cover.jpg");
    const assPath = path.join(dir, "lirik.ass");
    const outPath = path.join(dir, "out.mp4");
    fs.writeFileSync(audioPath, audio);
    if (cover?.length) fs.writeFileSync(coverPath, cover);else await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x223344:s=600x600", "-frames:v", "1", coverPath], 30000);
    let duration = await audioDuration(audioPath);
    if (!duration) duration = lines[lines.length - 1].end + 2;
    if (maxSeconds > 0) duration = Math.min(duration, maxSeconds);
    duration = Math.min(duration, 360);
    let displayLines = lines;
    if (preview) {
      displayLines = [];
    } else if (!synced) {
      const start = duration * 0.04;
      const step = Math.max(2, duration * 0.9 / Math.max(1, lines.length));
      displayLines = lines.map((l, i) => ({
        text: l.text,
        t: start + i * step,
        end: start + (i + 1) * step
      }));
    }
    const caps = await ffmpegCaps();
    const useAss = caps.filters.has("ass");
    const waveFrames = useAss ? await analyzeWaveBars(audioPath, duration).catch(() => []) : [];
    fs.writeFileSync(assPath, buildAss(displayLines, duration, waveFrames));
    let displayTitle = cleanTitle(title);
    const artistPrefix = String(artist || "").split(",")[0].trim();
    if (artistPrefix && displayTitle.toLowerCase().startsWith(artistPrefix.toLowerCase())) {
      displayTitle = displayTitle.slice(artistPrefix.length).replace(/^\s*[-–—:]\s*/, "");
    }
    const shortTitle = fitText(displayTitle, 20) || "Lagu";
    const shortArtist = fitText(artist || "-", 24);
    fonts = await ensureUnicodeFonts([shortTitle, shortArtist, "●", ...displayLines.map(l => l.text)].join(" "), dir).catch(() => null);
    const bgPath = path.join(dir, "bg.png");
    const vinylPath = path.join(dir, "vinyl.png");
    const bgPng = await makeBackgroundPng(cover, shortTitle, shortArtist, fonts).catch(() => null);
    if (bgPng) fs.writeFileSync(bgPath, bgPng);
    else await run("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x181820:s=720x1280", "-frames:v", "1", bgPath], 30000);
    const vinylPng = await makeVinylPng(cover).catch(() => null);
    if (vinylPng) fs.writeFileSync(vinylPath, vinylPng);
    else makeVinylPam(vinylPath);
    const inputs = ["-loop", "1", "-framerate", "24", "-i", bgPath, "-i", audioPath, "-loop", "1", "-framerate", "24", "-i", vinylPath];
    const filters = [];
    const rotatePart = caps.filters.has("rotate") ? ",rotate='2*PI*t/3.6':ow=104:oh=104:c=none" : "";
    filters.push(`[2:v]scale=104:104,format=rgba${rotatePart}[vinyl]`);
    filters.push("[0:v][vinyl]overlay=x=150:y=712[tmp0]");
    let lastLabel = "tmp0";
    if (useAss) {
      const assEsc = assPath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
      const fontsPart = fonts?.dir ? `:fontsdir='${fonts.dir.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'")}'` : "";
      filters.push(`[${lastLabel}]ass='${assEsc}'${fontsPart}[outv]`);
    } else {
      const segments = lyricSegments(displayLines, duration);
      let made = 0;
      for (const seg of segments) {
        const png = makeLyricPng(seg.text, seg.dots, fonts);
        if (!png) break;
        const segPath = path.join(dir, `lirik-${made}.png`);
        fs.writeFileSync(segPath, png);
        inputs.push("-loop", "1", "-framerate", "24", "-i", segPath);
        const inputIndex = 3 + made;
        const outLabel = made === segments.length - 1 ? "outv" : `tmp${made + 1}`;
        filters.push(`[${lastLabel}][${inputIndex}:v]overlay=x=0:y=0:enable='between(t,${seg.start.toFixed(2)},${seg.end.toFixed(2)})'[${outLabel}]`);
        lastLabel = outLabel;
        made++;
      }
      if (!made) filters.push(`[${lastLabel}]null[outv]`);
      else if (lastLabel !== "outv") filters.push(`[${lastLabel}]null[outv]`);
    }
    const videoCodec = caps.encoders.has("libx264") ? "libx264" : "mpeg4";
    const audioCodec = caps.encoders.has("aac") ? "aac" : "libmp3lame";
    const codecArgs = videoCodec === "libx264" ? ["-preset", "ultrafast", "-crf", "25"] : ["-q:v", "5"];
    await run("ffmpeg", ["-y", "-v", "error", ...inputs, "-filter_complex", filters.join(";"), "-map", "[outv]", "-map", "1:a", "-t", String(duration), "-r", "24", "-c:v", videoCodec, ...codecArgs, "-g", "60", "-pix_fmt", "yuv420p", "-c:a", audioCodec, "-b:a", "160k", "-movflags", "+faststart", outPath]);
    return {
      buffer: fs.readFileSync(outPath),
      duration
    };
  } finally {
    releaseUnicodeFonts(fonts);
    fs.rmSync(dir, {
      recursive: true,
      force: true
    });
  }
}
async function runLirikvid(ctx = {}) {
  const conn = ctx.conn || ctx.sock || ctx.client || ctx.bot;
  const m = ctx.m || ctx.msg || ctx.message || {};
  let text = String(ctx.text ?? ctx.q ?? (Array.isArray(ctx.args) ? ctx.args.join(" ") : "") ?? "").trim();
  if (!text) {
    const bodyText = String(m.text || m.body || m.message?.conversation || m.message?.extendedTextMessage?.text || "");
    text = bodyText.replace(/^[.!/#]?\s*lirikvid\b/i, "").trim();
  }
  const prefix = ctx.prefix || ctx.usedPrefix;
  const command = ctx.command || "lirikvid";
  const Reply = typeof ctx.Reply === "function" ? ctx.Reply : typeof m.reply === "function" ? async t => {
    try {
      return await m.reply(t);
    } catch {
      return conn.sendMessage(m.chat || m.key?.remoteJid, {
        text: String(t)
      }, {
        quoted: m.raw || m
      });
    }
  } : undefined;
  const reaction = ctx.reaction;
  const qloc = ctx.qloc;
  if (!conn || !(m.chat || m.key?.remoteJid || ctx.chatId || ctx.jid)) throw new Error("lirikvid: conn/chat tidak ditemukan di handler base ini.");
  if (!m.chat) m.chat = ctx.chatId || ctx.jid || m.key?.remoteJid;
  const chatId = m.chat || m.key?.remoteJid;
  const activePrefix = prefix || (Array.isArray(global.prefix) ? global.prefix[0] : global.prefix) || ".";
  const quoteTarget = qloc || m.raw || m;
  const react = async emoji => {
    try {
      if (typeof reaction === "function") return await reaction(chatId, emoji);
      await conn.sendMessage(chatId, {
        react: {
          text: emoji,
          key: m.key
        }
      });
    } catch {}
  };
  const replySafe = async msg => {
    if (typeof Reply === "function") return Reply(msg);
    return conn.sendMessage(chatId, {
      text: String(msg)
    }, {
      quoted: m.raw || m
    });
  };
  const query = String(text || "").trim();
  if (!query) return replySafe(`Contoh:\n${activePrefix + command} dear god avenged sevenfold`);
  await react("🕐");
  try {
    const candidates = await fetchPlayCandidates(query);
    let chosen = null;
    const triedTitles = new Set();
    const tryCandidate = async (cand, ci) => {
      const dur = await probeAudioDuration(cand.audio);
      const attempts = [
        { title: cand.info.title, artist: cand.info.author || cand.info.channel || "" },
        { title: query, artist: cand.info.author || cand.info.channel || "" },
        { title: query, artist: "" }
      ];
      for (const attempt of attempts) {
        const key = `${attempt.title}|${attempt.artist}|${Math.round(dur)}`;
        if (triedTitles.has(key)) continue;
        triedTitles.add(key);
        try {
          const lir = await fetchLyrics(query, attempt.title, {
            artist: attempt.artist,
            audioDuration: cand.preview ? cand.info.fullDuration || 0 : dur
          });
          const artistTokens = titleTokens(lir.artistName);
          const hay = new Set(titleTokens(`${cand.info.title} ${cand.info.author || ""} ${query}`));
          const artistMatch = artistTokens.length ? artistTokens.filter(x => hay.has(x)).length / artistTokens.length : 0;
          const pairScore = (lir.rel || 0) * 80 + (lir.synced ? 20 : 0) + artistMatch * 30 - Math.min(lir.durationDiff || 0, 60) * 0.8 + (cand.score || 0) * 0.2 - ci * 2;
          if (!chosen || pairScore > chosen.pairScore) chosen = {
            ...cand,
            lirik: lir,
            pairScore
          };
          if (lir.synced && (lir.rel || 0) >= 0.8 && (lir.durationDiff === null || lir.durationDiff <= 15)) return;
        } catch (e) {
          console.error("[LIRIKVID kandidat]", cand.info.title, e?.message || e);
        }
      }
    };
    for (let ci = 0; ci < candidates.length; ci++) await tryCandidate(candidates[ci], ci);
    if (!chosen || !chosen.lirik.synced) {
      const extra = [];
      if (!candidates.some(c => c.info.source === "soundcloud")) {
        try {
          extra.push(...await fetchSoundCloudCandidates(query, 4));
        } catch (e) {
          console.error("[LIRIKVID fallback SoundCloud]", e?.message || e);
        }
      }
      if (!chosen && !candidates.some(c => c.preview)) {
        try {
          extra.push(await fetchPreviewFallback(query));
        } catch (e) {
          console.error("[LIRIKVID fallback preview]", e?.message || e);
        }
      }
      for (let ci = 0; ci < extra.length; ci++) await tryCandidate(extra[ci], candidates.length + ci);
    }
    if (!chosen) throw new Error("Liriknya nggak ketemu buat lagu itu. Coba judul + nama artisnya ya.");
    let {
      info,
      audio,
      thumb,
      preview
    } = chosen;
    const lirik = chosen.lirik;
    if (!thumb && info.thumbnail) {
      thumb = await fetch(info.thumbnail).then(async r => r.ok ? Buffer.from(await r.arrayBuffer()) : null).catch(() => null);
    }
    if (!preview && lirik.synced) {
      const silence = await detectLeadingSilence(audio);
      if (silence > 0) {
        lirik.lines = lirik.lines.map(l => ({
          ...l,
          t: l.t + silence,
          end: l.end + silence
        }));
        console.error(`[LIRIKVID] hening awal ${silence.toFixed(2)} dtk, lirik digeser`);
      }
    }
    const translatedLyrics = await translateLyrics(lirik.lines).catch(e => {
      console.error("[LIRIKVID translate]", e?.message || e);
      return { lines: lirik.lines, translated: false, lang: "" };
    });
    lirik.lines = translatedLyrics.lines;
    const {
      buffer
    } = await renderLirikVideo({
      title: info.title || lirik.trackName,
      artist: info.author || info.channel || lirik.artistName,
      cover: thumb,
      audio,
      lines: lirik.lines,
      synced: lirik.synced,
      preview: Boolean(preview)
    });
    await conn.sendMessage(chatId, {
      video: buffer,
      mimetype: "video/mp4",
      caption: `🎵 *${info.title || lirik.trackName}* — ${info.author || info.channel || lirik.artistName}` + (translatedLyrics.translated ? "\n_(lirik diterjemahkan ke Bahasa Indonesia)_" : "") + (preview ? "\n_(preview 30 detik, lagu full lagi nggak bisa diambil)_" : "") + (!lirik.synced ? "\n_(lirik tidak sinkron, ditampilkan bertahap)_" : "")
    }, {
      quoted: quoteTarget
    });
    await react("✅");
  } catch (e) {
    console.error("[LIRIKVID]", e);
    await react("❌");
    return replySafe(`❌ *LIRIKVID GAGAL*\n\n${friendlyError(e)}`);
  }
}
const renderQueue = [];
let renderActive = false;
const lastUse = new Map();
async function runQueued(task) {
  if (renderQueue.length >= 3) throw new Error("Antrian lirikvid penuh, coba lagi sebentar ya.");
  return new Promise((resolve, reject) => {
    renderQueue.push({ task, resolve, reject });
    pumpQueue();
  });
}
async function pumpQueue() {
  if (renderActive) return;
  const item = renderQueue.shift();
  if (!item) return;
  renderActive = true;
  try {
    item.resolve(await item.task());
  } catch (e) {
    item.reject(e);
  } finally {
    renderActive = false;
    pumpQueue();
  }
}
module.exports = {
  name: "Lirik Video",
  command: ["lirikvid"],
  category: "Downloader",
  description: "Buat video lirik 720x1280 dari judul lagu, lirik diterjemahkan ke Bahasa Indonesia, credit Revinza",
  async run(sock, m, { text, prefix, command }) {
    const query = String(text || "").trim();
    if (!query) {
      return m.reply(`🎵 *LIRIK VIDEO*\n\nContoh:\n• *${prefix + command} dear god avenged sevenfold*\n• *${prefix + command} <judul lagu> <nama artis>*\n\nBot cari lagunya, ambil lirik sinkron, terjemahkan ke Bahasa Indonesia, lalu render video liriknya. Prosesnya bisa 3-7 menit ya, ditunggu.`);
    }
    const sender = m.sender || m.chat;
    const last = lastUse.get(sender) || 0;
    if (Date.now() - last < 60000) {
      return m.reply("⏳ Tunggu sebentar ya, lirikvid baru saja dipakai. Render video itu berat, kasih jeda 1 menit.");
    }
    lastUse.set(sender, Date.now());
    if (renderActive || renderQueue.length) {
      await m.reply(`⏳ Lagi ada render lirikvid jalan, kamu antri nomor ${renderQueue.length + 1} ya. Ditunggu sebentar.`);
    }
    try {
      await runQueued(() => runLirikvid({ conn: sock, m, text: query, prefix, command }));
    } catch (e) {
      await m.react("❌").catch(() => {});
      return m.reply(`❌ *LIRIKVID GAGAL*\n\n${friendlyError(e)}`);
    }
  },
  _renderLirikVideo: renderLirikVideo,
  _fetchLyrics: fetchLyrics,
  _fetchPlay: fetchPlay,
  _parseLrc: parseLrc,
  _translateLyrics: translateLyrics
};
