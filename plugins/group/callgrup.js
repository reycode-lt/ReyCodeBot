const crypto = require("crypto");

const activeCalls = new Map();
const cooldown = new Map();

function buildVoiceChatStanza(groupJid, creatorJid, callId, stanzaId) {
    return {
        tag: "call",
        attrs: { to: groupJid, id: stanzaId },
        content: [
            {
                tag: "offer",
                attrs: {
                    "call-id": callId,
                    "call-creator": creatorJid,
                    "group-jid": groupJid,
                    joinable: "1",
                    lightweight: "1"
                },
                content: [
                    { tag: "audio", attrs: { enc: "opus", rate: "16000" } },
                    { tag: "audio", attrs: { enc: "opus", rate: "8000" } },
                    { tag: "net", attrs: { medium: "3" } },
                    { tag: "capability", attrs: { ver: "1" }, content: Buffer.from([1, 4, 255, 131, 207, 4]) },
                    { tag: "encopt", attrs: { keygen: "2" } }
                ]
            }
        ]
    };
}

function buildTerminateStanza(groupJid, creatorJid, callId, stanzaId) {
    return {
        tag: "call",
        attrs: { to: groupJid, id: stanzaId },
        content: [
            {
                tag: "terminate",
                attrs: { "call-id": callId, "call-creator": creatorJid, reason: "user_ended" }
            }
        ]
    };
}

async function sendStanza(sock, stanza) {
    if (typeof sock.sendNode !== "function") throw new Error("sendNode tidak tersedia di Baileys ini");
    await sock.sendNode(stanza);
}

module.exports = {
    name: "Obrolan Suara Grup",
    command: ["callgrup", "obrolan", "voicechat"],
    category: "Group",
    groupOnly: true,
    adminOnly: true,
    description: "Mulai obrolan suara grup (voice chat): callgrup, matikan: callgrup stop",
    buildVoiceChatStanza,
    buildTerminateStanza,

    async run(sock, m, { text } = {}) {
        const option = String(text || "").trim().toLowerCase();
        const creatorJid = sock.user?.lid || sock.user?.id;
        if (!creatorJid) return m.reply("❌ Bot belum terhubung penuh, coba lagi sebentar.");
        if (option === "stop" || option === "off" || option === "matikan") {
            const callId = activeCalls.get(m.chat);
            if (!callId) return m.reply("ℹ️ Tidak ada obrolan suara dari bot yang tercatat di grup ini.");
            try {
                if (typeof sock.stopGroupVoiceChat === "function") await sock.stopGroupVoiceChat(m.chat);
                else await sendStanza(sock, buildTerminateStanza(m.chat, creatorJid, callId, crypto.randomBytes(8).toString("hex")));
                activeCalls.delete(m.chat);
                return m.reply("📴 Sinyal berhenti obrolan suara sudah dikirim.");
            } catch (err) {
                return m.reply(`❌ Gagal kirim sinyal berhenti: ${err?.message || err}`);
            }
        }
        const now = Date.now();
        if (now - (cooldown.get(m.chat) || 0) < 30000) return m.reply("⏳ Tunggu sebentar, obrolan suara baru saja dicoba di grup ini.");
        cooldown.set(m.chat, now);
        try {
            let callId;
            if (typeof sock.startGroupVoiceChat === "function") {
                callId = await sock.startGroupVoiceChat(m.chat);
            } else {
                callId = crypto.randomBytes(16).toString("hex").toUpperCase();
                await sendStanza(sock, buildVoiceChatStanza(m.chat, creatorJid, callId, crypto.randomBytes(8).toString("hex")));
            }
            activeCalls.set(m.chat, callId);
            return m.reply(
                "🎙️ *Sinyal obrolan suara grup sudah dikirim*\n\n" +
                "Cek bagian atas grup, kalau muncul bar obrolan suara berarti berhasil, tinggal ketuk buat gabung.\n" +
                "Kalau tidak muncul, WhatsApp menolak sinyal dari bot (Baileys belum punya mesin panggilan resmi), jadi mulai dari aplikasi WhatsApp langsung ya.\n" +
                "Matikan sinyal: *callgrup stop*"
            );
        } catch (err) {
            return m.reply(`❌ Gagal kirim sinyal obrolan suara: ${err?.message || err}`);
        }
    }
};
