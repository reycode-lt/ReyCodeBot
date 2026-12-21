const os = require("os");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");
const { performance } = require("perf_hooks");

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
    return `${(value / Math.pow(1024, index)).toFixed(2)} ${units[index]}`;
}

function clampPercent(value) {
    return Math.max(0, Math.min(100, Number(value) || 0));
}

function cpuSnapshot() {
    let idle = 0;
    let total = 0;
    for (const cpu of os.cpus() || []) {
        idle += cpu.times.idle;
        total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
    }
    return { idle, total };
}

async function measureCpu() {
    const start = cpuSnapshot();
    await new Promise((resolve) => setTimeout(resolve, 250));
    const end = cpuSnapshot();
    const totalDiff = Math.max(1, end.total - start.total);
    const idleDiff = Math.max(0, end.idle - start.idle);
    return clampPercent(((totalDiff - idleDiff) / totalDiff) * 100);
}

function memoryStats() {
    let total = os.totalmem();
    let available = os.freemem();
    try {
        const raw = fs.readFileSync("/proc/meminfo", "utf8");
        const getKb = (key) => {
            const match = raw.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, "m"));
            return match ? Number(match[1]) * 1024 : 0;
        };
        if (getKb("MemTotal") > 0) total = getKb("MemTotal");
        if (getKb("MemAvailable") > 0) available = getKb("MemAvailable");
    } catch {}
    const used = Math.max(0, total - available);
    return { total, used, percent: total > 0 ? clampPercent((used / total) * 100) : 0 };
}

function diskStats() {
    try {
        const parts = execSync("df -B1 / | tail -n 1", { encoding: "utf8" }).trim().split(/\s+/);
        const total = Number(parts[1]) || 0;
        const used = Number(parts[2]) || 0;
        if (total > 0) return { total, used, percent: clampPercent((used / total) * 100) };
    } catch {}
    return { total: 0, used: 0, percent: 0 };
}

function pluginStats() {
    const root = path.join(__dirname, "..");
    let totalPlugin = 0;
    let totalCommand = 0;
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && entry.name.endsWith(".js")) {
                totalPlugin++;
                try {
                    delete require.cache[require.resolve(full)];
                    const plugin = require(full);
                    const commands = Array.isArray(plugin?.command) ? plugin.command : typeof plugin?.command === "string" ? [plugin.command] : [];
                    totalCommand += commands.length;
                } catch {}
            }
        }
    };
    try { walk(root); } catch {}
    return { totalPlugin, totalCommand };
}

function osName() {
    try {
        const raw = fs.readFileSync("/etc/os-release", "utf8");
        const match = raw.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
        if (match?.[1]) return match[1].trim();
    } catch {}
    return `${os.type()} ${os.release()}`;
}

function buildHtml(data) {
    return `<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;padding:0;background:#fff3cf;min-height:100vh;font-family:Arial,sans-serif;color:#111}
body{min-height:100vh}
.wrap{width:calc(100% + 28px);max-width:none;min-height:calc(100vh + 28px);margin:-14px;padding:14px;box-sizing:border-box;background:#fff3cf}
.card{background:#fffdf4;border:3px solid #111;border-radius:18px;padding:16px;margin-bottom:14px;box-shadow:5px 5px 0 #111}
h1{font-size:30px;margin:0 0 10px}
h2{font-size:21px;margin:0 0 12px}
.badge{display:inline-block;padding:6px 11px;border:2px solid #111;border-radius:999px;background:#ffd23f;font-weight:700;margin-right:6px}
.pink{background:#ff9ecf}
.big{font-size:34px;font-weight:900;line-height:1.15}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.mini{background:#dff2ff;border:3px solid #111;border-radius:15px;padding:14px;text-align:center}
.mini small{font-weight:700;letter-spacing:.5px}
.bar{height:18px;border:3px solid #111;border-radius:999px;overflow:hidden;background:#fff;margin:7px 0 14px}
.fill{height:100%;width:0;animation:load 1.6s ease forwards}
@keyframes load{to{width:var(--w)}}
.pulse{animation:pulse 1s infinite alternate}
@keyframes pulse{from{transform:scale(1)}to{transform:scale(1.015)}}
.row{display:flex;justify-content:space-between;gap:14px;padding:8px 0;border-bottom:1px dashed #bbb}
.row span{color:#444}
.row b{text-align:right;word-break:break-word}
canvas{width:100%;height:72px;display:block;background:#111;border:3px solid #111;border-radius:14px;margin-top:10px}
.live{display:inline-block;background:#111;color:#7CFC9A;border-radius:999px;padding:4px 10px;font-weight:900;letter-spacing:1px}
</style>
<body>
<div class="wrap">
<div class="card pulse">
<h1>System Info</h1>
<span class="badge pink">${escapeHtml(data.mode)}</span><span class="badge">Ping: ${data.pingMs} ms</span>
<p>Halo, ${escapeHtml(data.name)}!</p>
</div>
<div class="card" style="background:#ffd23f">
<b>WAKTU AKTIF BOT</b>
<div class="big" id="uptime">${escapeHtml(data.uptimeText)}</div>
<span class="live">● LIVE</span>
<canvas id="graph" width="560" height="72"></canvas>
</div>
<div class="card">
<h2>Struktur Bot</h2>
<div class="grid">
<div class="mini"><small>TOTAL PLUGIN</small><div class="big">${data.totalPlugin}</div><b>File</b></div>
<div class="mini" style="background:#ffe3f0"><small>TOTAL COMMAND</small><div class="big">${data.totalCommand}</div><b>Cmd</b></div>
</div>
</div>
<div class="card">
<h2>Status Server</h2>
<b>CPU ${data.cpuPercent.toFixed(1)}%</b>
<div class="bar"><div class="fill" style="--w:${data.cpuPercent.toFixed(1)}%;background:#4dabff"></div></div>
<b>RAM Host ${data.ramPercent.toFixed(1)}%</b>
<div class="bar"><div class="fill" style="--w:${data.ramPercent.toFixed(1)}%;background:#ff9ecf"></div></div>
<small>${escapeHtml(data.ramText)}</small>
<p style="margin:14px 0 0"><b>Penyimpanan ${data.diskPercent.toFixed(1)}%</b></p>
<div class="bar"><div class="fill" style="--w:${data.diskPercent.toFixed(1)}%;background:#ffd23f"></div></div>
<small>${escapeHtml(data.diskText)}</small>
</div>
<div class="card">
<h2>Detail Device</h2>
<div class="row"><span>OS</span><b>${escapeHtml(data.osName)}</b></div>
<div class="row"><span>Kernel</span><b>${escapeHtml(data.kernel)}</b></div>
<div class="row"><span>Platform</span><b>${escapeHtml(data.platform)}</b></div>
<div class="row"><span>CPU</span><b>${escapeHtml(data.cpuModel)}</b></div>
<div class="row"><span>Node.js</span><b>${escapeHtml(data.nodeVersion)}</b></div>
<div class="row"><span>Baileys</span><b>ReyCodeBaileys</b></div>
<div class="row" style="border-bottom:0"><span>Prefix</span><b>${escapeHtml(data.prefix)}</b></div>
</div>
</div>
<script>
let seconds=${data.uptimeSeconds};
const uptimeEl=document.getElementById('uptime');
setInterval(()=>{seconds++;const d=Math.floor(seconds/86400);const h=Math.floor(seconds%86400/3600);const m=Math.floor(seconds%3600/60);const s=seconds%60;uptimeEl.textContent=d+'d '+h+'h '+m+'m '+s+'s'},1000);
const canvas=document.getElementById('graph');
const ctx=canvas.getContext('2d');
let points=Array.from({length:42},()=>18+Math.random()*34);
function drawGraph(){ctx.clearRect(0,0,canvas.width,canvas.height);ctx.strokeStyle='rgba(255,255,255,.16)';ctx.lineWidth=1;for(let y=18;y<canvas.height;y+=18){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(canvas.width,y);ctx.stroke()}ctx.strokeStyle='#7CFC9A';ctx.lineWidth=4;ctx.lineJoin='round';ctx.beginPath();points.forEach((point,index)=>{const x=index*(canvas.width/(points.length-1));const y=canvas.height-point;if(index===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)});ctx.stroke();const lastX=canvas.width;const lastY=canvas.height-points[points.length-1];ctx.fillStyle='#ffd23f';ctx.beginPath();ctx.arc(lastX-4,lastY,6,0,Math.PI*2);ctx.fill()}
drawGraph();
setInterval(()=>{points.shift();points.push(14+Math.random()*42);drawGraph()},450);
</script>
</body>`;
}

module.exports = {
    name: "Server Monitor & Ping",
    command: ["ping", "speed", "status", "infovps", "spek", "monitor"],
    category: "Info",

    async run(sock, m, { prefix } = {}) {
        const startTime = performance.now();
        try { await m.react("📡"); } catch {}
        const cpuPercent = await measureCpu();
        const pingMs = Math.max(1, Math.round(performance.now() - startTime - 250));
        const memory = memoryStats();
        const disk = diskStats();
        const plugins = pluginStats();
        const uptimeSeconds = Math.floor(process.uptime());
        const uptimeText = `${Math.floor(uptimeSeconds / 86400)}d ${Math.floor((uptimeSeconds % 86400) / 3600)}h ${Math.floor((uptimeSeconds % 3600) / 60)}m ${uptimeSeconds % 60}s`;
        const data = {
            name: m.pushName || "User",
            mode: sock.public ? "Public" : "Self",
            pingMs,
            uptimeSeconds,
            uptimeText,
            totalPlugin: plugins.totalPlugin,
            totalCommand: plugins.totalCommand,
            cpuPercent,
            ramPercent: memory.percent,
            ramText: `${formatBytes(memory.used)} / ${formatBytes(memory.total)}`,
            diskPercent: disk.percent,
            diskText: disk.total > 0 ? `${formatBytes(disk.used)} / ${formatBytes(disk.total)}` : "-",
            osName: osName(),
            kernel: os.release(),
            platform: `${os.platform()} ${os.arch()}`,
            cpuModel: (os.cpus()?.[0]?.model || "Unknown CPU").replace(/\s+/g, " ").trim(),
            nodeVersion: process.version,
            prefix: prefix === "multi" || prefix === "none" ? "." : prefix || m.prefix || "."
        };
        const html = buildHtml(data);
        const fallback = `System Info\nPing: ${pingMs} ms\nWaktu aktif bot: ${uptimeText}\nPlugin: ${plugins.totalPlugin} file\nCommand: ${plugins.totalCommand} cmd\nCPU: ${cpuPercent.toFixed(1)}%\nRAM Host: ${memory.percent.toFixed(1)}% (${data.ramText})\nPenyimpanan: ${disk.percent.toFixed(1)}% (${data.diskText})\nOS: ${data.osName}\nKernel: ${data.kernel}\nPlatform: ${data.platform}\nCPU: ${data.cpuModel}\nNode.js: ${data.nodeVersion}\nBaileys: ReyCodeBaileys\nPrefix: ${data.prefix}`;
        try {
            await sock.relayMessage(m.chat, {
                messageContextInfo: {
                    deviceListMetadata: {},
                    deviceListMetadataVersion: 2,
                    botMetadata: {
                        messageDisclaimerText: "",
                        botResponseId: crypto.randomUUID()
                    }
                },
                botForwardedMessage: {
                    message: {
                        richResponseMessage: {
                            messageType: 1,
                            submessages: [{ messageType: 2, messageText: "System Info" }],
                            unifiedResponse: {
                                data: Buffer.from(JSON.stringify({
                                    response_id: crypto.randomUUID(),
                                    sections: [{
                                        view_model: {
                                            primitive: {
                                                __typename: "GenAIaeacdsnwHtmlPrimitive",
                                                payload: html,
                                                trusted_sources: []
                                            },
                                            __typename: "GenAISingleLayoutViewModel"
                                        }
                                    }]
                                })).toString("base64")
                            },
                            contextInfo: {
                                forwardingScore: 1,
                                isForwarded: true,
                                forwardedAiBotMessageInfo: { botJid: "0@bot" },
                                forwardOrigin: 4
                            }
                        }
                    }
                }
            }, {});
        } catch (err) {
            console.error("[PING RICH HTML ERROR]", err?.message || err);
            await sock.sendMessage(m.chat, { text: fallback }, { quoted: m.raw });
        }
    }
};
