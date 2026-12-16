const https = require("https");
const crypto = require("crypto");
const vm = require("vm");
const util = require("util");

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
const BARE_PRESET = /(?:[a-z0-9-]+\.)?(?:alightcreative\.com|alight\.link|drive\.google\.com|mediafire\.com|mega\.nz|terabox\.com|1024terabox\.com)\/[^\s<>"']+/gi;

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
                resolve({ status: res.statusCode, headers: res.headers, data, text, url: target.toString() });
            });
        });
        req.on("timeout", () => req.destroy(new Error("Request timeout.")));
        req.on("error", reject);
    });
}

function mergeCookies(current, setCookie) {
    const map = {};
    for (const part of String(current || "").split("; ")) {
        const idx = part.indexOf("=");
        if (idx > 0) map[part.slice(0, idx)] = part.slice(idx + 1);
    }
    for (const raw of setCookie || []) {
        const part = String(raw).split(";")[0];
        const idx = part.indexOf("=");
        if (idx > 0) map[part.slice(0, idx)] = part.slice(idx + 1);
    }
    return Object.entries(map).map(([key, value]) => `${key}=${value}`).join("; ");
}

function cleanUrl(url) {
    return String(url || "").replace(/[),.!?;:'"\]]+$/g, "");
}

function extractUrls(text) {
    const found = String(text || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
    const bare = (String(text || "").match(BARE_PRESET) || []).map((item) => `https://${item}`);
    return [...new Set([...found, ...bare].map(cleanUrl).filter(Boolean))];
}

function presetType(url, text = "", meta = {}) {
    for (const [pattern, type] of PRESET_HOSTS) {
        if (pattern.test(url)) {
            const trusted = meta.byAuthor || meta.pinned;
            if (!trusted && ["drive", "mediafire", "mega", "terabox"].includes(type) && !/preset|xml|alight|\bam\b/i.test(`${text} ${url}`)) continue;
            return type;
        }
    }
    if (/\.xml(\?|$)/i.test(url)) return "xml";
    if (/\.zip(\?|$)/i.test(url) && (meta.byAuthor || meta.pinned || /preset|xml|alight/i.test(text))) return "xml";
    return "";
}

function extractPresetLinks(text, meta = {}) {
    const out = [];
    for (const url of extractUrls(text)) {
        const type = presetType(url, text, meta);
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
    const info = { author: parseAuthor(url), title: "", thumb: "", stats: {}, cookie: "", sdkUrl: "", wid: "", odinId: "", webIdCreatedTime: "", region: "" };
    const res = await httpGet(url, {
        timeout: 25000,
        headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9,id;q=0.8" }
    });
    info.cookie = mergeCookies("", res.headers["set-cookie"]);
    const html = String(res.data || "");
    const envMatch = html.match(/<script id="tiktok-environment" type="application\/json">([\s\S]*?)<\/script>/);
    if (envMatch) {
        try { info.sdkUrl = JSON.parse(envMatch[1])?.mssdk?.js || ""; } catch {}
    }
    const universal = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    const sigi = html.match(/<script id="SIGI_STATE"[^>]*>([\s\S]*?)<\/script>/);
    for (const raw of [universal?.[1], sigi?.[1]]) {
        if (!raw) continue;
        try {
            const parsed = JSON.parse(raw);
            const appCtx = parsed?.__DEFAULT_SCOPE__?.["webapp.app-context"] || {};
            info.wid = appCtx.wid || info.wid;
            info.odinId = appCtx.odinId || info.odinId;
            info.webIdCreatedTime = appCtx.webIdCreatedTime || info.webIdCreatedTime;
            info.region = appCtx.region || info.region;
            const item = findItemInfo(parsed, videoId);
            if (!item) continue;
            info.author = item.author?.uniqueId || item.author?.unique_id || info.author;
            info.title = item.desc || info.title;
            info.thumb = item.video?.cover || item.video?.originCover || item.video?.dynamicCover || info.thumb;
            info.stats = item.stats || item.statsV2 || {};
            if (Array.isArray(item.comments)) info.embeddedComments = item.comments;
            break;
        } catch {}
    }
    if (!info.title) {
        info.title = html.match(/<meta property="og:description" content="([^"]*)"/)?.[1] || "";
        info.thumb = html.match(/<meta property="og:image" content="([^"]*)"/)?.[1] || info.thumb;
    }
    return info;
}

let sdkCache = { url: "", code: "", at: 0 };

async function loadSdk(sdkUrl) {
    if (sdkCache.code && sdkCache.url === sdkUrl && Date.now() - sdkCache.at < 6 * 60 * 60 * 1000) return sdkCache.code;
    const res = await httpGet(sdkUrl, { timeout: 25000, headers: { "User-Agent": UA, Accept: "*/*" } });
    const code = String(res.text || "");
    if (code.length < 50000) throw new Error("SDK TikTok gagal dimuat.");
    sdkCache = { url: sdkUrl, code, at: Date.now() };
    return code;
}

function makeElement(tag) {
    const element = {
        tagName: String(tag || "div").toUpperCase(),
        style: {},
        children: [],
        width: 300,
        height: 150,
        offsetWidth: 100,
        offsetHeight: 20,
        setAttribute(key, value) { this[key] = value; },
        getAttribute() { return null; },
        appendChild(child) { this.children.push(child); return child; },
        removeChild() {},
        addEventListener() {},
        removeEventListener() {},
        getBoundingClientRect: () => ({ x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20 }),
        getContext(type) {
            if (type !== "2d") {
                return {
                    getParameter(param) {
                        if (param === 7936) return "WebKit";
                        if (param === 7937) return "WebKit WebGL";
                        if (param === 37445) return "Google Inc. (NVIDIA)";
                        if (param === 37446) return "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)";
                        return 0;
                    },
                    getExtension: () => ({}),
                    getSupportedExtensions: () => [],
                    createBuffer: () => ({}),
                    bindBuffer() {},
                    bufferData() {},
                    createProgram: () => ({}),
                    createShader: () => ({}),
                    shaderSource() {},
                    compileShader() {},
                    attachShader() {},
                    linkProgram() {},
                    useProgram() {},
                    getAttribLocation: () => 0,
                    getUniformLocation: () => ({}),
                    enableVertexAttribArray() {},
                    vertexAttribPointer() {},
                    drawArrays() {},
                    readPixels(x, y, w, h, format, pixelType, pixels) {
                        for (let i = 0; i < pixels.length; i++) pixels[i] = i % 251;
                    }
                };
            }
            return {
                canvas: element,
                fillStyle: "",
                font: "",
                fillRect() {},
                fillText() {},
                strokeText() {},
                measureText: (text) => ({ width: String(text).length * 7 }),
                getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).map((_, i) => i % 251) }),
                createLinearGradient: () => ({ addColorStop() {} }),
                beginPath() {},
                arc() {},
                fill() {},
                stroke() {},
                save() {},
                restore() {},
                translate() {},
                rotate() {},
                scale() {},
                drawImage() {},
                rect() {},
                clip() {}
            };
        },
        toDataURL: () => "data:image/png;base64,iVBORw0KGgo=",
        toBlob: (callback) => callback(null)
    };
    return element;
}

async function createSignedSession(info, videoUrl) {
    if (!info.sdkUrl) throw new Error("SDK TikTok tidak ditemukan di halaman video.");
    const code = await loadSdk(info.sdkUrl);
    let cookie = info.cookie || "";
    const store = {};
    const storage = {
        getItem: (key) => (key in store ? store[key] : null),
        setItem: (key, value) => { store[key] = String(value); },
        removeItem: (key) => { delete store[key]; }
    };
    const parsedUrl = new URL(videoUrl);
    const document = {
        cookie,
        referrer: "https://www.tiktok.com/",
        title: "TikTok",
        location: null,
        createElement: makeElement,
        createElementNS: (ns, tag) => makeElement(tag),
        addEventListener() {},
        removeEventListener() {},
        documentElement: makeElement("html"),
        body: makeElement("body"),
        head: makeElement("head"),
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: () => null,
        visibilityState: "visible",
        hidden: false,
        fonts: { check: () => true, ready: Promise.resolve() }
    };
    document.location = {
        href: videoUrl,
        protocol: "https:",
        host: "www.tiktok.com",
        hostname: "www.tiktok.com",
        pathname: parsedUrl.pathname,
        search: "",
        origin: "https://www.tiktok.com"
    };
    const realFetch = async (input) => {
        const target = String(input?.url || input);
        const res = await httpGet(target, {
            timeout: 25000,
            headers: {
                "User-Agent": UA,
                Referer: videoUrl,
                Cookie: cookie,
                Accept: "application/json, text/plain, */*",
                "Accept-Language": "en-US,en;q=0.9"
            }
        });
        cookie = mergeCookies(cookie, res.headers["set-cookie"]);
        document.cookie = cookie;
        return new Response(res.text || "", {
            status: res.status,
            headers: { "content-type": res.headers["content-type"] || "application/json" }
        });
    };
    const window = {
        navigator: {
            userAgent: UA,
            appVersion: "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            appName: "Netscape",
            product: "Gecko",
            language: "en-US",
            languages: ["en-US", "en"],
            platform: "Win32",
            hardwareConcurrency: 8,
            deviceMemory: 8,
            cookieEnabled: true,
            plugins: { length: 5 },
            mimeTypes: { length: 2 },
            vendor: "Google Inc.",
            maxTouchPoints: 0,
            webdriver: false,
            doNotTrack: null,
            connection: { effectiveType: "4g", downlink: 10, rtt: 50, saveData: false },
            userAgentData: {
                brands: [{ brand: "Chromium", version: "124" }, { brand: "Google Chrome", version: "124" }],
                mobile: false,
                platform: "Windows",
                getHighEntropyValues: async () => ({ architecture: "x86", bitness: "64", model: "", platformVersion: "15.0.0", uaFullVersion: "124.0.0.0" })
            },
            mediaDevices: {},
            permissions: { query: async () => ({ state: "prompt" }) },
            getBattery: async () => ({ charging: true, level: 1 })
        },
        document,
        location: document.location,
        screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24, orientation: { type: "landscape-primary", angle: 0 } },
        innerWidth: 1920,
        innerHeight: 969,
        outerWidth: 1920,
        outerHeight: 1080,
        devicePixelRatio: 1,
        localStorage: storage,
        sessionStorage: storage,
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => true,
        setTimeout,
        setInterval,
        clearTimeout,
        clearInterval,
        console,
        TextEncoder: util.TextEncoder,
        TextDecoder: util.TextDecoder,
        URL,
        URLSearchParams,
        Blob,
        FormData,
        Headers,
        Request,
        Response,
        Event: class { constructor(type) { this.type = type; } },
        CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
        MutationObserver: class { observe() {} disconnect() {} },
        IntersectionObserver: class { observe() {} disconnect() {} },
        ResizeObserver: class { observe() {} disconnect() {} },
        XMLHttpRequest: class { open() {} setRequestHeader() {} send() {} addEventListener() {} },
        fetch: realFetch,
        crypto: require("crypto").webcrypto,
        performance: { now: () => performance.now(), timing: { navigationStart: Date.now() }, getEntriesByType: () => [] },
        history: { length: 2 },
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        requestAnimationFrame: (callback) => setTimeout(() => callback(Date.now()), 16),
        cancelAnimationFrame: clearTimeout,
        queueMicrotask,
        structuredClone,
        AudioContext: class {},
        webkitAudioContext: class {},
        RTCPeerConnection: class {},
        OffscreenCanvas: class {
            constructor(width, height) { this.width = width; this.height = height; }
            getContext() { return makeElement("canvas").getContext("2d"); }
        }
    };
    window.window = window;
    window.self = window;
    window.top = window;
    window.parent = window;
    window.globalThis = window;
    vm.runInContext(code, vm.createContext(window), { timeout: 10000 });
    if (!window.byted_acrawler?.init) throw new Error("SDK TikTok tidak siap.");
    window.byted_acrawler.init({
        aid: 1988,
        dfp: true,
        boomerang: true,
        enablePathList: ["/api/comment/list/", "/api/comment/list/reply/"]
    });
    try { if (info.wid) window.byted_acrawler.setTTWebid(info.wid); } catch {}
    try { if (info.wid) window.byted_acrawler.setTTWebidV2(info.wid); } catch {}
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return {
        async getJson(path, params) {
            document.cookie = cookie;
            const query = new URLSearchParams(params).toString();
            const response = await window.fetch(`https://www.tiktok.com${path}?${query}`);
            const text = await response.text();
            if (!text) return null;
            try { return JSON.parse(text); } catch { return null; }
        }
    };
}

function webParams(info, extra = {}) {
    return {
        aid: "1988",
        app_language: "en",
        app_name: "tiktok_web",
        browser_language: "en-US",
        browser_name: "Mozilla",
        browser_online: "true",
        browser_platform: "Win32",
        browser_version: "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        channel: "tiktok_web",
        cookie_enabled: "true",
        device_id: info.wid || "7301234567890123456",
        odinId: info.odinId || "",
        WebIdLastTime: info.webIdCreatedTime || "",
        device_platform: "web_pc",
        enter_from: "video_detail",
        focus_state: "true",
        from_page: "video",
        history_len: "2",
        is_fullscreen: "false",
        is_page_visible: "true",
        language: "en",
        os: "windows",
        priority_region: "",
        referer: "https://www.tiktok.com/",
        region: info.region || "ID",
        screen_height: "1080",
        screen_width: "1920",
        tz_name: "Asia/Jakarta",
        webcast_language: "en",
        ...extra
    };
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

async function fetchWebComments(session, info, videoId, author, maxComments) {
    const comments = [];
    let cursor = 0;
    let hasMore = true;
    let emptyPages = 0;
    while (hasMore && comments.length < maxComments) {
        const data = await session.getJson("/api/comment/list/", webParams(info, {
            aweme_id: videoId,
            count: "20",
            cursor: String(cursor)
        }));
        const list = Array.isArray(data?.comments) ? data.comments : [];
        if (!list.length) {
            emptyPages++;
            if (!comments.length && emptyPages < 3) {
                await new Promise((resolve) => setTimeout(resolve, 1500));
                continue;
            }
            break;
        }
        comments.push(...list.map((comment) => normalizeComment(comment, author)));
        cursor = Number(data.cursor || cursor + list.length);
        hasMore = !!(data.has_more ?? data.hasMore);
    }
    return comments.slice(0, maxComments);
}

async function fetchWebReplies(session, info, videoId, comment, author, maxReplies) {
    const replies = [];
    let cursor = 0;
    let hasMore = true;
    while (hasMore && replies.length < maxReplies) {
        const data = await session.getJson("/api/comment/list/reply/", webParams(info, {
            aweme_id: videoId,
            comment_id: comment.cid,
            count: "20",
            cursor: String(cursor)
        }));
        const list = Array.isArray(data?.comments) ? data.comments : [];
        if (!list.length) break;
        replies.push(...list.map((reply) => normalizeComment(reply, author)));
        cursor = Number(data.cursor || cursor + list.length);
        hasMore = !!(data.has_more ?? data.hasMore);
    }
    return replies.slice(0, maxReplies);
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
    const attempts = COMMENT_HOSTS.map(async (host) => {
        const res = await httpGet(`${host}${path}`, {
            timeout: 10000,
            params: mobileParams(params),
            headers: { "User-Agent": MOBILE_UA, Accept: "application/json" }
        });
        if (res.data && typeof res.data === "object" && Array.isArray(res.data.comments)) return res.data;
        throw new Error("TikTok memblokir pengambilan komentar dari server ini. Coba lagi nanti.");
    });
    try {
        return await Promise.any(attempts);
    } catch {
        throw new Error("TikTok memblokir pengambilan komentar dari server ini. Coba lagi nanti.");
    }
}

async function fetchMobileComments(videoId, author, maxComments) {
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
        comments.push(...list.map((comment) => normalizeComment(comment, author)));
        cursor = Number(data.cursor || cursor + list.length);
        hasMore = !!(data.has_more ?? data.hasMore);
    }
    return comments.slice(0, maxComments);
}

async function fetchMobileReplies(videoId, comment, author, maxReplies) {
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
        replies.push(...list.map((reply) => normalizeComment(reply, author)));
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

async function fetchCreatorBio(author) {
    const creator = { signature: "", bioLink: "" };
    if (!author) return creator;
    try {
        const res = await httpGet(`https://www.tiktok.com/@${encodeURIComponent(author)}`, {
            timeout: 20000,
            headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9,id;q=0.8" }
        });
        const html = String(res.data || "");
        const match = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
        if (!match) return creator;
        const user = JSON.parse(match[1])?.__DEFAULT_SCOPE__?.["webapp.user-detail"]?.userInfo?.user;
        creator.signature = String(user?.signature || "");
        creator.bioLink = String(user?.bioLink?.link || "");
    } catch {}
    return creator;
}

function publicHttpsUrl(raw) {
    try {
        const target = new URL(String(raw || ""));
        if (target.protocol !== "https:") return "";
        const host = target.hostname.toLowerCase();
        if (host === "localhost" || host.endsWith(".local") || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) return "";
        return target.toString();
    } catch {
        return "";
    }
}

async function fetchBioPresets(bioLink, author, thumb) {
    const target = publicHttpsUrl(bioLink);
    if (!target) return [];
    const meta = {
        source: "Link bio creator",
        detail: `@${author || "-"}`,
        byAuthor: true,
        username: author,
        thumb
    };
    const presets = extractPresetLinks(target, meta);
    try {
        const res = await httpGet(target, {
            timeout: 15000,
            headers: { "User-Agent": UA, Accept: "text/html,*/*" }
        });
        const html = String(res.text || "").slice(0, 600000).replace(/&amp;/g, "&");
        const hrefs = [...html.matchAll(/href=["']([^"']+)["']/gi)].map((item) => item[1]).join("\n");
        presets.push(...extractPresetLinks(hrefs, meta));
        presets.push(...extractPresetLinks(html.replace(/<[^>]+>/g, " "), meta));
    } catch {}
    const seen = new Set();
    return presets.filter((preset) => {
        const key = preset.url.replace(/\/$/, "").toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}


const AMFINDER_WEB = "https://amfinder.web.id";
const AMFINDER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
let amfinderDeviceId = "";

function httpRequest(url, options = {}) {
    return new Promise((resolve, reject) => {
        const target = new URL(url);
        const body = options.body ? JSON.stringify(options.body) : null;
        const req = https.request(target, {
            method: options.method || "GET",
            timeout: options.timeout || 30000,
            headers: {
                "User-Agent": AMFINDER_UA,
                "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
                "sec-ch-ua": "\"Google Chrome\";v=\"141\", \"Chromium\";v=\"141\", \"Not?A_Brand\";v=\"24\"",
                "sec-ch-ua-mobile": "?0",
                "sec-ch-ua-platform": "\"Windows\"",
                ...(options.headers || {}),
                ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {})
            }
        }, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
                const text = Buffer.concat(chunks).toString("utf8");
                let data = text;
                try { data = JSON.parse(text); } catch {}
                resolve({ status: res.statusCode, headers: res.headers, data, text });
            });
        });
        req.on("timeout", () => req.destroy(new Error("Request timeout.")));
        req.on("error", reject);
        if (body) req.write(body);
        req.end();
    });
}

async function amfinderWebToken() {
    await httpRequest(`${AMFINDER_WEB}/`, {
        timeout: 20000,
        headers: { Accept: "text/html,application/xhtml+xml", "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none" }
    }).catch(() => null);
    if (!amfinderDeviceId) amfinderDeviceId = crypto.randomUUID();
    const did = amfinderDeviceId;
    const handshakeHeaders = { Origin: AMFINDER_WEB, Referer: `${AMFINDER_WEB}/`, "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin" };
    const challenge = await httpRequest(`${AMFINDER_WEB}/api/v/9c72e41f`, { method: "POST", timeout: 20000, headers: handshakeHeaders, body: { did } });
    const o = challenge.data;
    if (!o || !o.ok || !o.cid || !o.salt) throw new Error("Handshake amfinder.web.id gagal.");
    const canvasHash = crypto.createHash("sha256").update(`${o.salt}:${o.p}`).digest().readInt32BE(0) || 1;
    const env = { c: canvasHash, sw: 1920, sh: 1080, cd: 24, dpr: 1, tz: "Asia/Jakarta", tzo: -420, hc: 8, mtp: 0, w: true, d: true };
    let inner = 23063;
    const innerText = `${o.salt}:${o.p}:${env.tz}:${env.tzo}:${env.cd}`;
    for (let i = 0; i < innerText.length; i++) {
        inner = (inner << 5) - inner + innerText.charCodeAt(i) * (i + 1) | 0;
        inner ^= inner >>> 7;
    }
    const bsig = crypto.createHash("sha256").update(`v2#${o.p}#${o.cid}#${o.salt}#${env.c}#${env.sw}x${env.sh}#${env.tz}#${env.tzo}#${env.hc}#${env.dpr}#${inner}`).digest("hex");
    const proofText = `${o.p}#${o.cid}#${did}#${o.ts}#${bsig}#${String(o.salt).slice(0, 8)}`;
    const powKey = crypto.createHmac("sha256", Buffer.from(o.salt, "hex")).update(`${o.p}:am-pow-v2`).digest();
    let proof = Buffer.from(proofText);
    const rounds = Math.max(1, Math.min(100000, Math.floor(o.rounds) || 1));
    for (let i = 0; i < rounds; i++) proof = crypto.createHmac("sha256", powKey).update(proof).digest();
    const verified = await httpRequest(`${AMFINDER_WEB}/api/v/9c72e41f`, {
        method: "POST",
        timeout: 20000,
        headers: handshakeHeaders,
        body: { cid: o.cid, did, ts: o.ts, proof: proof.toString("hex"), bsig, env, score: 0, reasons: [] }
    });
    if (!verified.data?.token) throw new Error("Token amfinder.web.id gagal dibuat.");
    return verified.data.token;
}

function presetDedupeKey(url) {
    const drive = String(url || "").match(/drive\.google\.com\/file\/d\/([^/?#]+)/i);
    if (drive) return `drive:${drive[1]}`;
    return String(url || "").replace(/\/$/, "").toLowerCase();
}

async function amfinderWeb(input) {
    const token = await amfinderWebToken();
    const res = await httpRequest(`${AMFINDER_WEB}/api/find?url=${encodeURIComponent(input)}&t=${encodeURIComponent(token)}`, {
        timeout: 120000,
        headers: { Accept: "text/event-stream", Referer: `${AMFINDER_WEB}/`, "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin", "Cache-Control": "no-cache" }
    });
    if (res.status !== 200) throw new Error(`amfinder.web.id HTTP ${res.status}`);
    let result = null;
    let errorMessage = "";
    for (const block of String(res.text || "").split(/\r?\n\r?\n/)) {
        const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();
        const dataLine = block.match(/^data:\s*(.+)$/m)?.[1];
        if (!dataLine) continue;
        if (event === "result") {
            try { result = JSON.parse(dataLine); } catch {}
        } else if (event === "error") {
            try { errorMessage = JSON.parse(dataLine).message || errorMessage; } catch {}
        }
    }
    if (!result) throw new Error(errorMessage || "amfinder.web.id tidak mengembalikan hasil.");
    const author = String(result.authorDetail?.uniqueId || result.author || "").replace(/^@/, "");
    const thumb = result.video?.cover || result.authorDetail?.avatar || "";
    const seen = new Set();
    const presetLinks = [];
    for (const preset of Array.isArray(result.presetLinks) ? result.presetLinks : []) {
        if (!preset?.url) continue;
        const key = presetDedupeKey(preset.url);
        if (seen.has(key)) continue;
        seen.add(key);
        presetLinks.push({
            title: preset.title || "Preset Alight Motion",
            type: preset.type || "preset",
            size: preset.size || "",
            url: preset.url,
            thumb,
            source: preset.source === "comment" ? "Komentar creator" : preset.source || "-",
            detail: preset.detail || (author ? `@${author}` : "-"),
            byAuthor: !!preset.byAuthor,
            pinned: !!preset.pinned,
            username: String(preset.detail || "").match(/@([\w.]+)/)?.[1] || author
        });
    }
    presetLinks.sort((a, b) => Number(b.byAuthor) - Number(a.byAuthor) || Number(b.pinned) - Number(a.pinned));
    return {
        author: author || "-",
        video: {
            id: String(result.videoId || result.video?.id || ""),
            url: result.videoUrl || result.video?.url || input,
            title: result.video?.description || result.video?.title || "",
            thumb,
            stats: { comments: Number(result.video?.stats?.comments || result.scanned?.comments || 0) }
        },
        scanned: {
            comments: Number(result.scanned?.comments || 0),
            replies: Number(result.scanned?.replies || 0)
        },
        blocked: false,
        creator: {
            signature: result.authorDetail?.bio || "",
            bioLink: result.authorDetail?.bioLink || ""
        },
        presetLinks
    };
}

async function amfinder(input, options = {}) {
    const target = extractUrls(input)[0] || String(input || "").trim();
    if (!/tiktok\.com|youtube\.com|youtu\.be/i.test(target)) throw new Error("Link TikTok/YouTube tidak valid.");
    try {
        return await amfinderWeb(target);
    } catch (err) {
        if (!/tiktok\.com/i.test(target)) throw err;
    }
    const resolved = await resolveUrl(target);
    const videoId = parseVideoId(resolved) || parseVideoId(target);
    if (!videoId) throw new Error("ID video TikTok tidak ditemukan. Pastikan link valid dan tidak privat.");
    const videoUrl = resolved.includes("tiktok.com") ? resolved : target;
    const info = await fetchVideoInfo(videoUrl, videoId);
    const extraCookie = options.cookie || global.tiktokCookie || "";
    if (extraCookie) info.cookie = mergeCookies(info.cookie, String(extraCookie).split(/;\s*/));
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
    let session = null;
    let commentError = null;
    if (Array.isArray(info.embeddedComments) && info.embeddedComments.length) {
        comments = info.embeddedComments.map((comment) => normalizeComment(comment, info.author));
    }
    if (!comments.length) {
        try {
            session = await createSignedSession(info, videoUrl);
            comments = await fetchWebComments(session, info, videoId, info.author, maxComments);
        } catch (err) {
            commentError = err;
        }
    }
    if (!comments.length) {
        try {
            comments = await fetchMobileComments(videoId, info.author, maxComments);
            session = null;
            commentError = null;
        } catch (err) {
            commentError = commentError || err;
        }
    }
    for (const comment of comments) {
        addPresets(extractPresetLinks(comment.text, {
            source: comment.byAuthor ? "Komentar creator" : comment.pinned ? "Komentar pinned" : "Komentar",
            detail: `@${comment.username || "-"}`,
            byAuthor: comment.byAuthor,
            pinned: comment.pinned,
            username: comment.username,
            thumb: info.thumb
        }));
    }
    let scannedReplies = 0;
    const threads = comments
        .filter((comment) => comment.cid && comment.replyTotal > 0)
        .sort((a, b) => Number(b.byAuthor || b.pinned) - Number(a.byAuthor || a.pinned))
        .slice(0, maxReplyThreads);
    for (const thread of threads) {
        try {
            const replies = session
                ? await fetchWebReplies(session, info, videoId, thread, info.author, 50)
                : await fetchMobileReplies(videoId, thread, info.author, 50);
            scannedReplies += replies.length;
            for (const reply of replies) {
                addPresets(extractPresetLinks(reply.text, {
                    source: reply.byAuthor ? "Balasan creator" : "Balasan komentar",
                    detail: `@${reply.username || "-"}`,
                    byAuthor: reply.byAuthor,
                    pinned: reply.pinned,
                    username: reply.username,
                    thumb: info.thumb
                }));
            }
        } catch {}
    }
    let creator = { signature: "", bioLink: "" };
    if (!presets.length) {
        creator = await fetchCreatorBio(info.author);
        addPresets(extractPresetLinks(creator.signature, {
            source: "Bio creator",
            detail: `@${info.author || "-"}`,
            byAuthor: true,
            username: info.author,
            thumb: info.thumb
        }));
        if (!presets.length && creator.bioLink) {
            addPresets(await fetchBioPresets(creator.bioLink, info.author, info.thumb));
        }
    }
    const blocked = !comments.length && !!commentError;
    presets.sort((a, b) => Number(b.byAuthor) - Number(a.byAuthor) || Number(b.pinned) - Number(a.pinned));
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
        blocked,
        creator,
        presetLinks: presets
    };
}

module.exports = amfinder;
module.exports.amfinder = amfinder;
module.exports.extractPresetLinks = extractPresetLinks;
module.exports.parseVideoId = parseVideoId;
