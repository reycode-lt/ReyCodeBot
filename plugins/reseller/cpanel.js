const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const { eggDisplayName } = require("../../lib/eggname");

if (!global.pendingPanels) {
    global.pendingPanels = new Map();
}
const pendingPanels = global.pendingPanels;

const RESOURCE_MAP = {
    "1gb": { ram: 1000, disk: 1000, cpu: 40, label: "1 GB" },
    "2gb": { ram: 2000, disk: 1000, cpu: 60, label: "2 GB" },
    "3gb": { ram: 3000, disk: 2000, cpu: 80, label: "3 GB" },
    "4gb": { ram: 4000, disk: 2000, cpu: 100, label: "4 GB" },
    "5gb": { ram: 5000, disk: 3000, cpu: 120, label: "5 GB" },
    "6gb": { ram: 6000, disk: 3000, cpu: 140, label: "6 GB" },
    "7gb": { ram: 7000, disk: 4000, cpu: 160, label: "7 GB" },
    "8gb": { ram: 8000, disk: 4000, cpu: 180, label: "8 GB" },
    "9gb": { ram: 9000, disk: 5000, cpu: 200, label: "9 GB" },
    "10gb": { ram: 10000, disk: 5000, cpu: 220, label: "10 GB" },
    "unlimited": { ram: 0, disk: 0, cpu: 0, label: "Unlimited" },
    "unli": { ram: 0, disk: 0, cpu: 0, label: "Unlimited" }
};

function generatePassword(length = 10) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    return Array.from({ length }, () => chars.charAt(Math.floor(Math.random() * chars.length))).join("");
}

function getPanelConfig() {
    const domain = String(global.domain || "").replace(/\/+$/, "");
    const apikey = String(typeof global.apikey === "string" ? global.apikey : global.apikey?.panel || "").trim();
    const capikey = String(global.capikey || "").trim();
    const loc = Number(global.loc) || 1;
    const nestid = global.nestid ? Number(global.nestid) : null;
    return { domain, apikey, capikey, loc, nestid };
}

async function pteroRequest(domain, token, endpoint, method = "GET", body = null) {
    const res = await fetch(`${domain}${endpoint}`, {
        method,
        headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });

    const text = await res.text();
    let json = {};
    try {
        json = text ? JSON.parse(text) : {};
    } catch {
        throw new Error(`Respons server panel tidak valid (HTTP ${res.status}).`);
    }

    if (!res.ok || json.errors) {
        const detail = json.errors?.[0]?.detail || json.message || `HTTP ${res.status}`;
        throw new Error(detail);
    }

    return json;
}

async function fetchAvailableEggs(domain, apikey, capikey, targetNestId = null) {
    const tokens = [apikey, capikey].filter(Boolean);
    if (!tokens.length) throw new Error("apikey / capikey belum diatur di config.js");

    let lastErr = null;
    for (const token of tokens) {
        try {
            const nestsRes = await pteroRequest(domain, token, "/api/application/nests?include=eggs");
            const nests = Array.isArray(nestsRes.data) ? nestsRes.data : [];
            const available = [];

            for (const n of nests) {
                const nAttr = n.attributes || {};
                if (targetNestId && Number(nAttr.id) !== Number(targetNestId)) continue;

                const eggsList = nAttr.relationships?.eggs?.data || [];
                for (const e of eggsList) {
                    const eAttr = e.attributes || {};
                    const envVars = {};
                    const relVars = eAttr.relationships?.variables?.data || [];
                    for (const v of relVars) {
                        const vAttr = v.attributes || {};
                        if (vAttr.env_variable) {
                            envVars[vAttr.env_variable] = vAttr.default_value ?? "";
                        }
                    }

                    available.push({
                        nestId: nAttr.id,
                        nestName: nAttr.name || `Nest ${nAttr.id}`,
                        eggId: eAttr.id,
                        eggName: eggDisplayName(eAttr.id, eAttr.name),
                        dockerImage: eAttr.docker_image || "ghcr.io/parkervcp/yolks:nodejs_20",
                        startup: eAttr.startup || "npm start",
                        environment: envVars
                    });
                }
            }

            if (available.length > 0) {
                return { eggs: available, activeToken: token };
            }
        } catch (err) {
            lastErr = err;
        }
    }

    throw lastErr || new Error("Tidak ada Egg yang ditemukan pada panel.");
}

async function fetchEggDetail(domain, token, nestId, eggId) {
    const res = await pteroRequest(
        domain,
        token,
        `/api/application/nests/${nestId}/eggs/${eggId}?include=variables`
    );
    const attr = res.attributes || {};
    const environment = {};
    const vars = attr.relationships?.variables?.data || [];
    for (const v of vars) {
        const vAttr = v.attributes || {};
        if (vAttr.env_variable) {
            environment[vAttr.env_variable] = vAttr.default_value ?? "";
        }
    }

    return {
        nestId,
        eggId: attr.id || eggId,
        eggName: eggDisplayName(attr.id || eggId, attr.name),
        dockerImage: attr.docker_image || "ghcr.io/parkervcp/yolks:nodejs_20",
        startup: attr.startup || "npm start",
        environment
    };
}

async function createPanelAccountAndServer(sock, m, session, selectedEgg) {
    const { domain, apikey, capikey, loc } = getPanelConfig();
    const token = apikey || capikey;
    const { username, targetJid, spec } = session;

    const email = `${username}@gmail.com`;
    const password = generatePassword(10);
    const serverName = `${username.charAt(0).toUpperCase() + username.slice(1)} Server`;

    await m.react("⏳");

    const eggDetail = await fetchEggDetail(domain, token, selectedEgg.nestId, selectedEgg.eggId);

    const userRes = await pteroRequest(domain, token, "/api/application/users", "POST", {
        email,
        username,
        first_name: serverName,
        last_name: "Server",
        language: "en",
        password
    });

    const user = userRes.attributes;

    const defaultEnv = {
        INST: "npm",
        USER_UPLOAD: "0",
        AUTO_UPDATE: "0",
        CMD_RUN: "npm start",
        ...eggDetail.environment
    };

    const serverRes = await pteroRequest(domain, token, "/api/application/servers", "POST", {
        name: serverName,
        description: `Created by ${m.pushName} - ${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}`,
        user: user.id,
        egg: Number(eggDetail.eggId),
        docker_image: eggDetail.dockerImage,
        startup: eggDetail.startup,
        environment: defaultEnv,
        limits: {
            memory: spec.ram,
            swap: 0,
            disk: spec.disk,
            io: 500,
            cpu: spec.cpu
        },
        feature_limits: {
            databases: 5,
            backups: 5,
            allocations: 5
        },
        deploy: {
            locations: [loc],
            dedicated_ip: false,
            port_range: []
        }
    });

    const server = serverRes.attributes;
    const tanggal = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });

    const teks =
        `*Berikut Detail Akun Panel Kamu 📦*\n\n` +
        `📡 *ID Server:* ${server.id}\n` +
        `🥚 *Egg:* ${eggDetail.eggName}\n` +
        `👤 *Username:* ${user.username}\n` +
        `🔐 *Password:* ${password}\n` +
        `📅 *Tanggal:* ${tanggal}\n\n` +
        `🌐 *Spesifikasi Server*\n` +
        `• RAM: ${spec.ram === 0 ? "Unlimited" : `${spec.ram / 1000} GB`}\n` +
        `• Disk: ${spec.disk === 0 ? "Unlimited" : `${spec.disk / 1000} GB`}\n` +
        `• CPU: ${spec.cpu === 0 ? "Unlimited" : `${spec.cpu}%`}\n` +
        `• Panel: ${domain}\n\n` +
        `⚠️ *Syarat & Ketentuan*\n` +
        `• Expired panel 1 bulan\n` +
        `• Simpan data ini sebaik mungkin\n` +
        `• Garansi 15 hari (1x replace)\n` +
        `• Claim garansi wajib bawa bukti chat`;

    const interactiveMsg = generateWAMessageFromContent(
        targetJid,
        {
            viewOnceMessage: {
                message: {
                    messageContextInfo: {
                        deviceListMetadata: {},
                        deviceListMetadataVersion: 2
                    },
                    interactiveMessage: proto.Message.InteractiveMessage.create({
                        body: proto.Message.InteractiveMessage.Body.create({ text: teks }),
                        footer: proto.Message.InteractiveMessage.Footer.create({
                            text: "Tekan tombol di bawah untuk salin data login."
                        }),
                        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                            buttons: [
                                {
                                    name: "cta_copy",
                                    buttonParamsJson: JSON.stringify({
                                        display_text: "Salin Username",
                                        copy_code: user.username
                                    })
                                },
                                {
                                    name: "cta_copy",
                                    buttonParamsJson: JSON.stringify({
                                        display_text: "Salin Password",
                                        copy_code: password
                                    })
                                },
                                {
                                    name: "cta_url",
                                    buttonParamsJson: JSON.stringify({
                                        display_text: "Login Panel",
                                        url: domain,
                                        merchant_url: domain
                                    })
                                }
                            ]
                        })
                    })
                }
            }
        },
        {}
    );

    await sock.relayMessage(targetJid, interactiveMsg.message, {
        messageId: interactiveMsg.key.id
    });

    await m.react("✅");

    const targetNum = targetJid.split("@")[0];
    if (targetJid !== m.chat) {
        await m.reply(
            `✅ *Panel Berhasil Dibuat!*\n\n` +
            `• *Username:* ${user.username}\n` +
            `• *Paket:* ${spec.label}\n` +
            `• *Egg:* ${eggDetail.eggName}\n` +
            `• *Dikirim ke:* @${targetNum}`,
            { mentions: [targetJid] }
        );
    }
}

module.exports = {
    name: "Create CPanel",
    command: [...Object.keys(RESOURCE_MAP), "cpanel_egg"],
    category: "Reseller",
    resellerOnly: true,

    async run(sock, m, { text, command, prefix, isOwner }) {
        try {
            if (!isOwner && !m.isGroup) {
                return m.reply("❌ Akses Reseller hanya dapat menggunakan perintah ini di dalam grup!");
            }

            const { domain, apikey, capikey, nestid } = getPanelConfig();

            if (!domain || (!apikey && !capikey)) {
                return m.reply("❌ Konfigurasi `global.domain`, `global.apikey.panel`, atau `global.capikey` belum diisi di `config.js`.");
            }

            if (command === "cpanel_egg") {
                const [sessionId, eggIdxRaw] = String(text || "").trim().split(/\s+/);
                const session = pendingPanels.get(sessionId);

                if (!session || Date.now() > session.expiresAt) {
                    pendingPanels.delete(sessionId);
                    return m.reply("⚠️ Sesi pemilihan Egg sudah kadaluarsa. Silakan ulangi perintah pembuatan panel.");
                }

                if (session.creator !== m.sender) {
                    return m.reply("❌ Sesi pembuatan panel ini bukan milikmu.");
                }

                const eggIndex = Number(eggIdxRaw);
                const selectedEgg = session.eggs[eggIndex];
                if (!selectedEgg) {
                    return m.reply("❌ Pilihan Egg tidak valid.");
                }

                pendingPanels.delete(sessionId);
                await createPanelAccountAndServer(sock, m, session, selectedEgg);
                return;
            }

            const spec = RESOURCE_MAP[command];
            if (!spec) return;

            if (!text) {
                return m.reply(
                    `乂 *CREATE PANEL PTERODACTYL*\n\n` +
                    `Contoh penggunaan:\n` +
                    `• *${prefix}${command} username*\n` +
                    `• *${prefix}${command} username,628xxx*`
                );
            }

            const [rawUser, rawTarget] = text.split(",").map((s) => s.trim());
            const username = String(rawUser || "").toLowerCase().replace(/[^a-z0-9_]/g, "");

            if (!username || username.length < 3) {
                return m.reply("❌ Username tidak valid (minimal 3 karakter huruf/angka tanpa spasi).");
            }

            const cleanTargetNum = rawTarget
                ? rawTarget.replace(/\D/g, "").replace(/^08/, "628")
                : "";
            const targetJid = cleanTargetNum
                ? `${cleanTargetNum}@s.whatsapp.net`
                : m.sender;

            await m.react("🔍");

            const { eggs } = await fetchAvailableEggs(domain, apikey, capikey, nestid);

            const sessionId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
            pendingPanels.set(sessionId, {
                creator: m.sender,
                username,
                targetJid,
                spec,
                eggs,
                expiresAt: Date.now() + 15 * 60 * 1000
            });

            if (eggs.length === 1) {
                pendingPanels.delete(sessionId);
                await createPanelAccountAndServer(sock, m, {
                    creator: m.sender,
                    username,
                    targetJid,
                    spec
                }, eggs[0]);
                return;
            }

            const rows = eggs.map((item, idx) => ({
                header: item.eggName,
                title: `${item.nestName} • Egg ID: ${item.eggId}`,
                description: `Buat server ${username} (${spec.label}) dengan ${item.eggName}`,
                id: `${prefix === "multi" || prefix === "none" ? "." : prefix}cpanel_egg ${sessionId} ${idx}`
            }));

            const infoText =
                `╭━━━〔 *PILIH EGG PANEL* 〕━━━╮\n` +
                `┃ 👤 *Username* : ${username}\n` +
                `┃ 📦 *Paket*    : ${spec.label}\n` +
                `┃ 📩 *Tujuan*   : ${targetJid.split("@")[0]}\n` +
                `┃ 🥚 *Tersedia* : ${eggs.length} Egg\n` +
                `╰━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                `Silakan pilih *Egg* melalui tombol di bawah untuk langsung membuat dan mengirim detail panel:`;

            const selectMsg = generateWAMessageFromContent(
                m.chat,
                {
                    viewOnceMessage: {
                        message: {
                            messageContextInfo: {
                                deviceListMetadata: {},
                                deviceListMetadataVersion: 2
                            },
                            interactiveMessage: proto.Message.InteractiveMessage.create({
                                body: proto.Message.InteractiveMessage.Body.create({ text: infoText }),
                                footer: proto.Message.InteractiveMessage.Footer.create({
                                    text: `${global.botName || "ReyCodeBot"} • Panel Manager`
                                }),
                                nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                                    buttons: [
                                        {
                                            name: "single_select",
                                            buttonParamsJson: JSON.stringify({
                                                title: "Pilih Egg Tersedia",
                                                sections: [
                                                    {
                                                        title: "Daftar Egg Panel Pterodactyl",
                                                        highlight_label: "Tersedia",
                                                        rows
                                                    }
                                                ]
                                            })
                                        }
                                    ]
                                })
                            })
                        }
                    }
                },
                { quoted: m.raw }
            );

            await sock.relayMessage(m.chat, selectMsg.message, {
                messageId: selectMsg.key.id
            });
        } catch (err) {
            console.error("[CPANEL ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal memproses panel:\n${err.message}`);
        }
    }
};


