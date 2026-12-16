const https = require("https");

function httpGet(url, options = {}) {
    return new Promise((resolve, reject) => {
        const target = new URL(url);
        if (options.params) {
            for (const [key, value] of Object.entries(options.params)) target.searchParams.set(key, value);
        }
        const req = https.get(target, { timeout: options.timeout || 20000, headers: options.headers || {} }, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                let data = text;
                if ((res.headers["content-type"] || "").includes("json") || /^\s*[{[]/.test(text)) {
                    try { data = JSON.parse(text); } catch {}
                }
                resolve({ status: res.statusCode, headers: res.headers, data, url: target.toString() });
            });
        });
        req.on("timeout", () => req.destroy(new Error("Request timeout.")));
        req.on("error", reject);
    });
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MOBILE_UA = "com.zhiliaoapp.musically/2024505030 (Linux; U; Android 13; en_US; SM-S918B; Build/TP1A.220624.014; Cronet/TTNetVersion:4d2a183d 2023-07-25 QuicVersion:0144d358 2023-05-17)";
const COMMENT_HOSTS = [
    "https://api16-normal-c-useast1a.tiktokv.com",
    "https://api22-normal-c-alisg.tiktokv.com",
    "https://api16-normal-c-alisg.tiktokv.com",
    "https://api19-normal-c-useast1a.tiktokv.com"
];
const PRESET_HOSTS = [
    [/alightcreative\.com/i, "alightcreative"],
    [/alight\.link/i, "alight"],
    [/drive\.google\.com/i, "drive"],
    [/mediafire\.com/i, "mediafire"],
    [/mega\.nz/i, "mega"],
    [/terabox|1024terabox/i, "terabox"]
];

function cleanUrl(url) {
    return String(url || "").replace(/[),.!?;:'"\]]+$/g, "");
}

function extractUrls(text) {
    const found = String(text || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
    return [...new Set(found.map(cleanUrl).filter(Boolean))];
}

function presetType(url, text = "") {
    for (const [pattern, type] of PRESET_HOSTS) {
        if (pattern.test(url)) {
            if (["drive", "mediafire", "mega", "terabox"].includes(type) && !/preset|xml|alight|\bam\b/i.test(`${text} ${url}`)) continue;
            return type;
        }
    }
    if (/\.xml(\?|$)/i.test(url)) return "xml";
    return "";
}

function extractPresetLinks(text, meta = {}) {
    const out = [];
    for (const url of extractUrls(text)) {
        const type = presetType(url, text);
        if (!type) continue;
        out.push({
            title: meta.title || "Preset Alight Motion",
            type,
            size: meta.size || "",
            url,
            thumb: meta.thumb || "",
            source: meta.source || "-",
            detail: meta.detail || meta.source || "-",
            byAuthor: !!meta.byAuthor,
            pinned: !!meta.pinned,
            username: meta.username || ""
        });
    }
    return out;
}

function parseVideoId(url) {
    const match = String(url || "").match(/\/(?:video|photo)\/(\d{8,})/) || String(url || "").match(/[?&](?:aweme_id|item_id|video_id)=(\d{8,})/);
    return match ? match[1] : "";
}

function parseAuthor(url) {
    const match = String(url || "").match(/tiktok\.com\/@([^/?#]+)/i);
    return match ? decodeURIComponent(match[1]) : "";
}

async function resolveUrl(url) {
    let current = url;
    for (let i = 0; i < 8; i++) {
        if (parseVideoId(current)) return current;
        const res = await httpGet(current, {
            timeout: 20000,
            headers: { "User-Agent": UA, Accept: "text/html,*/*" }
        });
        const location = res.headers?.location;
        if (!location) return current;
        current = new URL(location, current).toString();
    }
    return current;
}

function findItemInfo(data, videoId) {
    const scopes = [
        data?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct,
        data?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo,
        data?.ItemModule?.[videoId],
        data?.itemInfo?.itemStruct
    ];
    return scopes.find((x) => x && typeof x === "object") || null;
}

async function fetchVideoInfo(url, videoId) {
    const info = { author: parseAuthor(url), title: "", thumb: "", stats: {} };
    try {
        const res = await httpGet(url, {
            timeout: 25000,
            headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9,id;q=0.8" }
        });
        const html = String(res.data || "");
        const universal = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
        const sigi = html.match(/<script id="SIGI_STATE"[^>]*>([\s\S]*?)<\/script>/);
        for (const raw of [universal?.[1], sigi?.[1]]) {
            if (!raw) continue;
            try {
                const item = findItemInfo(JSON.parse(raw), videoId);
                if (!item) continue;
                info.author = item.author?.uniqueId || item.author?.unique_id || info.author;
                info.title = item.desc || info.title;
                info.thumb = item.video?.cover || item.video?.originCover || item.video?.dynamicCover || info.thumb;
                info.stats = item.stats || item.statsV2 || {};
                break;
            } catch {}
        }
        if (!info.title) {
            info.title = html.match(/<meta property="og:description" content="([^"]*)"/)?.[1] || "";
            info.thumb = html.match(/<meta property="og:image" content="([^"]*)"/)?.[1] || info.thumb;
        }
    } catch {}
    return info;
}

function mobileParams(extra = {}) {
    return {
        aid: 1233,
        app_name: "musical_ly",
        version_code: 450503,
        version_name: "45.5.3",
        device_platform: "android",
        os: "android",
        device_type: "SM-S918B",
        device_brand: "samsung",
        language: "en",
        region: "ID",
        sys_region: "ID",
        carrier_region: "ID",
        timezone_name: "Asia/Jakarta",
        timezone_offset: 25200,
        channel: "googleplay",
        ac: "wifi",
        ...extra
    };
}

async function mobileGet(path, params) {
    let lastError;
    for (const host of COMMENT_HOSTS) {
        try {
            const res = await httpGet(`${host}${path}`, {
                timeout: 25000,
                params: mobileParams(params),
                headers: { "User-Agent": MOBILE_UA, Accept: "application/json" }
            });
            if (res.data && typeof res.data === "object" && Array.isArray(res.data.comments)) return res.data;
            lastError = new Error("TikTok memblokir pengambilan komentar dari server ini. Coba lagi nanti.");
        } catch (err) {
            lastError = err;
        }
    }
    throw lastError || new Error("Gagal mengambil komentar TikTok.");
}

function normalizeComment(raw, author) {
    const user = raw?.user || {};
    const username = user.unique_id || user.uniqueId || "";
    return {
        cid: String(raw?.cid || raw?.comment_id || ""),
        text: String(raw?.text || ""),
        username,
        replyTotal: Number(raw?.reply_comment_total || 0),
        pinned: !!(raw?.is_pinned || raw?.stick_position > 0 || raw?.is_stick),
        byAuthor: !!author && username.toLowerCase() === author.toLowerCase()
    };
}

async function fetchComments(videoId, author, maxComments) {
    const comments = [];
    let cursor = 0;
    let hasMore = true;
    while (hasMore && comments.length < maxComments) {
        const data = await mobileGet("/aweme/v2/comment/list/", {
            aweme_id: videoId,
            count: 20,
            cursor,
            comment_style: 2,
            digged_cid: "",
            insert_cids: ""
        });
        const list = Array.isArray(data.comments) ? data.comments : [];
        if (!list.length) break;
        comments.push(...list.map((c) => normalizeComment(c, author)));
        cursor = Number(data.cursor || cursor + list.length);
        hasMore = !!(data.has_more ?? data.hasMore);
    }
    return comments.slice(0, maxComments);
}

async function fetchReplies(videoId, comment, author, maxReplies) {
    const replies = [];
    let cursor = 0;
    let hasMore = true;
    while (hasMore && replies.length < maxReplies) {
        const data = await mobileGet("/aweme/v2/comment/list/reply/", {
            aweme_id: videoId,
            comment_id: comment.cid,
            count: 20,
            cursor
        });
        const list = Array.isArray(data.comments) ? data.comments : [];
        if (!list.length) break;
        replies.push(...list.map((c) => normalizeComment(c, author)));
        cursor = Number(data.cursor || cursor + list.length);
        hasMore = !!(data.has_more ?? data.hasMore);
    }
    return replies.slice(0, maxReplies);
}

async function enrichPreset(preset) {
    if (preset.type !== "alightcreative") return preset;
    try {
        const res = await httpGet(preset.url, {
            timeout: 15000,
            headers: { "User-Agent": UA, Accept: "text/html,*/*" }
        });
        const html = String(res.data || "");
        preset.title = html.match(/<meta property="og:title" content="([^"]*)"/)?.[1] || preset.title;
        preset.thumb = html.match(/<meta property="og:image" content="([^"]*)"/)?.[1] || preset.thumb;
    } catch {}
    return preset;
}

async function amfinder(input, options = {}) {
    const target = extractUrls(input)[0] || String(input || "").trim();
    if (!/tiktok\.com/i.test(target)) throw new Error("Link TikTok tidak valid.");
    const resolved = await resolveUrl(target);
    const videoId = parseVideoId(resolved) || parseVideoId(target);
    if (!videoId) throw new Error("ID video TikTok tidak ditemukan. Pastikan link valid dan tidak privat.");
    const videoUrl = resolved.includes("tiktok.com") ? resolved : target;
    const info = await fetchVideoInfo(videoUrl, videoId);
    const maxComments = Math.min(Math.max(Number(options.maxComments) || 200, 20), 500);
    const maxReplyThreads = Math.min(Math.max(Number(options.maxReplyThreads) || 40, 0), 100);
    const presets = [];
    const seen = new Set();
    const addPresets = (list) => {
        for (const preset of list) {
            const key = preset.url.replace(/\/$/, "").toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            presets.push(preset);
        }
    };
    addPresets(extractPresetLinks(info.title, {
        source: "Deskripsi video",
        detail: "Deskripsi video",
        byAuthor: true,
        username: info.author,
        thumb: info.thumb
    }));
    let comments = [];
    let commentError = null;
    try {
        comments = await fetchComments(videoId, info.author, maxComments);
    } catch (err) {
        commentError = err;
    }
    for (const comment of comments) {
        addPresets(extractPresetLinks(comment.text, {
            source: comment.byAuthor ? "Komentar author" : "Komentar",
            detail: `@${comment.username || "-"}`,
            byAuthor: comment.byAuthor,
            pinned: comment.pinned,
            username: comment.username,
            thumb: info.thumb
        }));
    }
    let scannedReplies = 0;
    const threads = comments.filter((c) => c.cid && c.replyTotal > 0).slice(0, maxReplyThreads);
    for (const thread of threads) {
        try {
            const replies = await fetchReplies(videoId, thread, info.author, 50);
            scannedReplies += replies.length;
            for (const reply of replies) {
                addPresets(extractPresetLinks(reply.text, {
                    source: reply.byAuthor ? "Balasan author" : "Balasan komentar",
                    detail: `@${reply.username || "-"}`,
                    byAuthor: reply.byAuthor,
                    pinned: reply.pinned,
                    username: reply.username,
                    thumb: info.thumb
                }));
            }
        } catch {}
    }
    if (!presets.length && commentError) throw commentError;
    presets.sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.byAuthor) - Number(a.byAuthor));
    await Promise.all(presets.slice(0, 10).map(enrichPreset));
    return {
        author: info.author || "-",
        video: {
            id: videoId,
            url: videoUrl,
            title: info.title || "",
            thumb: info.thumb || "",
            stats: {
                comments: Number(info.stats.commentCount || info.stats.comment_count || comments.length)
            }
        },
        scanned: {
            comments: comments.length,
            replies: scannedReplies
        },
        presetLinks: presets
    };
}

module.exports = amfinder;
module.exports.amfinder = amfinder;
module.exports.extractPresetLinks = extractPresetLinks;
module.exports.parseVideoId = parseVideoId;
