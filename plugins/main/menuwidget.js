const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const axios = require("axios");
const { proto, generateWAMessageFromContent, prepareWAMessageMedia } = require("@whiskeysockets/baileys");
const { formatRuntime } = require("../../system/helper");

const VIDEO_URL = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";
const FOTO_URL = "https://picsum.photos/800/400";
let videoCache = null;

function getGreetingWIB() {
    const hour = Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Jakarta", hour: "2-digit", hour12: false }));
    if (hour >= 4 && hour < 11) return "Selamat Pagi";
    if (hour >= 11 && hour < 15) return "Selamat Siang";
    if (hour >= 15 && hour < 18) return "Selamat Sore";
    return "Selamat Malam";
}

function getCategories(isOwner, isPremium, isReseller) {
    const pluginsDir = path.join(__dirname, "..");
    const files = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && entry.name.endsWith(".js")) files.push(full);
        }
    };
    walk(pluginsDir);
    const cats = new Map();
    for (const file of files) {
        try {
            const plugin = require(file);
            if (!plugin || plugin.hidden || !plugin.command) continue;
            if ((plugin.ownerOnly || plugin.isOwner) && !isOwner) continue;
            if ((plugin.premiumOnly || plugin.isPremium) && !isPremium) continue;
            if ((plugin.resellerOnly || plugin.isReseller) && !isReseller) continue;
            const rawCat = plugin.category || (Array.isArray(plugin.tags) ? plugin.tags[0] : plugin.tags) || "Lainnya";
            const cat = String(rawCat).toUpperCase();
            cats.set(cat, (cats.get(cat) || 0) + 1);
        } catch {}
    }
    return [...cats.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

async function getFotoBuffer() {
    const localPath = path.join(__dirname, "../../image/menu.png");
    if (fs.existsSync(localPath)) return fs.readFileSync(localPath);
    const res = await axios.get(FOTO_URL, { responseType: "arraybuffer", timeout: 30000 });
    return Buffer.from(res.data);
}

async function getVideoBuffer() {
    if (videoCache) return videoCache;
    const res = await axios.get(VIDEO_URL, { responseType: "arraybuffer", timeout: 60000 });
    videoCache = Buffer.from(res.data);
    return videoCache;
}

async function sendWidgetMenu(sock, m, ctx, mode) {
    const { prefix, isOwner, isPremium, isReseller } = ctx;
    const usedPrefix = prefix === "multi" || prefix === "none" ? "." : prefix;
    const botName = global.botName || "ReyCodeBot";
    const ownerName = global.ownerName || "ReyCodeDGTL";
    const ownerNumber = String(global.owner?.[0] || "6281260512743").replace(/\D/g, "");
    const name = m.pushName || "User";
    const salam = getGreetingWIB();
    const categories = getCategories(isOwner, isPremium, isReseller);
    const totalFitur = categories.reduce((sum, [, count]) => sum + count, 0);
    const bodyText = `${salam}, ${name}\nBot: ${botName}\nOwner: ${ownerName}\nPlatform: WhatsApp\nMode: ${sock.public ? "Public" : "Self"}\nUptime: ${formatRuntime(process.uptime())}\nFitur: ${totalFitur} plugin\nHeader: ${mode === "video" ? "Video" : "Foto"}`;
    const uuid = crypto.randomUUID();
    const widgetData = {
        version: "v0.9",
        createSurface: {
            surfaceId: `reycode-${uuid}`,
            catalogId: "https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json",
            components: [
                { id: "root", component: "Column", children: ["information", "button_container"] },
                { id: "information", component: "Card", child: "information_card" },
                { id: "information_card", component: "Column", children: ["title_text", "Divider8", "infor_text"] },
                { id: "title_text", component: "Text", text: `${botName} Menu`, variant: "h3" },
                { id: "Divider8", component: "Divider" },
                { id: "infor_text", component: "Text", text: bodyText, variant: "body" },
                { id: "button_container", component: "Row", children: ["col_left", "col_right"] },
                { id: "col_left", component: "Column", children: ["button_left"] },
                { id: "button_left", component: "Button", child: "button_text_left", variant: "primary", action: { call: "openUrl", args: { url: "https://warungpanel.monikalabs.web.id" } } },
                { id: "button_text_left", component: "Text", text: "Warung Panel", variant: "body" },
                { id: "col_right", component: "Column", children: ["button_right"] },
                { id: "button_right", component: "Button", child: "button_text_right", variant: "primary", action: { call: "openUrl", args: { url: `https://wa.me/${ownerNumber}` } } },
                { id: "button_text_right", component: "Text", text: "Owner", variant: "body" }
            ]
        }
    };
    let header;
    if (mode === "video") {
        const video = await getVideoBuffer();
        const prepared = await prepareWAMessageMedia({ video, mimetype: "video/mp4", gifPlayback: true }, { upload: sock.waUploadToServer });
        header = { title: botName, subtitle: `${salam}, ${name}`, hasMediaAttachment: true, videoMessage: prepared.videoMessage };
    } else {
        const foto = await getFotoBuffer();
        const prepared = await prepareWAMessageMedia({ image: foto }, { upload: sock.waUploadToServer });
        header = { title: botName, subtitle: `${salam}, ${name}`, hasMediaAttachment: true, imageMessage: prepared.imageMessage };
    }
    const rows = categories.map(([cat, count]) => ({
        title: cat.slice(0, 24),
        description: `${count} fitur`,
        id: `${usedPrefix}menu ${cat.toLowerCase()}`
    }));
    const sections = [];
    for (let i = 0; i < rows.length; i += 10) {
        sections.push({ title: rows.length > 10 ? `Kategori ${i + 1}-${i + Math.min(10, rows.length - i)}` : "Kategori", rows: rows.slice(i, i + 10) });
    }
    const IM = proto.Message.InteractiveMessage;
    const msg = generateWAMessageFromContent(m.chat, {
        viewOnceMessage: {
            message: {
                interactiveMessage: IM.create({
                    contextInfo: { mentionedJid: [m.sender], isForwarded: true, forwardingScore: 0 },
                    header: IM.Header.create(header),
                    body: { text: "\u0000" },
                    footer: { text: ownerName },
                    nativeFlowMessage: {
                        messageParamsJson: "{}",
                        buttons: [
                            { name: "single_select", buttonParamsJson: JSON.stringify({ title: "📋 Pilih Kategori", sections }) },
                            { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "Menu Kategori", id: `${usedPrefix}menu`, icon: "PROMOTION" }) }
                        ]
                    },
                    bloksWidget: IM.BloksWidget.create({ uuid, type: "im_a2ui", data: JSON.stringify(widgetData) })
                })
            }
        }
    }, { quoted: m.raw || m });
    await sock.relayMessage(m.chat, msg.message, {
        messageId: msg.key.id,
        additionalNodes: [{ tag: "biz", attrs: {}, content: [{ tag: "interactive", attrs: { type: "native_flow", v: "1" }, content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" } }] }] }]
    });
}

module.exports = {
    name: "Menu Widget",
    command: ["menufoto", "menuvideo", "menuwidget"],
    category: "Main",
    description: "Menu BloksWidget header foto/video",

    async run(sock, m, ctx) {
        const cmd = String(ctx.command || "").toLowerCase();
        try {
            await m.react("⚡");
            if (cmd === "menuvideo") return await sendWidgetMenu(sock, m, ctx, "video");
            if (cmd === "menufoto") return await sendWidgetMenu(sock, m, ctx, "foto");
            await sendWidgetMenu(sock, m, ctx, "foto");
            await sendWidgetMenu(sock, m, ctx, "video");
        } catch (err) {
            console.error("[MENU WIDGET ERROR]", err);
            await m.reply(`❌ Gagal menampilkan menu widget: ${err.message}\nKetik menu buat menu kategori biasa.`);
        }
    }
};
