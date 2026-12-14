const fs = require("fs");
const path = require("path");
const { ProxyAgent } = require("undici");

const CONFIG = {
    api: "https://api.longhair.ai",
    proxyApi: "https://apiii-xrina.my.id/tools/proxy",
    proxyListUrl: "https://api.ikyyxd.my.id/v2l/proxy-free/ikyy-xsample",
    origin: "https://buzz-cut.ai",
    productId: "3",
    requestTimeoutMs: 25000,
    pollIntervalMs: 5000,
    pollTimeoutMs: 180000,
    maxProxyAttempts: 6,
    defaultPrompt: "ubah warna rambutnya jadi putih"
};

const MIME = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".heic": "image/heic",
    ".heif": "image/heif"
};

function getProxyAgent(proxyUrl) {
    if (!proxyUrl || typeof proxyUrl !== "string") return null;
    try {
        return new ProxyAgent(proxyUrl, {
            connect: { timeout: 12000 }
        });
    } catch {
        return null;
    }
}

function parseProxyEntry(entry) {
    if (!entry || typeof entry !== "string") return null;
    const trimmed = entry.trim();
    if (!trimmed) return null;

    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed;
    }

    const parts = trimmed.split(":");
    if (parts.length === 2) {
        const [host, port] = parts;
        if (host && port) return `http://${host.trim()}:${port.trim()}`;
    }

    if (parts.length === 4) {
        const [host, port, user, pass] = parts;
        if (host && port && user && pass) {
            return `http://${encodeURIComponent(user.trim())}:${encodeURIComponent(pass.trim())}@${host.trim()}:${port.trim()}`;
        }
    }

    return null;
}

function normalizeProxyUrl(item) {
    if (!item) return null;
    if (typeof item === "string") {
        return parseProxyEntry(item);
    }
    if (typeof item === "object") {
        if (typeof item.url === "string" && item.url.trim()) {
            return parseProxyEntry(item.url);
        }
        const host = item.ip || item.host || item.address;
        const port = item.port;
        if (host && port) {
            const proto = String(item.protocol || "http").toLowerCase().replace(/:$/, "");
            const scheme = ["http", "https"].includes(proto) ? proto : "http";
            const user = item.username || item.user;
            const pass = item.password || item.pass;
            if (user && pass) {
                return `${scheme}://${encodeURIComponent(String(user).trim())}:${encodeURIComponent(String(pass).trim())}@${String(host).trim()}:${String(port).trim()}`;
            }
            return `${scheme}://${String(host).trim()}:${String(port).trim()}`;
        }
    }
    return null;
}

function maskProxyUrl(proxyUrl) {
    if (!proxyUrl) return "-";
    try {
        const u = new URL(proxyUrl);
        return `${u.protocol}//${u.hostname}:${u.port}`;
    } catch {
        return String(proxyUrl).replace(/\/\/[^@]+@/, "//***@");
    }
}

function extractProxyList(payload) {
    const rawList = [];

    if (Array.isArray(payload)) {
        rawList.push(...payload);
    } else if (payload && typeof payload === "object") {
        const containers = [
            payload.data,
            payload.result,
            payload.proxies,
            payload.list,
            payload.data?.data,
            payload.data?.list,
            payload.data?.proxies,
            payload.result?.data,
            payload.result?.list
        ];
        for (const c of containers) {
            if (Array.isArray(c)) {
                rawList.push(...c);
            } else if (c && typeof c === "object") {
                rawList.push(c);
            }
        }
    }

    const seen = new Set();
    const candidates = [];

    for (const item of rawList) {
        if (
            item &&
            typeof item === "object" &&
            item.status &&
            String(item.status).toLowerCase() !== "alive"
        ) {
            continue;
        }
        const normalized = normalizeProxyUrl(item);
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        candidates.push({
            url: normalized,
            displayUrl: maskProxyUrl(normalized),
            protocol: typeof item === "object" ? (item.protocol || "http") : "http",
            country: typeof item === "object" ? (item.country || "-") : "-",
            speed: typeof item === "object" ? (item.speed || "-") : "-",
            status: typeof item === "object" ? (item.status || "alive") : "alive"
        });
    }

    return candidates;
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

async function fetchEndpointPayload(url, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            method: "GET",
            signal: controller.signal,
            headers: {
                accept: "application/json, text/plain, */*",
                "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
            }
        });
        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }
        const text = await res.text();
        try {
            return JSON.parse(text);
        } catch {
            return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        }
    } finally {
        clearTimeout(timer);
    }
}

async function fetchProxyCandidates(timeoutMs = 10000) {
    const merged = [];
    const seen = new Set();

    const envList = String(process.env.PROXY_LIST || "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);

    if (envList.length) {
        for (const p of extractProxyList(envList)) {
            if (!seen.has(p.url)) {
                seen.add(p.url);
                merged.push(p);
            }
        }
    }

    const sources = [CONFIG.proxyListUrl, CONFIG.proxyApi].filter(Boolean);
    for (const src of sources) {
        try {
            const payload = await fetchEndpointPayload(src, timeoutMs);
            const list = shuffleArray(extractProxyList(payload));
            for (const p of list) {
                if (!seen.has(p.url)) {
                    seen.add(p.url);
                    merged.push(p);
                }
            }
        } catch (err) {
            console.warn(`[IMG2IMG PROXY LIST WARNING] (${src}):`, err.message || err);
        }
    }

    return merged;
}

function buildSessionFromProxy(proxy = null) {
    const dispatcher = proxy?.url ? getProxyAgent(proxy.url) : null;
    return {
        api: CONFIG.api,
        proxy: proxy
            ? {
                  ...proxy,
                  url: proxy.displayUrl || maskProxyUrl(proxy.url)
              }
            : null,
        dispatcher,
        headers: {
            accept: "application/json",
            origin: CONFIG.origin,
            referer: `${CONFIG.origin}/`,
            "x-product-id": CONFIG.productId,
            "user-agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36"
        }
    };
}

function withRequestOptions(session, init = {}, timeoutMs = CONFIG.requestTimeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return {
        init: {
            ...init,
            signal: controller.signal,
            ...(session?.dispatcher ? { dispatcher: session.dispatcher } : {})
        },
        cleanup: () => clearTimeout(timer)
    };
}

async function safeFetch(url, session, init = {}, timeoutMs = CONFIG.requestTimeoutMs) {
    const { init: reqInit, cleanup } = withRequestOptions(session, init, timeoutMs);
    try {
        return await fetch(url, reqInit);
    } catch (err) {
        const causeMsg = err?.cause?.message || err?.cause?.code || "";
        const baseMsg = err?.name === "AbortError" ? "Request timeout" : (err?.message || String(err));
        throw new Error(causeMsg ? `${baseMsg} (${causeMsg})` : baseMsg);
    } finally {
        cleanup();
    }
}

async function readBody(res) {
    const text = await res.text();
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

function detectMimeAndName(fileInput, filename = "image.jpg") {
    const cleanName = path.basename(String(filename || "image.jpg").trim()) || "image.jpg";
    const ext = path.extname(cleanName).toLowerCase();

    if (MIME[ext]) {
        return { mime: MIME[ext], filename: cleanName };
    }

    if (Buffer.isBuffer(fileInput) && fileInput.length >= 12) {
        if (fileInput[0] === 0xff && fileInput[1] === 0xd8 && fileInput[2] === 0xff) {
            return { mime: "image/jpeg", filename: `${path.parse(cleanName).name}.jpg` };
        }
        if (
            fileInput[0] === 0x89 &&
            fileInput[1] === 0x50 &&
            fileInput[2] === 0x4e &&
            fileInput[3] === 0x47
        ) {
            return { mime: "image/png", filename: `${path.parse(cleanName).name}.png` };
        }
        if (
            fileInput.toString("ascii", 0, 4) === "RIFF" &&
            fileInput.toString("ascii", 8, 12) === "WEBP"
        ) {
            return { mime: "image/webp", filename: `${path.parse(cleanName).name}.webp` };
        }
    }

    return { mime: "image/jpeg", filename: `${path.parse(cleanName).name}.jpg` };
}

async function uploadImage(session, fileInput, filename = "image.jpg") {
    let buffer;
    let resolvedName = filename;

    if (Buffer.isBuffer(fileInput)) {
        buffer = fileInput;
    } else if (typeof fileInput === "string" && fileInput.trim()) {
        const fullPath = path.resolve(fileInput.trim());
        buffer = await fs.promises.readFile(fullPath);
        resolvedName = path.basename(fullPath);
    } else {
        throw new Error("Input gambar tidak valid.");
    }

    if (!buffer.length) {
        throw new Error("Buffer gambar kosong.");
    }

    const { mime, filename: safeName } = detectMimeAndName(buffer, resolvedName);

    const form = new FormData();
    form.append("image", new Blob([buffer], { type: mime }), safeName);

    const res = await safeFetch(
        `${session.api}/api/v2/image/upload`,
        session,
        {
            method: "POST",
            headers: session.headers,
            body: form
        },
        30000
    );
    const body = await readBody(res);
    if (!res.ok || body?.code !== 200 || !body?.data?.img_url) {
        throw new Error(`upload failed: HTTP ${res.status} ${JSON.stringify(body)}`);
    }
    return body.data.img_url;
}

async function createJob(session, imgUrl, prompt, aspectRatio = "default") {
    const res = await safeFetch(
        `${session.api}/api/v2/img-generate/create`,
        session,
        {
            method: "POST",
            headers: { ...session.headers, "content-type": "application/json" },
            body: JSON.stringify({
                img_url: imgUrl,
                prompt,
                aspect_ratio: aspectRatio
            })
        },
        25000
    );
    const body = await readBody(res);
    if (!res.ok || body?.code !== 200 || !body?.data?.job_id) {
        throw new Error(`create failed: HTTP ${res.status} ${JSON.stringify(body)}`);
    }
    return body.data.job_id;
}

async function waitResult(session, jobId) {
    const deadline = Date.now() + CONFIG.pollTimeoutMs;
    for (;;) {
        const res = await safeFetch(
            `${session.api}/api/v2/task/result?job_id=${encodeURIComponent(jobId)}`,
            session,
            {
                method: "GET",
                headers: session.headers
            },
            20000
        );
        const body = await readBody(res);
        if (!res.ok || body?.code !== 200) {
            throw new Error(`result failed: HTTP ${res.status} ${JSON.stringify(body)}`);
        }
        const status = body.data?.status;
        if (status === "success") return body.data.task_result;
        if (status !== "running") {
            throw new Error(`job ended with status "${status}": ${JSON.stringify(body)}`);
        }
        if (Date.now() > deadline) {
            throw new Error(`job ${jobId} timed out after ${CONFIG.pollTimeoutMs}ms`);
        }
        await new Promise((r) => setTimeout(r, CONFIG.pollIntervalMs));
    }
}

async function downloadBuffer(url, session = null) {
    const res = await safeFetch(url, session, { method: "GET" }, 30000);
    if (!res.ok) {
        throw new Error(`download failed: HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) {
        throw new Error("Hasil gambar kosong.");
    }
    return buf;
}

async function runWithSession(session, fileInput, finalPrompt, aspectRatio, filename) {
    const imgUrl = await uploadImage(session, fileInput, filename);
    const jobId = await createJob(session, imgUrl, finalPrompt, aspectRatio);
    const resultUrl = await waitResult(session, jobId);
    const buffer = await downloadBuffer(resultUrl, session);

    return {
        status: true,
        job_id: jobId,
        input_url: imgUrl,
        url: resultUrl,
        prompt: finalPrompt,
        proxy: session.proxy,
        buffer
    };
}

function isRetryableError(err) {
    return /fetch failed|timeout|connecttimeout|und_err|socket|econn|enotfound|proxy|tls|undici|407|403|usage limit/i.test(
        err?.message || ""
    );
}

async function img2img(fileInput, prompt = CONFIG.defaultPrompt, options = {}) {
    const finalPrompt = String(prompt || "").trim() || CONFIG.defaultPrompt;
    const aspectRatio = options.aspectRatio || "default";
    const filename = options.filename || "image.jpg";
    const useProxy = options.useProxy !== false;

    const sessions = [];
    if (useProxy) {
        const candidates = await fetchProxyCandidates();
        for (const p of candidates.slice(0, CONFIG.maxProxyAttempts)) {
            sessions.push(buildSessionFromProxy(p));
        }
    }
    sessions.push(buildSessionFromProxy(null));

    let lastErr = null;
    for (let i = 0; i < sessions.length; i++) {
        const session = sessions[i];
        try {
            return await runWithSession(session, fileInput, finalPrompt, aspectRatio, filename);
        } catch (err) {
            lastErr = err;
            const hasMore = i < sessions.length - 1;
            if (!hasMore || !isRetryableError(err)) {
                throw err;
            }
            const label = session.proxy?.url ? `proxy ${session.proxy.url}` : "koneksi langsung";
            console.warn(`[IMG2IMG] Gagal via ${label} (${err.message}), mencoba kandidat berikutnya...`);
        }
    }

    throw lastErr || new Error("Gagal memproses gambar.");
}

module.exports = {
    img2img,
    uploadImage,
    createJob,
    waitResult,
    downloadBuffer,
    parseProxyEntry,
    fetchProxyCandidates,
    buildSessionFromProxy,
    CONFIG
};

