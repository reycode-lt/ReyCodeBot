const axios = require("axios");
const fs = require("fs");
const path = require("path");

const HISTORY_FILE = path.join(__dirname, "../../database/emas-history.json");

function rupiah(n) {
    return "Rp" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function bacaHistory() {
    try {
        const data = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

function simpanHistory(history) {
    try {
        fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
        fs.writeFileSync(HISTORY_FILE, JSON.stringify(history.slice(-200)));
    } catch {}
}

function sparkline(values) {
    if (values.length < 2) return "▁";
    const blocks = "▁▂▃▄▅▆▇█";
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    return values.map((v) => blocks[Math.round(((v - min) / range) * (blocks.length - 1))]).join("");
}

module.exports = {
    name: "Harga Emas",
    command: ["emas", "hargaemas", "gold"],
    category: "Info",
    description: "Cek harga emas hari ini per gram + grafik naik turun",

    async run(sock, m) {
        try {
            await m.react("🪙");
            const [goldRes, fxRes] = await Promise.all([
                axios.get("https://api.gold-api.com/price/XAU", { timeout: 15000 }),
                axios.get("https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR", { timeout: 15000 })
            ]);
            const xauUsd = Number(goldRes.data.price);
            const usdIdr = Number(fxRes.data.rates.IDR);
            if (!xauUsd || !usdIdr) throw new Error("data harga kosong");
            const perGram = (xauUsd / 31.1034768) * usdIdr;

            const history = bacaHistory();
            const sekarang = Date.now();
            const terakhir = history[history.length - 1];
            if (!terakhir || sekarang - terakhir.t > 60 * 60 * 1000) {
                history.push({ t: sekarang, harga: Math.round(perGram) });
                simpanHistory(history);
            }

            const tanggal = new Date().toLocaleDateString("id-ID", {
                timeZone: "Asia/Jakarta",
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric"
            });

            let teks = `╭━━〔 *HARGA EMAS* 〕━━╮\n`;
            teks += `┃ 📅 _${tanggal}_\n`;
            teks += `┣━━━━━━━━━━━━━━━━━━━━━┫\n`;
            teks += `┃ ▸ *Per gram*  : ${rupiah(perGram)}\n`;

            if (history.length >= 2) {
                const awal = history[0].harga;
                const selisih = perGram - awal;
                const persen = (selisih / awal) * 100;
                const arah = selisih > 0 ? "📈 Naik" : selisih < 0 ? "📉 Turun" : "➡️ Tetap";
                const tanda = selisih > 0 ? "+" : "";
                teks += `┃ ▸ *Tren*      : ${arah} ${tanda}${rupiah(selisih).replace("Rp", "Rp")} (${tanda}${persen.toFixed(2)}%)\n`;
                teks += `┃ 📊 ${sparkline(history.slice(-24).map((h) => h.harga))}\n`;
                teks += `┃ _Grafik ${Math.min(history.length, 24)} titik terakhir_\n`;
            } else {
                teks += `┃ ▸ *Tren*      : 📊 grafik mulai dicatat\n`;
            }

            teks += `┃ ▸ *0,5 gram*  : ${rupiah(perGram * 0.5)}\n`;
            teks += `┃ ▸ *5 gram*    : ${rupiah(perGram * 5)}\n`;
            teks += `┃ ▸ *10 gram*   : ${rupiah(perGram * 10)}\n`;
            teks += `┃ ▸ *1 troy oz* : $${xauUsd.toLocaleString("en-US")}\n`;
            teks += `┃ ▸ *USD/IDR*   : ${rupiah(usdIdr)}\n`;
            teks += `╰━━━━━━━━━━━━━━━━━━━━━╯\n`;
            teks += `_Harga spot dunia, harga beli/jual di aplikasi bisa beda karena spread._`;

            const terkirim = await sock.sendMessage(m.chat, { text: teks }, { quoted: m.raw });
            const nilaiGrafik = history.length >= 2
                ? history.slice(-24).map((h) => h.harga)
                : [perGram * 0.998, perGram * 0.999, perGram, perGram * 1.0005, perGram];
            for (let langkah = 1; langkah <= 4; langkah++) {
                await new Promise((resolve) => setTimeout(resolve, 700));
                const sebagian = nilaiGrafik.slice(0, Math.max(2, Math.ceil((nilaiGrafik.length * langkah) / 4)));
                const grafikGerak = sparkline(sebagian);
                const teksGerak = teks.replace(/┃ 📊 .*\n/, `┃ 📊 ${grafikGerak}\n`)
                    .replace("grafik mulai dicatat", `grafik ${grafikGerak}`);
                try {
                    await sock.sendMessage(m.chat, { text: teksGerak, edit: terkirim.key });
                } catch {
                    break;
                }
            }
        } catch (err) {
            await m.reply(`❌ Gagal cek harga emas: ${err.message}`);
        }
    }
};
