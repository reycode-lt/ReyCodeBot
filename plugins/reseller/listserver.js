const { formatRuntime, formatBytes } = require("../../system/helper");

function getPanelConfig() {
    const domain = String(global.domain || "").replace(/\/+$/, "");
    const apikey = String(typeof global.apikey === "string" ? global.apikey : global.apikey?.panel || "").trim();
    const capikey = String(global.capikey || "").trim();
    return { domain, apikey, capikey };
}

async function pteroRequest(domain, token, endpoint) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
        const res = await fetch(`${domain}${endpoint}`, {
            method: "GET",
            signal: controller.signal,
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            }
        });

        const text = await res.text();
        let json = {};
        try {
            json = text ? JSON.parse(text) : {};
        } catch {
            throw new Error(`Respons panel tidak valid (HTTP ${res.status})`);
        }

        if (!res.ok || json.errors) {
            const detail = json.errors?.[0]?.detail || json.message || `HTTP ${res.status}`;
            throw new Error(detail);
        }

        return json;
    } finally {
        clearTimeout(timeout);
    }
}

async function fetchAllServers(domain, appToken) {
    const allServers = [];
    let page = 1;
    let totalPages = 1;

    do {
        const res = await pteroRequest(
            domain,
            appToken,
            `/api/application/servers?include=user&per_page=100&page=${page}`
        );
        const list = Array.isArray(res.data) ? res.data : [];
        allServers.push(...list);

        totalPages = res.meta?.pagination?.total_pages || 1;
        page++;
    } while (page <= totalPages && page <= 10);

    return allServers;
}

async function fetchServerResources(domain, clientToken, identifier) {
    if (!clientToken || !identifier) return null;
    try {
        const res = await pteroRequest(
            domain,
            clientToken,
            `/api/client/servers/${identifier}/resources`
        );
        return res?.attributes || null;
    } catch {
        return null;
    }
}

function formatStateBadge(state, isSuspended = false, containerInstalled = true) {
    if (isSuspended) return { icon: "⛔", label: "Suspended" };
    if (!containerInstalled) return { icon: "⚙️", label: "Installing" };

    switch (String(state || "").toLowerCase()) {
        case "running":
            return { icon: "🟢", label: "Running" };
        case "starting":
            return { icon: "🟡", label: "Starting" };
        case "stopping":
            return { icon: "🟠", label: "Stopping" };
        case "offline":
            return { icon: "🔴", label: "Offline" };
        default:
            return { icon: "⚪", label: "Unknown (Cek capikey)" };
    }
}

module.exports = {
    name: "List Server Panel",
    command: ["listserver", "listsrv", "servers"],
    category: "Reseller",
    resellerOnly: true,

    async run(sock, m, { text, prefix, command, isOwner }) {
        try {
            if (!isOwner && !m.isGroup) {
                return m.reply("❌ Akses Reseller hanya dapat menggunakan perintah ini di dalam grup!");
            }

            const { domain, apikey, capikey } = getPanelConfig();
            if (!domain || !apikey) {
                return m.reply("❌ Konfigurasi `global.domain` atau `global.apikey.panel` (ptla_...) belum diisi di `config.js`.");
            }

            await m.react("⏳");

            const servers = await fetchAllServers(domain, apikey);
            if (!servers.length) {
                await m.react("✅");
                return m.reply("📭 Belum ada server yang terdaftar di panel.");
            }

            // Filter pencarian opsional berdasarkan nama server / ID / status (misal: .listserver offline)
            const keyword = String(text || "").trim().toLowerCase();

            // Ambil resource real-time (state, RAM, CPU, uptime) secara paralel dalam batch 10
            const detailedList = [];
            const batchSize = 10;

            for (let i = 0; i < servers.length; i += batchSize) {
                const slice = servers.slice(i, i + batchSize);
                const batchResults = await Promise.all(
                    slice.map(async (srv) => {
                        const attr = srv.attributes || {};
                        const userAttr = attr.relationships?.user?.attributes || {};
                        const resAttr = await fetchServerResources(domain, capikey, attr.identifier);

                        const state = resAttr?.current_state || "unknown";
                        const badge = formatStateBadge(
                            state,
                            Boolean(attr.suspended),
                            attr.container?.installed !== false
                        );

                        return {
                            id: attr.id,
                            identifier: attr.identifier,
                            name: attr.name || `Server ${attr.id}`,
                            ownerName: userAttr.username || `User #${attr.user}`,
                            limits: attr.limits || {},
                            state: String(state).toLowerCase(),
                            badge,
                            resources: resAttr?.resources || null
                        };
                    })
                );
                detailedList.push(...batchResults);
            }

            const filtered = keyword
                ? detailedList.filter(
                      (s) =>
                          s.name.toLowerCase().includes(keyword) ||
                          s.ownerName.toLowerCase().includes(keyword) ||
                          String(s.id) === keyword ||
                          s.badge.label.toLowerCase().includes(keyword)
                  )
                : detailedList;

            if (!filtered.length) {
                await m.react("❌");
                return m.reply(`🔍 Tidak ditemukan server dengan kata kunci *${text}*.`);
            }

            let countRunning = 0;
            let countStarting = 0;
            let countOffline = 0;

            for (const s of detailedList) {
                if (s.state === "running") countRunning++;
                else if (s.state === "starting") countStarting++;
                else if (s.state === "offline" || s.state === "stopping") countOffline++;
            }

            let caption =
                `╭━━〔 *DAFTAR SERVER PANEL* 〕━━╮\n` +
                `┃ 🌐 *Total*    : ${detailedList.length} Server\n` +
                `┃ 🟢 *Running*  : ${countRunning}  |  🟡 *Starting* : ${countStarting}\n` +
                `┃ 🔴 *Offline*  : ${countOffline}\n` +
                `╰━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n`;

            const blocks = filtered.map((srv) => {
                const maxRam = srv.limits.memory === 0 ? "Unlimited" : `${srv.limits.memory} MB`;
                const maxCpu = srv.limits.cpu === 0 ? "Unlimited" : `${srv.limits.cpu}%`;

                const usedRam = srv.resources?.memory_bytes
                    ? formatBytes(srv.resources.memory_bytes)
                    : "0 B";
                const usedCpu =
                    typeof srv.resources?.cpu_absolute === "number"
                        ? `${srv.resources.cpu_absolute.toFixed(1)}%`
                        : "0.0%";
                const uptimeMs = Number(srv.resources?.uptime || 0);
                const uptimeText =
                    srv.state === "running" && uptimeMs > 0
                        ? formatRuntime(Math.floor(uptimeMs / 1000))
                        : "-";

                return (
                    `┌──「 *#${srv.id} • ${srv.name}* 」\n` +
                    `│ ${srv.badge.icon} *Status*  : ${srv.badge.label}\n` +
                    `│ 👤 *Owner*   : ${srv.ownerName}\n` +
                    `│ 🧠 *RAM*     : ${usedRam} / ${maxRam}\n` +
                    `│ ⚡ *CPU*     : ${usedCpu} / ${maxCpu}\n` +
                    `│ ⏱️ *Uptime*  : ${uptimeText}\n` +
                    `└───────────────────────`
                );
            });

            caption += blocks.join("\n\n");

            if (!capikey) {
                caption += `\n\n⚠️ _Isi \`global.capikey\` (Client API Key \`ptlc_...\`) di \`config.js\` agar status real-time, RAM, CPU, dan uptime terbaca._`;
            } else {
                caption += `\n\n_Tip: Ketik *${prefix + command} offline* atau *${prefix + command} starting* untuk filter status._`;
            }

            await m.react("✅");
            return m.reply(caption);
        } catch (err) {
            console.error("[LISTSERVER ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal mengambil daftar server:\n${err.message}`);
        }
    }
};


