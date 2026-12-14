const os = require("os");
const fs = require("fs");
const { execSync } = require("child_process");
const { performance } = require("perf_hooks");

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatDuration(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const days = Math.floor(sec / 86400);
    const hours = Math.floor((sec % 86400) / 3600);
    const minutes = Math.floor((sec % 3600) / 60);
    const seconds = sec % 60;

    const parts = [];
    if (days > 0) parts.push(`${days}h`);
    if (hours > 0) parts.push(`${hours}j`);
    if (minutes > 0) parts.push(`${minutes}m`);
    parts.push(`${seconds}d`);
    return parts.join(" ");
}

function formatBytes(bytes) {
    const val = Number(bytes) || 0;
    if (val <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const idx = Math.min(Math.floor(Math.log(val) / Math.log(1024)), units.length - 1);
    return `${(val / Math.pow(1024, idx)).toFixed(2)} ${units[idx]}`;
}

function createBar(percent, length = 10) {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    const filled = Math.round((clamped / 100) * length);
    return `[${"█".repeat(filled)}${"░".repeat(length - filled)}] ${clamped.toFixed(1)}%`;
}

function getCpuSnapshot() {
    const cpus = os.cpus() || [];
    let user = 0;
    let nice = 0;
    let sys = 0;
    let idle = 0;
    let irq = 0;

    for (const cpu of cpus) {
        user += cpu.times.user;
        nice += cpu.times.nice;
        sys += cpu.times.sys;
        idle += cpu.times.idle;
        irq += cpu.times.irq;
    }

    const total = user + nice + sys + idle + irq;
    return { user: user + nice, sys, idle, total };
}

async function measureCpuUsage(sampleMs = 250) {
    const start = getCpuSnapshot();
    await sleep(sampleMs);
    const end = getCpuSnapshot();

    const totalDiff = Math.max(1, end.total - start.total);
    const idleDiff = Math.max(0, end.idle - start.idle);
    const userDiff = Math.max(0, end.user - start.user);
    const sysDiff = Math.max(0, end.sys - start.sys);

    const activePercent = ((totalDiff - idleDiff) / totalDiff) * 100;
    const userPercent = (userDiff / totalDiff) * 100;
    const sysPercent = (sysDiff / totalDiff) * 100;

    return {
        totalPercent: activePercent,
        userPercent,
        sysPercent,
        idlePercent: Math.max(0, 100 - activePercent)
    };
}

function getNetworkSnapshot() {
    try {
        if (!fs.existsSync("/proc/net/dev")) return null;
        const lines = fs.readFileSync("/proc/net/dev", "utf8").split("\n").slice(2);
        let rxBytes = 0;
        let txBytes = 0;

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith("lo:")) continue;
            const [iface, data] = trimmed.split(":");
            if (!iface || !data) continue;
            const cols = data.trim().split(/\s+/);
            if (cols.length >= 9) {
                rxBytes += Number(cols[0]) || 0;
                txBytes += Number(cols[8]) || 0;
            }
        }
        return { rxBytes, txBytes };
    } catch {
        return null;
    }
}

function getVpsAndContainerMemory() {
    let hostTotal = os.totalmem();
    let hostFree = os.freemem();
    let hostCached = 0;
    let swapTotal = 0;
    let swapFree = 0;

    try {
        if (fs.existsSync("/proc/meminfo")) {
            const raw = fs.readFileSync("/proc/meminfo", "utf8");
            const getKb = (key) => {
                const m = raw.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, "m"));
                return m ? Number(m[1]) * 1024 : 0;
            };
            const mTotal = getKb("MemTotal");
            const mAvail = getKb("MemAvailable");
            const buffers = getKb("Buffers");
            const cached = getKb("Cached");
            swapTotal = getKb("SwapTotal");
            swapFree = getKb("SwapFree");

            if (mTotal > 0) hostTotal = mTotal;
            if (mAvail > 0) hostFree = mAvail;
            hostCached = buffers + cached;
        }
    } catch {}

    const hostUsed = Math.max(0, hostTotal - hostFree);
    const swapUsed = Math.max(0, swapTotal - swapFree);

    // Cek limit RAM Container (jika bot jalan di Pterodactyl / Docker)
    let container = null;
    try {
        if (fs.existsSync("/sys/fs/cgroup/memory.max") && fs.existsSync("/sys/fs/cgroup/memory.current")) {
            const maxRaw = fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim();
            const curRaw = fs.readFileSync("/sys/fs/cgroup/memory.current", "utf8").trim();
            if (maxRaw !== "max" && Number(maxRaw) > 0 && Number(maxRaw) < hostTotal) {
                const total = Number(maxRaw);
                const used = Number(curRaw);
                container = {
                    total,
                    used,
                    free: Math.max(0, total - used),
                    percent: (used / total) * 100
                };
            }
        } else if (
            fs.existsSync("/sys/fs/cgroup/memory/memory.limit_in_bytes") &&
            fs.existsSync("/sys/fs/cgroup/memory/memory.usage_in_bytes")
        ) {
            const total = Number(fs.readFileSync("/sys/fs/cgroup/memory/memory.limit_in_bytes", "utf8").trim());
            const used = Number(fs.readFileSync("/sys/fs/cgroup/memory/memory.usage_in_bytes", "utf8").trim());
            if (total > 0 && total < hostTotal) {
                container = {
                    total,
                    used,
                    free: Math.max(0, total - used),
                    percent: (used / total) * 100
                };
            }
        }
    } catch {}

    return {
        host: {
            total: hostTotal,
            used: hostUsed,
            free: hostFree,
            cached: hostCached,
            percent: hostTotal > 0 ? (hostUsed / hostTotal) * 100 : 0
        },
        swap: {
            total: swapTotal,
            used: swapUsed,
            free: swapFree,
            percent: swapTotal > 0 ? (swapUsed / swapTotal) * 100 : 0
        },
        container
    };
}

function getDiskStats() {
    try {
        const spaceOut = execSync("df -B1 / | tail -n 1", { encoding: "utf8" }).trim().split(/\s+/);
        const inodeOut = execSync("df -i / | tail -n 1", { encoding: "utf8" }).trim().split(/\s+/);

        if (spaceOut.length >= 5) {
            const total = Number(spaceOut[1]) || 0;
            const used = Number(spaceOut[2]) || 0;
            const avail = Number(spaceOut[3]) || 0;
            const percent = total > 0 ? (used / total) * 100 : 0;
            const inodePercent = inodeOut.length >= 5 ? inodeOut[4] : "-";
            return { total, used, avail, percent, inodePercent };
        }
    } catch {}
    return null;
}

function getSystemActivity() {
    let totalProcs = "-";
    let tcpEstablished = "-";
    let cpuTemp = null;

    try {
        totalProcs = execSync("ps -e --no-headers | wc -l", { encoding: "utf8" }).trim();
    } catch {}

    try {
        if (fs.existsSync("/proc/net/tcp")) {
            const tcpLines = fs.readFileSync("/proc/net/tcp", "utf8").split("\n").slice(1);
            // State 01 = ESTABLISHED
            const est = tcpLines.filter((l) => l.trim().split(/\s+/)[3] === "01").length;
            tcpEstablished = String(est);
        }
    } catch {}

    try {
        const thermalPath = "/sys/class/thermal/thermal_zone0/temp";
        if (fs.existsSync(thermalPath)) {
            const rawTemp = Number(fs.readFileSync(thermalPath, "utf8").trim());
            if (rawTemp > 0) {
                cpuTemp = `${(rawTemp > 1000 ? rawTemp / 1000 : rawTemp).toFixed(1)}°C`;
            }
        }
    } catch {}

    return { totalProcs, tcpEstablished, cpuTemp };
}

function getOsPrettyName() {
    try {
        if (fs.existsSync("/etc/os-release")) {
            const content = fs.readFileSync("/etc/os-release", "utf8");
            const match = content.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
            if (match && match[1]) return match[1].trim();
        }
    } catch {}
    return `${os.type()} ${os.release()}`;
}

function getNetworkIp() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name] || []) {
            if (iface.family === "IPv4" && !iface.internal) {
                return iface.address;
            }
        }
    }
    return "127.0.0.1";
}

module.exports = {
    name: "Server Monitor & Ping",
    command: ["ping", "speed", "status", "infovps", "spek", "monitor"],
    category: "Info",

    async run(sock, m) {
        const startTime = performance.now();
        await m.react("📡");

        const netBefore = getNetworkSnapshot();
        const cpuUsage = await measureCpuUsage(250);
        const netAfter = getNetworkSnapshot();

        let netSection = "";
        if (netBefore && netAfter) {
            const rxSpeed = Math.max(0, (netAfter.rxBytes - netBefore.rxBytes) * 4);
            const txSpeed = Math.max(0, (netAfter.txBytes - netBefore.txBytes) * 4);
            netSection =
                `\n*🌐 Network Traffic & I/O*\n` +
                `• *Download (RX)* : \`${formatBytes(netAfter.rxBytes)}\` (\`${formatBytes(rxSpeed)}/s\`)\n` +
                `• *Upload (TX)*   : \`${formatBytes(netAfter.txBytes)}\` (\`${formatBytes(txSpeed)}/s\`)\n`;
        }

        const cpus = os.cpus() || [];
        const cpuModel = cpus[0]?.model ? cpus[0].model.replace(/\s+/g, " ").trim() : "Unknown CPU";
        const cpuSpeed = cpus[0]?.speed ? `${cpus[0].speed} MHz` : "-";
        const cpuCores = cpus.length || 1;
        const loadAvg = os.loadavg().map((n) => n.toFixed(2)).join(" | ");

        const mem = getVpsAndContainerMemory();
        const botMem = process.memoryUsage();
        const disk = getDiskStats();
        const activity = getSystemActivity();

        const botUptime = formatDuration(process.uptime());
        const vpsUptime = formatDuration(os.uptime());
        const latencyMs = Math.max(1, performance.now() - startTime - 250).toFixed(2);

        const text =
            `📊 *SERVER REAL-TIME MONITOR*\n\n` +
            `*⚡ Latency & Uptime*\n` +
            `• *Ping Bot*    : \`${latencyMs} ms\`\n` +
            `• *Runtime Bot* : \`${botUptime}\`\n` +
            `• *Runtime VPS* : \`${vpsUptime}\`\n\n` +
            `*🖥️ Spesifikasi Host VPS*\n` +
            `• *OS / Kernel* : \`${getOsPrettyName()}\` (\`${os.release()}\`)\n` +
            `• *Hostname*    : \`${os.hostname()}\` (\`${os.arch()}\`)\n` +
            `• *Local IP*    : \`${getNetworkIp()}\` | *Node*: \`${process.version}\`\n\n` +
            `*⚙️ CPU Monitor (${cpuCores} vCPU @ ${cpuSpeed})*\n` +
            `• *Model*       : \`${cpuModel}\`\n` +
            `• *CPU Load*    : \`${createBar(cpuUsage.totalPercent)}\`\n` +
            `• *Breakdown*   : User \`${cpuUsage.userPercent.toFixed(1)}%\` | Sys \`${cpuUsage.sysPercent.toFixed(1)}%\` | Idle \`${cpuUsage.idlePercent.toFixed(1)}%\`\n` +
            `• *Load Avg*    : \`${loadAvg}\` (1m | 5m | 15m)\n` +
            (activity.cpuTemp ? `• *Suhu CPU*    : \`${activity.cpuTemp}\`\n` : "") +
            `\n*🧠 RAM VPS & Swap*\n` +
            `• *RAM VPS*     : \`${createBar(mem.host.percent)}\`\n` +
            `• *Terpakai*    : \`${formatBytes(mem.host.used)} / ${formatBytes(mem.host.total)}\` (Free: \`${formatBytes(mem.host.free)}\`)\n` +
            `• *Cache/Buf*   : \`${formatBytes(mem.host.cached)}\`\n` +
            (mem.swap.total > 0
                ? `• *Swap VPS*    : \`${createBar(mem.swap.percent)}\` (\`${formatBytes(mem.swap.used)} / ${formatBytes(mem.swap.total)}\`)\n`
                : `• *Swap VPS*    : \`Tidak aktif (0 B)\`\n`) +
            (mem.container
                ? `\n*📦 Container & Process Bot*\n` +
                  `• *RAM Panel*   : \`${createBar(mem.container.percent)}\`\n` +
                  `• *Limit Panel* : \`${formatBytes(mem.container.used)} / ${formatBytes(mem.container.total)}\`\n` +
                  `• *Bot RSS/Heap*: \`${formatBytes(botMem.rss)}\` / \`${formatBytes(botMem.heapUsed)}\`\n`
                : `\n*🤖 Process Bot*\n` +
                  `• *Bot RSS/Heap*: \`${formatBytes(botMem.rss)}\` / \`${formatBytes(botMem.heapUsed)}\`\n`) +
            (disk
                ? `\n*💾 Storage VPS (Disk /)*\n` +
                  `• *Disk Usage*  : \`${createBar(disk.percent)}\`\n` +
                  `• *Kapasitas*   : \`${formatBytes(disk.used)} / ${formatBytes(disk.total)}\` (Sisa: \`${formatBytes(disk.avail)}\`)\n` +
                  `• *Inodes Used* : \`${disk.inodePercent}\`\n`
                : "") +
            netSection +
            `\n*📈 Aktivitas Sistem*\n` +
            `• *Total Proses*: \`${activity.totalProcs} proses\`\n` +
            `• *Koneksi TCP* : \`${activity.tcpEstablished} ESTABLISHED\``;

        await sock.sendMessage(m.chat, { text }, { quoted: m.raw });
    }
};


