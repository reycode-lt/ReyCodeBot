const { getJson, downloadResult } = require("../../lib/reycodeapi");
const { sessionKey, errorMessage, guard, release, sendSelect } = require("../../lib/canvasapi");

const sessions = new Map();

function isSpotifyTrack(text) {
    return /open\.spotify\.com\/(intl-[a-z-]+\/)?track\/[A-Za-z0-9]+/.test(text) || /^spotify:track:[A-Za-z0-9]+$/.test(text) || /^[A-Za-z0-9]{22}$/.test(text);
}

async function generate(sock, m, url, variant) {
    const sender = await guard(m, "Spotify Cover");
    if (!sender) return;
    try {
        await m.react("⏳");
        const result = await getJson("/canvas/spotifycover", { url, variant, progress: 0.5 }, 120000);
        const buffer = await downloadResult(result);
        if (!buffer || !buffer.length) throw new Error("Hasil gambar dari API kosong.");
        await sock.sendMessage(m.chat, {
            image: buffer,
            caption: `✅ *Spotify Cover ${variant === "v1" ? "V1 No Pole" : "V2 Starboy"} selesai!*${result.title ? `\n🎵 ${result.title}${result.artist ? ` — ${result.artist}` : ""}` : ""}`
        }, { quoted: m.raw });
        await m.react("✅");
    } catch (err) {
        console.error("[SPOTIFYCOVER ERROR]", err);
        await m.react("❌");
        return m.reply(`❌ Gagal Spotify Cover:\n${errorMessage(err)}`);
    } finally {
        release(sender);
    }
}

module.exports = {
    name: "Spotify Cover",
    command: ["spotifycover", "spotcover"],
    category: "Maker",
    description: "Spotify Now Playing pakai ReyCode API: spotifycover link track, pilih V1/V2 single select",

    async run(sock, m, { text, prefix, command }) {
        const raw = String(text || "").trim();
        const parts = raw.split(/\s+/);
        const first = String(parts[0] || "").toLowerCase();
        if (first === "pilih" || first === "v1" || first === "v2") {
            const variant = first === "pilih" ? String(parts[1] || "").toLowerCase() : first;
            if (!["v1", "v2"].includes(variant)) return m.reply("⚠️ Pilihannya V1 atau V2 ya.");
            const directUrl = first === "pilih" ? "" : parts.slice(1).join(" ").trim();
            if (directUrl) {
                if (!isSpotifyTrack(directUrl)) return m.reply("⚠️ Link Spotify-nya nggak valid ya.");
                return generate(sock, m, directUrl, variant);
            }
            const key = sessionKey(m);
            const session = sessions.get(key);
            if (!session || Date.now() > session.expires) {
                sessions.delete(key);
                return m.reply(`⚠️ Sesinya sudah habis, kirim ulang ya.\nContoh: *${prefix + command} https://open.spotify.com/track/6b3Ewe7Sdi1Q4ULmwF7Yf5*`);
            }
            sessions.delete(key);
            return generate(sock, m, session.url, variant);
        }
        if (!raw || !isSpotifyTrack(raw)) {
            return m.reply(
                `🎵 *SPOTIFY COVER*\n\n` +
                `Cara pakai:\n` +
                `• *${prefix + command} https://open.spotify.com/track/6b3Ewe7Sdi1Q4ULmwF7Yf5*\n` +
                `Habis itu pilih V1 No Pole atau V2 Starboy dari single select.`
            );
        }
        sessions.set(sessionKey(m), { url: raw, expires: Date.now() + 5 * 60 * 1000 });
        return sendSelect(sock, m, {
            caption: `🎵 *SPOTIFY COVER*\n\nPilih tampilannya dulu ya, tap tombol di bawah.`,
            title: "🎵 Pilih Tampilan",
            section: "Varian Spotify Cover",
            rows: [
                { title: "🎧 V1 No Pole", description: "736x1308, pill device + equalizer", id: "spotifycover pilih v1" },
                { title: "⭐ V2 Starboy", description: "672x1195, label device di atas judul", id: "spotifycover pilih v2" }
            ],
            fallback: ["spotifycover pilih v1", "spotifycover pilih v2"]
        });
    }
};
