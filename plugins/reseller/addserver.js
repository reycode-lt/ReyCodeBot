const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const { eggDisplayName } = require("../../lib/eggname");

if (!global.pendingAddServers) {
    global.pendingAddServers = new Map();
}
const pendingAddServers = global.pendingAddServers;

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
    "unlimited": { ram: 0, disk: 0, cpu: 0, label: "Unlimited" }
};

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

async function fetchUserById(domain, apikey, capikey, userId) {
    const tokens = [apikey, capikey].filter(Boolean);
    if (!tokens.length) throw new Error("apikey / capikey belum diatur di config.js");

    let lastErr = null;
    for (const token of tokens) {
        try {
            const res = await pteroRequest(domain, token, `/api/application/users/${userId}`);
            if (res?.attributes) {
                return { user: res.attributes, activeToken: token };
            }
        } catch (err) {
            lastErr = err;
        }
    }

    throw new Error(`User ID ${userId} tidak ditemukan di panel (${lastErr?.message || "Not Found"}).`);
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

async function createAdditionalServer(sock, m, session, selectedEgg) {
    const { domain, apikey, capikey, loc } = getPanelConfig();
    const token = apikey || capikey;
    const { user, serverName, targetJid, spec } = session;

    await m.react("⏳");

    const eggDetail = await fetchEggDetail(domain, token, selectedEgg.nestId, selectedEgg.eggId);

    const defaultEnv = {
        INST: "npm",
        USER_UPLOAD: "0",
        AUTO_UPDATE: "0",
        CMD_RUN: "npm start",
        ...eggDetail.environment
    };

    const serverRes = await pteroRequest(domain, token, "/api/application/servers", "POST", {
        name: serverName,
        description: `Added by ${m.pushName} - ${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}`,
        user: Number(user.id),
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
        `*Berikut Detail Tambahan Server Kamu 📦*\n\n` +
        `📡 *ID Server:* ${server.id}\n` +
        `🖥️ *Nama Server:* ${server.name}\n` +
        `🥚 *Egg:* ${eggDetail.eggName}\n` +
        `👤 *Username:* ${user.username} (ID: ${user.id})\n` +
        `📅 *Tanggal:* ${tanggal}\n\n` +
        `🌐 *Spesifikasi Server*\n` +
        `• RAM: ${spec.ram === 0 ? "Unlimited" : `${spec.ram / 1000} GB`}\n` +
        `• Disk: ${spec.disk === 0 ? "Unlimited" : `${spec.disk / 1000} GB`}\n` +
        `• CPU: ${spec.cpu === 0 ? "Unlimited" : `${spec.cpu}%`}\n` +
        `• Panel: ${domain}\n\n` +
        `⚠️ *Syarat & Ketentuan*\n` +
        `• Expired server 1 bulan\n` +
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
                            text: "Tekan tombol di bawah untuk salin data atau login panel."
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
                                        display_text: "Salin ID Server",
                                        copy_code: String(server.id)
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
            `✅ *Server Tambahan Berhasil Dibuat!*\n\n` +
            `• *ID Server:* ${server.id}\n` +
            `• *Nama Server:* ${server.name}\n` +
            `• *Pemilik:* ${user.username} (ID: ${user.id})\n` +
            `• *Paket:* ${spec.label}\n` +
            `• *Egg:* ${eggDetail.eggName}\n` +
            `• *Dikirim ke:* @${targetNum}`,
            { mentions: [targetJid] }
        );
    }
}

module.exports = {
    name: "Add Server Panel",
    command: ["addserver", "addsrv", "addserver_spec", "addserver_egg"],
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

            const usedPrefix = prefix === "multi" || prefix === "none" ? "." : prefix;

            // STEP 2: Handler saat user memilih Paket Spesifikasi (RAM/Disk/CPU)
            if (command === "addserver_spec") {
                const [sessionId, specKey] = String(text || "").trim().split(/\s+/);
                const session = pendingAddServers.get(sessionId);

                if (!session || Date.now() > session.expiresAt) {
                    pendingAddServers.delete(sessionId);
                    return m.reply("⚠️ Sesi penambahan server sudah kadaluarsa. Silakan ulangi perintah `.addserver`.");
                }

                if (session.creator !== m.sender) {
                    return m.reply("❌ Sesi penambahan server ini bukan milikmu.");
                }

                const spec = RESOURCE_MAP[specKey];
                if (!spec) {
                    return m.reply("❌ Pilihan paket spesifikasi tidak valid.");
                }

                session.spec = spec;
                session.expiresAt = Date.now() + 15 * 60 * 1000;

                if (session.eggs.length === 1) {
                    pendingAddServers.delete(sessionId);
                    await createAdditionalServer(sock, m, session, session.eggs[0]);
                    return;
                }

                const eggRows = session.eggs.map((item, idx) => ({
                    header: item.eggName,
                    title: `${item.nestName} • Egg ID: ${item.eggId}`,
                    description: `Buat server ${session.serverName} (${spec.label}) dengan ${item.eggName}`,
                    id: `${usedPrefix}addserver_egg ${sessionId} ${idx}`
                }));

                const eggInfoText =
                    `╭━━━〔 *PILIH EGG SERVER* 〕━━━╮\n` +
                    `┃ 👤 *Pemilik*  : ${session.user.username} (ID: ${session.user.id})\n` +
                    `┃ 🖥️ *Server*   : ${session.serverName}\n` +
                    `┃ 📦 *Paket*    : ${spec.label}\n` +
                    `┃ 📩 *Tujuan*   : ${session.targetJid.split("@")[0]}\n` +
                    `┃ 🥚 *Tersedia* : ${session.eggs.length} Egg\n` +
                    `╰━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                    `Silakan pilih *Egg* melalui tombol di bawah untuk langsung membuat server:`;

                const eggSelectMsg = generateWAMessageFromContent(
                    m.chat,
                    {
                        viewOnceMessage: {
                            message: {
                                messageContextInfo: {
                                    deviceListMetadata: {},
                                    deviceListMetadataVersion: 2
                                },
                                interactiveMessage: proto.Message.InteractiveMessage.create({
                                    body: proto.Message.InteractiveMessage.Body.create({ text: eggInfoText }),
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
                                                            rows: eggRows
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

                await sock.relayMessage(m.chat, eggSelectMsg.message, {
                    messageId: eggSelectMsg.key.id
                });
                return;
            }

            // STEP 3: Handler saat user memilih Egg
            if (command === "addserver_egg") {
                const [sessionId, eggIdxRaw] = String(text || "").trim().split(/\s+/);
                const session = pendingAddServers.get(sessionId);

                if (!session || Date.now() > session.expiresAt) {
                    pendingAddServers.delete(sessionId);
                    return m.reply("⚠️ Sesi pemilihan Egg sudah kadaluarsa. Silakan ulangi perintah `.addserver`.");
                }

                if (session.creator !== m.sender) {
                    return m.reply("❌ Sesi penambahan server ini bukan milikmu.");
                }

                const selectedEgg = session.eggs[Number(eggIdxRaw)];
                if (!selectedEgg || !session.spec) {
                    return m.reply("❌ Pilihan Egg atau paket spesifikasi tidak valid.");
                }

                pendingAddServers.delete(sessionId);
                await createAdditionalServer(sock, m, session, selectedEgg);
                return;
            }

            // STEP 1: Input utama .addserver iduser,nama,nomor
            if (!text) {
                return m.reply(
                    `乂 *ADD SERVER PTERODACTYL*\n\n` +
                    `Contoh penggunaan:\n` +
                    `• *${usedPrefix}addserver iduser,namaserver,628xxx*\n` +
                    `• *${usedPrefix}addserver 5,ReyServer,628123456789*\n` +
                    `• *${usedPrefix}addserver 5,ReyServer* _(kirim ke pengirim)_`
                );
            }

            const [rawUserId, rawServerName, rawTarget] = text.split(",").map((s) => s.trim());
            const userId = Number(String(rawUserId || "").replace(/\D/g, ""));
            const serverName = String(rawServerName || "").trim();

            if (!userId || userId < 1) {
                return m.reply("❌ ID User panel tidak valid! Masukkan angka ID user yang terdaftar di Pterodactyl.");
            }

            if (!serverName || serverName.length < 2) {
                return m.reply("❌ Nama server tidak valid (minimal 2 karakter).");
            }

            const cleanTargetNum = rawTarget
                ? rawTarget.replace(/\D/g, "").replace(/^08/, "628")
                : "";
            const targetJid = cleanTargetNum
                ? `${cleanTargetNum}@s.whatsapp.net`
                : m.sender;

            await m.react("🔍");

            const [{ user }, { eggs }] = await Promise.all([
                fetchUserById(domain, apikey, capikey, userId),
                fetchAvailableEggs(domain, apikey, capikey, nestid)
            ]);

            const sessionId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
            pendingAddServers.set(sessionId, {
                creator: m.sender,
                user,
                serverName,
                targetJid,
                spec: null,
                eggs,
                expiresAt: Date.now() + 15 * 60 * 1000
            });

            const specRows = Object.entries(RESOURCE_MAP).map(([key, val]) => ({
                header: `Paket ${val.label}`,
                title: val.ram === 0
                    ? "RAM Unlimited • Disk Unlimited • CPU Unlimited"
                    : `RAM ${val.ram / 1000} GB • Disk ${val.disk / 1000} GB • CPU ${val.cpu}%`,
                description: `Tambahkan server ${serverName} ke akun ${user.username}`,
                id: `${usedPrefix}addserver_spec ${sessionId} ${key}`
            }));

            const infoText =
                `╭━━━〔 *ADD SERVER PANEL* 〕━━━╮\n` +
                `┃ 🆔 *User ID*  : ${user.id}\n` +
                `┃ 👤 *Username* : ${user.username}\n` +
                `┃ 🖥️ *Server*   : ${serverName}\n` +
                `┃ 📩 *Tujuan*   : ${targetJid.split("@")[0]}\n` +
                `╰━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                `Silakan pilih *Paket Resource* untuk server tambahan melalui tombol di bawah:`;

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
                                                title: "Pilih Spesifikasi Server",
                                                sections: [
                                                    {
                                                        title: "Daftar Paket Resource Server",
                                                        highlight_label: "Tersedia",
                                                        rows: specRows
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
            console.error("[ADDSERVER ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal memproses tambah server:\n${err.message}`);
        }
    }
};


