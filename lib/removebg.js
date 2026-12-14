const path = require("path");
const crypto = require("crypto");
const os = require("os");
const fsp = require("fs/promises");

async function pixa(img) {
    let filePath = img;
    let shouldCleanup = false;

    if (Buffer.isBuffer(img)) {
        if (!img.length) throw new Error("Buffer gambar kosong.");
        filePath = path.join(os.tmpdir(), `removebg-${crypto.randomUUID()}.jpg`);
        await fsp.writeFile(filePath, img);
        shouldCleanup = true;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);

    try {
        const fileBuffer = await fsp.readFile(filePath);
        const fileName = path.basename(filePath);

        const form = new FormData();
        form.append("image", new Blob([fileBuffer], { type: "image/jpeg" }), fileName);
        form.append("format", "png");
        form.append("model", "v1");

        const res = await fetch("https://api2.pixelcut.app/image/matte/v1", {
            method: "POST",
            signal: controller.signal,
            headers: {
                "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36",
                "Accept": "application/json, text/plain, */*",
                "sec-ch-ua": '"Chromium";v="139", "Not;A=Brand";v="99"',
                "x-locale": "en",
                "x-client-version": "web:pixa.com:4a5b0af2",
                "sec-ch-ua-mobile": "?1",
                "sec-ch-ua-platform": '"Android"',
                "origin": "https://www.pixa.com",
                "sec-fetch-site": "cross-site",
                "sec-fetch-mode": "cors",
                "sec-fetch-dest": "empty",
                "referer": "https://www.pixa.com/",
                "accept-language": "id-ID,id;q=0.9,en-AU;q=0.8,en;q=0.7,en-US;q=0.6"
            },
            body: form
        });

        if (!res.ok) {
            throw new Error(`Pixelcut API Error Status: ${res.status}`);
        }

        const contentType = res.headers.get("content-type") || "";
        const arrayBuffer = await res.arrayBuffer();
        const resultBuffer = Buffer.from(arrayBuffer);

        if (contentType.includes("application/json")) {
            const errJson = JSON.parse(resultBuffer.toString("utf8"));
            throw new Error(errJson?.message || errJson?.error || "Respons API tidak mengembalikan gambar.");
        }

        if (!resultBuffer.length) {
            throw new Error("Hasil gambar dari server kosong.");
        }

        return resultBuffer;
    } catch (err) {
        if (err.name === "AbortError") {
            throw new Error("Koneksi ke server RemoveBG timeout (30 detik).");
        }
        throw err;
    } finally {
        clearTimeout(timeout);
        if (shouldCleanup) {
            try {
                await fsp.unlink(filePath);
            } catch {}
        }
    }
}

module.exports = { pixa, removebg: pixa };

