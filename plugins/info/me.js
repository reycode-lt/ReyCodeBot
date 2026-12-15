const { createMeCanvas } = require("../../lib/meCanvas");

const cooldown = new Map();

function parseAbout(res) {
    let raw = res;
    if (Array.isArray(raw)) raw = raw[0]?.status || raw[0];
    if (raw && typeof raw === "object") return String(raw.status ?? raw.text ?? "");
    return typeof raw === "string" ? raw : "";
}

function withTimeout(promise, ms = 6000) {
    return Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))
    ]);
}

async function candidateJids(sock, m, number) {
    const raw = m.raw?.key || m.key || {};
    const list = [
        m.sender,
        raw.participantAlt,
        raw.remoteJidAlt,
        number ? `${number}@s.whatsapp.net` : "",
        raw.participant,
        m.chat && !m.isGroup ? m.chat : "",
        ...(m.fromMe ? [sock.user?.id, sock.user?.lid] : [])
    ].filter((v) => typeof v === "string" && v.includes("@"));
    const out = [];
    for (const jid of list) {
        const clean = jid.replace(/:\d+(?=@)/, "");
        if (!out.includes(clean)) out.push(clean);
        if (clean.endsWith("@lid") && sock.signalRepository?.lidMapping?.getPNForLID) {
            try {
                const pn = await withTimeout(sock.signalRepository.lidMapping.getPNForLID(clean), 3000);
                if (pn) {
                    const pnJid = String(pn).includes("@") ? String(pn).replace(/:\d+(?=@)/, "") : `${String(pn).replace(/\D/g, "")}@s.whatsapp.net`;
                    if (!out.includes(pnJid)) out.unshift(pnJid);
                }
            } catch {}
        }
    }
    return out.sort((a, b) => Number(b.endsWith("@s.whatsapp.net")) - Number(a.endsWith("@s.whatsapp.net")));
}

async function fetchAbout(sock, jids) {
    for (const jid of jids) {
        try {
            const about = parseAbout(await withTimeout(sock.fetchStatus(jid), 5000));
            if (about) return about;
        } catch {}
    }
    return "";
}

async function fetchAvatar(sock, jids) {
    for (const jid of jids) {
        for (const type of ["image", "preview"]) {
            try {
                const url = await withTimeout(sock.profilePictureUrl(jid, type), 6000);
                if (!url) continue;
                const res = await withTimeout(fetch(url), 8000);
                if (!res.ok) continue;
                const buf = Buffer.from(await withTimeout(res.arrayBuffer(), 8000));
                if (buf.length > 100) return buf;
            } catch {}
        }
    }
    return null;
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
            const rawKey = m.raw?.key || m.key || {};
            const altNumber = String(rawKey.participantAlt || rawKey.remoteJidAlt || "").split("@")[0].replace(/\D/g, "");
            let number = String(m.senderNumber || "").replace(/\D/g, "");
            if (!number || String(m.sender || "").endsWith("@lid")) number = altNumber || number;
            const name = m.pushName || m.name || number;
            const role = isOwner ? "Owner" : isReseller ? "Reseller" : isPremium ? "Premium" : "Member";
            const jids = await candidateJids(sock, m, number);
            const phoneJid = jids.find((j) => j.endsWith("@s.whatsapp.net"));
            if (phoneJid) number = phoneJid.split("@")[0].replace(/\D/g, "");
            const [about, avatarBuffer] = await Promise.all([
                fetchAbout(sock, jids),
                fetchAvatar(sock, jids)
            ]);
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
