const fs = require("fs");
const os = require("os");
const path = require("path");
const {
    proto,
    generateWAMessageFromContent
} = require("@whiskeysockets/baileys");

const MODES = {
    solo: { count: 1, maxLobby: 30, label: "Solo", emoji: "👤" },
    duo: { count: 2, maxLobby: 37, label: "Duo", emoji: "👥" },
    squad4: { count: 4, maxLobby: 17, label: "Squad 4", emoji: "🎮" },
    squad5: { count: 5, maxLobby: 24, label: "Squad 5", emoji: "🔥" }
};

const cooldown = new Map();
const sessions = new Map();

function sessionKey(m) {
    return `${m.chat}|${m.sender || m.chat}`;
}

function getSession(m) {
    const key = sessionKey(m);
    const session = sessions.get(key);
    if (!session) return null;
    if (Date.now() > session.expires) {
        sessions.delete(key);
        return null;
    }
    return session;
}

function parseNames(mode, raw) {
    let rest = String(raw || "").trim();
    let lobby = null;
    const lobbyMatch = rest.match(/(?:^|\s)lobby[:\s]?(\d+)$/i) || rest.match(/\s(\d+)$/);
    if (lobbyMatch) {
        const num = parseInt(lobbyMatch[1], 10);
        const before = rest.slice(0, lobbyMatch.index).trim();
        if (before && num >= 1 && num <= mode.maxLobby) {
            lobby = num;
            rest = before;
        }
    }
    const names = rest.split(/[|,]/).map((n) => n.trim()).filter(Boolean);
    return { names, lobby };
}

function exampleNames(mode) {
    return Array.from({ length: mode.count }, (_, i) => "Nama" + (i + 1)).join("|");
}

async function askNames(m, modeKey) {
    const mode = MODES[modeKey];
    sessions.set(sessionKey(m), { modeKey, expires: Date.now() + 2 * 60 * 1000 });
    return m.reply(
        `🎮 Mode *${mode.label}* dipilih.\n\n` +
        `Sekarang kirim namanya ya, nggak perlu reply apa-apa.\n` +
        `Contoh: *${exampleNames(mode)}*\n\n` +
        `Mau pilih lobby? Tambah nomor di belakang, contoh: *${exampleNames(mode)} 5*\n` +
        `Ditunggu 2 menit, batalin pakai *batal*.`
    );
}

async function generate(sock, m, modeKey, names, lobby) {
    const mode = MODES[modeKey];
    if (names.length !== mode.count) {
        return m.reply(`⚠️ Mode ${mode.label} butuh ${mode.count} nama, dipisah pakai | ya.\nContoh: *${exampleNames(mode)}*`);
    }
    if (names.some((n) => n.length > 20)) {
        return m.reply("⚠️ Nama maksimal 20 karakter ya.");
    }
    const sender = m.sender || m.chat;
    const now = Date.now();
    if (cooldown.has(sender) && now - cooldown.get(sender) < 10000) {
        return m.reply("⏳ Sabar ya, tunggu 10 detik dulu.");
    }
    cooldown.set(sender, now);
    await m.react("⏳");
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fakeff-"));
    try {
        const ff = require("fake-ff-v2");
        const chosenLobby = lobby || Math.floor(Math.random() * mode.maxLobby) + 1;
        let res;
        if (modeKey === "solo") {
            res = await ff.generateFF({ username: names[0], lobby: chosenLobby, outputDir: outDir });
        } else if (modeKey === "duo") {
            res = await ff.generateDuo({ usernames: names, lobby: chosenLobby, outputDir: outDir });
        } else if (modeKey === "squad4") {
            res = await ff.generateSquad4({ usernames: names, lobby: chosenLobby, outputDir: outDir });
        } else {
            res = await ff.generateSquad5({ usernames: names, lobby: chosenLobby, outputDir: outDir });
        }
        if (!res || res.status !== "success" || !res.result || !fs.existsSync(res.result)) {
            throw new Error("Hasil gambar tidak ditemukan");
        }
        const buffer = fs.readFileSync(res.result);
        await sock.sendMessage(
            m.chat,
            {
                image: buffer,
                caption: `🎮 *Fake FF ${mode.label}* — Lobby ${res.lobby || chosenLobby}\n👥 ${names.join(" • ")}`
            },
            { quoted: m.raw }
        );
        await m.react("✅");
    } catch (err) {
        console.error("[FAKEFF ERROR]", err);
        await m.react("❌");
        return m.reply(`⚠️ Gagal bikin lobby: ${err.message || String(err)}`);
    } finally {
        fs.rmSync(outDir, { recursive: true, force: true });
    }
}

async function sendModeSelect(sock, m) {
    const caption =
        `🎮 *FAKE FF LOBBY*\n\n` +
        `Pilih modenya dulu ya, tap tombol di bawah.\n` +
        `Habis pilih, tinggal kirim namanya tanpa reply.`;
    const fallback =
        `🎮 *FAKE FF LOBBY*\n\n` +
        `Pilih modenya, ketik salah satu:\n` +
        `• *fakeff solo*\n` +
        `• *fakeff duo*\n` +
        `• *fakeff squad4*\n` +
        `• *fakeff squad5*\n\n` +
        `Habis itu kirim namanya tanpa reply.\n` +
        `Cara langsung juga bisa: *fakeff duo Nama1|Nama2*`;
    const rows = Object.entries(MODES).map(([key, mode]) => ({
        title: `${mode.emoji} ${mode.label}`,
        description: `${mode.count} nama, lobby 1-${mode.maxLobby}`,
        id: `fakeff pilih ${key}`
    }));
    try {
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
                            header: { hasMediaAttachment: false },
                            body: { text: caption },
                            footer: { text: `Powered by ${global.ownerName || "ReyCodeDGTL"}` },
                            nativeFlowMessage: {
                                buttons: [
                                    {
                                        name: "single_select",
                                        buttonParamsJson: JSON.stringify({
                                            title: "🎮 Pilih Mode",
                                            sections: [{ title: "Mode", rows }]
                                        })
                                    }
                                ]
                            },
                            contextInfo: { mentionedJid: [m.sender] }
                        })
                    }
                }
            },
            { quoted: m.raw }
        );
        await sock.relayMessage(m.chat, interactiveMsg.message, {
            messageId: interactiveMsg.key.id
        });
    } catch (err) {
        console.error("[FAKEFF SELECT ERROR]", err);
        await m.reply(fallback);
    }
}

module.exports = {
    name: "Fake FF Lobby",
    command: ["fakeff", "fflobby"],
    category: "Maker",
    description: "Bikin gambar lobby Free Fire palsu: fakeff, pilih mode, kirim nama",

    async before(sock, m) {
        if (!m || m.fromMe || !m.body) return false;
        const session = getSession(m);
        if (!session) return false;
        const body = String(m.body).trim();
        if (/^[.!/]?(fakeff|fflobby)\b/i.test(body)) return false;
        if (/^(batal|cancel)$/i.test(body)) {
            sessions.delete(sessionKey(m));
            await m.reply("✅ Sesi fakeff dibatalin ya.");
            return true;
        }
        const mode = MODES[session.modeKey];
        const { names, lobby } = parseNames(mode, body);
        if (names.length !== mode.count) {
            await m.reply(`⚠️ Mode ${mode.label} butuh ${mode.count} nama, dipisah pakai | ya.\nContoh: *${exampleNames(mode)}*\nBatalin pakai *batal*.`);
            return true;
        }
        sessions.delete(sessionKey(m));
        await generate(sock, m, session.modeKey, names, lobby);
        return true;
    },

    async run(sock, m, { text }) {
        const raw = String(text || "").trim();
        if (!raw) return sendModeSelect(sock, m);
        if (/^(batal|cancel)$/i.test(raw)) {
            const had = getSession(m);
            sessions.delete(sessionKey(m));
            return m.reply(had ? "✅ Sesi fakeff dibatalin ya." : "Nggak ada sesi fakeff yang lagi nunggu nama.");
        }
        const parts = raw.split(/\s+/);
        if (parts[0].toLowerCase() === "pilih") {
            const modeKey = String(parts[1] || "").toLowerCase();
            if (!MODES[modeKey]) return sendModeSelect(sock, m);
            return askNames(m, modeKey);
        }
        const modeKey = parts[0].toLowerCase();
        const mode = MODES[modeKey];
        if (!mode) return sendModeSelect(sock, m);
        const rest = raw.slice(parts[0].length).trim();
        if (!rest) return askNames(m, modeKey);
        const { names, lobby } = parseNames(mode, rest);
        sessions.delete(sessionKey(m));
        return generate(sock, m, modeKey, names, lobby);
    }
};
