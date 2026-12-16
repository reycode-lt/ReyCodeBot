const { installPanelAndWings, startWings } = require("../../lib/installpanel");
const { eggDisplayName } = require("../../lib/eggname");

module.exports = {
    name: "Auto Install Pterodactyl Panel & Wings",
    command: ["installpanel", "instalpanel", "startwings", "configurewings"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        if (command === "startwings" || command === "configurewings") {
            const parts = String(text || "").split("|").map((v) => v.trim());
            if (parts.length < 3 || !parts[0] || !parts[1] || !parts[2]) {
                return m.reply(
                    `⚠️ *Format salah!*\n\n` +
                    `Gunakan:\n*${prefix + command} ipvps|pwvps|token_node*`
                );
            }

            const [ipvps, passwd, ...tokenRest] = parts;
            const token = tokenRest.join("|");

            await m.react("⏳");
            await m.reply("⏳ Menghubungkan ke VPS dan menjalankan Wings...");

            try {
                await startWings({
                    host: ipvps,
                    password: passwd,
                    token
                });

                await m.react("✅");
                return m.reply(
                    `✅ *Berhasil menjalankan Wings!*\n` +
                    `• *IP VPS* : \`${ipvps}\`\n` +
                    `• *Status* : *Aktif*`
                );
            } catch (err) {
                console.error("[STARTWINGS ERROR]", err);
                await m.react("❌");
                const isAuthErr = /authentication|econnrefused|timed out/i.test(err?.message || "");
                return m.reply(
                    isAuthErr
                        ? "❌ Gagal terhubung ke VPS: IP, port SSH, atau kata sandi root tidak valid."
                        : `❌ Gagal menjalankan Wings:\n${err?.message || String(err)}`
                );
            }
        }

        const args = String(text || "").split("|").map((v) => v.trim());
        if (args.length < 5 || args.slice(0, 5).some((v) => !v)) {
            return m.reply(
                `🖥️ *AUTO INSTALL PTERODACTYL FULL OTOMATIS*\n\n` +
                `Format Wajib:\n` +
                `*${prefix + command} ipvps|pwvps|panel.com|node.com|ramserver*\n\n` +
                `Format Opsional (Custom Password & Lokasi):\n` +
                `*${prefix + command} ipvps|pwvps|panel.com|node.com|ramserver|pwpanel|lokasi*\n\n` +
                `Contoh:\n` +
                `*${prefix + command} 123.45.67.89|passwordvps|panel.domain.com|node.domain.com|100000*`
            );
        }

        const [ipvps, pwvps, domainPanel, domainNode, ramServer, customPass, customLocation] = args;

        await m.react("⏳");
        await m.reply(
            `🚀 *Memproses instalasi Full Otomatis...*\n` +
            `• *IP VPS* : \`${ipvps}\`\n` +
            `• *Panel*  : \`${domainPanel}\`\n` +
            `• *Node*   : \`${domainNode}\`\n` +
            `• *Lokasi* : ${customLocation || "_Auto Detect IP VPS_"}\n\n` +
            `_Tunggu sekitar 3–10 menit hingga Panel, Wings, Node, Allocation, Egg, dan API Key selesai._`
        );

        try {
            const res = await installPanelAndWings({
                host: ipvps,
                password: pwvps,
                domainPanel,
                domainNode,
                ramServer,
                ...(customPass ? { passwordPanel: customPass } : {}),
                ...(customLocation ? { location: customLocation } : {})
            });

            const eggSummary = res.eggs.length
                ? res.eggs
                      .map((e) =>
                          e.id
                              ? `  ◦ \`${eggDisplayName(e.id, e.name)}\` (Egg ID: \`${e.id}\` | \`${e.file}\`)`
                              : `  ◦ \`${e.file}\` (Gagal: ${e.error})`
                      )
                      .join("\n")
                : "  ◦ _Tidak ada file .json di lib/eggpanel/_";

            const hasilTeks =
                `✅ *INSTALASI & KONFIGURASI PANEL SELESAI*\n\n` +
                `*Detail Akun & Server :*\n` +
                `• *Username*   : \`${res.username}\`\n` +
                `• *Password*   : \`${res.password}\`\n` +
                `• *Domain*     : https://${res.domainPanel}\n` +
                `• *Location*   : \`${res.location}\`\n` +
                `• *Node*       : \`${res.domainNode}\` (ID: \`${res.nodeId}\` | ${res.ramServer} MB)\n` +
                `• *Wings*      : ${res.wingsConfigured ? "✅ Aktif & Terkonfigurasi Otomatis" : "⚠️ Perlu Start Manual"}\n` +
                `• *Allocation* : \`${ipvps}:${res.allocationPorts}\` (${res.allocationsCount} port)\n` +
                `• *Nest ID*    : \`${res.nestId}\`\n` +
                `• *Imported Eggs :*\n${eggSummary}\n\n` +
                `*API Credentials (Siap Pakai) :*\n` +
                `• *APIKEY (PLTA)*  : \`${res.apikey}\`\n` +
                `• *CAPIKEY (PLTC)* : \`${res.capikey}\`` +
                `${!res.wingsConfigured ? `\n\n*Jalankan Wings Manual :*\nKetik *${prefix}startwings ${ipvps}|${pwvps}|tokenwings*` : ""}`;

            const copyButtons = [
                {
                    name: "cta_copy",
                    buttonParamsJson: JSON.stringify({
                        display_text: "Copy Username",
                        id: "copy_username",
                        copy_code: String(res.username || "admin")
                    })
                },
                {
                    name: "cta_copy",
                    buttonParamsJson: JSON.stringify({
                        display_text: "Copy Password",
                        id: "copy_password",
                        copy_code: String(res.password)
                    })
                },
                {
                    name: "cta_copy",
                    buttonParamsJson: JSON.stringify({
                        display_text: "Copy APIKEY (PLTA)",
                        id: "copy_apikey",
                        copy_code: String(res.apikey)
                    })
                },
                {
                    name: "cta_copy",
                    buttonParamsJson: JSON.stringify({
                        display_text: "Copy CAPIKEY (PLTC)",
                        id: "copy_capikey",
                        copy_code: String(res.capikey)
                    })
                },
                {
                    name: "cta_url",
                    buttonParamsJson: JSON.stringify({
                        display_text: "Login Panel",
                        url: `https://${res.domainPanel}`,
                        merchant_url: `https://${res.domainPanel}`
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
                                    footer: { text: `${global.botName || "ReyCodeBot"} • Auto Provisioning` },
                                    header: {
                                        title: "Pterodactyl Panel Ready",
                                        hasMediaAttachment: false
                                    },
                                    nativeFlowMessage: {
                                        buttons: copyButtons
                                    }
                                }
                            }
                        }
                    },
                    { quoted: m.raw }
                );
            } catch (btnErr) {
                console.warn("[INSTALLPANEL BUTTON FALLBACK]", btnErr?.message || btnErr);
                await sock.sendMessage(m.chat, { text: hasilTeks }, { quoted: m.raw });
            }

            await m.react("✅");
        } catch (err) {
            console.error("[INSTALLPANEL ERROR]", err);
            await m.react("❌");
            const isAuthErr = /authentication|econnrefused|timed out/i.test(err?.message || "");
            return m.reply(
                isAuthErr
                    ? "❌ Gagal terhubung ke VPS: IP VPS atau kata sandi root tidak valid."
                    : `❌ Proses instalasi terhenti:\n${err?.message || String(err)}`
            );
        }
    }
};


