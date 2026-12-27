const axios = require("axios");

function rupiah(n) {
    return "Rp" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

module.exports = {
    name: "Harga Emas",
    command: ["emas", "hargaemas", "gold"],
    category: "Info",
    description: "Cek harga emas hari ini per gram",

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
            teks += `┃ ▸ *0,5 gram*  : ${rupiah(perGram * 0.5)}\n`;
            teks += `┃ ▸ *5 gram*    : ${rupiah(perGram * 5)}\n`;
            teks += `┃ ▸ *10 gram*   : ${rupiah(perGram * 10)}\n`;
            teks += `┃ ▸ *1 troy oz* : $${xauUsd.toLocaleString("en-US")}\n`;
            teks += `┃ ▸ *USD/IDR*   : ${rupiah(usdIdr)}\n`;
            teks += `╰━━━━━━━━━━━━━━━━━━━━━╯\n`;
            teks += `_Harga spot dunia, harga beli/jual di aplikasi bisa beda karena spread._`;
            await m.reply(teks);
        } catch (err) {
            await m.reply(`❌ Gagal cek harga emas: ${err.message}`);
        }
    }
};
