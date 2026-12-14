const fs = require("fs");
const path = require("path");
const https = require("https");

const REPO_URL = "https://github.com/reycode-lt/ReyCodeBot";
const RAW_URL = "https://raw.githubusercontent.com/reycode-lt/ReyCodeBot/main/package.json";
const API_URL = "https://api.github.com/repos/reycode-lt/ReyCodeBot/contents/package.json";
const DB_FILE = path.join(__dirname, "..", "database", "version.json");
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

let lastCheckAt = 0;
let inFlight = null;

function localVersion() {
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version || "0.0.0";
    } catch {
        return "0.0.0";
    }
}

function readState() {
    try {
        return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    } catch {
        return {};
    }
}

function writeState(state) {
    try {
        fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
        fs.writeFileSync(DB_FILE, JSON.stringify(state, null, 2));
    } catch {}
}

function compareVersion(a, b) {
    const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const diff = (pa[i] || 0) - (pb[i] || 0);
        if (diff !== 0) return diff;
    }
    return 0;
}

function httpsGetJson(url) {
    return new Promise((resolve, reject) => {
        const req = https.get(url, { headers: { "User-Agent": "ReyCodeBot", "Accept": "application/json" } }, (res) => {
            let body = "";
            res.on("data", (chunk) => { body += chunk; });
            res.on("end", () => {
                if (res.statusCode < 200 || res.statusCode >= 300) return reject(new Error(`HTTP ${res.statusCode}`));
                try {
                    resolve(JSON.parse(body));
                } catch {
                    reject(new Error("respons bukan JSON"));
                }
            });
        });
        req.setTimeout(10000, () => req.destroy(new Error("timeout 10 detik")));
        req.on("error", reject);
    });
}

async function fetchRemoteVersion() {
    let lastError = null;
    try {
        const data = await httpsGetJson(RAW_URL);
        if (data.version) return { version: data.version, error: null };
        lastError = new Error("versi tidak ada di package.json repo");
    } catch (e) {
        lastError = e;
    }
    try {
        const data = await httpsGetJson(API_URL);
        const decoded = JSON.parse(Buffer.from(String(data.content || ""), "base64").toString("utf8"));
        if (decoded.version) return { version: decoded.version, error: null };
        lastError = new Error("versi tidak ada di package.json repo");
    } catch (e) {
        lastError = e;
    }
    return { version: null, error: lastError ? lastError.message : "tidak diketahui" };
}

function ownerJids() {
    const raw = Array.isArray(global.owner) ? global.owner : [global.owner];
    return raw
        .map((v) => String(Array.isArray(v) ? v[0] : v || "").replace(/[^0-9]/g, ""))
        .filter(Boolean)
        .map((n) => `${n}@s.whatsapp.net`);
}

async function notifyOwner(sock, text) {
    for (const jid of ownerJids()) {
        await sock.sendMessage(jid, { text }).catch(() => {});
    }
}

async function doCheck(sock, manual) {
    const local = localVersion();
    const state = readState();
    const fetched = await fetchRemoteVersion();
    const remote = fetched.version;
    const result = { local, remote, error: fetched.error, updated: false, updateAvailable: false };
    if (state.version !== local) {
        result.updated = true;
        state.version = local;
        if (state.notifiedUpdate && compareVersion(state.notifiedUpdate, local) <= 0) {
            delete state.notifiedUpdate;
        }
        writeState(state);
        await notifyOwner(sock, `✅ ReyCodeBot berhasil update ke versi ${local}\n\nRepo: ${REPO_URL}`);
    }
    if (remote && compareVersion(remote, local) > 0) {
        result.updateAvailable = true;
        if (manual || state.notifiedUpdate !== remote) {
            state.notifiedUpdate = remote;
            writeState(state);
            if (!manual) {
                await notifyOwner(sock, `🔔 ReyCodeBot ada update!\n\nVersi baru ${remote} tersedia, versi bot sekarang ${local}.\nAmbil update-nya di repo:\n${REPO_URL}`);
            }
        }
    }
    return result;
}

async function checkUpdate(sock, manual = false) {
    if (inFlight) return inFlight;
    if (!manual && Date.now() - lastCheckAt < CHECK_INTERVAL_MS) return null;
    lastCheckAt = Date.now();
    inFlight = doCheck(sock, manual)
        .catch((e) => ({ local: localVersion(), remote: null, error: e.message, updated: false, updateAvailable: false }))
        .finally(() => { inFlight = null; });
    return inFlight;
}

module.exports = { checkUpdate, localVersion, REPO_URL };
