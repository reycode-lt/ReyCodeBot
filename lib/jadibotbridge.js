const warung = require("./warung");
const { startJadiBot, stopJadiBot, listJadiBot } = require("./jadibot");

let timer = null;
let busy = false;
const handled = new Set();

async function report(username, number, status, message, pairingCode) {
    await warung.post("/api/bot/jadibot/report", {
        username,
        number,
        status,
        message: message || "",
        pairingCode: pairingCode || null
    }).catch(() => {});
}

async function handleAction(action) {
    const key = action.id + ":" + action.action;
    if (handled.has(key)) return;
    handled.add(key);
    if (handled.size > 500) handled.clear();
    try {
        if (action.action === "stop") {
            await stopJadiBot(action.number, true);
            await report(action.username, action.number, "stopped", "Jadibot dihentikan");
            return;
        }
        const clash = listJadiBot().find((item) => item.number === action.number && item.ownerUsername && item.ownerUsername !== action.username);
        if (clash) {
            await report(action.username, action.number, "error", "Nomor ini sedang dipakai jadibot akun lain");
            return;
        }
        await report(action.username, action.number, "connecting", "Bot sedang menyiapkan kode pairing...");
        await startJadiBot({
            phoneNumber: action.number,
            customCode: action.customCode || "REYCODE1",
            parentSock: global.__mainSock || null,
            ownerUsername: action.username,
            onPairingCode: async (code) => {
                await report(action.username, action.number, "pairing", "Masukkan kode ini di WhatsApp kamu", code);
            },
            onStatus: async (status, message) => {
                await report(action.username, action.number, status, message);
            },
            isRestore: false
        });
    } catch (err) {
        await report(action.username, action.number, "error", err.message || String(err));
    }
}

async function tick() {
    if (busy) return;
    busy = true;
    try {
        const pending = await warung.get("/api/bot/jadibot/pending");
        for (const action of (pending && pending.data) || []) {
            await handleAction(action);
        }
        await warung.post("/api/bot/jadibot/sync", {
            clones: listJadiBot().map((item) => ({
                number: item.number,
                connected: item.connected,
                pairingCode: item.pairingCode
            }))
        }).catch(() => {});
    } catch {}
    busy = false;
}

function startJadibotBridge() {
    if (timer) return;
    timer = setInterval(tick, 5000);
    setTimeout(tick, 2000);
    console.log(" 🤖 Jadibot bridge Warung Panel aktif");
}

module.exports = { startJadibotBridge };
