const fs = require("fs");
const os = require("os");
const path = require("path");
const {
    proto,
    generateWAMessageContent,
    generateWAMessageFromContent
} = require("@whiskeysockets/baileys");
const { formatRuntime, formatBytes } = require("../../system/helper");

// Pattern command callback/lanjutan internal tombol yang disembunyikan dari daftar menu
const INTERNAL_CMD_REGEX = /_(egg|spec|step|select|callback|confirm|verify)$/i;

function getGreetingWIB() {
    const hour = Number(
        new Date().toLocaleString("en-US", {
            timeZone: "Asia/Jakarta",
            hour: "2-digit",
            hour12: false
        })
    );
    if (hour >= 4 && hour < 11) return "Selamat Pagi 🌅";
    if (hour >= 11 && hour < 15) return "Selamat Siang ☀️";
    if (hour >= 15 && hour < 18) return "Selamat Sore 🌇";
    return "Selamat Malam 🌙";
}

function getDateWIB() {
    return new Date().toLocaleDateString("id-ID", {
        timeZone: "Asia/Jakarta",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
    });
}

module.exports = {
    name: "Menu Utama",
    command: ["menu", "help", "start"],
    category: "Main",

    async run(sock, m, { text, prefix, isOwner, isPremium, isReseller, qjpm }) {
        try {
            const startTime = Date.now();
            await m.react("⚡");

            const pluginsDir = path.join(__dirname, "..");
            const files = [];
            const walkPlugins = (dir) => {
                for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                    const full = path.join(dir, entry.name);
                    if (entry.isDirectory()) walkPlugins(full);
                    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(full);
                }
            };
            walkPlugins(pluginsDir);
            const categories = {};
            let totalCmd = 0;

            for (const file of files) {
                try {
                    const plugin = require(file);
                    if (!plugin || plugin.hidden) continue;

                    const cmds = Array.isArray(plugin.command)
                        ? plugin.command
                        : typeof plugin.command === "string"
                            ? [plugin.command]
                            : [];

                    if (!cmds.length) continue;
                    if ((plugin.ownerOnly || plugin.isOwner) && !isOwner) continue;
                    if ((plugin.premiumOnly || plugin.isPremium) && !isPremium) continue;
                    if ((plugin.resellerOnly || plugin.isReseller) && !isReseller) continue;

                    // Ambil command utama pertama saja & lewati jika termasuk command callback internal
                    const mainCmd = String(cmds[0] || "").trim();
                    if (!mainCmd || INTERNAL_CMD_REGEX.test(mainCmd)) continue;

                    const rawCat =
                        plugin.category ||
                        (Array.isArray(plugin.tags) ? plugin.tags[0] : plugin.tags) ||
                        "Lainnya";
                    const cat = String(rawCat).toUpperCase();

                    if (!categories[cat]) categories[cat] = [];
                    if (categories[cat].some((item) => item.cmd === mainCmd)) continue;

                    const badge =
                        plugin.ownerOnly || plugin.isOwner
                            ? " 👑"
                            : plugin.premiumOnly || plugin.isPremium
                                ? " 💎"
                                : plugin.resellerOnly || plugin.isReseller
                                    ? " 🏷️"
                                    : "";

                    const desc = String(
                        plugin.description || plugin.desc || plugin.name || cat
                    ).replace(/\s+/g, " ").trim().slice(0, 72);
                    categories[cat].push({
                        cmd: mainCmd,
                        badge,
                        desc
                    });
                    totalCmd++;
                } catch {}
            }

            const filterCat = text ? text.trim().toUpperCase() : "";
            const urutanKategori = ["MAIN", "INFO", "GROUP", "DOWNLOADER", "TOOLS", "MAKER", "CONVERTER", "STICKER", "FUN", "GAME", "AI", "SEARCH", "STALKER", "PREMIUM", "RESELLER", "PAYMENT", "OWNER"];
            const ikonKategori = {
                MAIN: "🏠", INFO: "ℹ️", GROUP: "👥", DOWNLOADER: "⬇️", TOOLS: "🧰",
                MAKER: "🎨", CONVERTER: "🔄", STICKER: "🖼️", FUN: "🎉", GAME: "🎮",
                AI: "🤖", SEARCH: "🔍", STALKER: "🕵️", PREMIUM: "💎", RESELLER: "🏷️",
                PAYMENT: "💳", OWNER: "👑"
            };
            const sortedCats = Object.keys(categories).sort((a, b) => {
                const ia = urutanKategori.indexOf(a);
                const ib = urutanKategori.indexOf(b);
                if (ia === -1 && ib === -1) return a.localeCompare(b);
                if (ia === -1) return 1;
                if (ib === -1) return -1;
                return ia - ib;
            });
            const targetCats = filterCat
                ? sortedCats.filter((c) => c.includes(filterCat))
                : sortedCats;

            const modeText = sock.public ? "Public 🌐" : "Self 🔒";
            const uptimeText = formatRuntime(process.uptime());
            const usedMem = formatBytes(process.memoryUsage().rss);
            const totalMem = formatBytes(os.totalmem());
            const pingMs = Math.max(1, Date.now() - startTime);
            const roleText = isOwner
                ? "Owner 👑"
                : isPremium
                    ? "Premium 💎"
                    : isReseller
                        ? "Reseller 🏷️"
                        : "User 👤";
            const usedPrefix = prefix === "multi" || prefix === "none" ? "." : prefix;
            const ownerNumber = String(global.owner?.[0] || "6281260512743").replace(/\D/g, "");
            const ownerUrl = `https://wa.me/${ownerNumber}`;

            let caption = `╭━━〔 *${(global.botName || "REYCODEBOT").toUpperCase()}* 〕━━╮\n`;
            caption += `┃ ${getGreetingWIB()}, *${m.pushName}*!\n`;
            caption += `┃ 📅 _${getDateWIB()}_\n`;
            caption += `┣━━━━━━━━━━━━━━━━━━━━━┫\n`;
            caption += `┃ ▸ *Owner*   : ${global.ownerName || "ReyCodeDGTL"}\n`;
            caption += `┃ ▸ *Status*  : ${roleText}\n`;
            caption += `┃ ▸ *Mode*    : ${modeText}\n`;
            caption += `┃ ▸ *Prefix*  : [ ${usedPrefix} ]\n`;
            caption += `┃ ▸ *Speed*   : ${pingMs} ms\n`;
            caption += `┃ ▸ *RAM*     : ${usedMem} / ${totalMem}\n`;
            caption += `┃ ▸ *Uptime*  : ${uptimeText}\n`;
            caption += `┃ ▸ *Fitur*   : ${totalCmd} Fitur\n`;
            caption += `╰━━━━━━━━━━━━━━━━━━━━━╯\n\n`;

            for (const cat of sortedCats) {
                categories[cat].sort((a, b) => a.cmd.localeCompare(b.cmd));
            }

            if (!targetCats.length) {
                let notFound = caption;
                notFound += `⚠️ Kategori *${filterCat}* tidak ditemukan.\n`;
                notFound += `Kategori tersedia: ${sortedCats.map((c) => `_${c.toLowerCase()}_`).join(", ")}`;
                await m.reply(notFound);
                return;
            }

            if (filterCat) {
                let categoryCaption = caption;
                for (const cat of targetCats) {
                    categoryCaption += `┌──「 ${ikonKategori[cat] || "📂"} *${cat}* (${categories[cat].length}) 」\n`;
                    for (const item of categories[cat]) {
                        categoryCaption += `│ ◈ ${usedPrefix}${item.cmd}${item.badge}\n`;
                        if (item.desc && item.desc.toUpperCase() !== cat) {
                            categoryCaption += `│    _${item.desc}_\n`;
                        }
                    }
                    categoryCaption += `└───────────────\n\n`;
                }
                categoryCaption += `_Ketik *${usedPrefix}menu* buat balik ke daftar kategori._`;
                await m.reply(categoryCaption);
                return;
            }

            let fallbackCaption = caption;
            fallbackCaption += `📂 *Daftar Kategori*\n`;
            for (const cat of sortedCats) {
                fallbackCaption += `│ ${ikonKategori[cat] || "📂"} ${cat} (${categories[cat].length} perintah)\n`;
            }
            fallbackCaption += `\n_Ketik *${usedPrefix}menu <kategori>* buat lihat semua perintahnya._`;

            caption += `📂 Ada *${sortedCats.length} kategori*, tap tombol di bawah terus pilih kategorinya ya!\n`;
            caption += `_Nanti semua perintah di kategori itu langsung muncul._`;

            const categoryRows = sortedCats.map((cat) => ({
                title: `${ikonKategori[cat] || "📂"} ${cat}`.slice(0, 24),
                description: `${categories[cat].length} perintah • ${categories[cat].slice(0, 3).map((i) => usedPrefix + i.cmd).join(", ")}`,
                id: `${usedPrefix}menu ${cat.toLowerCase()}`
            }));
            const sections = [];
            for (let i = 0; i < categoryRows.length; i += 10) {
                const chunk = categoryRows.slice(i, i + 10);
                sections.push({
                    title: categoryRows.length > 10 ? `Kategori ${i + 1}-${i + chunk.length}` : "Kategori",
                    rows: chunk
                });
            }

            const localImagePath = path.join(__dirname, "../../image/menu.png");
            let headerObj = {
                hasMediaAttachment: false
            };

            if (fs.existsSync(localImagePath)) {
                const imgBuffer = fs.readFileSync(localImagePath);
                const mediaContent = await generateWAMessageContent(
                    { image: imgBuffer },
                    { upload: sock.waUploadToServer }
                );
                if (mediaContent?.imageMessage) {
                    headerObj = {
                        hasMediaAttachment: true,
                        imageMessage: mediaContent.imageMessage
                    };
                }
            }

            const interactiveMsg = generateWAMessageFromContent(
                m.chat,
                {
                    viewOnceMessage: {
                        message: {
                            messageContextInfo: {
                                deviceListMetadata: {},
                                deviceListMetadataVersion: 2
                            },
                            interactiveMessage: proto.Message.InteractiveMessage.create({
                                header: headerObj,
                                body: {
                                    text: caption
                                },
                                footer: {
                                    text: `Powered by ${global.ownerName || "ReyCodeDGTL"}`
                                },
                                nativeFlowMessage: {
                                    buttons: [
                                        {
                                            name: "single_select",
                                            buttonParamsJson: JSON.stringify({
                                                title: "📋 Pilih Kategori",
                                                sections
                                            })
                                        },
                                        {
                                            name: "cta_url",
                                            buttonParamsJson: JSON.stringify({
                                                display_text: "Owner",
                                                url: ownerUrl,
                                                merchant_url: ownerUrl
                                            })
                                        }
                                    ]
                                },
                                contextInfo: {
                                    mentionedJid: [m.sender]
                                }
                            })
                        }
                    }
                },
                { quoted: typeof qjpm === "function" ? qjpm() : m.raw }
            );

            try {
                await sock.relayMessage(m.chat, interactiveMsg.message, {
                    messageId: interactiveMsg.key.id
                });
            } catch (relayErr) {
                console.error("[MENU SELECT ERROR]", relayErr);
                await m.reply(fallbackCaption);
            }
        } catch (err) {
            console.error("[MENU ERROR]", err);
            await m.reply(`❌ Gagal menampilkan menu: ${err.message}`);
        }
    }
};


