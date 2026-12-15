const fs = require("fs");
const path = require("path");
const chalk = require("chalk");
const { jidNormalizedUser } = require("@whiskeysockets/baileys");
const { serialize, formatRuntime, resolveUserJid } = require("./helper");
const { getAccessList, hasGroupReseller } = require("../lib/akses");
const { handleGroupGuard } = require("../lib/groub");
const { isBlocked } = require("../lib/blockcmd");

const PLUGINS_DIR = path.join(__dirname, "../plugins");
const CASE_FILE = path.join(__dirname, "case.js");
const groupCache = new Map();

if (!fs.existsSync(PLUGINS_DIR)) {
    fs.mkdirSync(PLUGINS_DIR, { recursive: true });
}

// Registry cache plugin berdasarkan path & mtimeMs agar cepat dan bersih saat file dihapus
const pluginRegistry = new Map();
let cachedPluginsList = [];
let caseCache = { mtimeMs: 0, fn: null };

function isValidPlugin(plugin) {
    return Boolean(
        plugin &&
        (typeof plugin.before === "function" ||
            ((Array.isArray(plugin.command) || typeof plugin.command === "string") &&
                typeof plugin.run === "function"))
    );
}

function listPluginFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listPluginFiles(full));
        else if (entry.isFile() && entry.name.endsWith(".js")) out.push(path.relative(PLUGINS_DIR, full));
    }
    return out;
}

function syncPlugins(silent = false) {
    let files = [];
    try {
        files = listPluginFiles(PLUGINS_DIR);
    } catch (err) {
        console.error(chalk.redBright("[PLUGIN DIR ERROR]"), err.message);
        return cachedPluginsList;
    }

    const activePaths = new Set();
    let changed = false;

    for (const file of files) {
        const fullPath = path.join(PLUGINS_DIR, file);
        activePaths.add(fullPath);

        let stat;
        try {
            stat = fs.statSync(fullPath);
        } catch {
            continue;
        }

        const existing = pluginRegistry.get(fullPath);
        if (existing && existing.mtimeMs === stat.mtimeMs) {
            continue;
        }

        try {
            const resolved = require.resolve(fullPath);
            delete require.cache[resolved];
            const plugin = require(fullPath);

            if (isValidPlugin(plugin)) {
                plugin._file = file;
                pluginRegistry.set(fullPath, { mtimeMs: stat.mtimeMs, plugin });
                changed = true;
                if (!silent) {
                    console.log(
                        chalk.greenBright(`[PLUGIN ${existing ? "UPDATED" : "LOADED"}] `) +
                        chalk.white(file)
                    );
                }
            } else {
                pluginRegistry.delete(fullPath);
                changed = true;
            }
        } catch (err) {
            console.error(chalk.redBright(`[PLUGIN LOAD ERROR] ${file}:`), err.message);
        }
    }

    // Bersihkan plugin & require.cache jika file dihapus dari folder plugins/
    for (const [savedPath] of pluginRegistry.entries()) {
        if (!activePaths.has(savedPath)) {
            const deletedName = path.basename(savedPath);
            pluginRegistry.delete(savedPath);
            try {
                const resolved = require.resolve(savedPath);
                delete require.cache[resolved];
            } catch {}
            changed = true;
            if (!silent) {
                console.log(chalk.yellowBright("[PLUGIN REMOVED] ") + chalk.white(deletedName));
            }
        }
    }

    if (changed) {
        cachedPluginsList = Array.from(pluginRegistry.values()).map((entry) => entry.plugin);
    }

    return cachedPluginsList;
}

function getCaseHandler() {
    if (!fs.existsSync(CASE_FILE)) {
        if (caseCache.fn) {
            caseCache = { mtimeMs: 0, fn: null };
        }
        return null;
    }

    try {
        const stat = fs.statSync(CASE_FILE);
        if (caseCache.fn && caseCache.mtimeMs === stat.mtimeMs) {
            return caseCache.fn;
        }

        const resolved = require.resolve(CASE_FILE);
        delete require.cache[resolved];
        const loaded = require(CASE_FILE);
        caseCache = {
            mtimeMs: stat.mtimeMs,
            fn: typeof loaded === "function" ? loaded : null
        };
        return caseCache.fn;
    } catch (err) {
        console.error(chalk.redBright("[CASE LOAD ERROR]"), err.message);
        return null;
    }
}

// Initial load saat bot pertama kali start
syncPlugins(true);

// Real-time file watcher untuk tambah/edit/hapus file di plugins/
let reloadTimer = null;
try {
    fs.watch(PLUGINS_DIR, { persistent: false, recursive: true }, (_eventType, filename) => {
        if (filename && !String(filename).endsWith(".js")) return;
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
            syncPlugins(false);
        }, 150);
    });
} catch (err) {
    console.warn(chalk.yellow("[PLUGIN WATCHER] Fallback ke pengecekan otomatis per pesan:"), err.message);
}

global.qjpm = (m) => ({
    key: {
        participant: "0@s.whatsapp.net",
        ...(m?.chat ? { remoteJid: "status@broadcast" } : {})
    },
    message: {
        locationMessage: {
            name: `々 ${global.botName || "ReyCodeBot"}: ${formatRuntime(process.uptime())}`,
            jpegThumbnail: ""
        }
    }
});

function unwrapMessage(message) {
    let current = message;
    for (let i = 0; i < 15 && current; i++) {
        if (current.ephemeralMessage?.message) {
            current = current.ephemeralMessage.message;
            continue;
        }
        if (current.viewOnceMessage?.message) {
            current = current.viewOnceMessage.message;
            continue;
        }
        if (current.viewOnceMessageV2?.message) {
            current = current.viewOnceMessageV2.message;
            continue;
        }
        if (current.viewOnceMessageV2Extension?.message) {
            current = current.viewOnceMessageV2Extension.message;
            continue;
        }
        if (current.documentWithCaptionMessage?.message) {
            current = current.documentWithCaptionMessage.message;
            continue;
        }
        if (current.editedMessage?.message) {
            current = current.editedMessage.message;
            continue;
        }
        if (current.associatedChildMessage?.message) {
            current = current.associatedChildMessage.message;
            continue;
        }
        break;
    }
    return current || {};
}

function getInteractiveParams(rawMsg) {
    try {
        const root = unwrapMessage(rawMsg?.message || {});
        const nativeFlow =
            root?.interactiveResponseMessage?.nativeFlowResponseMessage ||
            root?.nativeFlowResponseMessage;

        if (nativeFlow?.paramsJson) {
            const parsed = JSON.parse(nativeFlow.paramsJson);
            if (parsed && typeof parsed === "object") return parsed;
        }

        if (root?.listResponseMessage?.singleSelectReply) {
            return {
                id: root.listResponseMessage.singleSelectReply.selectedRowId || "",
                title: root.listResponseMessage.singleSelectReply.title || ""
            };
        }

        if (root?.buttonsResponseMessage) {
            return {
                id: root.buttonsResponseMessage.selectedButtonId || "",
                title: root.buttonsResponseMessage.selectedDisplayText || ""
            };
        }

        if (root?.templateButtonReplyMessage) {
            return {
                id: root.templateButtonReplyMessage.selectedId || "",
                title: root.templateButtonReplyMessage.selectedDisplayText || ""
            };
        }
    } catch {}
    return null;
}

// Mengecek apakah sebuah JID/LID termasuk dalam daftar peserta dengan role admin
function checkParticipantAdmin(sock, targetJid, targetLid, participants = []) {
    const normTarget = jidNormalizedUser(targetJid || "");
    const normLid = jidNormalizedUser(targetLid || "");

    for (const p of participants) {
        if (!p?.admin) continue;
        const pId = jidNormalizedUser(p.id || "");
        const pPhone = jidNormalizedUser(p.phoneNumber || "");
        const pLid = jidNormalizedUser(p.lid || "");
        const pResolved = resolveUserJid(sock, pId, pPhone);

        if (
            (normTarget && (pId === normTarget || pPhone === normTarget || pResolved === normTarget)) ||
            (normLid && (pId === normLid || pLid === normLid))
        ) {
            return true;
        }
    }
    return false;
}

module.exports = async function handler(sock, rawMsg) {
    try {
        if (!rawMsg?.message) return;

        const remoteJid = rawMsg.key?.remoteJid || "";
        // Abaikan broadcast status, saluran newsletter, dan pesan protokol internal WhatsApp
        if (
            !remoteJid ||
            remoteJid === "status@broadcast" ||
            remoteJid.endsWith("@newsletter") ||
            rawMsg.message?.protocolMessage ||
            (rawMsg.message?.senderKeyDistributionMessage && Object.keys(rawMsg.message).length === 1)
        ) {
            return;
        }

        const m = await serialize(sock, rawMsg);
        if (!m.chat || m.chat === "status@broadcast" || m.chat.endsWith("@newsletter")) return;

        // Cegah loop dari pesan yang dikirim oleh bot sendiri kecuali perintah eksplisit dari owner
        const botJid = jidNormalizedUser(sock.user?.id || "");
        const botLid = jidNormalizedUser(sock.user?.lid || "");
        const senderNumber = (m.sender || "").split("@")[0].replace(/\D/g, "");
        const botNumber = botJid.split("@")[0].replace(/\D/g, "");
        const isJadiBot = Boolean(sock.isJadiBot);

        const ownerList = getAccessList("owner");
        const premiumList = getAccessList("premium");
        const resellerList = getAccessList("reseller");
        const isGcReseller = m.isGroup && hasGroupReseller(m.chat);

        const isOwner =
            m.fromMe ||
            (botNumber && senderNumber === botNumber) ||
            (senderNumber && ownerList.includes(senderNumber));
        const isPremium = isOwner || (senderNumber && premiumList.includes(senderNumber));
        const isReseller = isOwner || (senderNumber && resellerList.includes(senderNumber)) || isGcReseller;

        if (!sock.public && !isOwner) return;

        let groupMetadata = null;
        let participants = [];
        let groupAdmins = [];
        let isAdmin = false;
        let isBotAdmin = false;

        if (m.isGroup) {
            const cacheKey = `${botNumber}:${m.chat}`;
            const cached = groupCache.get(cacheKey);
            if (cached && Date.now() - cached.time < (cached.data ? 180000 : 60000)) {
                groupMetadata = cached.data;
            } else {
                groupMetadata = await Promise.race([
                    sock.groupMetadata(m.chat).catch(() => null),
                    new Promise((resolve) => setTimeout(() => resolve(null), 5000))
                ]);
                groupCache.set(cacheKey, { data: groupMetadata, time: Date.now() });
            }

            if (groupMetadata) {
                participants = groupMetadata.participants || [];
                groupAdmins = participants
                    .filter((p) => p.admin)
                    .map((p) => resolveUserJid(sock, p.id, p.phoneNumber));

                const rawSenderParticipant = rawMsg.key?.participant || "";
                const rawSenderLid = rawSenderParticipant.endsWith("@lid")
                    ? rawSenderParticipant
                    : (rawMsg.key?.participantAlt?.endsWith("@lid") ? rawMsg.key.participantAlt : "");

                isAdmin =
                    isOwner ||
                    groupAdmins.includes(m.sender) ||
                    checkParticipantAdmin(sock, m.sender, rawSenderLid, participants);

                isBotAdmin =
                    groupAdmins.includes(botJid) ||
                    checkParticipantAdmin(sock, botJid, botLid, participants);
            }
        }

        m.isOwner = isOwner;
        m.isPremium = isPremium;
        m.isReseller = isReseller;
        m.isGcReseller = isGcReseller;
        m.isJadiBot = isJadiBot;
        m.isAdmin = isAdmin;
        m.isBotAdmin = isBotAdmin;

        // Jalankan proteksi grup (antilink grup/channel/tiktok/all & antispam)
        if (m.isGroup) {
            const guard = await handleGroupGuard(sock, m, {
                isAdmin,
                isBotAdmin,
                isOwner
            });
            if (guard.handled) return;
        }

        // Sinkronkan plugin (hanya me-reload file yang berubah/ditambah/dihapus)
        const plugins = syncPlugins(false);

        const baseContext = {
            isOwner,
            isPremium,
            isReseller,
            isGcReseller,
            isJadiBot,
            isGroup: m.isGroup,
            isAdmin,
            isBotAdmin,
            groupMetadata,
            participants,
            groupAdmins,
            quotedMessage: m.quoted || null,
            qjpm: () => global.qjpm(m)
        };

        for (const plugin of plugins) {
            if (typeof plugin.before === "function") {
                const pluginCommands = plugin.command
                    ? (Array.isArray(plugin.command) ? plugin.command : [plugin.command])
                    : [];
                if (pluginCommands.length && pluginCommands.every((cmd) => isBlocked(cmd))) continue;
                try {
                    const stop = await plugin.before(sock, m, baseContext);
                    if (stop === true) return;
                } catch (err) {
                    console.error(chalk.redBright("[PLUGIN BEFORE ERROR]"), err);
                }
            }
        }

        const interactiveParams = getInteractiveParams(rawMsg);
        const interactive = Boolean(interactiveParams);
        const interactiveId = String(
            interactiveParams?.id ||
            interactiveParams?.cmd ||
            interactiveParams?.command ||
            interactiveParams?.action ||
            ""
        ).trim();

        const rawBody = (interactive ? interactiveId : m.body).trim();
        if (!rawBody) return;

        // Mendukung global.prefix = "" (kosong), "multi", "none", atau simbol spesifik (misal ".")
        const activePrefix = global.prefix ?? ".";
        const multiMode = activePrefix === "multi" || activePrefix === "none" || activePrefix === "";
        const fallbackPrefix = multiMode ? "" : activePrefix;
        const prefixRegex = /^[^\w\s]/;

        let usedPrefix = "";
        let withoutPrefix = "";

        if (interactive) {
            if (!multiMode && rawBody.startsWith(activePrefix)) {
                usedPrefix = activePrefix;
                withoutPrefix = rawBody.slice(activePrefix.length).trim();
            } else if (prefixRegex.test(rawBody)) {
                usedPrefix = rawBody.charAt(0);
                withoutPrefix = rawBody.slice(1).trim();
            } else {
                usedPrefix = fallbackPrefix;
                withoutPrefix = rawBody;
            }
        } else if (multiMode) {
            if (prefixRegex.test(rawBody)) {
                usedPrefix = rawBody.charAt(0);
                withoutPrefix = rawBody.slice(1).trim();
            } else {
                usedPrefix = "";
                withoutPrefix = rawBody;
            }
        } else {
            if (rawBody.startsWith(activePrefix)) {
                usedPrefix = activePrefix;
                withoutPrefix = rawBody.slice(activePrefix.length).trim();
            } else if (/^[=>$x]/.test(rawBody.charAt(0)) && isOwner) {
                usedPrefix = rawBody.charAt(0);
                withoutPrefix = rawBody.slice(1).trim();
            } else {
                return;
            }
        }

        const [rawCmd, ...args] = withoutPrefix.split(/\s+/);
        const command = (rawCmd || "").replace(/^(cmd_|command_|action_|button_)/i, "").toLowerCase();
        const text = args.join(" ");

        if (!command) return;

        const resolvedPrefix = usedPrefix || fallbackPrefix;
        m.text = text;
        m.command = command;
        m.args = args;
        m.prefix = resolvedPrefix;

        const sessionTag = isJadiBot ? chalk.magenta(`[CLONE:${botNumber}] `) : "";
        console.log(
            chalk.gray("[CMD] ") +
            sessionTag +
            chalk.yellow(m.pushName || "User") +
            chalk.white(" -> ") +
            chalk.cyan(`${usedPrefix}${command}`) +
            chalk.gray(` (${m.isGroup ? groupMetadata?.subject || m.chat : "Private"})`)
        );

        const matchedPlugin = plugins.find((p) => {
            if (!p.command || typeof p.run !== "function") return false;
            const cmds = Array.isArray(p.command) ? p.command : [p.command];
            return cmds.some((c) => String(c).toLowerCase() === command);
        });

        const contextData = {
            ...baseContext,
            args,
            text,
            prefix: resolvedPrefix,
            command,
            interactive,
            interactiveParams,
            interactiveId
        };

        if (matchedPlugin) {
            if (isBlocked(command)) {
                return m.reply(`🚫 Command *${command}* sedang diblokir owner.`);
            }
            if ((matchedPlugin.ownerOnly || matchedPlugin.isOwner) && !isOwner) {
                return m.reply("❌ Perintah ini khusus Owner bot.");
            }
            if ((matchedPlugin.premiumOnly || matchedPlugin.isPremium) && !isPremium) {
                return m.reply("❌ Perintah ini khusus user Premium.");
            }
            if ((matchedPlugin.resellerOnly || matchedPlugin.isReseller) && !isReseller) {
                return m.reply("❌ Perintah ini khusus Owner & Reseller.");
            }
            if ((matchedPlugin.groupOnly || matchedPlugin.isGroup) && !m.isGroup) {
                return m.reply("❌ Perintah ini hanya bisa digunakan di dalam grup.");
            }
            if ((matchedPlugin.adminOnly || matchedPlugin.isAdmin) && !isAdmin) {
                return m.reply("❌ Perintah ini khusus Admin grup.");
            }
            if ((matchedPlugin.botAdminOnly || matchedPlugin.isBotAdmin) && !isBotAdmin) {
                return m.reply("❌ Bot harus menjadi Admin grup terlebih dahulu.");
            }

            await matchedPlugin.run(sock, m, contextData);
            return;
        }

        const caseHandler = getCaseHandler();
        if (typeof caseHandler === "function") {
            await caseHandler(sock, m, contextData);
        }
    } catch (err) {
        console.error(chalk.redBright("[HANDLER CRITICAL ERROR]"), err);
    }
};


