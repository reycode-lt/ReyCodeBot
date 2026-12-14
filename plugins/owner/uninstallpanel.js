const { Client } = require("ssh2");

function sanitizeHost(value) {
    return String(value || "")
        .replace(/^https?:\/\//i, "")
        .replace(/\/.*$/, "")
        .replace(/\s+/g, "")
        .trim();
}

function stripAnsi(str) {
    return String(str || "").replace(
        /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g,
        ""
    );
}

function connectSsh({ host, port = 22, username = "root", password }) {
    return new Promise((resolve, reject) => {
        const conn = new Client();
        conn.on("ready", () => resolve(conn))
            .on("error", (err) => reject(err))
            .connect({
                host: sanitizeHost(host),
                port: Number(port) || 22,
                username: String(username).trim(),
                password: String(password),
                readyTimeout: 20000
            });
    });
}

function runSshCommand(conn, command, options = {}) {
    return new Promise((resolve, reject) => {
        let stdoutBuf = "";

        conn.exec(command, (err, stream) => {
            if (err) return reject(err);

            stream
                .on("close", (code, signal) => {
                    resolve({ code, signal, stdout: stdoutBuf });
                })
                .on("data", (chunk) => {
                    const out = chunk.toString();
                    stdoutBuf += stripAnsi(out);
                    if (options.logTag) {
                        const cleanLine = stripAnsi(out).trim();
                        if (cleanLine) console.log(`[${options.logTag}]`, cleanLine);
                    }
                });

            stream.stderr.on("data", (chunk) => {
                const errOut = chunk.toString();
                if (options.logTag) {
                    const cleanErr = stripAnsi(errOut).trim();
                    if (cleanErr) console.log(`[${options.logTag} STDERR]`, cleanErr);
                }
            });
        });
    });
}

async function uninstallPanelAndWings({ host, password }) {
    const cleanHost = sanitizeHost(host);
    const conn = await connectSsh({ host: cleanHost, password });

    try {
        const cleanAllCmd = `
export DEBIAN_FRONTEND=noninteractive

# 1. Hentikan & nonaktifkan seluruh service Pterodactyl & Wings
systemctl stop wings 2>/dev/null || true
systemctl disable wings 2>/dev/null || true
systemctl stop pteroq.service 2>/dev/null || true
systemctl disable pteroq.service 2>/dev/null || true

# 2. Hapus unit systemd & binary Wings
rm -f /etc/systemd/system/wings.service
rm -f /etc/systemd/system/pteroq.service
rm -f /usr/local/bin/wings
systemctl daemon-reload

# 3. Hapus seluruh direktori Panel, Wings, data server, dan log
rm -rf /var/www/pterodactyl
rm -rf /etc/pterodactyl
rm -rf /var/lib/pterodactyl
rm -rf /var/log/pterodactyl
rm -rf /var/run/wings

# 4. Hapus konfigurasi Nginx Pterodactyl
rm -f /etc/nginx/sites-enabled/pterodactyl.conf
rm -f /etc/nginx/sites-available/pterodactyl.conf
rm -f /etc/nginx/conf.d/pterodactyl.conf

# 5. Hapus cronjob scheduler Pterodactyl
crontab -l 2>/dev/null | grep -v "pterodactyl" | crontab - 2>/dev/null || true
rm -f /etc/cron.d/pterodactyl*

# 6. Hapus database & user MySQL/MariaDB terkait Pterodactyl
mysql -u root << 'SQL' 2>/dev/null || true
DROP DATABASE IF EXISTS panel;
DROP DATABASE IF EXISTS pterodactyl;
DROP USER IF EXISTS 'admin'@'127.0.0.1';
DROP USER IF EXISTS 'admin'@'localhost';
DROP USER IF EXISTS 'admin'@'%';
DROP USER IF EXISTS 'pterodactyl'@'127.0.0.1';
DROP USER IF EXISTS 'pterodactyl'@'localhost';
DROP USER IF EXISTS 'pterodactyl'@'%';
DROP USER IF EXISTS 'pterodactyluser'@'127.0.0.1';
DROP USER IF EXISTS 'pterodactyluser'@'localhost';
DROP USER IF EXISTS 'pterodactyluser'@'%';
FLUSH PRIVILEGES;
SQL

# 7. Reload Nginx jika terpasang
nginx -t >/dev/null 2>&1 && systemctl reload nginx 2>/dev/null || true

echo "UNINSTALL_CLEAN_FINISHED"
`.trim();

        const { stdout } = await runSshCommand(conn, cleanAllCmd, { logTag: "UNINSTALL" });
        if (!stdout.includes("UNINSTALL_CLEAN_FINISHED")) {
            throw new Error("Perintah pembersihan tidak mencapai akhir eksekusi.");
        }

        return {
            status: true,
            host: cleanHost
        };
    } finally {
        try {
            conn.end();
        } catch {}
    }
}

module.exports = {
    name: "Auto Uninstall Pterodactyl Panel & Wings",
    command: ["uninstallpanel", "uninstalpanel", "hapuspanel"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        const parts = String(text || "").split("|").map((v) => v.trim());
        if (parts.length < 2 || !parts[0] || !parts[1]) {
            return m.reply(
                `🗑️ *AUTO UNINSTALL PTERODACTYL PANEL & WINGS*\n\n` +
                `Format:\n` +
                `*${prefix + command} ipvps|pwvps*\n\n` +
                `Contoh:\n` +
                `*${prefix + command} 123.45.67.89|passwordvps*`
            );
        }

        const [rawIp, pwvps] = parts;
        const ipvps = sanitizeHost(rawIp);

        await m.react("⏳");
        await m.reply(
            `🗑️ *Membersihkan Panel & Wings secara menyeluruh...*\n` +
            `• *IP VPS* : \`${ipvps}\`\n\n` +
            `_Menghapus service, file panel, wings, cronjob, Nginx config, dan database tanpa prompt interaktif._`
        );

        try {
            const res = await uninstallPanelAndWings({
                host: ipvps,
                password: pwvps
            });

            await sock.sendMessage(
                m.chat,
                {
                    text:
                        `✅ *UNINSTALL PTERODACTYL BERSIH TOTAL*\n\n` +
                        `• *IP VPS* : \`${res.host}\`\n` +
                        `• *Status* : Panel, Wings, Service, Cronjob, Nginx, dan Database telah dihapus bersih.`
                },
                { quoted: m.raw }
            );
            await m.react("✅");
        } catch (err) {
            console.error("[UNINSTALLPANEL ERROR]", err);
            await m.react("❌");
            const isAuthErr = /authentication|econnrefused|timed out/i.test(err?.message || "");
            return m.reply(
                isAuthErr
                    ? "❌ Gagal terhubung ke VPS: IP VPS atau kata sandi root tidak valid."
                    : `❌ Proses uninstall gagal:\n${err?.message || String(err)}`
            );
        }
    }
};


