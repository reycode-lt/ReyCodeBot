const warung = require("./warung");

let timer = null;
let busy = false;

function senderNumber(sock) {
    return String((sock && sock.user && sock.user.id) || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}

async function resolveTargetJid(sock, to) {
    const number = String(to || "").replace(/\D/g, "");
    if (!number) throw new Error("Nomor tujuan kosong");
    if (number === senderNumber(sock)) throw new Error("Nomor tujuan sama dengan nomor bot, pakai nomor WhatsApp penerima");
    const pnJid = number + "@s.whatsapp.net";
    if (typeof sock.onWhatsApp === "function") {
        const results = await sock.onWhatsApp(pnJid);
        const found = Array.isArray(results) ? results[0] : null;
        if (!found || found.exists !== true) throw new Error("Nomor tujuan tidak terdaftar di WhatsApp");
        const lid = String(found.lid || "");
        const jid = lid ? (lid.includes("@") ? lid : lid + "@lid") : String(found.jid || pnJid);
        const ownLid = String((sock.user && sock.user.lid) || "").split("@")[0].split(":")[0];
        if (ownLid && jid.split("@")[0].split(":")[0] === ownLid) throw new Error("Nomor tujuan sama dengan nomor bot, pakai nomor WhatsApp penerima");
        console.log(" 📲 WA outbox ke ..." + number.slice(-4) + " via " + (jid.endsWith("@lid") ? "LID" : "PN"));
        return jid;
    }
    return pnJid;
}

async function sendItem(sock, item) {
    const jid = await resolveTargetJid(sock, item.to);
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
    await sock.sendMessage(jid, { text: payload.text || payload.body || "Warung Panel ReyCode" });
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
        } catch (err) {
            console.log(" ⚠️ Tombol WA outbox gagal, teks biasa sudah terkirim:", err.message || err);
        }
    }
}

async function tick() {
    if (busy) return;
    const sock = global.__mainSock;
    if (!sock || !sock.user) return;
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
    console.log(" 📲 WA outbox Warung Panel aktif, memakai sesi bot WA saat ini");
}

module.exports = { startWaOutboxBridge, sendItem, senderNumber, resolveTargetJid };
