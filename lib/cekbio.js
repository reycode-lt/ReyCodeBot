
const fs = require("fs");
const path = require("path");

const TMP_DIR = path.join(__dirname, "../tmp");

if (!fs.existsSync(TMP_DIR)) {
    fs.mkdirSync(TMP_DIR, { recursive: true });
}

// ==========================================
// BASIC HELPERS
// ==========================================

function getJamPercentage(bioData, setAt, isBusiness) {
    let score = 50;

    if (bioData) score += 20;
    if (setAt) score += 15;
    if (isBusiness) score += 15;

    return Math.min(100, score);
}

function createProgressBar(current, total) {
    const safeTotal = Math.max(0, Number(total) || 0);
    const safeCurrent = Math.max(
        0,
        Math.min(Number(current) || 0, safeTotal)
    );

    const percent = safeTotal > 0
        ? Math.floor((safeCurrent / safeTotal) * 10)
        : 0;

    const pctNum = safeTotal > 0
        ? Math.floor((safeCurrent / safeTotal) * 100)
        : 0;

    return (
        "█".repeat(percent) +
        "░".repeat(Math.max(0, 10 - percent)) +
        ` ${pctNum}%`
    );
}

function cleanNumber(num) {
    let clean = String(num || "").replace(/\D/g, "");

    if (clean.startsWith("0")) {
        clean = "62" + clean.slice(1);
    } else if (clean.startsWith("8")) {
        clean = "62" + clean;
    }

    return clean;
}

function cleanText(value) {
    if (value === null || value === undefined) {
        return "-";
    }

    if (typeof value === "object") {
        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }

    return String(value)
        .replace(/\r/g, "")
        .trim() || "-";
}

function getRegistrationStatus(result) {
    if (
        result?.status === "registered" ||
        result?.registrationStatus === "registered"
    ) {
        return "registered";
    }

    if (
        result?.status === "unregistered" ||
        result?.registrationStatus === "unregistered"
    ) {
        return "unregistered";
    }

    if (
        result?.status === "unknown" ||
        result?.registrationStatus === "unknown"
    ) {
        return "unknown";
    }

    // Kompatibilitas dengan hasil versi lama
    if (result?.registered === true) {
        return "registered";
    }

    if (
        result?.exists === false &&
        !result?.error
    ) {
        return "unregistered";
    }

    if (
        result?.registered === false &&
        !result?.error
    ) {
        return "unregistered";
    }

    return "unknown";
}

// ==========================================
// CHECK WHATSAPP REGISTRATION
// ==========================================

/**
 * Status:
 * - registered
 * - unregistered
 * - unknown
 *
 * Error API tidak dianggap sebagai nomor
 * yang tidak terdaftar.
 */
async function checkNumberRegistered(sock, num) {
    const clean = cleanNumber(num);

    if (!/^62\d{8,15}$/.test(clean)) {
        return {
            exists: false,
            registered: false,
            status: "unknown",
            jid: "",
            number: clean,
            error: "Format nomor tidak valid"
        };
    }

    try {
        if (typeof sock.onWhatsApp !== "function") {
            throw new Error("onWhatsApp tidak tersedia");
        }

        const query = `${clean}@s.whatsapp.net`;

        const response = await sock.onWhatsApp(query);

        const item = Array.isArray(response)
            ? response[0]
            : response;

        if (
            !item ||
            typeof item.exists !== "boolean"
        ) {
            return {
                exists: false,
                registered: false,
                status: "unknown",
                jid: item?.jid || query,
                number: clean,
                error: "Respons pemeriksaan tidak lengkap"
            };
        }

        return {
            exists: item.exists,
            registered: item.exists,
            status: item.exists
                ? "registered"
                : "unregistered",
            jid: item.jid || query,
            number: clean,
            error: null
        };

    } catch (error) {
        return {
            exists: false,
            registered: false,
            status: "unknown",
            jid: "",
            number: clean,
            error: error.message || "Pemeriksaan gagal"
        };
    }
}

// ==========================================
// CHECK WHATSAPP BUSINESS
// ==========================================

/**
 * Tidak menganggap profil yang gagal diakses
 * sebagai akun personal.
 *
 * accountType:
 * - business
 * - personal (jika ada bukti eksplisit)
 * - unknown
 */
async function checkMetaBusiness(sock, jid) {
    const emptyResult = {
        isBusiness: false,
        accountType: "unknown",
        profileAvailable: false,
        category: null,
        description: null,
        address: null,
        email: null,
        websites: [],
        businessHours: null,
        verifiedName: null
    };

    try {
        if (
            !jid ||
            typeof sock.getBusinessProfile !== "function"
        ) {
            return emptyResult;
        }

        const profile = await sock.getBusinessProfile(jid);

        if (
            !profile ||
            typeof profile !== "object"
        ) {
            return emptyResult;
        }

        const websites = Array.isArray(profile.websites)
            ? profile.websites
            : [];

        const businessHours =
            profile.business_hours ||
            profile.businessHours ||
            null;

        const hasBusinessFields = Boolean(
            profile.description ||
            profile.category ||
            profile.address ||
            profile.email ||
            websites.length ||
            businessHours ||
            profile.business_hours_timezone ||
            profile.verifiedName
        );

        return {
            isBusiness: hasBusinessFields,

            accountType: hasBusinessFields
                ? "business"
                : "unknown",

            profileAvailable: true,

            category: profile.category || null,
            description: profile.description || null,
            address: profile.address || null,
            email: profile.email || null,

            websites,

            businessHours,

            verifiedName: profile.verifiedName || null
        };

    } catch {
        return emptyResult;
    }
}

// ==========================================
// GET BIO FROM STORE
// ==========================================

function getBioInfo(sock, jid) {
    try {
        const contacts = sock.store?.contacts;

        if (!contacts || !jid) {
            return {
                bio: null,
                setAt: null
            };
        }

        const contact = contacts instanceof Map
            ? contacts.get(jid)
            : contacts[jid];

        if (!contact) {
            return {
                bio: null,
                setAt: null
            };
        }

        return {
            bio: contact.status || null,
            setAt: contact.setAt || null
        };

    } catch {
        return {
            bio: null,
            setAt: null
        };
    }
}

// ==========================================
// FORMAT HELPERS
// ==========================================

function formatDate(date) {
    if (!date) return "-";

    const parsed = new Date(date);

    if (Number.isNaN(parsed.getTime())) {
        return "-";
    }

    return parsed.toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta"
    });
}

function formatLineItem(r) {
    const bioText = r.bio
        ? cleanText(r.bio).replace(/\n/g, " ")
        : "Tidak tersedia / Privasi";

    const typeLabel = r.metaBusiness
        ? "WA BUSINESS"
        : r.accountType === "personal"
            ? "WA PERSONAL"
            : "TIPE TIDAK DIKETAHUI";

    return [
        `Nomor: ${cleanText(r.number)}`,
        `Tipe: ${typeLabel}`,
        `Skor: ${r.jamPercentage ?? 0}%`,
        `Update Bio: ${formatDate(r.setAt)}`,
        `Bio: ${bioText}`
    ].join(" | ");
}

function formatBusinessDetails(r) {
    const business = r.businessInfo || {};

    const websites = Array.isArray(business.websites)
        ? business.websites.map(cleanText).join(", ")
        : "-";

    let businessHours = "-";

    if (business.businessHours) {
        businessHours = cleanText(
            business.businessHours
        );
    }

    return [
        `Nama Terverifikasi: ${cleanText(business.verifiedName)}`,
        `Kategori: ${cleanText(business.category)}`,
        `Deskripsi: ${cleanText(business.description)}`,
        `Alamat: ${cleanText(business.address)}`,
        `Email: ${cleanText(business.email)}`,
        `Website: ${websites}`,
        `Jam Operasional: ${businessHours}`
    ].join("\n");
}

// ==========================================
// CREATE RESULT FILE
// ==========================================

function createBioResultFile(results, total, source) {
    const list = Array.isArray(results)
        ? results.filter(Boolean)
        : [];

    const registeredList = list.filter(
        r => getRegistrationStatus(r) === "registered"
    );

    const businessList = registeredList.filter(
        r => r.metaBusiness === true
    );

    const personalList = registeredList.filter(
        r => !r.metaBusiness &&
            r.accountType === "personal"
    );

    const unknownTypeList = registeredList.filter(
        r => !r.metaBusiness &&
            r.accountType !== "personal"
    );

    const unregisteredList = list.filter(
        r => getRegistrationStatus(r) === "unregistered"
    );

    const failedList = list.filter(
        r => getRegistrationStatus(r) === "unknown"
    );

    const registeredCount = registeredList.length;

    const bioCount = registeredList.filter(
        r => Boolean(r.bio)
    ).length;

    const header =
        `HASIL CEK BIO & TIPE AKUN WHATSAPP\n` +
        `Sumber              : ${source || "-"}\n` +
        `Total Nomor         : ${total ?? list.length}\n` +
        `Terdaftar           : ${registeredCount}\n` +
        `WA Business         : ${businessList.length}\n` +
        `WA Personal         : ${personalList.length}\n` +
        `Tipe Tidak Diketahui: ${unknownTypeList.length}\n` +
        `Tidak Terdaftar     : ${unregisteredList.length}\n` +
        `Gagal Diperiksa     : ${failedList.length}\n` +
        `Memiliki Bio        : ${bioCount}\n` +
        `Waktu               : ${new Date().toLocaleString(
            "id-ID",
            { timeZone: "Asia/Jakarta" }
        )} WIB\n` +
        `${"=".repeat(60)}\n\n`;

    const sections = [];

    // BUSINESS
    sections.push(
        `[1] WHATSAPP BUSINESS (${businessList.length})\n` +
        `${"-".repeat(60)}\n` +
        (
            businessList.length
                ? businessList.map(r =>
                    `${formatLineItem(r)}\n${formatBusinessDetails(r)}`
                ).join("\n\n")
                : "(Tidak ada)"
        )
    );

    // PERSONAL
    sections.push(
        `[2] WHATSAPP PERSONAL (${personalList.length})\n` +
        `${"-".repeat(60)}\n` +
        (
            personalList.length
                ? personalList.map(formatLineItem).join("\n")
                : "(Tidak ada)"
        )
    );

    // UNKNOWN ACCOUNT TYPE
    sections.push(
        `[3] TIPE AKUN TIDAK DIKETAHUI (${unknownTypeList.length})\n` +
        `${"-".repeat(60)}\n` +
        (
            unknownTypeList.length
                ? unknownTypeList.map(formatLineItem).join("\n")
                : "(Tidak ada)"
        )
    );

    // UNREGISTERED
    sections.push(
        `[4] TIDAK TERDAFTAR (${unregisteredList.length})\n` +
        `${"-".repeat(60)}\n` +
        (
            unregisteredList.length
                ? unregisteredList.map(r =>
                    `${cleanText(r.number)} | TIDAK TERDAFTAR`
                ).join("\n")
                : "(Tidak ada)"
        )
    );

    // FAILED / UNKNOWN
    sections.push(
        `[5] GAGAL DIPERIKSA (${failedList.length})\n` +
        `${"-".repeat(60)}\n` +
        (
            failedList.length
                ? failedList.map(r =>
                    `${cleanText(r.number)} | UNKNOWN | ${cleanText(r.error || "Pemeriksaan gagal")}`
                ).join("\n")
                : "(Tidak ada)"
        )
    );

    const filename =
        `cekbio_${Date.now()}_${process.pid}.txt`;

    const tmpPath = path.join(
        TMP_DIR,
        filename
    );

    fs.writeFileSync(
        tmpPath,
        header + sections.join("\n\n"),
        "utf8"
    );

    return tmpPath;
}

// ==========================================
// PARSE NUMBERS
// ==========================================

function parseNumbersFromBuffer(buffer) {
    try {
        if (
            !Buffer.isBuffer(buffer) &&
            typeof buffer !== "string"
        ) {
            return [];
        }

        const text = Buffer.isBuffer(buffer)
            ? buffer.toString("utf8")
            : buffer;

        const matches =
            text.match(/(?:\+?62|0)?8\d{7,12}/g) || [];

        const normalized = matches
            .map(cleanNumber)
            .filter(num =>
                /^628\d{7,12}$/.test(num)
            );

        return Array.from(new Set(normalized));

    } catch {
        return [];
    }
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
    getJamPercentage,
    createProgressBar,
    checkNumberRegistered,
    checkMetaBusiness,
    getBioInfo,
    createBioResultFile,
    parseNumbersFromBuffer
};

