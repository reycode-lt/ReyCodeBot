const axios = require("axios")

module.exports = {
    name: "hubungkan",
    command: ["hubungkan", "link", "sambungkan"],
    category: "tools",
    async run(sock, m) {
        if (m.isGroup) {
            return m.reply("Chat pribadi bot ya buat hubungkan akun Warung Panel 🙏")
        }
        const waNumber = String(m.sender || "").split("@")[0].replace(/[^0-9]/g, "")
        const base = global.warungPanelUrl || "https://warungpanel.monikalabs.web.id"
        try {
            const res = await axios.post(
                base + "/api/bot/link-code",
                { waNumber },
                { headers: { "x-bot-secret": global.warungBotSecret || "" }, timeout: 15000 }
            )
            const code = res.data && res.data.data && res.data.data.code
            if (!code) throw new Error("kode kosong")
            await m.reply(
                "🔗 *Hubungkan Akun Warung Panel*\n\n" +
                "Kode OTP kamu: *" + code + "*\n\n" +
                "Masukin kode ini di website Warung Panel → halaman Profile → Hubungkan WhatsApp.\n" +
                "Kode berlaku 10 menit ya. Jangan kasih kode ini ke siapa pun."
            )
        } catch (err) {
            await m.reply("❌ Gagal bikin kode OTP, coba lagi sebentar ya.")
        }
    }
}


