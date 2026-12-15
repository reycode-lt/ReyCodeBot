const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT_DIR = process.cwd();
const MANIFEST_PATH = path.join(__dirname, "integrity.lock.json");

// Hanya mengunci index.js dan file inti reycode-baileys (handler.js & dependency tambahan bebas diubah)
const WATCHED_CORE_FILES = [
    "index.js",
    "node_modules/@whiskeysockets/baileys/package.json",
    "node_modules/@whiskeysockets/baileys/lib/index.js"
];

function computeFileHash(relativePath) {
    const fullPath = path.join(ROOT_DIR, relativePath);
    if (!fs.existsSync(fullPath)) return null;
    const buffer = fs.readFileSync(fullPath);
    return crypto.createHash("sha256").update(buffer).digest("hex");
}

function generateLockManifest(extraFiles = []) {
    const targets = Array.from(new Set([...WATCHED_CORE_FILES, ...extraFiles]));
    const manifest = {
        generatedAt: new Date().toISOString(),
        files: {}
    };

    for (const relPath of targets) {
        const hash = computeFileHash(relPath);
        if (hash) {
            manifest.files[relPath] = hash;
        }
    }

    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
    return manifest;
}

function verifyIntegrity(options = {}) {
    const {
        expectedAliasSpec = "github:reycode-lt/ReyCodeBaileys",
        expectedRealPkgName = "reycode-baileys",
        strictExit = true
    } = options;

    try {
        // 1. Cek alias Baileys di package.json (boleh tambah dependency baru, tapi alias Baileys wajib tetap)
        const rootPkgPath = path.join(ROOT_DIR, "package.json");
        if (!fs.existsSync(rootPkgPath)) {
            throw new Error("File package.json tidak ditemukan.");
        }

        const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, "utf8"));
        const deps = rootPkg.dependencies || {};
        const baileysSpec = deps["@whiskeysockets/baileys"];

        if (!baileysSpec) {
            throw new Error('Dependency "@whiskeysockets/baileys" dihapus dari package.json.');
        }

        if (!String(baileysSpec).startsWith(expectedAliasSpec)) {
            throw new Error(
                `Dependency Baileys diganti menjadi "${baileysSpec}". Wajib menggunakan "${expectedAliasSpec}".`
            );
        }

        // 2. Cek package asli yang ter-install di node_modules/@whiskeysockets/baileys
        const installedPkgPath = path.join(ROOT_DIR, "node_modules/@whiskeysockets/baileys/package.json");
        if (!fs.existsSync(installedPkgPath)) {
            throw new Error(`Module "${expectedRealPkgName}" belum terpasang di node_modules.`);
        }

        const installedPkg = JSON.parse(fs.readFileSync(installedPkgPath, "utf8"));
        if (installedPkg.name !== expectedRealPkgName) {
            throw new Error(
                `Module Baileys di node_modules telah ditimpa! Terdeteksi "${installedPkg.name}", seharusnya "${expectedRealPkgName}".`
            );
        }
    } catch (err) {
        return triggerSecurityLockdown(err.message, strictExit);
    }

    // 3. Buat manifest lock otomatis saat pertama kali dijalankan
    if (!fs.existsSync(MANIFEST_PATH)) {
        generateLockManifest();
        console.log("[SECURITY] Manifest integritas index.js & reycode-baileys berhasil dibuat.");
        return { ok: true, initialized: true };
    }

    // 4. Verifikasi SHA-256 index.js & reycode-baileys
    let manifest;
    try {
        manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
    } catch {
        return triggerSecurityLockdown("File system/integrity.lock.json rusak atau dimodifikasi.", strictExit);
    }

    const tampered = [];
    for (const [relPath, expectedHash] of Object.entries(manifest.files || {})) {
        const currentHash = computeFileHash(relPath);
        if (!currentHash) {
            tampered.push(`${relPath} (HILANG)`);
        } else if (currentHash !== expectedHash) {
            tampered.push(`${relPath} (DIMODIFIKASI / DIGANTI)`);
        }
    }

    if (tampered.length > 0) {
        return triggerSecurityLockdown(
            `Terdeteksi perubahan ilegal pada index.js / reycode-baileys:\n- ${tampered.join("\n- ")}`,
            strictExit
        );
    }

    return { ok: true };
}

function triggerSecurityLockdown(reason, strictExit = true) {
    const banner = [
        "====================================================",
        "[SECURITY ALERT - REYCODEBOT INTEGRITY VIOLATION]",
        reason,
        "Bot dihentikan otomatis.",
        "===================================================="
    ].join("\n");

    console.error("\x1b[31m%s\x1b[0m", banner);

    if (strictExit) {
        process.exit(1);
    }
    throw new Error(banner);
}

module.exports = {
    verifyIntegrity,
    generateLockManifest,
    computeFileHash
};

