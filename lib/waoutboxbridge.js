const warung = require("./warung");

const SENDER_NUMBER = "6285837513050";
let timer = null;
let busy = false;
let warnedSender = false;

function senderNumber(sock) {
    return String((sock && sock.user && sock.user.id) || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}

async function sendItem(sock, item) {
    const jid = item.to + "@s.whatsapp.net";
    const payload = item.payload || {};
    const buttons = [];
    if (payload.copyCode) {
        buttons.push({ name: "cta_copy", buttonParamsJson: JSON.stringify({ display_text: payload.copyLabel || "Salin", copy_code: String(payload.copyCode) }) });
    }
    for (const copy of payload.copyButtons || []) {
        if (copy && copy.code) {
            buttons.push({ name: "cta_copy", buttonParamsJson: JSON.stringify({ display_text: copy.label || "Salin", copy_code: String(copy.code) }) });
        }
    }
    if (payload.url) {
        buttons.push({ name: "cta_url", buttonParamsJson: JSON.stringify({ display_text: payload.urlLabel || "Buka", url: String(payload.url) }) });
    }
    if (buttons.length && payload.body) {
        try {
            await sock.relayMessage(jid, {
                interactiveMessage: {
                    header: { title: payload.title || "Warung Panel ReyCode" },
                    body: { text: payload.body },
                    footer: { text: payload.footer || "Warung Panel ReyCode" },
                    nativeFlowMessage: { buttons }
                }
            }, {});
            return;
        } catch (err) {
            console.log(" ⚠️ Tombol WA outbox gagal, kirim teks biasa:", err.message || err);
        }
    }
    await sock.sendMessage(jid, { text: payload.text || payload.body || "Warung Panel ReyCode" });
}

async function tick() {
    if (busy) return;
    const sock = global.__mainSock;
    if (!sock || !sock.user) return;
    if (senderNumber(sock) !== SENDER_NUMBER) {
        if (!warnedSender) {
            warnedSender = true;
            console.log(" ⚠️ WA outbox Warung Panel menunggu sender " + SENDER_NUMBER + ", bot sekarang " + (senderNumber(sock) || "tidak diketahui"));
        }
        return;
    }
    busy = true;
    try {
        const pending = await warung.get("/api/bot/wa-outbox/pending");
        for (const item of (pending && pending.data) || []) {
            try {
                await sendItem(sock, item);
                await warung.post("/api/bot/wa-outbox/report", { id: item.id, ok: true });
            } catch (err) {
                await warung.post("/api/bot/wa-outbox/report", { id: item.id, ok: false, error: err.message || String(err) }).catch(() => {});
            }
        }
    } catch {}
    busy = false;
}

function startWaOutboxBridge() {
    if (timer) return;
    timer = setInterval(tick, 3000);
    setTimeout(tick, 1500);
    console.log(" 📲 WA outbox Warung Panel aktif, sender " + SENDER_NUMBER);
}

module.exports = { startWaOutboxBridge, sendItem, senderNumber, SENDER_NUMBER };
