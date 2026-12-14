const { readDB, writeDB, resolveUserJid } = require("../system/helper");

const DB_FILES = {
    owner: "owner.json",
    premium: "premium.json",
    reseller: "reseller.json",
    gcreseller: "gcreseller.json"
};

function extractDigits(value = "") {
    let clean = String(value || "").split("@")[0].replace(/\D/g, "");
    if (!clean) return null;

    if (clean.startsWith("08")) {
        clean = "62" + clean.slice(1);
    } else if (clean.startsWith("8")) {
        clean = "62" + clean;
    }

    if (clean.length < 8 || clean.length > 16) return null;
    return clean;
}

function normalizeTargetNumber(m, text = "", sock = null) {
    const candidates = [];

    // 1. Prioritas: Tag / @mention pertama di pesan
    if (Array.isArray(m?.mentionedJid) && m.mentionedJid.length > 0) {
        candidates.push(m.mentionedJid[0]);
    }

    // 2. Prioritas: Reply pesan target
    if (m?.quoted?.sender) {
        candidates.push(m.quoted.sender);
    }

    // 3. Fallback: targetJid bawaan serialize()
    if (m?.targetJid) {
        candidates.push(m.targetJid);
    }

    // 4. Input teks manual (nomor atau @tag teks)
    if (text) {
        const firstToken = String(text).trim().split(/\s+/)[0];
        if (firstToken) candidates.push(firstToken);
    }

    for (const rawCandidate of candidates) {
        if (!rawCandidate) continue;

        let resolved = String(rawCandidate).trim();
        if (sock && resolved.includes("@")) {
            resolved = resolveUserJid(sock, resolved);
        }

        // Jika masih berbentuk @lid dan belum ter-mapping ke nomor telepon, lewati ke kandidat berikutnya
        if (resolved.endsWith("@lid")) continue;

        const digits = extractDigits(resolved);
        if (digits) return digits;
    }

    return null;
}

function normalizeTargetGroup(m, text = "") {
    const rawText = String(text || "").trim().split(/\s+/)[0];
    if (rawText) {
        if (rawText.endsWith("@g.us")) return rawText;
        const cleanDigits = rawText.replace(/[^\d-]/g, "");
        if (cleanDigits.length >= 10) return `${cleanDigits}@g.us`;
    }
    if (m?.isGroup && m?.chat?.endsWith("@g.us")) {
        return m.chat;
    }
    return null;
}

function getAccessList(role) {
    const file = DB_FILES[role];
    if (!file) return [];
    const data = readDB(file, []);
    const list = Array.isArray(data) ? data : [];

    if (role === "owner") {
        const configOwners = (global.owner || []).map((n) => String(n).replace(/\D/g, "")).filter(Boolean);
        return Array.from(new Set([...configOwners, ...list]));
    }

    if (role === "premium") {
        const configPrem = (global.premium || []).map((n) => String(n).replace(/\D/g, "")).filter(Boolean);
        return Array.from(new Set([...configPrem, ...list]));
    }

    if (role === "gcreseller") {
        return Array.from(
            new Set(
                list
                    .map((g) => {
                        const s = String(g || "").trim();
                        if (!s) return "";
                        return s.endsWith("@g.us") ? s : `${s.replace(/[^\d-]/g, "")}@g.us`;
                    })
                    .filter((g) => g.endsWith("@g.us"))
            )
        );
    }

    return Array.from(new Set(list));
}

function addAccess(role, number) {
    const file = DB_FILES[role];
    if (!file) return { success: false, reason: "Role tidak dikenal." };

    if (role === "gcreseller") {
        return addGroupReseller(number);
    }

    const clean = String(number || "").replace(/\D/g, "");
    if (!clean) return { success: false, reason: "Nomor tidak valid." };

    const data = readDB(file, []);
    const list = Array.isArray(data) ? data.map((n) => String(n).replace(/\D/g, "")) : [];

    if (list.includes(clean)) {
        return { success: false, reason: "Nomor sudah terdaftar di database.", number: clean };
    }

    list.push(clean);
    writeDB(file, list);
    return { success: true, number: clean, total: list.length };
}

function delAccess(role, number) {
    const file = DB_FILES[role];
    if (!file) return { success: false, reason: "Role tidak dikenal." };

    if (role === "gcreseller") {
        return delGroupReseller(number);
    }

    const clean = String(number || "").replace(/\D/g, "");
    const data = readDB(file, []);
    const list = Array.isArray(data) ? data.map((n) => String(n).replace(/\D/g, "")) : [];

    if (!list.includes(clean)) {
        return { success: false, reason: "Nomor tidak ditemukan di database.", number: clean };
    }

    const filtered = list.filter((n) => n !== clean);
    writeDB(file, filtered);
    return { success: true, number: clean, total: filtered.length };
}

function hasAccess(role, number) {
    if (role === "gcreseller") {
        return hasGroupReseller(number);
    }
    const clean = String(number || "").split("@")[0].replace(/\D/g, "");
    if (!clean) return false;
    return getAccessList(role).includes(clean);
}

function getGroupResellers() {
    return getAccessList("gcreseller");
}

function addGroupReseller(groupJid) {
    const raw = String(groupJid || "").trim();
    const cleanJid = raw.endsWith("@g.us")
        ? raw
        : raw.replace(/[^\d-]/g, "").length >= 10
            ? `${raw.replace(/[^\d-]/g, "")}@g.us`
            : "";

    if (!cleanJid.endsWith("@g.us")) {
        return { success: false, reason: "ID Grup tidak valid (harus berakhiran @g.us)." };
    }

    const list = getGroupResellers();
    if (list.includes(cleanJid)) {
        return { success: false, reason: "Grup ini sudah terdaftar sebagai Grup Reseller.", groupJid: cleanJid };
    }

    list.push(cleanJid);
    writeDB(DB_FILES.gcreseller, list);
    return { success: true, groupJid: cleanJid, total: list.length };
}

function delGroupReseller(groupJid) {
    const raw = String(groupJid || "").trim();
    const cleanJid = raw.endsWith("@g.us")
        ? raw
        : raw.replace(/[^\d-]/g, "").length >= 10
            ? `${raw.replace(/[^\d-]/g, "")}@g.us`
            : "";

    const list = getGroupResellers();
    if (!list.includes(cleanJid)) {
        return { success: false, reason: "Grup tidak ditemukan di daftar Grup Reseller.", groupJid: cleanJid };
    }

    const filtered = list.filter((g) => g !== cleanJid);
    writeDB(DB_FILES.gcreseller, filtered);
    return { success: true, groupJid: cleanJid, total: filtered.length };
}

function hasGroupReseller(groupJid) {
    const cleanJid = String(groupJid || "").trim();
    if (!cleanJid.endsWith("@g.us")) return false;
    return getGroupResellers().includes(cleanJid);
}

module.exports = {
    normalizeTargetNumber,
    normalizeTargetGroup,
    getAccessList,
    addAccess,
    delAccess,
    hasAccess,
    getGroupResellers,
    addGroupReseller,
    delGroupReseller,
    hasGroupReseller
};

