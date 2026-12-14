const fs = require("fs");
const path = require("path");
const { Client } = require("ssh2");

const EGG_PANEL_DIR = path.join(__dirname, "eggpanel");

const DEFAULT_CONFIG = {
    panelInstallerCmd: "bash <(curl -s https://pterodactyl-installer.se)",
    createNodeCmd: "bash <(curl -s https://raw.githubusercontent.com/SkyzoOffc/Pterodactyl-Theme-Autoinstaller/main/createnode.sh)",
    defaultPasswordPanel: "admin@1234",
    defaultEmail: "admin@reycode.web.id",
    defaultLocation: "Singapore",
    defaultNodeDesc: "Node By ReyCodeBot",
    defaultNodeName: "Node By ReyCodeBot",
    defaultNestName: "ReyCodeBot Stack",
    allocationIp: "0.0.0.0",
    allocationAlias: "ReyCodeDGTL",
    allocationPorts: "2000-2200",
    sshPort: 22,
    sshReadyTimeout: 20000
};

function sanitizeHostOrDomain(value) {
    return String(value || "")
        .replace(/^https?:\/\//i, "")
        .replace(/\/.*$/, "")
        .replace(/\s+/g, "")
        .trim();
}

function loadLocalEggFiles() {
    if (!fs.existsSync(EGG_PANEL_DIR)) {
        fs.mkdirSync(EGG_PANEL_DIR, { recursive: true });
        return [];
    }

    const files = fs.readdirSync(EGG_PANEL_DIR).filter((f) => f.toLowerCase().endsWith(".json"));
    const eggs = [];

    for (const file of files) {
        try {
            const fullPath = path.join(EGG_PANEL_DIR, file);
            const raw = fs.readFileSync(fullPath, "utf8");
            const parsed = JSON.parse(raw);
            eggs.push({
                filename: file,
                name: parsed?.name || path.parse(file).name,
                rawJson: raw
            });
        } catch (err) {
            console.warn(`[INSTALLPANEL] Gagal membaca file egg ${file}:`, err.message);
        }
    }

    return eggs;
}

function stripAnsi(str) {
    return String(str || "").replace(
        /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g,
        ""
    );
}

function runSshCommand(conn, command, rulesOrCallback, options = {}) {
    return new Promise((resolve, reject) => {
        let stdoutBuf = "";
        let recentBuf = "";
        let lastMatchedKey = "";
        let lastMatchedAt = 0;

        const execOpts = options.pty ? { pty: true } : {};

        conn.exec(command, execOpts, (err, stream) => {
            if (err) return reject(err);

            const processChunk = (rawChunk) => {
                const text = stripAnsi(rawChunk.toString());
                stdoutBuf += text;
                recentBuf = (recentBuf + text).slice(-2000);

                if (/ERROR:/i.test(text)) {
                    lastMatchedKey = "";
                }

                if (typeof rulesOrCallback === "function") {
                    rulesOrCallback(text, stream, recentBuf);
                    return;
                }

                if (Array.isArray(rulesOrCallback)) {
                    const tail = recentBuf.slice(-400);

                    for (const rule of rulesOrCallback) {
                        const matched =
                            rule.match instanceof RegExp
                                ? rule.match.test(tail)
                                : tail.includes(rule.match);

                        if (!matched) continue;

                        const now = Date.now();
                        if (lastMatchedKey === rule.id && now - lastMatchedAt < 400) {
                            break;
                        }

                        lastMatchedKey = rule.id;
                        lastMatchedAt = now;
                        recentBuf = "";

                        try {
                            stream.write(rule.answer);
                        } catch {}
                        break;
                    }
                }
            };

            stream
                .on("close", (code, signal) => {
                    resolve({ code, signal, stdout: stdoutBuf });
                })
                .on("data", (chunk) => {
                    const out = chunk.toString();
                    if (options.logTag) {
                        const cleanLine = stripAnsi(out).trim();
                        if (cleanLine) console.log(`[${options.logTag}]`, cleanLine);
                    }
                    processChunk(out);
                });

            stream.stderr.on("data", (chunk) => {
                const errOut = chunk.toString();
                const cleanErr = stripAnsi(errOut).trim();
                if (cleanErr) console.log(`[${options.logTag || "INSTALLPANEL"} STDERR]`, cleanErr);
                processChunk(errOut);
            });
        });
    });
}

function connectSsh({ host, port = DEFAULT_CONFIG.sshPort, username = "root", password }) {
    return new Promise((resolve, reject) => {
        const conn = new Client();
        conn.on("ready", () => resolve(conn))
            .on("error", (err) => reject(err))
            .connect({
                host: sanitizeHostOrDomain(host),
                port: Number(port) || 22,
                username: String(username).trim(),
                password: String(password),
                readyTimeout: DEFAULT_CONFIG.sshReadyTimeout
            });
    });
}

async function detectVpsLocation(conn, fallback = DEFAULT_CONFIG.defaultLocation) {
    try {
        const { stdout } = await runSshCommand(
            conn,
            `curl -fsSL --max-time 5 "http://ip-api.com/line?fields=country" || echo ""`
        );
        const country = String(stdout || "").trim().split(/\r?\n/)[0]?.trim();
        if (country && /^[A-Za-z\s-]{2,40}$/.test(country)) {
            return country;
        }
    } catch {}
    return fallback;
}

function buildProvisionPhpScript({
    host,
    domainPanel,
    allocationIp = DEFAULT_CONFIG.allocationIp,
    allocationAlias = DEFAULT_CONFIG.allocationAlias,
    allocationPorts,
    nestName,
    localEggs,
    email,
    passwordPanel
}) {
    const eggsPayloadB64 = Buffer.from(JSON.stringify(localEggs), "utf8").toString("base64");
    const cleanDomain = sanitizeHostOrDomain(domainPanel);
    const cleanAllocIp = String(allocationIp || DEFAULT_CONFIG.allocationIp).trim() || "0.0.0.0";
    const cleanAllocAlias = String(allocationAlias || DEFAULT_CONFIG.allocationAlias).trim() || "ReyCodeDGTL";

    const phpCode = `<?php
chdir('/var/www/pterodactyl');
require '/var/www/pterodactyl/vendor/autoload.php';
$app = require_once '/var/www/pterodactyl/bootstrap/app.php';
$kernel = $app->make(Illuminate\\Contracts\\Console\\Kernel::class);
$kernel->bootstrap();

use Illuminate\\Support\\Str;
use Illuminate\\Support\\Facades\\Crypt;
use Illuminate\\Support\\Facades\\Hash;
use Illuminate\\Http\\UploadedFile;
use Pterodactyl\\Models\\User;
use Pterodactyl\\Models\\Node;
use Pterodactyl\\Models\\Nest;
use Pterodactyl\\Models\\ApiKey;
use Pterodactyl\\Services\\Users\\UserCreationService;
use Pterodactyl\\Services\\Allocations\\AssignmentService;
use Pterodactyl\\Services\\Eggs\\Sharing\\EggImporterService;

$targetEmail = ${JSON.stringify(String(email || DEFAULT_CONFIG.defaultEmail).trim())};
$targetPass = ${JSON.stringify(String(passwordPanel || DEFAULT_CONFIG.defaultPasswordPanel))};

// 0. Pastikan akun Root Admin tersedia & password sinkron
$user = User::where('root_admin', 1)->first()
    ?? User::where('username', 'admin')->first()
    ?? User::where('email', $targetEmail)->first();

if (!$user) {
    try {
        $creator = $app->make(UserCreationService::class);
        $user = $creator->handle([
            'email' => $targetEmail,
            'username' => 'admin',
            'name_first' => 'Admin',
            'name_last' => 'ReyCode',
            'password' => $targetPass,
            'root_admin' => true,
        ]);
    } catch (\\Throwable $e) {
        $user = new User();
        $user->uuid = (string) Str::uuid();
        $user->email = $targetEmail;
        $user->username = 'admin';
        $user->name_first = 'Admin';
        $user->name_last = 'ReyCode';
        $user->password = Hash::make($targetPass);
        $user->root_admin = true;
        $user->language = 'en';
        $user->save();
    }
} else {
    $user->username = 'admin';
    $user->password = Hash::make($targetPass);
    $user->root_admin = true;
    $user->save();
}

// 1. Buat Allocation Otomatis di Node dengan IP 0.0.0.0 & Alias ReyCodeDGTL, lalu tulis config.yml Wings
$node = Node::orderBy('id', 'desc')->first();
$allocCount = 0;
$wingsConfigured = false;

if ($node) {
    try {
        $assign = $app->make(AssignmentService::class);
        $assign->handle($node, [
            'allocation_ip' => ${JSON.stringify(cleanAllocIp)},
            'allocation_ports' => [${JSON.stringify(String(allocationPorts).replace(/\s+/g, ""))}],
            'allocation_alias' => ${JSON.stringify(cleanAllocAlias)}
        ]);
        $allocCount = $node->allocations()->count();
    } catch (\\Throwable $e) {
        $allocCount = $node->allocations()->count();
    }

    try {
        if (!is_dir('/etc/pterodactyl')) {
            mkdir('/etc/pterodactyl', 0755, true);
        }
        $yamlConfig = $node->getYamlConfiguration();
        file_put_contents('/etc/pterodactyl/config.yml', $yamlConfig);
        $wingsConfigured = file_exists('/etc/pterodactyl/config.yml');
    } catch (\\Throwable $e) {
        $wingsConfigured = false;
    }
}

// 2. Buat / Ambil Nest
$nest = Nest::where('name', ${JSON.stringify(nestName)})->first();
if (!$nest) {
    try {
        $nest = new Nest();
        $nest->uuid = (string) Str::uuid();
        $nest->author = $targetEmail;
        $nest->name = ${JSON.stringify(nestName)};
        $nest->description = 'Auto provisioned Nest by ReyCodeBot';
        $nest->save();
    } catch (\\Throwable $e) {
        $nest = Nest::first();
    }
}

// 3. Import semua file JSON Egg dari lib/eggpanel/
$eggsList = json_decode(base64_decode(${JSON.stringify(eggsPayloadB64)}), true) ?: [];
$importer = $app->make(EggImporterService::class);
$importedEggs = [];

if ($nest) {
    foreach ($eggsList as $idx => $item) {
        $tmpFile = '/tmp/rey_egg_' . $idx . '_' . uniqid() . '.json';
        file_put_contents($tmpFile, $item['rawJson']);
        try {
            $uploaded = new UploadedFile($tmpFile, $item['filename'], 'application/json', null, true);
            $egg = $importer->handle($uploaded, $nest->id);
            $importedEggs[] = [
                'id' => $egg->id,
                'name' => $egg->name,
                'file' => $item['filename']
            ];
        } catch (\\Throwable $e) {
            $importedEggs[] = [
                'id' => null,
                'name' => $item['name'],
                'file' => $item['filename'],
                'error' => $e->getMessage()
            ];
        } finally {
            @unlink($tmpFile);
        }
    }
}

// 4. Generate Application API Key (ptla_)
$appIdentifier = ApiKey::generateTokenIdentifier(ApiKey::TYPE_APPLICATION);
$appRawSecret = Str::random(ApiKey::KEY_LENGTH);

$appKey = new ApiKey();
$appKey->user_id = $user->id;
$appKey->key_type = ApiKey::TYPE_APPLICATION;
$appKey->identifier = $appIdentifier;
$appKey->token = Crypt::encrypt($appRawSecret);
$appKey->memo = 'Auto Generated PTLA by ReyCodeBot';
$appKey->allowed_ips = [];
$appKey->r_servers = 3;
$appKey->r_nodes = 3;
$appKey->r_allocations = 3;
$appKey->r_users = 3;
$appKey->r_locations = 3;
$appKey->r_nests = 3;
$appKey->r_eggs = 3;
$appKey->r_database_hosts = 3;
$appKey->r_server_databases = 3;
$appKey->save();

$ptla = $appIdentifier . $appRawSecret;

// 5. Generate Client API Key / CAPIKEY (ptlc_)
$clientIdentifier = ApiKey::generateTokenIdentifier(ApiKey::TYPE_ACCOUNT);
$clientRawSecret = Str::random(ApiKey::KEY_LENGTH);

$clientKey = new ApiKey();
$clientKey->user_id = $user->id;
$clientKey->key_type = ApiKey::TYPE_ACCOUNT;
$clientKey->identifier = $clientIdentifier;
$clientKey->token = Crypt::encrypt($clientRawSecret);
$clientKey->memo = 'Auto Generated PTLC by ReyCodeBot';
$clientKey->allowed_ips = [];
$clientKey->save();

$ptlc = $clientIdentifier . $clientRawSecret;

echo "PROVISION_RESULT:" . json_encode([
    'apikey' => $ptla,
    'capikey' => $ptlc,
    'username' => $user->username,
    'email' => $user->email,
    'nodeId' => $node ? $node->id : 1,
    'nestId' => $nest ? $nest->id : 1,
    'eggs' => $importedEggs,
    'allocations' => $allocCount,
    'allocationIp' => ${JSON.stringify(cleanAllocIp)},
    'allocationAlias' => ${JSON.stringify(cleanAllocAlias)},
    'wingsConfigured' => $wingsConfigured
]);
`;
    const b64 = Buffer.from(phpCode, "utf8").toString("base64");

    // Sinkronkan user MySQL, .env Pterodactyl, dan tabel database sebelum PHP artisan/provision berjalan
    const syncDbAndEnvShell = `
cd /var/www/pterodactyl
if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
fi
if [ -f .env ]; then
  CURRENT_DB_USER=$(grep -E '^DB_USERNAME=' .env | cut -d '=' -f2- | tr -d '"' | tr -d "'")
  CURRENT_DB_PASS=$(grep -E '^DB_PASSWORD=' .env | cut -d '=' -f2- | tr -d '"' | tr -d "'")
  if [ -z "$CURRENT_DB_PASS" ] || [ "$CURRENT_DB_USER" = "pterodactyl" ]; then
    sed -i 's|^DB_HOST=.*|DB_HOST=127.0.0.1|' .env
    sed -i 's|^DB_PORT=.*|DB_PORT=3306|' .env
    sed -i 's|^DB_DATABASE=.*|DB_DATABASE=panel|' .env
    sed -i 's|^DB_USERNAME=.*|DB_USERNAME=admin|' .env
    sed -i 's|^DB_PASSWORD=.*|DB_PASSWORD=admin|' .env
  fi
  if [ -n "${cleanDomain}" ]; then
    sed -i 's|^APP_URL=.*|APP_URL=https://${cleanDomain}|' .env
  fi
  if grep -qE '^APP_KEY=$' .env; then
    php artisan key:generate --force || true
  fi
fi
mysql -u root << 'SQL' 2>/dev/null || true
CREATE DATABASE IF NOT EXISTS panel;
CREATE USER IF NOT EXISTS 'admin'@'127.0.0.1' IDENTIFIED BY 'admin';
CREATE USER IF NOT EXISTS 'admin'@'localhost' IDENTIFIED BY 'admin';
ALTER USER 'admin'@'127.0.0.1' IDENTIFIED BY 'admin';
ALTER USER 'admin'@'localhost' IDENTIFIED BY 'admin';
GRANT ALL PRIVILEGES ON *.* TO 'admin'@'127.0.0.1' WITH GRANT OPTION;
GRANT ALL PRIVILEGES ON *.* TO 'admin'@'localhost' WITH GRANT OPTION;
FLUSH PRIVILEGES;
SQL
php artisan config:clear >/dev/null 2>&1 || true
php artisan migrate --seed --force >/dev/null 2>&1 || true
chown -R www-data:www-data /var/www/pterodactyl/storage /var/www/pterodactyl/bootstrap/cache 2>/dev/null || true
`.trim();

    const ensureWingsServiceShell = `
if [ ! -f /etc/systemd/system/wings.service ]; then
  mkdir -p /etc/pterodactyl
  ARCH=$([ "$(uname -m)" = "x86_64" ] && echo "amd64" || echo "arm64")
  curl -fsSL -o /usr/local/bin/wings "https://github.com/pterodactyl/wings/releases/latest/download/wings_linux_\${ARCH}" && chmod u+x /usr/local/bin/wings
  cat << 'EOF' > /etc/systemd/system/wings.service
[Unit]
Description=Pterodactyl Wings Daemon
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
User=root
WorkingDirectory=/etc/pterodactyl
LimitNOFILE=4096
PIDFile=/var/run/wings/daemon.pid
ExecStart=/usr/local/bin/wings
Restart=on-failure
StartLimitInterval=180
StartLimitBurst=30
RestartSec=5s

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
fi
systemctl enable --now wings || true
systemctl restart wings || true
`.trim();

    return `${syncDbAndEnvShell} && echo "${b64}" | base64 -d > /tmp/rey_provision.php && php /tmp/rey_provision.php && rm -f /tmp/rey_provision.php && ${ensureWingsServiceShell}`;
}

async function provisionPanelResources(conn, options) {
    const localEggs = loadLocalEggFiles();
    const cmd = buildProvisionPhpScript({
        ...options,
        allocationIp: options.allocationIp || DEFAULT_CONFIG.allocationIp,
        allocationAlias: options.allocationAlias || DEFAULT_CONFIG.allocationAlias,
        localEggs
    });
    const { stdout } = await runSshCommand(conn, cmd, null, { logTag: "PROVISION" });
    const marker = "PROVISION_RESULT:";
    const idx = stdout.indexOf(marker);
    if (idx === -1) {
        throw new Error(`Gagal parsing hasil auto-provision: ${stdout.slice(-300)}`);
    }
    const jsonLine = stdout.slice(idx + marker.length).trim().split(/\r?\n/)[0];
    const parsed = JSON.parse(jsonLine);
    if (parsed.error) {
        throw new Error(parsed.error);
    }
    return parsed;
}

async function installPanelAndWings({
    host,
    password,
    domainPanel,
    domainNode,
    ramServer,
    passwordPanel = "",
    email = DEFAULT_CONFIG.defaultEmail,
    location = "",
    nodeName = DEFAULT_CONFIG.defaultNodeName,
    nestName = DEFAULT_CONFIG.defaultNestName,
    allocationIp = DEFAULT_CONFIG.allocationIp,
    allocationAlias = DEFAULT_CONFIG.allocationAlias,
    allocationPorts = DEFAULT_CONFIG.allocationPorts,
    onProgress
}) {
    const cleanHost = sanitizeHostOrDomain(host);
    const cleanDomainPanel = sanitizeHostOrDomain(domainPanel);
    const cleanDomainNode = sanitizeHostOrDomain(domainNode);
    const finalPasswordPanel = String(passwordPanel || "").trim() || DEFAULT_CONFIG.defaultPasswordPanel;

    const conn = await connectSsh({ host: cleanHost, password });

    try {
        const resolvedLocation = String(location || "").trim() || (await detectVpsLocation(conn));

        if (typeof onProgress === "function") {
            await onProgress(`1/4 Lokasi terdeteksi (${resolvedLocation}). Memulai instalasi Panel Pterodactyl...`);
        }

        // 1. Install Panel Pterodactyl (Opsi 0)
        const panelRules = [
            { id: "menu", match: /Input 0-\d+\s*:/i, answer: "0\n" },
            { id: "panel_ver", match: /Panel version:.*:/i, answer: "1\n" },
            { id: "db_name", match: /Database name\s*\(.*\)\s*:/i, answer: "\n" },
            { id: "db_user", match: /Database username\s*\(.*\)\s*:/i, answer: "admin\n" },
            { id: "db_pass", match: /Password\s*\(press enter to use randomly generated password\)\s*:/i, answer: "admin\n" },
            { id: "timezone", match: /Select timezone\s*\[.*\]\s*:/i, answer: "Asia/Jakarta\n" },
            { id: "le_email", match: /Provide the email address that will be used to configure Let's Encrypt and Pterodactyl.*:/i, answer: `${email}\n` },
            { id: "admin_email", match: /Email address for the initial admin account.*:/i, answer: `${email}\n` },
            { id: "admin_user", match: /Username for the initial admin account.*:/i, answer: "admin\n" },
            { id: "admin_first", match: /First name for the initial admin account.*:/i, answer: "admin\n" },
            { id: "admin_last", match: /Last name for the initial admin account.*:/i, answer: "admin\n" },
            { id: "admin_pass", match: /Password for the initial admin account.*:/i, answer: `${finalPasswordPanel}\n` },
            { id: "panel_fqdn", match: /Set the FQDN of this panel\s*\(.*\)\s*:/i, answer: `${cleanDomainPanel}\n` },
            { id: "ufw", match: /Do you want to automatically configure UFW \(firewall\).*\?/i, answer: "y\n" },
            { id: "db_host_cfg", match: /Do you want to automatically configure a user for database hosts\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "mysql_ext", match: /Do you want to configure MySQL to be accessed externally\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "https_le", match: /Do you want to automatically configure HTTPS using Let's Encrypt\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "ssl_choice", match: /Select the appropriate number \[1-2\] then \[enter\]/i, answer: "1\n" },
            { id: "https_agree", match: /I agree that this HTTPS request is performed.*\(y\/N\)/i, answer: "y\n" },
            { id: "proceed_anyway", match: /Proceed anyways .*\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "yes_no", match: /\(yes\/no\)/i, answer: "y\n" },
            { id: "continue_install", match: /Initial configuration completed\. Continue with installation\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "assume_ssl", match: /Still assume SSL\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "tos_read", match: /Please read the Terms of Service/i, answer: "y\n" },
            { id: "tos_agree", match: /\(A\)gree\/\(C\)ancel:/i, answer: "A\n" },
            { id: "generic_yn", match: /\(y\/N\)/, answer: "y\n" }
        ];

        await runSshCommand(conn, DEFAULT_CONFIG.panelInstallerCmd, panelRules, {
            pty: true,
            logTag: "PANEL"
        });

        if (typeof onProgress === "function") {
            await onProgress("2/4 Panel selesai! Melanjutkan instalasi Wings...");
        }

        // 2. Install Wings (Opsi 1)
        const wingsRules = [
            { id: "menu", match: /Input 0-\d+\s*:/i, answer: "1\n" },
            { id: "wings_ver", match: /Wings version:.*:/i, answer: "1\n" },
            { id: "ufw", match: /Do you want to automatically configure UFW \(firewall\).*\?/i, answer: "y\n" },
            { id: "db_host_cfg", match: /Do you want to automatically configure a user for database hosts\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "mysql_ext", match: /Do you want to configure MySQL to be accessed externally\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "panel_addr", match: /Enter the panel address\s*\(.*\).*:/i, answer: `${cleanDomainPanel}\n` },
            { id: "db_host_user", match: /Database host username\s*\(.*\).*:/i, answer: "admin\n" },
            { id: "db_host_pass", match: /Database host password.*:/i, answer: "admin\n" },
            { id: "node_fqdn", match: /Set the FQDN to use for Let's Encrypt\s*\(.*\).*:/i, answer: `${cleanDomainNode}\n` },
            { id: "https_le", match: /Do you want to automatically configure HTTPS using Let's Encrypt\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "ssl_choice", match: /Select the appropriate number \[1-2\] then \[enter\]/i, answer: "1\n" },
            { id: "https_agree", match: /I agree that this HTTPS request is performed.*\(y\/N\)/i, answer: "y\n" },
            { id: "le_email", match: /Enter email address for Let's Encrypt.*:/i, answer: `${email}\n` },
            { id: "proceed_anyway", match: /Proceed anyways .*\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "yes_no", match: /\(yes\/no\)/i, answer: "y\n" },
            { id: "continue_install", match: /Initial configuration completed\. Continue with installation\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "assume_ssl", match: /Still assume SSL\?.*\(y\/N\)/i, answer: "y\n" },
            { id: "tos_read", match: /Please read the Terms of Service/i, answer: "y\n" },
            { id: "tos_agree", match: /\(A\)gree\/\(C\)ancel:/i, answer: "A\n" },
            { id: "generic_yn", match: /\(y\/N\)/, answer: "y\n" }
        ];

        await runSshCommand(conn, DEFAULT_CONFIG.panelInstallerCmd, wingsRules, {
            pty: true,
            logTag: "WINGS"
        });

        if (typeof onProgress === "function") {
            await onProgress(`3/4 Wings terpasang! Membuat Location (${resolvedLocation}) & Node otomatis...`);
        }

        // 3. Create Node otomatis dengan lokasi server yang terdeteksi
        const nodeRules = [
            { id: "loc_name", match: "Masukkan nama lokasi:", answer: `${resolvedLocation}\n` },
            { id: "loc_desc", match: "Masukkan deskripsi lokasi:", answer: `${DEFAULT_CONFIG.defaultNodeDesc}\n` },
            { id: "node_domain", match: "Masukkan domain:", answer: `${cleanDomainNode}\n` },
            { id: "node_name", match: "Masukkan nama node:", answer: `${nodeName}\n` },
            { id: "node_ram", match: "Masukkan RAM (dalam MB):", answer: `${ramServer}\n` },
            { id: "node_disk", match: "Masukkan jumlah maksimum disk space (dalam MB):", answer: `${ramServer}\n` },
            { id: "node_locid", match: "Masukkan Locid:", answer: "1\n" }
        ];

        await runSshCommand(conn, DEFAULT_CONFIG.createNodeCmd, nodeRules, {
            pty: true,
            logTag: "NODE"
        });

        if (typeof onProgress === "function") {
            await onProgress("4/4 Membuat Akun Admin, Allocation (0.0.0.0 / ReyCodeDGTL), mengimpor Egg & menyalakan Wings...");
        }

        // 4. Auto Admin + Allocation + Import Egg + Auto Start Wings + Ambil APIKEY & CAPIKEY
        const provision = await provisionPanelResources(conn, {
            host: cleanHost,
            domainPanel: cleanDomainPanel,
            allocationIp,
            allocationAlias,
            allocationPorts,
            nestName,
            email,
            passwordPanel: finalPasswordPanel
        });

        return {
            status: true,
            username: provision.username || "admin",
            email: provision.email || email,
            password: finalPasswordPanel,
            domainPanel: cleanDomainPanel,
            domainNode: cleanDomainNode,
            location: resolvedLocation,
            ramServer,
            allocationIp: provision.allocationIp || allocationIp,
            allocationAlias: provision.allocationAlias || allocationAlias,
            allocationPorts,
            allocationsCount: provision.allocations,
            nodeId: provision.nodeId,
            nestId: provision.nestId,
            eggs: provision.eggs || [],
            wingsConfigured: Boolean(provision.wingsConfigured),
            apikey: provision.apikey,
            capikey: provision.capikey
        };
    } finally {
        try {
            conn.end();
        } catch {}
    }
}

async function startWings({ host, password, token }) {
    const conn = await connectSsh({ host: sanitizeHostOrDomain(host), password });
    const cleanToken = String(token || "").trim();
    const command = `${cleanToken} && systemctl enable --now wings && systemctl restart wings`;

    try {
        await runSshCommand(
            conn,
            command,
            [
                { id: "overwrite", match: /overwrite|\(y\/n\)/i, answer: "y\n" }
            ],
            { pty: true, logTag: "STARTWINGS" }
        );

        return { status: true };
    } finally {
        try {
            conn.end();
        } catch {}
    }
}

module.exports = {
    installPanelAndWings,
    startWings,
    provisionPanelResources,
    detectVpsLocation,
    loadLocalEggFiles,
    sanitizeHostOrDomain,
    EGG_PANEL_DIR,
    DEFAULT_CONFIG
};

