const fs = require("fs");
const path = require("path");

const DB_DIR = path.join(__dirname, "..", "database");
const DB_PATH = path.join(DB_DIR, "groub.json");

const DEFAULT_GROUP_CONFIG = {
    welcome: false,
    antilinkGc: false,
    antilinkCh: false,
    antilinkTiktok: false,
    antilinkAll: false,
    allowOwnGroupLink: true,
    antilinkAction: "delete", // "delete" | "warn" | "kick"
    maxWarn: 3,

    antispam: false,
    spamMaxMessages: 5,
    spamWindowMs: 6000,
    spamCooldownMs: 15000,
    spamAction: "warn" // "delete" | "warn" | "kick"
};

const PATTERNS = {
    groupLink: /(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/(?:invite\/)?([0-9A-Za-z]{15,30})/i,
    channelLink: /(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([\w-]{10,40})/i,
    tiktokLink: /(?:https?:\/\/)?(?:(?:www|vm|vt|m)\.)?tiktok\.com\/[^\s]+/i,
    anyLink: /(?:https?:\/\/|www\.)[^\s]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|id|my\.id|web\.id|xyz|io|co|me|gg|tv|app|site|online|link|ly|be)\b(?:\/[^\s]*)?/i
};

// Penyimpanan state runtime di RAM untuk anti-spam & jumlah warn
const spamTracker = new Map();
const warnTracker = new Map();
const ownInviteCache = new Map();

function ensureDb() {
    if (!fs.existsSync(DB_DIR)) {
        fs.mkdirSync(DB_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_PATH)) {
        fs.writeFileSync(DB_PATH, JSON.stringify({}, null, 2));
    }
}

function loadAllConfigs() {
    ensureDb();
    try {
        const raw = fs.readFileSync(DB_PATH, "utf8");
        const parsed = JSON.parse(raw || "{}");
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

function saveAllConfigs(data) {
    ensureDb();
    fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2));
}

function getGroupConfig(chatId) {
    const all = loadAllConfigs();
    return {
        ...DEFAULT_GROUP_CONFIG,
        ...(all[chatId] || {})
    };
}

function setGroupConfig(chatId, patch = {}) {
    const all = loadAllConfigs();
    const updated = {
        ...DEFAULT_GROUP_CONFIG,
        ...(all[chatId] || {}),
        ...patch
    };
    all[chatId] = updated;
    saveAllConfigs(all);
    return updated;
}

function extractMessageText(m) {
    const msg = m?.message || m?.raw?.message || {};
    const parts = [
        m?.text,
        m?.body,
        msg?.conversation,
        msg?.extendedTextMessage?.text,
        msg?.extendedTextMessage?.matchedText,
        msg?.imageMessage?.caption,
        msg?.videoMessage?.caption,
        msg?.documentMessage?.caption,
        msg?.buttonsResponseMessage?.selectedDisplayText,
        msg?.listResponseMessage?.title
    ];
    return parts.filter((v) => typeof v === "string" && v.trim()).join("\n");
}

function detectLinkViolation(text, cfg) {
    if (!text) return null;

    if (cfg.antilinkGc) {
        const match = text.match(PATTERNS.groupLink);
        if (match) {
            return { type: "antilinkGc", label: "Link Grup WhatsApp", code: match[1], raw: match[0] };
        }
    }

    if (cfg.antilinkCh) {
        const match = text.match(PATTERNS.channelLink);
        if (match) {
            return { type: "antilinkCh", label: "Link Saluran WhatsApp", code: match[1], raw: match[0] };
        }
    }

    if (cfg.antilinkTiktok) {
        const match = text.match(PATTERNS.tiktokLink);
        if (match) {
            return { type: "antilinkTiktok", label: "Link TikTok", raw: match[0] };
        }
    }

    if (cfg.antilinkAll) {
        const match = text.match(PATTERNS.anyLink);
        if (match) {
            return { type: "antilinkAll", label: "Link Eksternal", raw: match[0] };
        }
    }

    return null;
}

async function getOwnGroupInviteCode(sock, chatId) {
    const cached = ownInviteCache.get(chatId);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.code;
    }
    try {
        if (typeof sock.groupInviteCode === "function") {
            const code = await sock.groupInviteCode(chatId);
            if (code) {
                ownInviteCache.set(chatId, { code, expiresAt: Date.now() + 10 * 60 * 1000 });
                return code;
            }
        }
    } catch {}
    return null;
}

function checkSpamTrigger(chatId, sender, cfg) {
    if (!cfg.antispam) return null;

    const now = Date.now();
    const key = `${chatId}:${sender}`;
    const state = spamTracker.get(key) || { timestamps: [], mutedUntil: 0 };

    if (state.mutedUntil > now) {
        return {
            triggered: true,
            inCooldown: true,
            count: state.timestamps.length
        };
    }

    const windowMs = Number(cfg.spamWindowMs) || DEFAULT_GROUP_CONFIG.spamWindowMs;
    const maxMsg = Number(cfg.spamMaxMessages) || DEFAULT_GROUP_CONFIG.spamMaxMessages;

    state.timestamps = state.timestamps.filter((ts) => now - ts <= windowMs);
    state.timestamps.push(now);

    if (state.timestamps.length >= maxMsg) {
        state.mutedUntil = now + (Number(cfg.spamCooldownMs) || DEFAULT_GROUP_CONFIG.spamCooldownMs);
        const count = state.timestamps.length;
        state.timestamps = [];
        spamTracker.set(key, state);
        return {
            triggered: true,
            inCooldown: false,
            count
        };
    }

    spamTracker.set(key, state);
    return null;
}

function addWarn(chatId, sender) {
    const key = `${chatId}:${sender}`;
    const next = (warnTracker.get(key) || 0) + 1;
    warnTracker.set(key, next);
    return next;
}

function resetWarn(chatId, sender) {
    warnTracker.delete(`${chatId}:${sender}`);
}

async function deleteTargetMessage(sock, m) {
    const key = m?.key || m?.raw?.key;
    if (!key?.id) return false;
    try {
        await sock.sendMessage(m.chat, { delete: key });
        return true;
    } catch {
        return false;
    }
}

async function applyPunishment(sock, m, { sender, action, reason, cfg, isBotAdmin }) {
    const tag = `@${sender.split("@")[0]}`;

    if (isBotAdmin) {
        await deleteTargetMessage(sock, m);
    }

    if (action === "kick") {
        if (!isBotAdmin) {
            await sock.sendMessage(
                m.chat,
                {
                    text: `⚠️ *${reason}*\n${tag} melanggar aturan grup, tetapi bot belum menjadi admin untuk mengeluarkan member.`,
                    mentions: [sender]
                },
                { quoted: m.raw }
            );
            return;
        }
        await sock.sendMessage(
            m.chat,
            {
                text: `🚫 *${reason}*\n${tag} dikeluarkan karena melanggar aturan grup.`,
                mentions: [sender]
            }
        );
        try {
            await sock.groupParticipantsUpdate(m.chat, [sender], "remove");
            resetWarn(m.chat, sender);
        } catch (err) {
            console.error("[GROUB KICK ERROR]", err.message || err);
        }
        return;
    }

    if (action === "warn") {
        const warnCount = addWarn(m.chat, sender);
        const maxWarn = Number(cfg.maxWarn) || 3;

        if (warnCount >= maxWarn) {
            if (isBotAdmin) {
                await sock.sendMessage(
                    m.chat,
                    {
                        text: `🚫 *BATAS PERINGATAN (${warnCount}/${maxWarn})*\n${tag} dikeluarkan karena terus melanggar (${reason}).`,
                        mentions: [sender]
                    }
                );
                try {
                    await sock.groupParticipantsUpdate(m.chat, [sender], "remove");
                } catch {}
            } else {
                await sock.sendMessage(
                    m.chat,
                    {
                        text: `⚠️ *BATAS PERINGATAN (${warnCount}/${maxWarn})*\n${tag} mencapai batas pelanggaran (${reason}). Jadikan bot admin agar bisa auto-kick.`,
                        mentions: [sender]
                    },
                    { quoted: m.raw }
                );
            }
            resetWarn(m.chat, sender);
            return;
        }

        await sock.sendMessage(
            m.chat,
            {
                text:
                    `⚠️ *PERINGATAN (${warnCount}/${maxWarn})*\n` +
                    `👤 User: ${tag}\n` +
                    `📌 Pelanggaran: *${reason}*` +
                    `${!isBotAdmin ? "\n_Catatan: Bot bukan admin sehingga pesan tidak terhapus._" : ""}`,
                mentions: [sender]
            },
            { quoted: m.raw }
        );
        return;
    }

    // Mode default: "delete"
    await sock.sendMessage(
        m.chat,
        {
            text:
                `🛡️ *${reason.toUpperCase()} TERDETEKSI*\n` +
                `👤 ${tag}, dilarang mengirim *${reason}* di grup ini.` +
                `${!isBotAdmin ? "\n_Jadikan bot admin agar pesan otomatis terhapus._" : ""}`,
            mentions: [sender]
        },
        { quoted: m.raw }
    );
}

/**
 * Middleware utama yang dipanggil di handler pesan masuk (sebelum/sesudah command)
 * @param {object} sock - Instance socket Baileys
 * @param {object} m - Objek pesan ter-serialize dari handler ReyCodeBot
 * @param {object} meta - Informasi tambahan { isAdmin, isBotAdmin, isOwner }
 * @returns {Promise<{ handled: boolean, reason?: string }>}
 */
async function handleGroupGuard(sock, m, meta = {}) {
    if (!m?.isGroup || !m?.chat || m?.fromMe) {
        return { handled: false };
    }

    const sender = m.sender || m.key?.participant;
    if (!sender) return { handled: false };

    // Jangan blokir Owner bot atau Admin grup
    if (meta.isOwner || meta.isAdmin || m.isOwner || m.isAdmin) {
        return { handled: false };
    }

    const cfg = getGroupConfig(m.chat);
    const isBotAdmin = Boolean(meta.isBotAdmin ?? m.isBotAdmin);

    // 1. Cek Anti-Link (Grup, Channel, TikTok, Semua Link)
    const text = extractMessageText(m);
    const linkHit = detectLinkViolation(text, cfg);

    if (linkHit) {
        let isOwnGroup = false;
        if (linkHit.type === "antilinkGc" && cfg.allowOwnGroupLink && isBotAdmin) {
            const ownCode = await getOwnGroupInviteCode(sock, m.chat);
            if (ownCode && ownCode === linkHit.code) {
                isOwnGroup = true;
            }
        }

        if (!isOwnGroup) {
            await applyPunishment(sock, m, {
                sender,
                action: cfg.antilinkAction,
                reason: linkHit.label,
                cfg,
                isBotAdmin
            });
            return { handled: true, reason: linkHit.type };
        }
    }

    // 2. Cek Trigger Anti-Spam
    const spamHit = checkSpamTrigger(m.chat, sender, cfg);
    if (spamHit?.triggered) {
        if (spamHit.inCooldown) {
            if (isBotAdmin) await deleteTargetMessage(sock, m);
            return { handled: true, reason: "antispam_cooldown" };
        }

        await applyPunishment(sock, m, {
            sender,
            action: cfg.spamAction,
            reason: `Anti-Spam (${spamHit.count} pesan berturut-turut)`,
            cfg,
            isBotAdmin
        });
        return { handled: true, reason: "antispam" };
    }

    return { handled: false };
}

module.exports = {
    handleGroupGuard,
    getGroupConfig,
    setGroupConfig,
    detectLinkViolation,
    checkSpamTrigger,
    addWarn,
    resetWarn,
    DEFAULT_GROUP_CONFIG,
    PATTERNS
};

