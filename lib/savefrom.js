const crypto = require("crypto");

const CONFIG = {
    pageUrls: [
        "https://en1.savefrom.net/1-youtube-video-downloader-294mS/",
        "https://en.savefrom.net/"
    ],
    workerUrl: "https://worker.savefrom.net/savefrom.php",
    timeoutMs: 25000
};

function getProxyDispatcher(proxyUrl) {
    const raw = proxyUrl || String(process.env.PROXY_LIST || "").split(",")[0]?.trim();
    if (!raw) return null;

    let normalized = raw;
    if (!/^https?:\/\//i.test(normalized)) {
        const parts = normalized.split(":");
        if (parts.length === 2) {
            normalized = `http://${parts[0]}:${parts[1]}`;
        } else if (parts.length === 4) {
            normalized = `http://${encodeURIComponent(parts[2])}:${encodeURIComponent(parts[3])}@${parts[0]}:${parts[1]}`;
        } else {
            return null;
        }
    }

    try {
        const { ProxyAgent } = require("undici");
        return new ProxyAgent(normalized, { connect: { timeout: 12000 } });
    } catch {
        return null;
    }
}

function buildBrowserHeaders(extra = {}) {
    return {
        "user-agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "accept-language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        ...extra
    };
}

function extractCookies(res) {
    if (typeof res.headers.getSetCookie === "function") {
        const list = res.headers.getSetCookie();
        if (list && list.length) {
            return list.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
        }
    }
    const raw = res.headers.get("set-cookie");
    if (!raw) return "";
    return raw
        .split(/,(?=\s*[^;=]+=[^;]+)/)
        .map((c) => c.split(";")[0].trim())
        .filter(Boolean)
        .join("; ");
}

async function fetchWithTimeout(url, init = {}, timeoutMs = CONFIG.timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, {
            ...init,
            signal: controller.signal
        });
    } finally {
        clearTimeout(timer);
    }
}

async function initSession(dispatcher = null) {
    for (const pageUrl of CONFIG.pageUrls) {
        try {
            const origin = new URL(pageUrl).origin;
            const res = await fetchWithTimeout(
                pageUrl,
                {
                    method: "GET",
                    headers: buildBrowserHeaders({
                        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                        "sec-fetch-dest": "document",
                        "sec-fetch-mode": "navigate",
                        "sec-fetch-site": "none"
                    }),
                    ...(dispatcher ? { dispatcher } : {})
                },
                15000
            );
            const cookie = extractCookies(res);
            if (res.ok || cookie) {
                return { origin, referer: pageUrl, cookie };
            }
        } catch {}
    }

    return {
        origin: "https://en1.savefrom.net",
        referer: "https://en1.savefrom.net/",
        cookie: ""
    };
}

function decodeSaveFromResponse(rawText) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) {
        throw new Error("Respons kosong dari server SaveFrom.");
    }

    try {
        return JSON.parse(trimmed);
    } catch {}

    // SaveFrom worker sering mengembalikan script JS: /*js-response*/ ... showResult({...}) atau eval(...)
    const jsonMatch = trimmed.match(/(\{[\s\S]*"url"\s*:\s*\[[\s\S]*\})/);
    if (jsonMatch) {
        try {
            return JSON.parse(jsonMatch[1]);
        } catch {}
    }

    // Evaluasi aman jika formatnya string concatenation / JS wrapper standar SaveFrom
    if (trimmed.includes("showResult") || trimmed.includes("sf.result")) {
        let captured = null;
        const sandbox = {
            window: {},
            document: {},
            sf: {
                result: {
                    show: (data) => {
                        captured = data;
                    }
                }
            },
            showResult: (data) => {
                captured = data;
            }
        };
        try {
            const vm = require("vm");
            vm.runInNewContext(trimmed, sandbox, { timeout: 2000 });
            if (captured) return captured;
        } catch {}
    }

    throw new Error("Format respons SaveFrom tidak dikenali (kemungkinan terblokir proteksi anti-bot).");
}

function normalizeResult(data, targetUrl) {
    const item = Array.isArray(data) ? data[0] : data;
    const rawUrls = Array.isArray(item?.url) ? item.url : [];

    const links = rawUrls
        .filter((u) => u && u.url)
        .map((u) => ({
            url: u.url,
            ext: u.ext || u.type || "mp4",
            quality: u.subname || u.quality || (u.attr?.title ? String(u.attr.title) : "SD"),
            noAudio: Boolean(u.no_audio),
            audioOnly: Boolean(u.audio),
            filesize: u.filesize || null
        }));

    if (!links.length) {
        throw new Error(item?.message || "Link unduhan tidak ditemukan dari SaveFrom.");
    }

    // Prioritaskan MP4 yang memiliki audio
    const bestVideo =
        links.find((l) => l.ext === "mp4" && !l.noAudio && !l.audioOnly) ||
        links.find((l) => !l.audioOnly) ||
        links[0];

    return {
        status: true,
        source: "savefrom",
        originalUrl: targetUrl,
        title: item?.meta?.title || "Media SaveFrom",
        duration: item?.meta?.duration || "-",
        thumbnail: item?.thumb || null,
        bestUrl: bestVideo.url,
        links
    };
}

async function savefrom(targetUrl, options = {}) {
    const cleanUrl = String(targetUrl || "").trim();
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
        throw new Error("URL tidak valid.");
    }

    const dispatcher = options.useProxy === false ? null : getProxyDispatcher(options.proxyUrl);
    const session = await initSession(dispatcher);

    const ts = Date.now();
    const tsSync = Math.floor(ts / 1000);
    const sig = crypto
        .createHash("md5")
        .update(`${cleanUrl}${ts}savefrom`)
        .digest("hex");

    const form = new URLSearchParams({
        sf_url: cleanUrl,
        sf_submit: "",
        new: "2",
        lang: "id",
        app: "",
        country: "id",
        os: "Windows",
        browser: "Chrome",
        channel: "main",
        "sf-nomad": "1",
        ts: String(ts),
        _ts: String(tsSync),
        _tsc: "0",
        _s: sig
    });

    const headers = buildBrowserHeaders({
        accept: "*/*",
        "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        origin: session.origin,
        referer: session.referer,
        "sec-fetch-dest": "empty",
        "sec-fetch-mode": "cors",
        "sec-fetch-site": "same-site",
        ...(session.cookie ? { cookie: session.cookie } : {})
    });

    const res = await fetchWithTimeout(
        CONFIG.workerUrl,
        {
            method: "POST",
            headers,
            body: form.toString(),
            ...(dispatcher ? { dispatcher } : {})
        },
        CONFIG.timeoutMs
    );

    if (res.status === 403) {
        throw new Error(
            "HTTP 403 (Ditolak proteksi anti-bot SaveFrom pada IP server ini. Coba isi PROXY_LIST di env atau gunakan downloader alternatif)."
        );
    }

    if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
    }

    const rawText = await res.text();
    const parsed = decodeSaveFromResponse(rawText);
    return normalizeResult(parsed, cleanUrl);
}

module.exports = {
    savefrom,
    CONFIG
};

