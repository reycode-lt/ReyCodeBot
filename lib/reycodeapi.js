const BASE_URL = "https://restapi.reycode.loc.cc";

function apiKey() {
    return String(global.apikey?.reycode || global.reycodeApiKey || process.env.REYCODE_APIKEY || "").trim();
}

let preferredBase = "";
let preferredAt = 0;

function apiUrls() {
    const internal = String(global.reycodeApiInternalUrl || process.env.REYCODE_API_INTERNAL_URL || "").trim().replace(/\/$/, "");
    const urls = [];
    const add = (url) => { if (url && url !== "ISI_SENDIRI" && !urls.includes(url)) urls.push(url); };
    add(internal);
    add("http://127.0.0.1:2006");
    add("http://172.18.0.1:2006");
    add("http://172.17.0.1:2006");
    add(preferredBase);
    add(BASE_URL);
    return urls;
}

function setPreferred(base) {
    preferredBase = base;
    preferredAt = Date.now();
}

async function probeBase(base) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
        const res = await fetch(base + "/status", {
            method: "GET",
            headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", Accept: "application/json" },
            signal: controller.signal
        });
        await res.text().catch(() => "");
        return res.ok;
    } catch {
        return false;
    } finally {
        clearTimeout(timer);
    }
}

async function orderedBases() {
    const urls = apiUrls();
    if (preferredBase && Date.now() - preferredAt < 600000 && urls.includes(preferredBase)) {
        return [preferredBase, ...urls.filter((url) => url !== preferredBase)];
    }
    for (const url of urls) {
        if (await probeBase(url)) {
            setPreferred(url);
            return [url, ...urls.filter((item) => item !== url)];
        }
    }
    return urls;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function detectMime(buf) {
    if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
    if (buf.length > 12 && buf.subarray(0, 4).toString() === "RIFF") return "image/webp";
    return "image/jpeg";
}

function makeForm(fields, fileBuffer, extraFiles) {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields || {})) {
        if (value !== undefined && value !== null && value !== "") form.append(name, String(value));
    }
    if (fileBuffer && fileBuffer.length) {
        const mime = detectMime(fileBuffer);
        const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
        form.append("file", new Blob([fileBuffer], { type: mime }), `input.${ext}`);
    }
    for (const [name, buffer] of Object.entries(extraFiles || {})) {
        if (!buffer || !buffer.length) continue;
        const mime = detectMime(buffer);
        const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
        form.append(name, new Blob([buffer], { type: mime }), `${name}.${ext}`);
    }
    return form;
}

async function postOnce(baseUrl, path, fields, fileBuffer, key, extraFiles) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), path === "/canvas/nanobanana" ? 360000 : 240000);
    try {
        const res = await fetch(baseUrl + path, {
            method: "POST",
            headers: { "x-api-key": key, "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", Accept: "application/json" },
            body: makeForm(fields, fileBuffer, extraFiles),
            signal: controller.signal
        });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch {}
        return { status: res.status, ok: res.ok, json };
    } finally {
        clearTimeout(timer);
    }
}

async function postForm(path, fields, fileBuffer, extraFiles) {
    const key = apiKey();
    if (!key || key === "ISI_SENDIRI") throw new Error("API key ReyCode belum dipasang di global.apikey.reycode config bot.");
    const urls = await orderedBases();
    let lastError = null;
    for (let attempt = 0; attempt < urls.length; attempt++) {
        try {
            const { status, ok, json } = await postOnce(urls[attempt], path, fields, fileBuffer, key, extraFiles);
            if (json && ok && json.status !== false) { setPreferred(urls[attempt]); return json.result || json.data || json; }
            const tokenHabis = json && /free tokens|used all your/i.test(String(json.message || ""));
            if (tokenHabis) { const habis = new Error("Token gratis NanoBanana habis di semua proxy yang dicoba, coba lagi sebentar lagi ya."); habis.nonRetryable = true; throw habis; }
            const retryable = !json || [403, 500, 502, 503, 504].includes(status);
            const message = json && json.message ? json.message : status === 403 ? "Kena verifikasi keamanan API" : "API lagi sibuk";
            lastError = new Error(message);
            lastError.status = status;
            if (!retryable) throw lastError;
            console.error(`[REYCODE API RETRY] ${path} attempt ${attempt + 1}/${urls.length} status ${status}`);
        } catch (err) {
            if (err && err.nonRetryable) throw err;
            if (err && err.name === "AbortError") throw new Error("Prosesnya timeout, coba lagi sebentar lagi ya.");
            if (err === lastError && lastError && !/API lagi sibuk|verifikasi keamanan/.test(lastError.message)) throw err;
            if (urls[attempt] === preferredBase) preferredAt = 0;
            lastError = err;
            console.error(`[REYCODE API RETRY] ${path} attempt ${attempt + 1}/${urls.length} ${lastError.message || lastError}`);
        }
        if (attempt < urls.length - 1) await sleep(500 * (attempt + 1));
    }
    const gagal = new Error(`${(lastError && lastError.message) || "API lagi sibuk"}${lastError && lastError.status ? ` (HTTP ${lastError.status})` : ""}, sudah dicoba ${urls.length}x tapi belum berhasil, coba lagi sebentar lagi ya.`);
    gagal.status = lastError && lastError.status;
    throw gagal;
}

async function getOnce(baseUrl, path, params, key, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const url = new URL(baseUrl + path);
        for (const [name, value] of Object.entries(params || {})) {
            if (value !== undefined && value !== null && value !== "") url.searchParams.set(name, String(value));
        }
        const res = await fetch(url.toString(), {
            method: "GET",
            headers: { "x-api-key": key, "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", Accept: "application/json" },
            signal: controller.signal
        });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch {}
        return { status: res.status, ok: res.ok, json };
    } finally {
        clearTimeout(timer);
    }
}

async function getJson(path, params, timeoutMs = 60000) {
    const key = apiKey();
    if (!key || key === "ISI_SENDIRI") throw new Error("API key ReyCode belum dipasang di global.apikey.reycode config bot.");
    const urls = await orderedBases();
    let lastError = null;
    for (let attempt = 0; attempt < urls.length; attempt++) {
        try {
            const { status, ok, json } = await getOnce(urls[attempt], path, params, key, timeoutMs);
            if (json && ok && json.status !== false) { setPreferred(urls[attempt]); return json.result || json.data || json; }
            const retryable = !json || status === 403 || (!path.startsWith("/download/") && [500, 502, 503, 504].includes(status));
            const message = json && json.message ? json.message : status === 403 ? "Kena verifikasi keamanan API" : "API lagi sibuk";
            lastError = new Error(message);
            lastError.status = status;
            if (!retryable) throw lastError;
            console.error(`[REYCODE API RETRY] ${path} attempt ${attempt + 1}/${urls.length} status ${status}`);
        } catch (err) {
            if (err && err.name === "AbortError") throw new Error("Prosesnya timeout, coba lagi sebentar lagi ya.");
            if (err === lastError && lastError && ![403, 500, 502, 503, 504].includes(lastError.status)) throw err;
            if (urls[attempt] === preferredBase) preferredAt = 0;
            lastError = err;
            console.error(`[REYCODE API RETRY] ${path} attempt ${attempt + 1}/${urls.length} ${lastError.message || lastError}`);
        }
        if (attempt < urls.length - 1) await sleep(500 * (attempt + 1));
    }
    const gagal = new Error(`${(lastError && lastError.message) || "API lagi sibuk"}${lastError && lastError.status ? ` (HTTP ${lastError.status})` : ""}, sudah dicoba ${urls.length}x tapi belum berhasil, coba lagi sebentar lagi ya.`);
    gagal.status = lastError && lastError.status;
    throw gagal;
}

async function downloadResult(result) {
    const url = result && (result.downloadUrl || result.video || result.audio || result.image || result.url);
    if (!url) throw new Error("Hasil tidak ditemukan dari API.");
    const parsed = new URL(url, BASE_URL);
    const candidates = [];
    if (parsed.hostname === new URL(BASE_URL).hostname) {
        for (const base of await orderedBases()) candidates.push(base + parsed.pathname + parsed.search);
    }
    if (!candidates.includes(parsed.toString())) candidates.push(parsed.toString());
    let lastError = null;
    for (let attempt = 0; attempt < candidates.length; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 120000);
        try {
            const res = await fetch(candidates[attempt], {
                headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" },
                signal: controller.signal
            });
            if (res.ok) return Buffer.from(await res.arrayBuffer());
            lastError = new Error("Gagal mengunduh hasil dari API.");
        } catch (err) {
            lastError = err && err.name === "AbortError" ? new Error("Unduh hasil timeout, coba lagi sebentar lagi ya.") : err;
            console.error(`[REYCODE API DOWNLOAD RETRY] attempt ${attempt + 1}/${candidates.length} ${lastError.message || lastError}`);
        } finally {
            clearTimeout(timer);
        }
        if (attempt < candidates.length - 1) await sleep(1000 * (attempt + 1));
    }
    throw lastError || new Error("Gagal mengunduh hasil dari API.");
}

module.exports = { BASE_URL, postForm, getJson, downloadResult, detectMime };
