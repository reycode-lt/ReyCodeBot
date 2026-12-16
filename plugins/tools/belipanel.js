const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const warung = require("../../lib/warung");
const { eggDisplayName } = require("../../lib/eggname");

const sessions = new Map();
const SESSION_TTL = 15 * 60 * 1000;

function px(m) {
    const p = (m.prefix || "").trim();
    return p || ".";
}

function box(title, lines) {
    return "╭─ *" + title + "* ─\n" + lines.map((x) => "│ " + x).join("\n") + "\n╰──────────────";
}

async function sendList(sock, m, bodyText, listTitle, sectionTitle, rows) {
    const chunks = [];
    for (let i = 0; i < rows.length; i += 10) chunks.push(rows.slice(i, i + 10));
    const sections = chunks.map((c, i) => ({ title: sectionTitle + " " + (i * 10 + 1) + "–" + (i * 10 + c.length), rows: c }));
    try {
        const selectMsg = generateWAMessageFromContent(
            m.chat,
            {
                viewOnceMessage: {
                    message: {
                        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                        interactiveMessage: proto.Message.InteractiveMessage.create({
                            body: proto.Message.InteractiveMessage.Body.create({ text: bodyText }),
                            footer: proto.Message.InteractiveMessage.Footer.create({ text: (global.botName || "ReyCodeBot") + " • Panel" }),
                            nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                                buttons: [{ name: "single_select", buttonParamsJson: JSON.stringify({ title: listTitle, sections }) }]
                            })
                        })
                    }
                }
            },
            { quoted: m.raw }
        );
        await sock.relayMessage(m.chat, selectMsg.message, { messageId: selectMsg.key.id });
        return true;
    } catch (e) {
        const text = bodyText + "\n\n" + rows.map((r, i) => (i + 1) + ". " + r.title + " — ketik: " + r.id).join("\n");
        await m.reply(text);
        return false;
    }
}

async function sendButtons(sock, m, text, buttons) {
    try {
        await sock.sendMessage(m.chat, {
            text,
            footer: (global.botName || "ReyCodeBot") + " • Panel",
            buttons: buttons.map((b) => ({ buttonId: b.id, buttonText: { displayText: b.label }, type: 1 }))
        }, { quoted: m.raw });
        return true;
    } catch (e) {
        await m.reply(text + "\n\n" + buttons.map((b) => "Ketik: *" + b.id + "* (" + b.label + ")").join("\n"));
        return false;
    }
}

function getSession(m) {
    const s = sessions.get(warung.waNumber(m));
    if (!s || Date.now() - s.at > SESSION_TTL) return {};
    return s;
}

async function showPackages(sock, m, user) {
    const p = px(m);
    const r = await warung.get("/api/bot/panel/packages", { wa: warung.waNumber(m) });
    const data = r.data || {};
    const rows = (data.packages || []).map((pkg) => ({
        title: "Panel " + pkg.label + " — " + (pkg.price === 0 ? "GRATIS" : pkg.price + " koin"),
        description: "RAM " + pkg.ram + " MB | Disk " + pkg.disk + " MB | CPU " + pkg.cpu + "%",
        id: p + "belipanel pkg " + pkg.id
    }));
    const session = getSession(m);
    const lines = [
        "Halo " + (user.displayName || user.username) + " (@" + user.username + ")",
        "Koin kamu: " + Number(data.coins || 0).toLocaleString("id-ID")
    ];
    if (session.serverName) lines.push("Nama server: " + session.serverName);
    lines.push("", "Pilih paket panel:");
    await sendList(sock, m, box("Beli Panel", lines), "Pilih Paket", "Paket Panel", rows);
}

module.exports = {
    name: "belipanel",
    command: ["belipanel", "panel"],
    category: "tools",
    async run(sock, m) {
        const p = px(m);
        const args = m.args || [];
        const sub = (args[0] || "").toLowerCase();
        if (m.isGroup) {
            return m.reply("Chat pribadi bot ya buat beli panel 🙏");
        }
        let user = null;
        try {
            user = await warung.getUser(m);
        } catch (e) {
            return m.reply("Gagal menghubungi Warung Panel: " + warung.errMessage(e));
        }
        if (!user) {
            return m.reply("Nomor kamu belum terhubung ke akun Warung Panel.\nChat *" + p + "hubungkan* buat sambungkan akunmu, terus top up koin buat beli panel ya 🔗");
        }
        try {
            if (sub === "pkg") {
                const packageId = args[1] || "";
                const r = await warung.get("/api/bot/panel/eggs");
                const rows = (r.data || []).map((e) => ({
                    title: eggDisplayName(e.eggId, e.eggName),
                    description: "Egg " + e.eggId,
                    id: p + "belipanel egg " + packageId + " " + e.eggId
                }));
                await sendList(sock, m, box("Beli Panel", ["Paket: " + packageId.toUpperCase(), "", "Pilih egg (bahasa server):"]), "Pilih Egg", "Egg Panel", rows);
                return;
            }
            if (sub === "egg") {
                const packageId = args[1] || "";
                const eggId = args[2] || "";
                const [pkgRes, eggRes] = await Promise.all([
                    warung.get("/api/bot/panel/packages", { wa: warung.waNumber(m) }),
                    warung.get("/api/bot/panel/eggs")
                ]);
                const data = pkgRes.data || {};
                const pkg = (data.packages || []).find((x) => x.id === packageId);
                const egg = (eggRes.data || []).find((x) => String(x.eggId) === String(eggId));
                if (!pkg || !egg) return m.reply("Paket atau egg tidak ditemukan, mulai lagi: " + p + "belipanel");
                const session = getSession(m);
                const coins = Number(data.coins || 0);
                const lines = [
                    "Paket: Panel " + pkg.label,
                    "RAM " + pkg.ram + " MB | Disk " + pkg.disk + " MB | CPU " + pkg.cpu + "%",
                    "Egg: " + eggDisplayName(egg.eggId, egg.eggName),
                    "Nama server: " + (session.serverName || "(otomatis)"),
                    "",
                    "Harga: " + (pkg.price === 0 ? "GRATIS" : pkg.price + " koin"),
                    "Koin kamu: " + coins.toLocaleString("id-ID"),
                    "Sisa koin: " + (coins - pkg.price).toLocaleString("id-ID"),
                    "",
                    "Lanjut beli panel ini?"
                ];
                await sendButtons(sock, m, box("Konfirmasi Beli Panel", lines), [
                    { id: p + "belipanel do_buy " + packageId + " " + eggId, label: "✅ Beli Sekarang" },
                    { id: p + "belipanel", label: "❌ Batal" }
                ]);
                return;
            }
            if (sub === "do_buy") {
                const packageId = args[1] || "";
                const eggId = Number(args[2]) || null;
                const session = getSession(m);
                const r = await warung.post("/api/bot/panel/buy", {
                    wa: warung.waNumber(m),
                    packageId,
                    eggId,
                    serverName: session.serverName || undefined
                });
                sessions.delete(warung.waNumber(m));
                const d = r.data || {};
                return m.reply(box("Panel Berhasil Dibuat ✅", [
                    "Domain: " + d.domain,
                    "Username: " + d.username,
                    "Password: " + d.password,
                    "Nama server: " + d.serverName,
                    "Paket: Panel " + d.package,
                    "Egg: " + eggDisplayName(d.eggId || eggId, d.eggName),
                    "RAM " + d.ram + " MB | Disk " + d.disk + " MB | CPU " + d.cpu + "%",
                    "",
                    "Harga: " + (d.free ? "GRATIS" : d.price + " koin"),
                    "Sisa koin: " + Number(d.balance || 0).toLocaleString("id-ID"),
                    "",
                    "Simpan data ini baik-baik ya, jangan kasih ke siapa pun."
                ]));
            }
            const nameArg = args.join(" ").trim();
            if (nameArg && sub !== "menu") {
                sessions.set(warung.waNumber(m), { serverName: nameArg.slice(0, 60), at: Date.now() });
            }
            await showPackages(sock, m, user);
        } catch (e) {
            return m.reply("Gagal: " + warung.errMessage(e));
        }
    }
};


