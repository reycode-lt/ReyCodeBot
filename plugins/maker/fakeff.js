const fs = require("fs");
const os = require("os");
const path = require("path");

const MODES = {
    solo: { count: 1, maxLobby: 30, label: "Solo" },
    duo: { count: 2, maxLobby: 37, label: "Duo" },
    squad4: { count: 4, maxLobby: 17, label: "Squad 4" },
    squad5: { count: 5, maxLobby: 24, label: "Squad 5" }
};

const cooldown = new Map();

function parseInput(text) {
    const raw = String(text || "").trim();
    if (!raw) return null;
    const parts = raw.split(/\s+/);
    const modeKey = parts[0].toLowerCase();
    const mode = MODES[modeKey];
    if (!mode) return { error: "mode" };
    let rest = raw.slice(parts[0].length).trim();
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
    return { modeKey, mode, names, lobby };
}

module.exports = {
    name: "Fake FF Lobby",
    command: ["fakeff", "fflobby"],
    category: "Maker",
    description: "Bikin gambar lobby Free Fire palsu: fakeff duo Nama1|Nama2",

    async run(sock, m, { text, prefix, command }) {
        const parsed = parseInput(text);
        if (!parsed || parsed.error) {
            return m.reply(
                `🎮 *FAKE FF LOBBY*\n\n` +
                `*Cara pakai:*\n` +
                `${prefix + command} solo Nama\n` +
                `${prefix + command} duo Nama1|Nama2\n` +
                `${prefix + command} squad4 Nama1|Nama2|Nama3|Nama4\n` +
                `${prefix + command} squad5 Nama1|Nama2|Nama3|Nama4|Nama5\n\n` +
                `Tambah nomor lobby di belakang kalau mau pilih lobby, contoh:\n` +
                `${prefix + command} duo Adee|Nabila 5\n\n` +
                `Lobby: solo 1-30, duo 1-37, squad4 1-17, squad5 1-24. Tanpa nomor = random 🎲`
            );
        }

        const { modeKey, mode, names, lobby } = parsed;
        if (names.length !== mode.count) {
            return m.reply(`⚠️ Mode ${mode.label} butuh ${mode.count} nama, dipisah pakai | ya sayang.\nContoh: ${prefix + command} ${modeKey} ${Array.from({ length: mode.count }, (_, i) => "Nama" + (i + 1)).join("|")}`);
        }
        if (names.some((n) => n.length > 20)) {
            return m.reply("⚠️ Nama maksimal 20 karakter ya.");
        }

        const sender = m.sender || m.chat;
        const now = Date.now();
        if (cooldown.has(sender) && now - cooldown.get(sender) < 10000) {
            return m.reply("⏳ Sabar sayang, tunggu 10 detik ya.");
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
};
