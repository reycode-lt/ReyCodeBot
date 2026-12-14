const fs = require("fs");
const path = require("path");

const SPAM_COUNT = 10;
const MAX_COUNT = 50;
const SPAM_DELAY_MS = 700;
const MAX_PER_PACK = 50;
const MAX_NAME = 30;
const DEFAULT_NAME = "default";
const REACT_MAX_AGE_MS = 60 * 1000;
const DB_PATH = path.join(__dirname, "../../database/rstc.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const numOf = (j) => String(j || "").split("@")[0].split(":")[0].replace(/[^0-9]/g, "");

function loadDb() {
    try {
        const raw = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
        return {
            packs: raw.packs && typeof raw.packs === "object" ? raw.packs : {},
            react: raw.react && typeof raw.react === "object" ? raw.react : { on: true, map: {} }
        };
    } catch {
        return { packs: {}, react: { on: true, map: {} } };
    }
}

function saveDb(db) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

const cleanName = (n) =>
    String(n || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || DEFAULT_NAME;

const normEmoji = (t) =>
    String(t || "").replace(/[\uFE0E\uFE0F]/g, "").replace(/[\u{1F3FB}-\u{1F3FF}]/gu, "").trim();

const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\u20E3/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function parseEmoji(token) {
    const t = normEmoji(token);
    if (!t || !EMOJI_RE.test(t)) return null;
    return [...segmenter.segment(t)].length === 1 ? t : null;
}

const toBase64 = (v) => {
    if (!v) return undefined;
    return Buffer.isBuffer(v) ? v.toString("base64") : Buffer.from(v).toString("base64");
};
const toStrNum = (v) => {
    if (v === undefined || v === null) return undefined;
    return typeof v?.toString === "function" ? v.toString() : String(v);
};
const fromB64 = (v) =>
    Buffer.isBuffer(v) || v instanceof Uint8Array ? v : Buffer.from(v, "base64");

const toEntry = (q) => ({
    url: q.url,
    fileSha256: toBase64(q.fileSha256),
    fileEncSha256: toBase64(q.fileEncSha256),
    mediaKey: toBase64(q.mediaKey),
    mimetype: q.mimetype,
    height: q.height,
    width: q.width,
    directPath: q.directPath,
    fileLength: toStrNum(q.fileLength),
    mediaKeyTimestamp: toStrNum(q.mediaKeyTimestamp),
    isAnimated: !!q.isAnimated,
    isAvatar: !!q.isAvatar,
    isAiSticker: !!q.isAiSticker,
    isLottie: !!q.isLottie,
    firstFrameLength: q.firstFrameLength || undefined,
    firstFrameSidecar: toBase64(q.firstFrameSidecar),
    pngThumbnail: toBase64(q.pngThumbnail),
    stickerSentTs: toStrNum(q.stickerSentTs)
});

const toContent = (s) => ({
    url: s.url,
    fileSha256: fromB64(s.fileSha256),
    fileEncSha256: fromB64(s.fileEncSha256),
    mediaKey: fromB64(s.mediaKey),
    mimetype: s.mimetype,
    height: s.height,
    width: s.width,
    directPath: s.directPath,
    fileLength: s.fileLength,
    mediaKeyTimestamp: s.mediaKeyTimestamp,
    isAnimated: s.isAnimated,
    isAvatar: s.isAvatar,
    isAiSticker: s.isAiSticker,
    isLottie: s.isLottie,
    ...(s.firstFrameLength ? { firstFrameLength: s.firstFrameLength } : {}),
    ...(s.firstFrameSidecar ? { firstFrameSidecar: fromB64(s.firstFrameSidecar) } : {}),
    ...(s.pngThumbnail ? { pngThumbnail: fromB64(s.pngThumbnail) } : {}),
    ...(s.stickerSentTs ? { stickerSentTs: s.stickerSentTs } : {})
});

function* shuffled(list) {
    let last = -1;
    while (true) {
        const order = list.map((_, i) => i);
        for (let i = order.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [order[i], order[j]] = [order[j], order[i]];
        }
        if (order.length > 1 && order[0] === last) order.push(order.shift());
        for (const i of order) {
            last = i;
            yield list[i];
        }
    }
}

const running = new Set();
const clampCount = (n) => Math.min(MAX_COUNT, Math.max(1, Math.floor(Number(n)) || SPAM_COUNT));

async function fire(sock, chat, target, pack, count) {
    const picker = shuffled(pack);
    running.add(chat);
    try {
        for (let i = 0; i < count; i++) {
            const sticker = picker.next().value;
            await sock.relayMessage(
                chat,
                {
                    messageContextInfo: {
                        messageAssociation: { associationType: 11, parentMessageKey: target }
                    },
                    stickerMessage: toContent(sticker)
                },
                {}
            );
            if (i < count - 1) await sleep(SPAM_DELAY_MS);
        }
    } finally {
        running.delete(chat);
    }
}

function parsePackArgs(tokens) {
    const parts = [...tokens];
    let count = SPAM_COUNT;
    let capped = false;
    if (parts.length && /^\d+$/.test(parts[parts.length - 1])) {
        count = parseInt(parts.pop(), 10);
    }
    if (count > MAX_COUNT) {
        count = MAX_COUNT;
        capped = true;
    }
    return { name: parts.join(" ") || DEFAULT_NAME, count, capped };
}

function ownerNumbers() {
    const raw = Array.isArray(global.owner) ? global.owner : global.owner ? [global.owner] : [];
    return raw.map((v) => String(Array.isArray(v) ? v[0] : v || "").replace(/[^0-9]/g, "")).filter(Boolean);
}

function isReactorOwner(sock, key) {
    if (!key) return false;
    if (key.fromMe) return true;
    const owners = ownerNumbers();
    const botNums = [sock?.user?.id, sock?.user?.lid].filter(Boolean).map(numOf);
    const candidates = [key.participant, key.participantAlt, key.participantPn, key.remoteJid]
        .filter((j) => j && !/@g\.us$/.test(j));
    return candidates.some((j) => {
        const n = numOf(j);
        return n && (owners.includes(n) || botNums.includes(n));
    });
}

const seenReactions = new Map();
let listenerReady = false;

async function onReaction(sock, ev) {
    const r = ev?.reaction;
    const tgt = ev?.key;
    if (!sock || !r?.key || !tgt?.id) return;
    const emoji = normEmoji(r.text);
    if (!emoji) return;
    const db = loadDb();
    if (db.react.on === false) return;
    const rule = db.react.map?.[emoji];
    if (!rule) return;
    const ts = Number(String(r.senderTimestampMs ?? ""));
    if (ts && Date.now() - ts > REACT_MAX_AGE_MS) return;
    const dedupe = `${r.key.id}|${emoji}`;
    if (seenReactions.has(dedupe)) return;
    seenReactions.set(dedupe, Date.now());
    if (seenReactions.size > 200) seenReactions.delete(seenReactions.keys().next().value);
    if (!isReactorOwner(sock, r.key)) return;
    const chat = r.key.remoteJid || tgt.remoteJid;
    if (!chat || chat === "status@broadcast" || running.has(chat)) return;
    const pack = db.packs[cleanName(rule.pack)];
    if (!pack?.length) return;
    const isGroup = /@g\.us$/.test(chat);
    const reactor = r.key.participant || r.key.remoteJid;
    let target;
    if (r.key.fromMe) {
        target = { remoteJid: chat, fromMe: !!tgt.fromMe, id: tgt.id, participant: isGroup ? tgt.participant : undefined };
    } else if (tgt.fromMe) {
        target = { remoteJid: chat, fromMe: false, id: tgt.id, participant: isGroup ? reactor : undefined };
    } else {
        target = { remoteJid: chat, fromMe: isGroup ? false : true, id: tgt.id, participant: isGroup ? tgt.participant : undefined };
    }
    await fire(sock, chat, target, pack, clampCount(rule.count));
}

function setupListener(sock) {
    if (listenerReady || !sock?.ev) return;
    listenerReady = true;
    sock.ev.on("messages.reaction", (events) => {
        for (const ev of events || []) {
            onReaction(sock, ev).catch(() => {});
        }
    });
}

function listText(db) {
    const names = Object.keys(db.packs).filter((k) => db.packs[k]?.length);
    return names.length
        ? `Stiker tersedia:\n${names.map((n) => `• ${n} (${db.packs[n].length})`).join("\n")}`
        : null;
}

function emojiListText(db, p) {
    const rows = Object.entries(db.react.map || {});
    const head = `Tembak lewat reaction: *${db.react.on ? "aktif" : "mati"}*`;
    if (!rows.length) return `${head}\n\nBelum ada emoji. Set dengan *${p}rstc emoji <emoji> [nama] [jumlah]*`;
    return `${head}\n\n${rows.map(([e, r]) => `${e}  →  ${r.pack} × ${r.count}${db.packs[cleanName(r.pack)]?.length ? "" : "  (paket belum ada)"}`).join("\n")}`;
}

function helpText(p) {
    return `*${p}rstc* [nama] [jumlah]  (reply pesan apa saja)\n` +
        `  → tembak stiker acak dari paket "nama" (default: *${DEFAULT_NAME}*) sebanyak "jumlah" (default ${SPAM_COUNT}, maks ${MAX_COUNT})\n\n` +
        `*${p}rstc add [nama]*  (reply stiker)\n` +
        `  → tambah stiker ke paket "nama" (default: *${DEFAULT_NAME}*)\n\n` +
        `*${p}rstc del <nama> [no]*\n` +
        `  → hapus paket, stiker nomor <no>, atau stiker yang di-reply\n\n` +
        `*${p}rstc list*\n` +
        `  → lihat semua paket dan jumlah stikernya\n\n` +
        `*Tembak lewat reaction*\n` +
        `*${p}rstc emoji <emoji> [nama] [jumlah]*\n` +
        `*${p}rstc emoji del <emoji>*\n` +
        `*${p}rstc emoji on|off*\n` +
        `*${p}rstc emoji*`;
}

module.exports = {
    name: "React Sticker",
    command: ["rstc", "reactsticker"],
    category: "Sticker",
    ownerOnly: true,

    async before(sock) {
        setupListener(sock);
    },

    async run(sock, m, { text, prefix }) {
        setupListener(sock);
        const p = prefix === "multi" || prefix === "none" ? "" : prefix || "";
        const q = m.quoted;
        const trimmed = String(text || "").trim();
        const sub = trimmed.split(/\s+/)[0]?.toLowerCase() || "";
        const arg = trimmed.slice(sub.length).trim();
        const db = loadDb();

        if (sub === "add") {
            if (!q || q.mtype !== "stickerMessage") return m.reply("Reply ke stiker dulu untuk di-add.");
            const key = cleanName(arg);
            const pack = (db.packs[key] ||= []);
            const entry = toEntry(q.msg || {});
            if (pack.some((s) => s.fileSha256 && s.fileSha256 === entry.fileSha256)) {
                return m.reply(`Stiker itu sudah ada di paket *${key}*.`);
            }
            if (pack.length >= MAX_PER_PACK) return m.reply(`Paket *${key}* sudah penuh (maks ${MAX_PER_PACK} stiker).`);
            pack.push(entry);
            saveDb(db);
            return m.reply(`Stiker ke-${pack.length} berhasil ditambahkan ke *${key}*\n\n${listText(db) || ""}`.trim());
        }

        if (["del", "delete", "remove"].includes(sub)) {
            if (!arg) return m.reply(`Kasih nama paketnya, contoh: *${p}rstc del nama*`);
            if (q?.mtype === "stickerMessage") {
                const key = cleanName(arg);
                const pack = db.packs[key];
                if (!pack) return m.reply(`Paket *${key}* tidak ditemukan.`);
                const sha = toBase64(q.msg?.fileSha256);
                const i = pack.findIndex((s) => s.fileSha256 === sha);
                if (i < 0) return m.reply(`Stiker itu tidak ada di paket *${key}*.`);
                pack.splice(i, 1);
                if (!pack.length) delete db.packs[key];
                saveDb(db);
                return m.reply(`Stiker dihapus dari *${key}*${pack.length ? ` (sisa ${pack.length})` : " (paket kosong, ikut dihapus)"}.`);
            }
            const parts = arg.split(/\s+/);
            if (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) {
                const no = parseInt(parts[parts.length - 1], 10);
                const key = cleanName(parts.slice(0, -1).join(" "));
                const pack = db.packs[key];
                if (pack && no >= 1 && no <= pack.length) {
                    pack.splice(no - 1, 1);
                    if (!pack.length) delete db.packs[key];
                    saveDb(db);
                    return m.reply(`Stiker nomor ${no} dihapus dari *${key}*${pack.length ? ` (sisa ${pack.length})` : " (paket kosong, ikut dihapus)"}.`);
                }
            }
            const key = cleanName(arg);
            if (!db.packs[key]) return m.reply(`Paket *${key}* tidak ditemukan.`);
            const n = db.packs[key].length;
            delete db.packs[key];
            saveDb(db);
            return m.reply(`Paket *${key}* (${n} stiker) dihapus.`);
        }

        if (sub === "list") {
            return m.reply(listText(db) || `Belum ada stiker. Tambahkan dulu pakai *${p}rstc add [nama]* (reply stiker).`);
        }

        if (["emoji", "react", "reaksi"].includes(sub)) {
            const tokens = arg.split(/\s+/).filter(Boolean);
            const first = tokens[0]?.toLowerCase();
            db.react.map ||= {};
            if (!first || first === "list") return m.reply(emojiListText(db, p));
            if (first === "on" || first === "off") {
                db.react.on = first === "on";
                saveDb(db);
                return m.reply(`Tembak lewat reaction sekarang *${db.react.on ? "aktif" : "mati"}*.`);
            }
            if (["del", "delete", "hapus", "remove"].includes(first)) {
                const e = parseEmoji(tokens[1]);
                if (!e) return m.reply(`Sebutkan emojinya, contoh: *${p}rstc emoji del 🔥*`);
                if (!db.react.map[e]) return m.reply(`Emoji ${e} belum diset.`);
                delete db.react.map[e];
                saveDb(db);
                return m.reply(`Emoji ${e} dihapus.\n\n${emojiListText(db, p)}`);
            }
            const e = parseEmoji(tokens[0]);
            if (!e) return m.reply(`Itu bukan emoji (cukup satu emoji).\nContoh: *${p}rstc emoji 🔥 ara 20*`);
            const { name, count, capped } = parsePackArgs(tokens.slice(1));
            if (count < 1) return m.reply("Jumlah minimal 1.");
            const key = cleanName(name);
            db.react.map[e] = { pack: key, count };
            saveDb(db);
            const notes = [];
            if (capped) notes.push(`Jumlah dibatasi maksimal ${MAX_COUNT}.`);
            if (!db.packs[key]?.length) notes.push(`Paket *${key}* belum ada, tambahkan pakai *${p}rstc add ${key}* (reply stiker).`);
            return m.reply([`Reaction ${e} akan menembak *${key}* sebanyak ${count}x.`, ...notes, "", emojiListText(db, p)].join("\n"));
        }

        if (!q) return m.reply(helpText(p));
        const { name, count, capped } = parsePackArgs(trimmed.split(/\s+/).filter(Boolean));
        if (count < 1) return m.reply("Jumlah minimal 1.");
        const pack = db.packs[cleanName(name)];
        if (!pack?.length) {
            return m.reply(`Stiker *${cleanName(name)}* belum ada di daftar.\n` + (listText(db) || `Belum ada stiker sama sekali, tambahkan dulu pakai *${p}rstc add [nama]* (reply stiker).`));
        }
        if (running.has(m.chat)) return m.reply("Masih menembak di chat ini, tunggu selesai dulu.");
        const target = {
            remoteJid: m.chat,
            fromMe: !!q.fromMe,
            id: q.id,
            participant: m.isGroup ? q.sender : undefined
        };
        if (capped) await m.reply(`Jumlah dibatasi maksimal ${MAX_COUNT}.`);
        try {
            await fire(sock, m.chat, target, pack, count);
        } catch (e) {
            return m.reply(`❌ Gagal menembak stiker: ${e.message}`);
        }
    }
};

