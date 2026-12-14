const fs = require("fs");
const path = require("path");

const REPO_URL = "https://github.com/reycode-lt/ReyCodeBot";
const REMOTE_PACKAGE = "https://raw.githubusercontent.com/reycode-lt/ReyCodeBot/main/package.json";
const DB_FILE = path.join(__dirname, "..", "database", "version.json");
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

let lastCheckAt = 0;
let checking = false;

function localVersion() {
    try {
        return require("../package.json").version || "0.0.0";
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

async function fetchRemoteVersion() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const res = await fetch(REMOTE_PACKAGE, { signal: controller.signal });
        if (!res.ok) return null;
        const data = await res.json();
        return data.version || null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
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

async function checkUpdate(sock, manual = false) {
    if (checking) return null;
    if (!manual && Date.now() - lastCheckAt < CHECK_INTERVAL_MS) return null;
    checking = true;
    lastCheckAt = Date.now();
    try {
        const local = localVersion();
        const state = readState();
        const remote = await fetchRemoteVersion();
        const result = { local, remote, updated: false, updateAvailable: false };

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
                await notifyOwner(sock, `🔔 ReyCodeBot ada update!\n\nVersi baru ${remote} tersedia, versi bot sekarang ${local}.\nAmbil update-nya di repo:\n${REPO_URL}`);
            }
        }

        return result;
    } catch {
        return null;
    } finally {
        checking = false;
    }
}

module.exports = { checkUpdate, localVersion, REPO_URL };
