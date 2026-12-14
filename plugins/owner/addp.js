
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function getQuotedFileName(quoted) {
    if (!quoted) return "";

    return String(
        quoted.fileName ||
        quoted.msg?.fileName ||
        quoted.message?.documentMessage?.fileName ||
        ""
    ).trim();
}

async function getQuotedSource(m) {
    const quoted = m.quoted;

    if (!quoted) {
        throw new Error(
            "Silakan reply pesan teks atau file `.js` yang berisi source code."
        );
    }

    const mime = String(
        quoted.msg?.mimetype ||
        quoted.message?.documentMessage?.mimetype ||
        quoted.mtype ||
        ""
    ).toLowerCase();

    const docFileName = getQuotedFileName(quoted);

    const isDocument =
        quoted.mtype === "documentMessage" ||
        mime.includes("javascript") ||
        mime.includes("text/plain") ||
        mime.includes("application/octet-stream") ||
        Boolean(docFileName);

    if (isDocument) {
        if (
            docFileName &&
            !docFileName.toLowerCase().endsWith(".js")
        ) {
            throw new Error(
                `File yang di-reply harus berekstensi .js\n\nFile: ${docFileName}`
            );
        }

        if (typeof quoted.download !== "function") {
            throw new Error(
                "Fungsi download file tidak tersedia pada pesan yang di-reply."
            );
        }

        const buffer = await quoted.download();

        if (!buffer || !buffer.length) {
            throw new Error("Gagal mengunduh file source code.");
        }

        return buffer.toString("utf8");
    }

    const source =
        quoted.text ||
        quoted.body ||
        quoted.msg?.text ||
        quoted.message?.conversation ||
        quoted.message?.extendedTextMessage?.text ||
        "";

    if (!source.trim()) {
        throw new Error(
            "Pesan yang di-reply tidak berisi source code."
        );
    }

    return source.trim();
}

function validateJavaScriptSyntax(code, fileName) {
    try {
        new vm.Script(code, {
            filename: fileName,
            displayErrors: true
        });

        return true;
    } catch (error) {
        throw new Error(
            `SYNTAX ERROR!\n\n` +
            `File: ${fileName}\n` +
            `Detail: ${error.message}\n\n` +
            `Plugin ditolak dan tidak disimpan.`
        );
    }
}

module.exports = {
    name: "Add Plugin",
    command: ["addp", "addplug", "addplugin", "addplugins"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        try {
            const quoted = m.quoted;

            const tokens = String(text || "")
                .trim()
                .split(/\s+/)
                .filter(Boolean);

            const forceOverwrite = tokens.some(
                (t) => t === "-f" || t === "--force"
            );

            const rawNameArg = tokens.find(
                (t) => t !== "-f" && t !== "--force"
            ) || "";

            let fileName =
                rawNameArg || getQuotedFileName(quoted);

            if (!fileName) {
                return m.reply(
                    `❌ *Format salah!*\n\n` +
                    `Gunakan:\n` +
                    `• *${prefix + command} nama.js* (reply source code / file .js)\n` +
                    `• *${prefix + command} nama.js -f* (timpa jika file sudah ada)\n` +
                    `• *${prefix + command} tools/nama.js* (pilih folder kategori)\n` +
                    `• Reply langsung file *.js* lalu ketik *${prefix + command}*`
                );
            }

            if (!fileName.toLowerCase().endsWith(".js")) {
                fileName += ".js";
            }

            let categoryArg = "";
            if (fileName.includes("/")) {
                const parts = fileName.split("/");
                categoryArg = parts[0].toLowerCase();
                fileName = parts.slice(1).join("/");
            }
            if (!/^[a-zA-Z0-9_-]+\.js$/i.test(fileName) || (categoryArg && !/^[a-z0-9_-]+$/.test(categoryArg))) {
                return m.reply(
                    `❌ *Nama file tidak valid!*\n\n` +
                    `Gunakan hanya huruf, angka, underscore (_) atau strip (-).\n` +
                    `Contoh: \`ping.js\`, \`tt-comment.js\``
                );
            }

            if (!quoted) {
                return m.reply(
                    `❌ *Source code belum ditemukan!*\n\n` +
                    `Reply pesan source code atau file \`.js\` terlebih dahulu.`
                );
            }

            await m.react("⏳");

            // Ambil source code
            let code = await getQuotedSource(m);

            // Bersihkan BOM jika ada
            code = code.replace(/^\uFEFF/, "");

            if (!code.trim()) {
                throw new Error("Source code kosong.");
            }

            // WAJIB: Validasi syntax sebelum menyimpan file
            validateJavaScriptSyntax(code, fileName);

            // Folder plugin
            const pluginDir = path.join(__dirname, "..");
            code = code.replace(/(require\(\s*["'])\.\.\//g, "$1../../");
            const categoryMatch = code.match(/category\s*:\s*["']([^"']+)["']/);
            const category = (categoryArg || (categoryMatch ? categoryMatch[1].toLowerCase() : "tools")).replace(/[^a-z0-9_-]/g, "-");
            let existingPath = "";
            const findExisting = (dir) => {
                if (!fs.existsSync(dir)) return;
                for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                    const full = path.join(dir, entry.name);
                    if (entry.isDirectory()) findExisting(full);
                    else if (entry.isFile() && entry.name === fileName) existingPath = full;
                }
            };
            findExisting(pluginDir);
            const categoryDir = path.join(pluginDir, category);
            if (!fs.existsSync(categoryDir)) {
                fs.mkdirSync(categoryDir, {
                    recursive: true
                });
            }
            const filePath = existingPath || path.join(categoryDir, fileName);
            const alreadyExists = Boolean(existingPath);
            const relPath = path.relative(pluginDir, filePath).split(path.sep).join("/");

            // Cegah overwrite tanpa force
            if (alreadyExists && !forceOverwrite) {
                throw new Error(
                    `Plugin \`${fileName}\` sudah ada!\n\n` +
                    `Gunakan \`${prefix + command} ${fileName} -f\` untuk menimpa.`
                );
            }

            // Simpan hanya jika semua validasi lolos
            fs.writeFileSync(filePath, code, {
                encoding: "utf8",
                flag: "w"
            });

            await m.react("✅");

            const size = Buffer.byteLength(code, "utf8");
            const actionLabel = alreadyExists
                ? "diperbarui"
                : "dibuat";

            return m.reply(
                `╭━━〔 ✅ ADD PLUGIN 〕━━╮\n\n` +
                `✅ Plugin berhasil ${actionLabel}!\n\n` +
                `📁 Folder: plugins/${path.dirname(relPath)}/\n` +
                `📄 File: ${fileName}\n` +
                `📦 Size: ${size} bytes\n` +
                `🔎 Syntax: Valid\n` +
                `💾 Status: Tersimpan\n` +
                `📂 Lokasi: plugins/${relPath}\n\n` +
                `╰━━━━━━━━━━━━━━━━━━━━╯`
            );

        } catch (err) {
            console.error("[ADD PLUGIN ERROR]", err);

            await m.react("❌");

            return m.reply(
                `╭━━〔 ❌ ADD GAGAL 〕━━╮\n\n` +
                `❌ ${err.message}\n\n` +
                `╰━━━━━━━━━━━━━━━━━━━━╯`
            );
        }
    }
};


