const { createMeCanvas } = require("../../lib/meCanvas");

const cooldown = new Map();

function parseAbout(res) {
    let raw = res;
    if (Array.isArray(raw)) raw = raw[0]?.status || raw[0];
    if (raw && typeof raw === "object") return String(raw.status ?? raw.text ?? "");
    return typeof raw === "string" ? raw : "";
}

module.exports = {
    name: "Me Canvas",
    command: ["me", "profilku", "myprofile"],
    category: "Info",
    description: "Canvas comic profil akun WhatsApp kamu: me",

    async run(sock, m, { isOwner, isPremium, isReseller }) {
        const now = Date.now();
        if (now - (cooldown.get(m.sender) || 0) < 10000 && !isOwner) {
            return m.reply("Tunggu 10 detik dulu ya sebelum pakai me lagi.");
        }
        cooldown.set(m.sender, now);
        try {
            const number = String(m.senderNumber || String(m.sender || "").split("@")[0]).replace(/\D/g, "");
            const name = m.pushName || m.name || number;
            const role = isOwner ? "Owner" : isReseller ? "Reseller" : isPremium ? "Premium" : "Member";
            let about = "";
            try {
                about = parseAbout(await sock.fetchStatus(m.sender));
            } catch {}
            let avatarBuffer = null;
            try {
                const url = await sock.profilePictureUrl(m.sender, "image");
                if (url) {
                    const res = await fetch(url);
                    if (res.ok) avatarBuffer = Buffer.from(await res.arrayBuffer());
                }
            } catch {}
            const image = await createMeCanvas({ name, number, about: about || "Tersedia", role, avatarBuffer });
            await sock.sendMessage(m.chat, {
                image,
                caption: `*Profil Akun*\nNama: ${name}\nNomor: +${number}\nRole: ${role}\nTentang: ${about || "Tersedia"}`,
                mentions: [m.sender]
            }, { quoted: m.raw || m });
        } catch (e) {
            console.error("[ME CANVAS ERROR]", e);
            return m.reply("Gagal membuat canvas profil, coba lagi ya.");
        }
    }
};
