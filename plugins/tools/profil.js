const warung = require("../../lib/warung");

function rp(n) {
    return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

function box(title, lines) {
    return "╭─ *" + title + "* ─\n" + lines.map((x) => "│ " + x).join("\n") + "\n╰──────────────";
}

module.exports = {
    name: "profil",
    command: ["profil", "akun", "saldo"],
    category: "tools",
    async run(sock, m) {
        const p = (m.prefix || ".").trim() || ".";
        if (m.isGroup) {
            return m.reply("Chat pribadi bot ya buat lihat profil 🙏");
        }
        try {
            const user = await warung.getUser(m);
            if (!user) {
                return m.reply("Nomor kamu belum terhubung ke akun Warung Panel.\nChat *" + p + "hubungkan* buat sambungkan akunmu ya 🔗");
            }
            const lines = [
                "Username: @" + user.username,
                "Nama: " + (user.displayName || user.username),
                "Role: " + user.role,
                "Koin: " + Number(user.coins || 0).toLocaleString("id-ID"),
                user.keyBalance === null || user.keyBalance === undefined
                    ? "Saldo kunci Nokos: belum punya kunci"
                    : "Saldo kunci Nokos: " + rp(user.keyBalance)
            ];
            return m.reply(box("Profil Warung Panel", lines));
        } catch (e) {
            return m.reply("Gagal mengambil profil: " + warung.errMessage(e));
        }
    }
};


