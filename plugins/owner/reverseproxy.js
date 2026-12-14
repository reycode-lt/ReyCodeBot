const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Client } = require("ssh2");

// --- GLOBAL SETUP SUBDOMAIN & VPS ---
global.setup = global.setup || {
    ipvps: "ISI_SENDIRI",
    username: "ISI_SENDIRI",
    password: "ISI_SENDIRI",
    sshPort: 22,

    panelUrl: "ISI_SENDIRI",

    domain: "ISI_SENDIRI", // Domain CF utama
    cloudflare: {
        apiToken: "ISI_SENDIRI",
        zoneId: "ISI_SENDIRI"
    },
    nginx: {
        configPath: "/etc/nginx/sites-available",
        enabledPath: "/etc/nginx/sites-enabled"
    },
    ssl: {
        enabled: true,
        email: "ISI_SENDIRI"
    }
};

const DB_DIR = path.join(process.cwd(), "database");
const DB_FILE = path.join(DB_DIR, "subdomain.json");

function getConfig() {
    const setup = global.setup || {};
    if (!setup.ipvps) throw new Error("global.setup.ipvps belum diisi.");
    if (!setup.username) throw new Error("global.setup.username belum diisi.");
    if (!setup.password) throw new Error("Password VPS belum diisi.");
    if (!setup.domain) throw new Error("Domain utama belum diisi.");
    if (!setup.cloudflare?.apiToken) throw new Error("Cloudflare API Token belum diisi.");
    if (!setup.cloudflare?.zoneId) throw new Error("Cloudflare Zone ID belum diisi.");

    return {
        ipvps: String(setup.ipvps).trim(),
        username: String(setup.username).trim(),
        password: String(setup.password),
        sshPort: Number(setup.sshPort || 22),
        domain: String(setup.domain).replace(/^https?:\/\//i, "").replace(/\/+$/, "").toLowerCase(),
        cloudflare: {
            apiToken: String(setup.cloudflare.apiToken).trim(),
            zoneId: String(setup.cloudflare.zoneId).trim()
        },
        nginx: {
            configPath: setup.nginx?.configPath || "/etc/nginx/sites-available",
            enabledPath: setup.nginx?.enabledPath || "/etc/nginx/sites-enabled"
        },
        ssl: {
            enabled: setup.ssl?.enabled !== false,
            email: String(setup.ssl?.email || "").trim()
        }
    };
}

function ensureDatabase() {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify({ subdomains: [] }, null, 2));
}

function loadDatabase() {
    ensureDatabase();
    try {
        const data = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
        return { subdomains: Array.isArray(data.subdomains) ? data.subdomains : [] };
    } catch {
        return { subdomains: [] };
    }
}

function saveDatabase(data) {
    ensureDatabase();
    fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

function getCreateDate() {
    return new Date().toLocaleString("id-ID", {
        weekday: "long",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        timeZone: "Asia/Jakarta"
    });
}

function generateId() {
    return crypto.randomBytes(8).toString("hex");
}

function validSubdomain(name) {
    return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name);
}

function validPort(port) {
    return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function shellEscape(value) {
    return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function connectSSH(config) {
    return new Promise((resolve, reject) => {
        const conn = new Client();
        let settled = false;

        conn.on("ready", () => {
            if (!settled) {
                settled = true;
                resolve(conn);
            }
        });
        conn.on("error", (error) => {
            if (!settled) {
                settled = true;
                reject(error);
            }
        });

        conn.connect({
            host: config.ipvps,
            port: config.sshPort,
            username: config.username,
            password: config.password,
            readyTimeout: 20000,
            keepaliveInterval: 10000
        });
    });
}

function execSSH(conn, command) {
    return new Promise((resolve, reject) => {
        conn.exec(command, (error, stream) => {
            if (error) return reject(error);
            let stdout = "";
            let stderr = "";
            stream.on("data", (data) => {
                stdout += data.toString();
            });
            stream.stderr.on("data", (data) => {
                stderr += data.toString();
            });
            stream.on("close", (code) => {
                if (code !== 0) {
                    return reject(new Error(stderr.trim() || stdout.trim() || `Command gagal dengan exit code ${code}`));
                }
                resolve({ stdout, stderr, code });
            });
        });
    });
}

async function cloudflareRequest(config, endpoint, options = {}) {
    const response = await fetch(`https://api.cloudflare.com/client/v4${endpoint}`, {
        ...options,
        headers: {
            Authorization: `Bearer ${config.cloudflare.apiToken}`,
            "Content-Type": "application/json",
            ...(options.headers || {})
        }
    });

    let data;
    try {
        data = await response.json();
    } catch {
        throw new Error(`Cloudflare mengembalikan response tidak valid. HTTP ${response.status}`);
    }

    if (!response.ok || !data.success) {
        const errors = Array.isArray(data?.errors)
            ? data.errors.map((e) => e.message || JSON.stringify(e)).join(", ")
            : "Cloudflare API error";
        throw new Error(errors);
    }

    return data;
}

async function findDNSRecord(config, hostname) {
    const data = await cloudflareRequest(
        config,
        `/zones/${config.cloudflare.zoneId}/dns_records?type=A&name=${encodeURIComponent(hostname)}`
    );
    return data.result?.[0] || null;
}

async function createOrUpdateDNS(config, hostname) {
    const existing = await findDNSRecord(config, hostname);
    if (existing) {
        if (existing.content === config.ipvps) {
            if (existing.proxied) {
                const data = await cloudflareRequest(
                    config,
                    `/zones/${config.cloudflare.zoneId}/dns_records/${existing.id}`,
                    {
                        method: "PUT",
                        body: JSON.stringify({ type: "A", name: hostname, content: config.ipvps, ttl: 1, proxied: false })
                    }
                );
                return { record: data.result, created: false, updated: true };
            }
            return { record: existing, created: false, updated: false };
        }

        const data = await cloudflareRequest(
            config,
            `/zones/${config.cloudflare.zoneId}/dns_records/${existing.id}`,
            {
                method: "PUT",
                body: JSON.stringify({ type: "A", name: hostname, content: config.ipvps, ttl: 1, proxied: false })
            }
        );
        return { record: data.result, created: false, updated: true };
    }

    const data = await cloudflareRequest(config, `/zones/${config.cloudflare.zoneId}/dns_records`, {
        method: "POST",
        body: JSON.stringify({ type: "A", name: hostname, content: config.ipvps, ttl: 1, proxied: false })
    });
    return { record: data.result, created: true, updated: false };
}

async function deleteDNS(config, hostname) {
    const record = await findDNSRecord(config, hostname);
    if (!record) return false;
    await cloudflareRequest(config, `/zones/${config.cloudflare.zoneId}/dns_records/${record.id}`, {
        method: "DELETE"
    });
    return true;
}

async function waitForDNS(hostname, expectedIp, timeout = 120000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        try {
            const response = await fetch(
                `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
                { headers: { Accept: "application/dns-json" } }
            );
            const data = await response.json();
            const answers = Array.isArray(data.Answer) ? data.Answer : [];
            const ips = answers.map((item) => item.data).filter(Boolean);
            if (ips.includes(expectedIp)) return true;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    throw new Error(`DNS belum mengarah ke ${expectedIp} setelah 120 detik.`);
}

async function checkPort(conn, port) {
    const safePort = Number(port);
    const command = `if command -v ss >/dev/null 2>&1; then ss -lnt | awk '{print $4}' | grep -E '(^|:)${safePort}$' >/dev/null; else netstat -lnt 2>/dev/null | awk '{print $4}' | grep -E '(^|:)${safePort}$' >/dev/null; fi`;
    try {
        await execSSH(conn, command);
        return true;
    } catch {
        return false;
    }
}

async function createAcmeNginx(conn, config, hostname, port) {
    const filename = hostname.replace(/[^a-zA-Z0-9.-]/g, "");
    const webroot = `/var/www/letsencrypt/${filename}`;
    const nginxConfig = `server {
    listen 80;
    listen [::]:80;
    server_name ${hostname};
    client_max_body_size 1024m;
    location ^~ /.well-known/acme-challenge/ {
        root ${webroot};
        default_type text/plain;
        try_files $uri =404;
    }
    location / {
        proxy_pass http://127.0.0.1:${Number(port)};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}`;
    const encoded = Buffer.from(nginxConfig).toString("base64");
    const available = `${config.nginx.configPath}/${filename}`;
    const enabled = `${config.nginx.enabledPath}/${filename}`;

    await execSSH(
        conn,
        `mkdir -p ${shellEscape(webroot)} && echo ${shellEscape(encoded)} | base64 -d > ${shellEscape(available)} && ln -sf ${shellEscape(available)} ${shellEscape(enabled)} && nginx -t`
    );
    await execSSH(conn, "systemctl reload nginx");
    return { filename, webroot };
}

async function createSSLNginx(conn, config, hostname, port, webroot) {
    const filename = hostname.replace(/[^a-zA-Z0-9.-]/g, "");
    const nginxConfig = `server {
    listen 80;
    listen [::]:80;
    server_name ${hostname};
    client_max_body_size 1024m;
    location ^~ /.well-known/acme-challenge/ {
        root ${webroot};
        default_type text/plain;
        try_files $uri =404;
    }
    location / {
        return 301 https://$host$request_uri;
    }
}
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name ${hostname};
    client_max_body_size 1024m;
    ssl_certificate /etc/letsencrypt/live/${hostname}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${hostname}/privkey.pem;
    location / {
        proxy_pass http://127.0.0.1:${Number(port)};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}`;
    const encoded = Buffer.from(nginxConfig).toString("base64");
    const available = `${config.nginx.configPath}/${filename}`;
    const enabled = `${config.nginx.enabledPath}/${filename}`;

    await execSSH(
        conn,
        `echo ${shellEscape(encoded)} | base64 -d > ${shellEscape(available)} && ln -sf ${shellEscape(available)} ${shellEscape(enabled)} && nginx -t`
    );
    await execSSH(conn, "systemctl reload nginx");
}

async function removeNginx(conn, config, hostname) {
    const filename = hostname.replace(/[^a-zA-Z0-9.-]/g, "");
    const available = `${config.nginx.configPath}/${filename}`;
    const enabled = `${config.nginx.enabledPath}/${filename}`;
    await execSSH(conn, `rm -f ${shellEscape(enabled)} ${shellEscape(available)} && nginx -t && systemctl reload nginx`);
}

async function installSSL(conn, config, hostname, webroot) {
    if (!config.ssl.enabled) return;
    await execSSH(conn, `command -v certbot >/dev/null 2>&1`);
    const command = `certbot certonly --webroot -w ${shellEscape(webroot)} -d ${shellEscape(hostname)} --non-interactive --agree-tos --email ${shellEscape(config.ssl.email)} --keep-until-expiring --preferred-challenges http`;
    await execSSH(conn, command);
}

async function deleteSSL(conn, hostname) {
    try {
        await execSSH(conn, `certbot delete --cert-name ${shellEscape(hostname)} --non-interactive`);
    } catch {}
}

async function createSubdomain(name, port) {
    const config = getConfig();
    const hostname = `${name}.${config.domain}`;
    const db = loadDatabase();
    if (db.subdomains.find((item) => item.hostname === hostname)) {
        throw new Error("Subdomain tersebut sudah terdaftar di database.");
    }

    const conn = await connectSSH(config);
    let dnsResult = null;
    let nginxCreated = false;

    try {
        const occupied = await checkPort(conn, port);
        if (!occupied) throw new Error(`Port ${port} tidak sedang listen di VPS.`);

        dnsResult = await createOrUpdateDNS(config, hostname);
        await waitForDNS(hostname, config.ipvps);

        const nginx = await createAcmeNginx(conn, config, hostname, port);
        nginxCreated = true;

        if (config.ssl.enabled) {
            await installSSL(conn, config, hostname, nginx.webroot);
            await createSSLNginx(conn, config, hostname, port, nginx.webroot);
        }

        const item = {
            id: generateId(),
            name,
            hostname,
            url: config.ssl.enabled ? `https://${hostname}` : `http://${hostname}`,
            port,
            ip: config.ipvps,
            createdAt: getCreateDate(),
            status: "ACTIVE"
        };
        db.subdomains.push(item);
        saveDatabase(db);
        return item;
    } catch (error) {
        if (nginxCreated) {
            try {
                await removeNginx(conn, config, hostname);
            } catch {}
        }
        if (dnsResult?.created) {
            try {
                await deleteDNS(config, hostname);
            } catch {}
        }
        throw error;
    } finally {
        try {
            conn.end();
        } catch {}
    }
}

async function deleteSubdomain(name) {
    const config = getConfig();
    const db = loadDatabase();
    const index = db.subdomains.findIndex((item) => item.name === name || item.hostname === name);
    if (index === -1) throw new Error("Subdomain tidak ditemukan.");

    const item = db.subdomains[index];
    const conn = await connectSSH(config);
    try {
        await deleteSSL(conn, item.hostname);
        await removeNginx(conn, config, item.hostname);
        await deleteDNS(config, item.hostname);
        db.subdomains.splice(index, 1);
        saveDatabase(db);
        return item;
    } finally {
        try {
            conn.end();
        } catch {}
    }
}

async function getInfo(name) {
    const config = getConfig();
    const db = loadDatabase();
    const item = db.subdomains.find((data) => data.name === name || data.hostname === name);
    if (!item) throw new Error("Subdomain tidak ditemukan.");

    const conn = await connectSSH(config);
    try {
        const listening = await checkPort(conn, item.port);
        return { ...item, portStatus: listening ? "LISTENING" : "OFFLINE" };
    } finally {
        try {
            conn.end();
        } catch {}
    }
}

module.exports = {
    name: "Subdomain & Reverse Proxy Manager",
    command: ["reverseproxy", "subdo", "subdomain", "proxy"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        ensureDatabase();

        const rawText = String(text || "").trim();
        const parts = rawText.split(/[\s|]+/).filter(Boolean);
        const action = (parts[0] || "").toLowerCase();

        try {
            // 1. HELP / MENU UTAMA
            if (!action || action === "help" || action === "menu") {
                const config = getConfig();
                return m.reply(
                    `🌐 *SUBDOMAIN & REVERSE PROXY MANAGER*\n\n` +
                    `*Format Penggunaan:*\n` +
                    `• *${prefix + command} <nama> <port>* — Buat subdomain + SSL\n` +
                    `• *${prefix + command} list* — Lihat daftar subdomain\n` +
                    `• *${prefix + command} info <nama>* — Cek status port & detail\n` +
                    `• *${prefix + command} delete <nama>* — Hapus DNS, Nginx & SSL\n\n` +
                    `*Contoh:*\n` +
                    `• *${prefix + command} api 3000*\n` +
                    `• Hasil: \`https://api.${config.domain}\``
                );
            }

            // 2. LIST SUBDOMAIN
            if (action === "list") {
                const db = loadDatabase();
                if (db.subdomains.length === 0) {
                    return m.reply("📭 Belum ada subdomain yang terdaftar di database.");
                }

                const listText = db.subdomains
                    .map(
                        (item, idx) =>
                            `*${idx + 1}. ${item.hostname}*\n` +
                            `   • *URL*    : ${item.url}\n` +
                            `   • *Port*   : \`${item.port}\`\n` +
                            `   • *Status* : ${item.status}\n` +
                            `   • *Dibuat* : ${item.createdAt}`
                    )
                    .join("\n\n");

                return m.reply(
                    `🌐 *DAFTAR SUBDOMAIN AKTIF (${db.subdomains.length})*\n\n${listText}`
                );
            }

            // 3. INFO SUBDOMAIN
            if (action === "info") {
                const name = String(parts[1] || "").toLowerCase();
                if (!name) {
                    return m.reply(`❌ Format salah. Contoh: *${prefix + command} info api*`);
                }

                await m.react("⏳");
                const item = await getInfo(name);
                await m.react("✅");

                return m.reply(
                    `🌐 *SUBDOMAIN INFO*\n\n` +
                    `• *Domain*      : \`${item.hostname}\`\n` +
                    `• *URL*         : ${item.url}\n` +
                    `• *VPS IP*      : \`${item.ip}\`\n` +
                    `• *Port*        : \`${item.port}\`\n` +
                    `• *Port Status* : *${item.portStatus}*\n` +
                    `• *Status*      : ${item.status}\n` +
                    `• *Dibuat*      : ${item.createdAt}`
                );
            }

            // 4. DELETE SUBDOMAIN
            if (action === "delete" || action === "del" || action === "hapus") {
                const name = String(parts[1] || "").toLowerCase();
                if (!name) {
                    return m.reply(`❌ Format salah. Contoh: *${prefix + command} delete api*`);
                }

                await m.react("⏳");
                await m.reply(`⏳ Menghapus subdomain \`${name}\` (Cloudflare DNS, Nginx, & SSL)...`);

                const item = await deleteSubdomain(name);
                await m.react("✅");

                return m.reply(
                    `🗑️ *SUBDOMAIN BERHASIL DIHAPUS*\n\n` +
                    `• *Domain*        : \`${item.hostname}\`\n` +
                    `• *Port*          : \`${item.port}\`\n` +
                    `• *DNS/Nginx/SSL* : Bersih`
                );
            }

            // 5. CREATE SUBDOMAIN (<nama> <port>)
            if (!validSubdomain(action)) {
                return m.reply("❌ Nama subdomain tidak valid (hanya huruf kecil, angka, dan tanda `-`).");
            }

            const port = Number(parts[1]);
            if (!validPort(port)) {
                return m.reply("❌ Port tidak valid (Rentang yang diperbolehkan: `1` – `65535`).");
            }

            const config = getConfig();
            const hostname = `${action}.${config.domain}`;
            const db = loadDatabase();
            if (db.subdomains.find((item) => item.hostname === hostname)) {
                return m.reply(`❌ Subdomain \`${hostname}\` sudah terdaftar di database.`);
            }

            await m.react("⏳");
            await m.reply(
                `⏳ *Membuat Reverse Proxy & SSL...*\n` +
                `• *Domain* : \`${hostname}\`\n` +
                `• *Target* : \`127.0.0.1:${port}\`\n\n` +
                `_Memproses Cloudflare DNS, propagasi A record, Nginx, & SSL Certbot..._`
            );

            const result = await createSubdomain(action, port);
            await m.react("✅");

            const hasilTeks =
                `✅ *SUBDOMAIN & REVERSE PROXY AKTIF*\n\n` +
                `• *Domain* : \`${result.hostname}\`\n` +
                `• *URL*    : ${result.url}\n` +
                `• *Port*   : \`${result.port}\`\n` +
                `• *VPS IP* : \`${result.ip}\`\n` +
                `• *Status* : ACTIVE (DNS + Nginx + SSL)`;

            const buttons = [
                {
                    name: "cta_copy",
                    buttonParamsJson: JSON.stringify({
                        display_text: "Copy URL",
                        id: "copy_subdo_url",
                        copy_code: result.url
                    })
                },
                {
                    name: "cta_url",
                    buttonParamsJson: JSON.stringify({
                        display_text: "Buka URL",
                        url: result.url,
                        merchant_url: result.url
                    })
                }
            ];

            try {
                await sock.sendMessage(
                    m.chat,
                    {
                        viewOnceMessage: {
                            message: {
                                messageContextInfo: {
                                    deviceListMetadata: {},
                                    deviceListMetadataVersion: 2
                                },
                                interactiveMessage: {
                                    body: { text: hasilTeks },
                                    footer: { text: `${global.botName || "ReyCodeBot"} • Reverse Proxy` },
                                    header: {
                                        title: "Subdomain Created",
                                        hasMediaAttachment: false
                                    },
                                    nativeFlowMessage: {
                                        buttons
                                    }
                                }
                            }
                        }
                    },
                    { quoted: m.raw }
                );
            } catch {
                await sock.sendMessage(m.chat, { text: hasilTeks }, { quoted: m.raw });
            }
        } catch (error) {
            console.error("[REVERSEPROXY ERROR]", error);
            await m.react("❌");
            return m.reply(`❌ *SUBDOMAIN ERROR*\n\n${error.message}`);
        }
    }
};



