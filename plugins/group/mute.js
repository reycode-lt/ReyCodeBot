const fs = require("fs");
const path = require("path");

const DB_FILE = process.env.REYCODE_MUTE_DB || path.join(__dirname, "../../database/mute.json");
const MAX_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
let cache = null;
let cacheMtimeMs = -1;

function normalizeJid(jid) {
    return String(jid || "").replace(/:\d+(?=@)/, "").trim();
}

function numberOf(jid) {
    return String(jid || "").split("@")[0].split(":")[0].replace(/\D/g, "");
}

function normalizeNumber(raw) {
    let num = String(raw || "").replace(/\D/g, "");
    if (num.startsWith("0")) num = "62" + num.slice(1);
    else if (num.startsWith("8")) num = "62" + num;
    if (!/^\d{10,15}$/.test(num)) return null;
    return num;
}

function readStore() {
    try {
        const stat = fs.statSync(DB_FILE);
        if (cache && stat.mtimeMs === cacheMtimeMs) return cache;
        const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
        cache = parsed && typeof parsed === "object" && parsed.groups && typeof parsed.groups === "object"
            ? parsed
            : { groups: {} };
        cacheMtimeMs = stat.mtimeMs;
    } catch {
        if (!cache) cache = { groups: {} };
    }
    return cache;
}

function saveStore(store) {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    const tmp = `${DB_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
    fs.renameSync(tmp, DB_FILE);
    cache = store;
    try {
        cacheMtimeMs = fs.statSync(DB_FILE).mtimeMs;
    } catch {
        cacheMtimeMs = -1;
    }
}

function pruneGroup(store, chat, now = Date.now()) {
    const entries = Array.isArray(store.groups[chat]) ? store.groups[chat] : [];
    const kept = entries.filter((entry) => !entry.expiresAt || entry.expiresAt > now);
    if (kept.length !== entries.length) {
        if (kept.length) store.groups[chat] = kept;
        else delete store.groups[chat];
        saveStore(store);
    }
    return kept;
}

function entryMatches(entry, identities) {
    const jids = Array.isArray(entry.jids) ? entry.jids.map(normalizeJid) : [];
    if (identities.some((jid) => jids.includes(jid))) return true;
    if (!entry.number) return false;
    return identities.some((jid) => jid.endsWith("@s.whatsapp.net") && numberOf(jid) === entry.number);
}

function participantJids(p) {
    return [p?.id, p?.phoneNumber, p?.lid].map(normalizeJid).filter(Boolean);
}

function findParticipant(participants, targetJid) {
    const target = normalizeJid(targetJid);
    const targetNum = numberOf(target);
    return participants.find((p) => {
        const jids = participantJids(p);
        if (jids.includes(target)) return true;
        return target.endsWith("@s.whatsapp.net") && jids.some((j) => j.endsWith("@s.whatsapp.net") && numberOf(j) === targetNum);
    }) || null;
}

function ownerNumbers() {
    const numbers = new Set();
    const add = (value) => {
        const num = normalizeNumber(value);
        if (num) numbers.add(num);
    };
    if (Array.isArray(global.owner)) global.owner.forEach(add);
    else if (global.owner) add(global.owner);
    try {
        const { getAccessList } = require("../../lib/akses");
        const list = getAccessList("owner");
        if (Array.isArray(list)) list.forEach(add);
    } catch {}
    return numbers;
}

function parseDuration(text) {
    const tokens = String(text || "").split(/[\s,;]+/).filter(Boolean);
    const units = {
        s: [1000, "detik"],
        detik: [1000, "detik"],
        m: [60 * 1000, "menit"],
        menit: [60 * 1000, "menit"],
        h: [60 * 60 * 1000, "jam"],
        jam: [60 * 60 * 1000, "jam"],
        d: [24 * 60 * 60 * 1000, "hari"],
        hari: [24 * 60 * 60 * 1000, "hari"]
    };
    for (const token of tokens) {
        const match = token.toLowerCase().match(/^(\d+)(detik|menit|jam|hari|s|m|h|d)$/);
        if (!match) continue;
        const amount = Number(match[1]);
        const [multiplier, label] = units[match[2]];
        return { token, ms: amount * multiplier, label: `${amount} ${label}` };
    }
    return null;
}

function formatRemaining(expiresAt, now = Date.now()) {
    if (!expiresAt) return "permanen";
    let seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
    const days = Math.floor(seconds / 86400);
    seconds %= 86400;
    const hours = Math.floor(seconds / 3600);
    seconds %= 3600;
    const minutes = Math.floor(seconds / 60);
    seconds %= 60;
    const parts = [];
    if (days) parts.push(`${days} hari`);
    if (hours) parts.push(`${hours} jam`);
    if (minutes) parts.push(`${minutes} menit`);
    if (seconds || !parts.length) parts.push(`${seconds} detik`);
    return `sisa ${parts.slice(0, 2).join(" ")}`;
}

function parseTargets(m, text, durationToken) {
    const targets = [];
    const seen = new Set();
    const push = (jid, extraJids = []) => {
        const clean = normalizeJid(jid);
        if (!clean || seen.has(clean)) return;
        seen.add(clean);
        targets.push({ jid: clean, extraJids: extraJids.map(normalizeJid).filter(Boolean) });
    };
    for (const jid of Array.isArray(m.mentionedJid) ? m.mentionedJid : []) push(jid);
    if (!targets.length && m.quoted?.sender) {
        push(m.quoted.sender, [
            m.quoted.key?.participant,
            m.quoted.key?.participantAlt,
            m.quoted.raw?.key?.participant,
            m.quoted.raw?.key?.participantAlt
        ]);
    }
    if (!targets.length) {
        const tokens = String(text || "").split(/[\s,;]+/).filter(Boolean);
        for (const token of tokens) {
            if (durationToken && token === durationToken) continue;
            const num = normalizeNumber(token);
            if (num) push(`${num}@s.whatsapp.net`);
        }
    }
    return targets.slice(0, 10);
}

function senderIdentities(m) {
    return [...new Set([
        m.sender,
        m.key?.participant,
        m.key?.participantAlt,
        m.raw?.key?.participant,
        m.raw?.key?.participantAlt
    ].map(normalizeJid).filter(Boolean))];
}

function detectGroupStatus(m) {
    if (!m) return false;
    if (m.raw?.isGroupStatus === true || m.isGroupStatus === true) return true;
    if (m.mtype === "groupStatusMessageV2" || m.mtype === "groupStatusMessage") return true;
    if (m.msg?.contextInfo?.isGroupStatus === true) return true;
    const inner = m.message?.ephemeralMessage?.message || m.message;
    if (inner?.groupStatusMessageV2?.message || inner?.groupStatusMessage?.message) return true;
    const rawInner = m.raw?.message?.ephemeralMessage?.message || m.raw?.message;
    if (rawInner?.groupStatusMessageV2?.message || rawInner?.groupStatusMessage?.message) return true;
    return false;
}

async function deleteMutedMessage(sock, m) {
    if (!m.key?.id) return;
    if (detectGroupStatus(m)) {
        const participants = [...new Set([m.key?.participant, m.key?.participantAlt, m.sender].map(normalizeJid).filter(Boolean))];
        for (const participant of participants) {
            try {
                await sock.sendMessage(m.chat, {
                    delete: { remoteJid: m.chat, fromMe: false, id: m.key.id, participant }
                }, { groupStatus: true });
            } catch {}
        }
        return;
    }
    const participants = [...new Set([m.key?.participant, m.key?.participantAlt, m.sender].map(normalizeJid).filter(Boolean))];
    let lastError = null;
    for (const participant of participants) {
        try {
            await sock.sendMessage(m.chat, {
                delete: { remoteJid: m.chat, fromMe: false, id: m.key.id, participant }
            });
            return;
        } catch (err) {
            lastError = err;
        }
    }
    if (!participants.length) {
        await sock.sendMessage(m.chat, {
            delete: { remoteJid: m.chat, fromMe: false, id: m.key.id }
        });
        return;
    }
    if (lastError) throw lastError;
}

function usageText(prefix, command) {
    return "🔇 *MUTE GRUP*\n\n" +
        "Member yang di-mute pesannya langsung dihapus bot, tipe apa pun (teks, foto, video, audio, stiker, dokumen, dan lainnya).\n\n" +
        "Cara pakai:\n" +
        `• Reply pesan member, lalu ketik *${prefix}mute*\n` +
        `• Tag member: *${prefix}mute @62812xxxx*\n` +
        `• Nomor langsung: *${prefix}mute 62812xxxx* (08xx bisa, maks 10 nomor)\n` +
        `• Pakai durasi: *${prefix}mute @62812xxxx 10m* (10m = 10 menit, 1h = 1 jam, 1d = 1 hari)\n` +
        `• Lepas mute: reply pesan member lalu ketik *${prefix}unmute*, atau tag *${prefix}unmute @62812xxxx*\n` +
        `• Lihat daftar: *${prefix}listmute*\n\n` +
        "_Khusus admin grup/owner. Bot harus jadi admin grup supaya bisa menghapus pesan._";
}

module.exports = {
    name: "Mute Grup",
    command: ["mute", "unmute", "listmute"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,
    description: "Mute member di grup: pesan tipe apa pun langsung dihapus bot (mute/unmute/listmute, reply/tag/nomor, durasi opsional)",

    async before(sock, m, context = {}) {
        if (!m.isGroup || m.fromMe || context.isOwner) return false;
        const botJids = [sock.user?.id, sock.user?.lid].map(normalizeJid).filter(Boolean);
        const identities = senderIdentities(m);
        if (identities.some((jid) => botJids.includes(jid))) return false;
        if (m.mtype === "conversation" || m.mtype === "extendedTextMessage") {
            const first = String(m.body || "").trim().replace(/^[^\w\s]/, "").split(/\s+/)[0]?.toLowerCase();
            if (["mute", "unmute", "listmute"].includes(first)) return false;
        }
        const store = readStore();
        const entries = pruneGroup(store, m.chat);
        if (!entries.length) return false;
        const entry = entries.find((item) => entryMatches(item, identities));
        if (!entry) return false;
        const merged = [...new Set([...(Array.isArray(entry.jids) ? entry.jids : []), ...identities].map(normalizeJid).filter(Boolean))];
        if (merged.length !== (entry.jids || []).length) {
            entry.jids = merged;
            saveStore(store);
        }
        if (context.isBotAdmin) {
            try {
                await deleteMutedMessage(sock, m);
            } catch {}
        }
        return true;
    },

    async run(sock, m, context = {}) {
        const { text, prefix, command, isBotAdmin, isOwner, participants } = context;
        const store = readStore();
        const entries = pruneGroup(store, m.chat);

        if (command === "listmute") {
            if (!entries.length) return m.reply("🔇 *LIST MUTE*\n\nTidak ada member yang sedang di-mute di grup ini.");
            const mentions = [];
            const lines = entries.map((entry, index) => {
                const phoneJid = (entry.jids || []).find((jid) => normalizeJid(jid).endsWith("@s.whatsapp.net"));
                const num = entry.number || numberOf(phoneJid || "");
                if (phoneJid) mentions.push(normalizeJid(phoneJid));
                const shown = phoneJid ? `@${num}` : (entry.name || `+${num || "-"}`);
                const name = entry.name && phoneJid ? ` (${entry.name})` : "";
                return `${index + 1}. ${shown}${name} — ${formatRemaining(entry.expiresAt)}`;
            });
            return m.reply(`🔇 *LIST MUTE* (${entries.length})\n\n${lines.join("\n")}\n\nLepas mute: reply pesan member lalu ketik *${prefix}unmute*, atau tag *${prefix}unmute @nomor*`, { mentions });
        }

        const duration = command === "mute" ? parseDuration(text) : null;
        if (duration && (duration.ms <= 0 || duration.ms > MAX_DURATION_MS)) {
            return m.reply("❌ Durasi mute maksimal 30 hari. Contoh: *mute @62812xxxx 10m*");
        }
        const targets = parseTargets(m, text, duration?.token);
        if (!targets.length) return m.reply(usageText(prefix, command));
        if (command === "mute" && !isBotAdmin) {
            return m.reply("❌ Bot harus jadi *Admin grup* dulu, baru bisa mute dan menghapus pesan member.");
        }

        let memberList = Array.isArray(participants) ? participants : [];
        try {
            const fresh = await sock.groupMetadata(m.chat);
            if (Array.isArray(fresh?.participants) && fresh.participants.length) memberList = fresh.participants;
        } catch {}

        const botJid = normalizeJid(sock.user?.id || "");
        const botLid = normalizeJid(sock.user?.lid || "");
        const botNumber = numberOf(botJid);
        const owners = ownerNumbers();
        const senderIds = senderIdentities(m);
        const lines = [];
        const mentions = [];
        let changed = false;

        for (const target of targets) {
            const participant = findParticipant(memberList, target.jid);
            if (!participant) {
                const num = numberOf(target.jid);
                lines.push(`❌ ${num ? `+${num}` : target.jid} — bukan member grup ini`);
                continue;
            }
            const jids = [...new Set([
                ...participantJids(participant),
                target.jid,
                ...target.extraJids
            ].map(normalizeJid).filter(Boolean))];
            const phoneJid = jids.find((jid) => jid.endsWith("@s.whatsapp.net"));
            const num = numberOf(phoneJid || "");
            if (phoneJid && num) {
                const canonical = `${num}@s.whatsapp.net`;
                if (!jids.includes(canonical)) jids.push(canonical);
                mentions.push(canonical);
            }
            const tag = phoneJid ? `@${num}` : `+${num || "-"}`;
            const existingIndex = entries.findIndex((entry) => entryMatches(entry, jids));

            if (command === "unmute") {
                if (existingIndex < 0) {
                    lines.push(`⚠️ ${tag} — tidak sedang di-mute`);
                    continue;
                }
                entries.splice(existingIndex, 1);
                changed = true;
                lines.push(`🔊 ${tag} — mute dilepas, sekarang bisa kirim pesan lagi`);
                continue;
            }

            if (jids.includes(botJid) || (botLid && jids.includes(botLid)) || (botNumber && num === botNumber)) {
                lines.push(`⚠️ ${tag} — itu bot sendiri, tidak bisa di-mute`);
                continue;
            }
            if (num && owners.has(num)) {
                lines.push(`❌ ${tag} — owner bot, tidak bisa di-mute`);
                continue;
            }
            if (jids.some((jid) => senderIds.includes(jid))) {
                lines.push(`⚠️ ${tag} — tidak bisa mute diri sendiri`);
                continue;
            }
            if (participant.admin === "superadmin") {
                lines.push(`❌ ${tag} — pemilik grup, tidak bisa di-mute`);
                continue;
            }
            if (participant.admin && !isOwner) {
                lines.push(`❌ ${tag} — admin grup, hanya owner bot yang bisa mute admin`);
                continue;
            }

            const expiresAt = duration ? Date.now() + duration.ms : null;
            const name = String(participant.name || participant.notify || "").trim();
            if (existingIndex >= 0) {
                const entry = entries[existingIndex];
                entry.jids = [...new Set([...(entry.jids || []), ...jids].map(normalizeJid).filter(Boolean))];
                entry.number = num || entry.number || "";
                if (name) entry.name = name;
                entry.expiresAt = expiresAt;
                entry.mutedBy = m.sender || "";
                entry.mutedAt = Date.now();
                changed = true;
                lines.push(`🔇 ${tag} — sudah di-mute, durasi diperbarui (${duration ? duration.label : "permanen"})`);
                continue;
            }
            entries.push({
                jids,
                number: num || "",
                name,
                mutedBy: m.sender || "",
                mutedAt: Date.now(),
                expiresAt
            });
            changed = true;
            lines.push(`🔇 ${tag} — di-mute di grup ini (${duration ? duration.label : "permanen"}), pesannya akan langsung dihapus bot`);
        }

        if (changed) {
            if (entries.length) store.groups[m.chat] = entries;
            else delete store.groups[m.chat];
            saveStore(store);
        }
        const title = command === "mute" ? "🔇 *MUTE GRUP*" : "🔊 *UNMUTE GRUP*";
        const footer = command === "mute" ? `\n\nLepas mute: reply pesan member lalu ketik *${prefix}unmute*, atau tag *${prefix}unmute @nomor*` : "";
        return m.reply(`${title}\n\n${lines.join("\n")}${footer}`, { mentions: [...new Set(mentions)] });
    }
};
