const https = require("https");
const crypto = require("crypto");

function extractUrls(text) {
    const found = String(text || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
    return [...new Set(found.map((url) => url.replace(/[),.!?;:'"\]]+$/g, "")).filter(Boolean))];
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
    let inner = 32315;
    const innerText = `${o.salt}:${o.p}:${env.tz}:${env.tzo}:${env.cd}:${env.mtp}:${env.dpr}`;
    for (let i = 0; i < innerText.length; i++) {
        inner = (inner << 5) - inner + innerText.charCodeAt(i) * (i + 1) | 0;
        inner ^= inner >>> 7;
    }
    const bsig = crypto.createHash("sha256").update(`v3#${o.p}#${o.cid}#${o.salt}#${env.c}#${env.sw}x${env.sh}#${env.tz}#${env.tzo}#${env.hc}#${env.dpr}#${env.mtp}#${inner}`).digest("hex");
    const proofText = `${o.p}#${o.cid}#${did}#${o.ts}#${bsig}#${String(o.salt).slice(0, 8)}`;
    const powKey = crypto.createHmac("sha256", Buffer.from(o.salt, "hex")).update(`${o.p}:am-pow-v3`).digest();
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

async function amfinder(input) {
    const target = extractUrls(input)[0] || String(input || "").trim();
    if (!/tiktok\.com|youtube\.com|youtu\.be/i.test(target)) throw new Error("Link TikTok/YouTube tidak valid.");
    return amfinderWeb(target);
}

module.exports = amfinder;
module.exports.amfinder = amfinder;
