require("./config");
const { verifyIntegrity } = require("./system/security");

// Validasi integritas sebelum memuat Baileys & sistem bot
verifyIntegrity({
    expectedAliasSpec: "github:reycode-lt/ReyCodeBaileys",
    expectedRealPkgName: "reycode-baileys",
    strictExit: true
});

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    jidDecode
} = require("@whiskeysockets/baileys");

const pino = require("pino");
const chalk = require("chalk");
const readline = require("readline");
const fs = require("fs");
const os = require("os");
const path = require("path");
const handler = require("./system/handler");
const { cacheMessage } = require("./system/helper");
const { handleGroupParticipants } = require("./lib/welcome");
const { restoreAllJadiBots } = require("./lib/jadibot");
const { startJadibotBridge } = require("./lib/jadibotbridge");
const { startWaOutboxBridge } = require("./lib/waoutboxbridge");

const SESSION_DIR = path.join(__dirname, "session");
const SESSION_BACKUP_DIR = path.join(__dirname, "session-backup");
const PLUGINS_DIR = path.join(__dirname, "plugins");
let isReconnecting = false;
let hasNotifiedOwner = false;
let restoreAttempted = false;
let isConnected = false;
let currentSock = null;
let backupTimer = null;

function backupSession() {
    try {
        if (!fs.existsSync(SESSION_DIR)) return false;
        if (fs.existsSync(SESSION_BACKUP_DIR)) {
            fs.rmSync(SESSION_BACKUP_DIR, { recursive: true, force: true });
        }
        fs.cpSync(SESSION_DIR, SESSION_BACKUP_DIR, { recursive: true });
        return true;
    } catch {
        return false;
    }
}

function restoreSessionBackup() {
    try {
        if (!fs.existsSync(SESSION_BACKUP_DIR)) return false;
        if (fs.existsSync(SESSION_DIR)) {
            fs.rmSync(SESSION_DIR, { recursive: true, force: true });
        }
        fs.cpSync(SESSION_BACKUP_DIR, SESSION_DIR, { recursive: true });
        return true;
    } catch {
        return false;
    }
}

function startBackupTimer() {
    if (backupTimer) return;
    backupTimer = setInterval(() => {
        if (isConnected) backupSession();
    }, 30 * 60 * 1000);
}

function shutdownBot() {
    try {
        if (currentSock) currentSock.end();
    } catch {}
    setTimeout(() => process.exit(0), 1500);
}

process.on("SIGTERM", shutdownBot);
process.on("SIGINT", shutdownBot);

const { restartBot } = require("./lib/restart");
let lastOpenAt = Date.now();
let hasOpenedOnce = false;
let autoRestartInProgress = false;
let unhandledCount = 0;
let unhandledWindowStart = Date.now();

async function autoRestart(reason) {
    if (autoRestartInProgress) return;
    autoRestartInProgress = true;
    console.log(chalk.yellowBright(" ♻️ Restart otomatis: " + reason));
    try {
        if (currentSock && isConnected && Array.isArray(global.owner) && global.owner.length > 0) {
            const primaryOwner = String(global.owner[0]).replace(/\D/g, "");
            if (primaryOwner) {
                await currentSock.sendMessage(primaryOwner + "@s.whatsapp.net", { text: "♻️ Bot restart otomatis: " + reason }).catch(() => {});
                await new Promise((resolve) => setTimeout(resolve, 2000));
            }
        }
        await restartBot();
    } catch (err) {
        autoRestartInProgress = false;
        console.error(chalk.redBright(" ❌ Restart otomatis gagal:"), err.message);
    }
}

function scheduleDailyRestart() {
    const wibNow = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jakarta" }));
    const next = new Date(wibNow);
    next.setHours(24, 0, 0, 0);
    const delay = next - wibNow;
    console.log(chalk.cyan(" 🕛 Restart terjadwal berikutnya jam 00.00 WIB (" + (Math.round(delay / 360000) / 10) + " jam lagi)."));
    setTimeout(() => autoRestart("jadwal tengah malam"), delay);
}
scheduleDailyRestart();

setInterval(() => {
    if (isConnected) {
        lastOpenAt = Date.now();
        return;
    }
    if (hasOpenedOnce && Date.now() - lastOpenAt > 5 * 60 * 1000) {
        autoRestart("koneksi WhatsApp putus lebih dari 5 menit");
    }
}, 60 * 1000);

process.on("uncaughtException", (err) => {
    console.error(chalk.redBright(" ❌ [UNCAUGHT EXCEPTION]"), err);
    autoRestart("error fatal: " + (err?.message || err));
});

process.on("unhandledRejection", (err) => {
    console.error(chalk.redBright(" ❌ [UNHANDLED REJECTION]"), err);
    const now = Date.now();
    if (now - unhandledWindowStart > 10 * 60 * 1000) {
        unhandledWindowStart = now;
        unhandledCount = 0;
    }
    unhandledCount++;
    if (unhandledCount >= 5) {
        autoRestart("terlalu banyak error (" + unhandledCount + "x dalam 10 menit)");
    }
});

function decodeJid(jid) {
    if (!jid) return jid;
    if (/:\d+@/.test(jid)) {
        const decoded = jidDecode(jid);
        if (decoded?.user && decoded?.server) {
            return `${decoded.user}@${decoded.server}`;
        }
    }
    return jid;
}

function question(promptText) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });
    return new Promise((resolve) => {
        rl.question(promptText, (answer) => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

function getCustomPairingCode() {
    const raw = String(global.pairingCode || "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
    return raw.length === 8 ? raw : "";
}

function getPluginCount(dir = PLUGINS_DIR) {
    try {
        if (!fs.existsSync(dir)) return 0;
        let total = 0;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) total += getPluginCount(path.join(dir, entry.name));
            else if (entry.isFile() && entry.name.endsWith(".js")) total++;
        }
        return total;
    } catch {
        return 0;
    }
}

function getTimeWIB() {
    return new Date().toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    }) + " WIB";
}

function formatRAM() {
    const used = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
    const total = (os.totalmem() / 1024 / 1024 / 1024).toFixed(1);
    return `${used} MB / ${total} GB`;
}

function padLine(label, value, width = 44) {
    const left = ` ${label.padEnd(11)}: ${value}`;
    const safeText = left.length > width ? left.slice(0, width - 3) + "..." : left;
    return safeText.padEnd(width);
}

function printBanner() {
    console.clear();
    console.log(chalk.cyanBright.bold("  ____             ____          _      ____        _   "));
    console.log(chalk.cyanBright.bold(" |  _ \\ ___ _   _ / ___|___   __| | ___| __ )  ___ | |_ "));
    console.log(chalk.blueBright.bold(" | |_) / _ \\ | | | |   / _ \\ / _` |/ _ \\  _ \\ / _ \\| __|"));
    console.log(chalk.blueBright.bold(" |  _ <  __/ |_| | |__| (_) | (_| |  __/ |_) | (_) | |_ "));
    console.log(chalk.magentaBright.bold(" |_| \\_\\___|\\__, |\\____\\___/ \\__,_|\\___|____/ \\___/ \\__|"));
    console.log(chalk.magentaBright.bold("            |___/                                       "));
    console.log(chalk.gray(`  ⚡ ${global.botName || "ReyCodeBot"} Engine • CommonJS Multi-Device\n`));
}

async function startBot() {
    try {
        // Re-validasi setiap kali sesi dimulai / reconnect
        verifyIntegrity({
            expectedAliasSpec: "github:reycode-lt/ReyCodeBaileys",
            expectedRealPkgName: "reycode-baileys",
            strictExit: true
        });

        if (!fs.existsSync(SESSION_DIR)) {
            fs.mkdirSync(SESSION_DIR, { recursive: true });
        }

        const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
        const logger = pino({ level: "silent" });

        let version;
        try {
            const latest = await fetchLatestBaileysVersion();
            version = latest.version;
        } catch {
            version = undefined;
        }

        const sock = makeWASocket({
            ...(version ? { version } : {}),
            logger,
            printQRInTerminal: false,
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger)
            },
            browser: ["Ubuntu", "Chrome", "124.0.0.0"],
            connectTimeoutMs: 60000,
            keepAliveIntervalMs: 15000,
            syncFullHistory: false,
            markOnlineOnConnect: true
        });

        currentSock = sock;
        global.__mainSock = sock;
        sock.decodeJid = decodeJid;
        sock.public = true;
        sock.ev.on("creds.update", saveCreds);

        if (!sock.authState.creds.registered) {
            let phoneNumber = await question(
                chalk.yellowBright(" 📱 Masukkan Nomor WhatsApp Bot (Format: 628xxx):\n > ")
            );
            phoneNumber = phoneNumber.replace(/\D/g, "");

            if (!phoneNumber) {
                console.log(chalk.redBright("\n ❌ Nomor tidak valid. Silakan restart bot."));
                process.exit(1);
            }

            const delayMs = Number(global.pairingDelayMs) || 1000;
            const customCode = getCustomPairingCode();

            console.log(
                chalk.gray(
                    `\n ⏳ Menyiapkan koneksi (${delayMs / 1000} detik)` +
                    `${customCode ? ` | Custom Code: ${customCode}` : ""}...`
                )
            );

            setTimeout(async () => {
                try {
                    let code;
                    if (customCode) {
                        try {
                            code = await sock.requestPairingCode(phoneNumber, customCode);
                        } catch {
                            code = await sock.requestPairingCode(phoneNumber);
                        }
                    } else {
                        code = await sock.requestPairingCode(phoneNumber);
                    }

                    code = code?.match(/.{1,4}/g)?.join("-") || code;

                    console.log(chalk.cyanBright("\n ╔════════════════════════════════════════════╗"));
                    console.log(chalk.cyanBright(" ║          PAIRING CODE WHATSAPP             ║"));
                    console.log(chalk.cyanBright(" ╠════════════════════════════════════════════╣"));
                    console.log(chalk.cyanBright(" ║") + chalk.white(padLine("Nomor", phoneNumber)) + chalk.cyanBright("║"));
                    console.log(chalk.cyanBright(" ║") + chalk.greenBright.bold(padLine("Kode", code)) + chalk.cyanBright("║"));
                    console.log(chalk.cyanBright(" ╚════════════════════════════════════════════╝\n"));
                } catch (err) {
                    console.error(chalk.redBright(" ❌ Gagal meminta pairing code:"), err.message);
                }
            }, delayMs);
        }

        sock.ev.on("connection.update", async (update) => {
            const { connection, lastDisconnect } = update;

            if (connection === "connecting") {
                console.log(chalk.yellow(" 🔄 Menghubungkan ke server WhatsApp..."));
            }

            if (connection === "open") {
                isReconnecting = false;
                isConnected = true;
                lastOpenAt = Date.now();
                hasOpenedOnce = true;
                restoreAttempted = false;
                if (backupSession()) {
                    console.log(chalk.green(" 💾 Cadangan sesi disimpan."));
                }
                startBackupTimer();
                if (!global.__jadibotRestored) {
                    global.__jadibotRestored = true;
                    restoreAllJadiBots(sock).catch(() => {});
                    startJadibotBridge();
                    startWaOutboxBridge();
                }
                const botNumber = decodeJid(sock.user?.id || "").split("@")[0] || "Unknown";
                const botPushName = sock.user?.name || global.botName || "ReyCodeBot";
                const pluginTotal = getPluginCount();
                const prefixMode = global.prefix || ".";
                const modeLabel = sock.public ? "Public (Semua User)" : "Self (Khusus Owner)";
                const platformLabel = `${os.platform()} (${os.arch()}) • Node ${process.version}`;

                console.log(chalk.greenBright("\n ╔════════════════════════════════════════════╗"));
                console.log(chalk.greenBright(" ║") + chalk.greenBright.bold("       ✅ BOT BERHASIL TERHUBUNG!           ") + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ╠════════════════════════════════════════════╣"));
                console.log(chalk.greenBright(" ║") + chalk.white(padLine("Bot Name", `${global.botName || "ReyCodeBot"} (${botPushName})`)) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ║") + chalk.cyanBright(padLine("Nomor WA", botNumber)) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ║") + chalk.white(padLine("Owner", global.ownerName || "-")) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ║") + chalk.yellowBright(padLine("Mode", modeLabel)) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ║") + chalk.white(padLine("Prefix", prefixMode)) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ║") + chalk.magentaBright(padLine("Plugins", `${pluginTotal} File Aktif`)) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ║") + chalk.white(padLine("RAM", formatRAM())) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ║") + chalk.gray(padLine("System", platformLabel)) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ║") + chalk.gray(padLine("Waktu", getTimeWIB())) + chalk.greenBright("║"));
                console.log(chalk.greenBright(" ╚════════════════════════════════════════════╝\n"));

                if (!hasNotifiedOwner && Array.isArray(global.owner) && global.owner.length > 0) {
                    hasNotifiedOwner = true;
                    const primaryOwner = String(global.owner[0]).replace(/\D/g, "");
                    if (primaryOwner) {
                        const ownerJid = `${primaryOwner}@s.whatsapp.net`;
                        const notifText =
                            `╭━━〔 *${(global.botName || "REYCODEBOT").toUpperCase()} ONLINE* 〕━━╮\n` +
                            `┃ ✅ Bot berhasil terhubung ke WhatsApp!\n` +
                            `┣━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
                            `┃ 📱 *Akun*   : ${botNumber}\n` +
                            `┃ 🌐 *Mode*   : ${sock.public ? "Public" : "Self"}\n` +
                            `┃ 🔧 *Prefix* : ${prefixMode}\n` +
                            `┃ 📦 *Plugin* : ${pluginTotal} aktif\n` +
                            `┃ 🕒 *Waktu*  : ${getTimeWIB()}\n` +
                            `╰━━━━━━━━━━━━━━━━━━━━━━━╯`;

                        sock.sendMessage(ownerJid, { text: notifText }).catch(() => {});
                    }
                }
            }

            if (connection === "close") {
                isConnected = false;
                currentSock = null;
                const statusCode = lastDisconnect?.error?.output?.statusCode;
                const shouldReconnect =
                    statusCode !== DisconnectReason.loggedOut &&
                    statusCode !== DisconnectReason.badSession;

                console.log(chalk.redBright(`\n ⚠️ Koneksi terputus (Code: ${statusCode || "unknown"})`));

                if (!shouldReconnect) {
                    if (!restoreAttempted && restoreSessionBackup()) {
                        restoreAttempted = true;
                        console.log(chalk.yellowBright(" ♻️ Sesi rusak, mencoba pulihkan dari cadangan..."));
                        if (!isReconnecting) {
                            isReconnecting = true;
                            setTimeout(() => {
                                isReconnecting = false;
                                startBot();
                            }, 3000);
                        }
                        return;
                    }
                    console.log(chalk.yellowBright(" 🗑️ Sesi logout/rusak. Hapus folder 'session' lalu jalankan ulang."));
                    return;
                }

                if (!isReconnecting) {
                    isReconnecting = true;
                    console.log(chalk.yellowBright(" 🔄 Menghubungkan ulang dalam 3 detik..."));
                    setTimeout(() => {
                        isReconnecting = false;
                        startBot();
                    }, 3000);
                }
            }
        });

        sock.ev.on("group-participants.update", async (update) => {
            try {
                await handleGroupParticipants(sock, update);
            } catch (err) {
                console.error(chalk.redBright(" [WELCOME ERROR]"), err.message || err);
            }
        });

        sock.ev.on("messages.upsert", async ({ messages, type }) => {
            if (!Array.isArray(messages)) return;
            for (const rawMsg of messages) {
                if (rawMsg?.messageStubType === 2 && String(rawMsg?.key?.remoteJid || "").endsWith("@g.us")) {
                    const groupJid = rawMsg.key.remoteJid;
                    const now = Date.now();
                    if (!global.__senderKeyClearAt) global.__senderKeyClearAt = {};
                    if (now - (global.__senderKeyClearAt[groupJid] || 0) > 10 * 60 * 1000) {
                        global.__senderKeyClearAt[groupJid] = now;
                        try {
                            const sessionDir = path.join(__dirname, "session");
                            fs.readdirSync(sessionDir)
                                .filter((f) => f.startsWith("sender-key-" + groupJid))
                                .forEach((f) => fs.unlinkSync(path.join(sessionDir, f)));
                            console.log(chalk.yellow(" 🔑 Sender-key grup dibersihkan (pesan grup gagal didekripsi), minta kunci baru..."));
                        } catch {}
                    }
                }
                if (!rawMsg?.message || rawMsg.key?.remoteJid === "status@broadcast") continue;
                cacheMessage(rawMsg);
                if (type !== "notify") continue;
                try {
                    await handler(sock, rawMsg);
                } catch (err) {
                    console.error(chalk.redBright(" [MESSAGE HANDLER ERROR]"), err);
                }
            }
        });

        return sock;
    } catch (err) {
        console.error(chalk.redBright("\n ❌ [BOT STARTUP ERROR]"), err.message);
        if (!isReconnecting) {
            isReconnecting = true;
            setTimeout(() => {
                isReconnecting = false;
                startBot();
            }, 5000);
        }
    }
}

printBanner();
startBot();



