const BASE_URL = "https://restapi.reycode.loc.cc";

function apiKey() {
    return String(global.reycodeApiKey || process.env.REYCODE_APIKEY || "").trim();
}

function detectMime(buf) {
    if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return "image/png";
    if (buf.length > 12 && buf.subarray(0, 4).toString() === "RIFF") return "image/webp";
    return "image/jpeg";
}

async function postForm(path, fields, fileBuffer) {
    const key = apiKey();
    if (!key || key === "ISI_SENDIRI") throw new Error("API key ReyCode belum dipasang di config bot.");
    const form = new FormData();
    for (const [name, value] of Object.entries(fields || {})) {
        if (value !== undefined && value !== null && value !== "") form.append(name, String(value));
    }
    if (fileBuffer && fileBuffer.length) {
        const mime = detectMime(fileBuffer);
        const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
        form.append("file", new Blob([fileBuffer], { type: mime }), `input.${ext}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 180000);
    let res;
    try {
        res = await fetch(BASE_URL + path, {
            method: "POST",
            headers: { "x-api-key": key },
            body: form,
            signal: controller.signal
        });
    } catch (err) {
        if (err && err.name === "AbortError") throw new Error("Prosesnya timeout, coba lagi sebentar lagi ya.");
        throw new Error("Gagal menghubungi ReyCode API, coba lagi sebentar lagi ya.");
    } finally {
        clearTimeout(timer);
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    if (!json) throw new Error(res.status === 403 ? "Kena verifikasi keamanan API, coba lagi sebentar lagi ya." : "API lagi sibuk, coba lagi sebentar lagi ya.");
    if (!res.ok || json.status === false) throw new Error(json.message || "Request API gagal.");
    return json.result || json.data || json;
}

async function downloadResult(result) {
    const url = result && (result.downloadUrl || result.image || result.url);
    if (!url) throw new Error("Hasil gambar tidak ditemukan dari API.");
    const full = new URL(url, BASE_URL).toString();
    const res = await fetch(full);
    if (!res.ok) throw new Error("Gagal mengunduh hasil gambar dari API.");
    return Buffer.from(await res.arrayBuffer());
}

module.exports = { BASE_URL, postForm, downloadResult, detectMime };
