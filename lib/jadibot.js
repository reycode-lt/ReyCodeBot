const fs = require("fs");
const path = require("path");
const pino = require("pino");
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    jidNormalizedUser,
    Browsers
} = require("@whiskeysockets/baileys");

const JADIBOT_BASE_DIR = path.join(process.cwd(), "database", "jadibot");
if (!fs.existsSync(JADIBOT_BASE_DIR)) {
    fs.mkdirSync(JADIBOT_BASE_DIR, { recursive: true });
}

if (!global.jadibotSessions) {
    global.jadibotSessions = new Map();
}
const activeSessions = global.jadibotSessions;

function sanitizePairingCode(rawCode = "") {
    const cleaned = String(rawCode || "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
    if (!cleaned) return "REYCODE1";
    return cleaned.slice(0, 8).padEnd(8, "1");
}

function normalizePhoneNumber(rawNum = "") {
    let clean = String(rawNum || "").split("@")[0].replace(/\D/g, "");
    if (!clean) return "";
    if (clean.startsWith("08")) clean = "62" + clean.slice(1);
    else if (clean.startsWith("8")) clean = "62" + clean;
    if (clean.length < 8 || clean.length > 16) return "";
    return clean;
}

function removeSessionDir(phoneNumber) {
    const sessionDir = path.join(JADIBOT_BASE_DIR, phoneNumber);
    try {
        if (fs.existsSync(sessionDir)) {
            fs.rmSync(sessionDir, { recursive: true, force: true });
        }
    } catch {}
}

async function stopJadiBot(phoneNumber, wipeAuth = true) {
    const clean = normalizePhoneNumber(phoneNumber);
    if (!clean) {
        return { success: false, reason: "Nomor tidak valid." };
    }

    const existing = activeSessions.get(clean);
    if (existing) {
        existing.manualStop = true;
        try {
            if (wipeAuth && existing.sock?.logout) {
                await existing.sock.logout().catch(() => {});
            }
            existing.sock?.end?.(new Error("Stopped by user"));
        } catch {}
        activeSessions.delete(clean);
    }

    if (wipeAuth) {
        removeSessionDir(clean);
    }

    return { success: true, number: clean };
}

function listJadiBot() {
    const list = [];
    for (const [number, info] of activeSessions.entries()) {
        list.push({
            number,
            status: info.connected ? "Connected" : "Connecting",
            owner: info.ownerJid || "-",
            customCode: info.customCode || "REYCODE1",
            startedAt: info.startedAt || Date.now()
        });
    }
    return list;
}

async function startJadiBot({
    phoneNumber,
    customCode = "REYCODE1",
    parentSock = null,
    notifyChat = null,
    ownerJid = null,
    isRestore = false
}) {
    const number = normalizePhoneNumber(phoneNumber);
    if (!number) {
        throw new Error("Nomor target tidak valid (contoh: 6287891422607).");
    }

    const pairingCustom = sanitizePairingCode(customCode);

    if (activeSessions.has(number)) {
        const current = activeSessions.get(number);
        if (current.connected) {
            throw new Error(`Nomor *${number}* sudah aktif sebagai JadiBot!`);
        }
        await stopJadiBot(number, false);
    }

    const sessionDir = path.join(JADIBOT_BASE_DIR, number);
    if (!fs.existsSync(sessionDir)) {
        fs.mkdirSync(sessionDir, { recursive: true });
    }

    const logger = pino({ level: "silent" });
    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);

    let version;
    try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
    } catch {
        version = [2, 3000, 1023223821];
    }

    const childSock = makeWASocket({
        version,
        logger,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, logger)
        },
        browser: Browsers.ubuntu("Chrome"),
        printQRInTerminal: false,
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        defaultQueryTimeoutMs: 60000
    });

    childSock.public = true;
    childSock.isJadiBot = true;
    childSock.parentNumber = number;

    const sessionState = {
        sock: childSock,
        number,
        customCode: pairingCustom,
        ownerJid: ownerJid || `${number}@s.whatsapp.net`,
        connected: false,
        manualStop: false,
        pairingRequested: false,
        startedAt: Date.now()
    };
    activeSessions.set(number, sessionState);

    childSock.ev.on("creds.update", saveCreds);

    // Request Custom Pairing Code jika sesi belum terdaftar
    if (!state.creds.registered && !isRestore) {
        setTimeout(async () => {
            if (sessionState.manualStop || sessionState.pairingRequested) return;
            sessionState.pairingRequested = true;

            try {
                const code = await childSock.requestPairingCode(number, pairingCustom);
                const formattedCode = String(code || pairingCustom)
                    .match(/.{1,4}/g)
                    ?.join("-") || code;

                if (parentSock && notifyChat) {
                    const targetMention = ownerJid || `${number}@s.whatsapp.net`;
                    await parentSock.sendMessage(notifyChat, {
                        text:
                            `╭━━━〔 *PAIRING CODE JADIBOT* 〕━━━╮\n` +
                            `┃ 📱 *Nomor*       : @${number}\n` +
                            `┃ 🔑 *Custom Code* : *${pairingCustom}*\n` +
                            `┃ 🔐 *Kode Pairing*: \`${formattedCode}\`\n` +
                            `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                            `*Cara Tautkan Perangkat:*\n` +
                            `1. Buka WhatsApp di nomor target\n` +
                            `2. Masuk ke *Perangkat Tertaut* → *Tautkan Perangkat*\n` +
                            `3. Pilih *Tautkan dengan nomor telepon saja*\n` +
                            `4. Masukkan kode: *${formattedCode}*\n\n` +
                            `_Kode berlaku sekitar 60 detik._`,
                        mentions: [targetMention]
                    });
                }
            } catch (err) {
                console.error(`[JADIBOT PAIRING ERROR - ${number}]`, err.message || err);
                if (parentSock && notifyChat) {
                    await parentSock.sendMessage(notifyChat, {
                        text: `❌ Gagal meminta pairing code untuk *${number}*:\n${err.message || String(err)}`
                    }).catch(() => {});
                }
                await stopJadiBot(number, true);
            }
        }, 3000);
    }

    childSock.ev.on("connection.update", async (update) => {
        const { connection, lastDisconnect } = update;

        if (connection === "open") {
            sessionState.connected = true;
            const connectedJid = jidNormalizedUser(childSock.user?.id || `${number}@s.whatsapp.net`);
            console.log(`[JADIBOT CONNECTED] ${connectedJid}`);

            if (parentSock && notifyChat && !isRestore) {
                await parentSock.sendMessage(notifyChat, {
                    text:
                        `✅ *JADIBOT BERHASIL TERHUBUNG!*\n\n` +
                        `• *Akun Clone:* @${connectedJid.split("@")[0]}\n` +
                        `• *Custom Code:* ${pairingCustom}\n` +
                        `• *Status:* Online & Siap Digunakan`,
                    mentions: [connectedJid]
                }).catch(() => {});
            }
        }

        if (connection === "close") {
            sessionState.connected = false;
            if (sessionState.manualStop) {
                activeSessions.delete(number);
                return;
            }

            const statusCode =
                lastDisconnect?.error?.output?.statusCode ||
                lastDisconnect?.error?.statusCode;

            const shouldLogout =
                statusCode === DisconnectReason.loggedOut ||
                statusCode === 401 ||
                statusCode === 403;

            if (shouldLogout) {
                console.log(`[JADIBOT LOGGED OUT] ${number} (Status ${statusCode})`);
                activeSessions.delete(number);
                removeSessionDir(number);
                if (parentSock && notifyChat) {
                    await parentSock.sendMessage(notifyChat, {
                        text: `⚠️ Sesi JadiBot *${number}* telah logout/terputus permanen dan dibersihkan.`
                    }).catch(() => {});
                }
            } else {
                console.log(`[JADIBOT RECONNECTING] ${number} (Code: ${statusCode || "unknown"})`);
                activeSessions.delete(number);
                setTimeout(() => {
                    startJadiBot({
                        phoneNumber: number,
                        customCode: pairingCustom,
                        parentSock,
                        notifyChat: null,
                        ownerJid: sessionState.ownerJid,
                        isRestore: true
                    }).catch((err) => {
                        console.error(`[JADIBOT RECONNECT FAIL - ${number}]`, err.message);
                    });
                }, 4000);
            }
        }
    });

    childSock.ev.on("messages.upsert", async (chatUpdate) => {
        try {
            if (chatUpdate.type !== "notify") return;
            const handler = require("../system/handler");
            for (const msg of chatUpdate.messages || []) {
                if (!msg?.message || msg.key?.remoteJid === "status@broadcast") continue;
                await handler(childSock, msg);
            }
        } catch (err) {
            console.error(`[JADIBOT HANDLER ERROR - ${number}]`, err);
        }
    });

    return {
        number,
        customCode: pairingCustom,
        sock: childSock
    };
}

async function restoreAllJadiBots(parentSock = null) {
    try {
        if (!fs.existsSync(JADIBOT_BASE_DIR)) return;
        const folders = fs.readdirSync(JADIBOT_BASE_DIR);
        for (const folder of folders) {
            const credsPath = path.join(JADIBOT_BASE_DIR, folder, "creds.json");
            if (fs.existsSync(credsPath)) {
                await startJadiBot({
                    phoneNumber: folder,
                    parentSock,
                    isRestore: true
                }).catch(() => {});
            }
        }
    } catch (err) {
        console.error("[JADIBOT RESTORE ERROR]", err.message);
    }
}

module.exports = {
    startJadiBot,
    stopJadiBot,
    listJadiBot,
    restoreAllJadiBots,
    sanitizePairingCode,
    normalizePhoneNumber
};

