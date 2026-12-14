const https = require("https");

const API_URL = "https://apiii-xrina.my.id/tools/ceknomor-operator";

function requestAPI(number) {
    return new Promise((resolve, reject) => {
        const url = `${API_URL}?number=${encodeURIComponent(number)}`;

        const req = https.get(
            url,
            {
                timeout: 30000,
                headers: {
                    Accept: "application/json",
                    "User-Agent": "Mozilla/5.0"
                }
            },
            (res) => {
                let data = "";

                res.on("data", (chunk) => {
                    data += chunk;
                });

                res.on("end", () => {
                    try {
                        const json = JSON.parse(data);

                        if (res.statusCode < 200 || res.statusCode >= 300) {
                            return reject(new Error(`HTTP ${res.statusCode}`));
                        }

                        resolve(json);
                    } catch {
                        reject(new Error("Respons API tidak valid."));
                    }
                });
            }
        );

        req.on("timeout", () => {
            req.destroy(new Error("Request timeout."));
        });

        req.on("error", reject);
    });
}

function normalizeNumber(input) {
    let phone = String(input || "").split("@")[0].replace(/\D/g, "");

    if (phone.startsWith("08")) {
        phone = "62" + phone.slice(1);
    } else if (phone.startsWith("8")) {
        phone = "62" + phone;
    }

    if (!/^628\d{7,12}$/.test(phone)) {
        return null;
    }

    return phone;
}

module.exports = {
    name: "Cek Nomor",
    command: ["ceknomor", "cekno", "operator"],
    category: "Tools",

    async run(sock, m, { text, prefix }) {
        try {
            const rawTarget = text || m.targetJid || "";

            if (!rawTarget) {
                return m.reply(
                    `乂 *CEK NOMOR & OPERATOR*\n\n` +
                    `Contoh penggunaan:\n` +
                    `• ${prefix}ceknomor 087891422607\n` +
                    `• ${prefix}ceknomor @tag / reply pesan`
                );
            }

            const number = normalizeNumber(rawTarget);

            if (!number) {
                return m.reply(
                    "❌ Format nomor tidak valid.\n\n" +
                    "Gunakan nomor Indonesia (contoh: 087891422607 atau 6287891422607)."
                );
            }

            await m.react("🔍");

            const response = await requestAPI(number);

            if (!response.status || !response.data) {
                return m.reply("❌ Gagal mendapatkan informasi nomor dari API.");
            }

            const d = response.data;

            const result =
                `╭━━━〔 *CEK NOMOR & OPERATOR* 〕━━━╮\n` +
                `┃ 📱 *Nomor*      : ${d.phone || "-"}\n` +
                `┃ 🌍 *Format*     : ${d.international_format || "-"}\n` +
                `┃ 🌐 *Negara*     : ${d.country || "-"}\n` +
                `┣━━━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
                `┃ 📡 *Operator*   : ${d.operator || "-"}\n` +
                `┃ 🏷️ *Brand*      : ${d.brand || "-"}\n` +
                `┃ 🔢 *Prefix*     : ${d.prefix || "-"}\n` +
                `┃ 📶 *Jaringan*   : ${d.network || "-"}\n` +
                `┃ ✅ *Validitas*  : ${d.is_valid_cellular ? "Valid Seluler" : "Tidak Valid"}\n` +
                `┣━━━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
                `┃ 📆 *Thn Daftar* : ${d.registration_year || "-"}\n` +
                `┃ ⏳ *Masa Aktif* : ${d.active_period || "-"}\n` +
                `┃ 🗓️ *Expired*    : ${d.expired_date || "-"}\n` +
                `┃ 📊 *Est. Kuota* : ${d.quota_estimation || "-"}\n` +
                `┣━━━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
                `┃ 📋 *Status*     : ${d.status_card || "-"}\n` +
                `┃ 📝 *Keterangan* : ${d.status_desc || "-"}\n` +
                `╰━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                `_Data berasal dari hasil respons API dan dapat berbeda dengan status aktual operator._`;

            return m.reply(result);
        } catch (err) {
            console.error("[CEKNOMOR ERROR]", err.message);

            return m.reply(
                `❌ Gagal mengecek nomor.\n` +
                `Alasan: ${err.message}`
            );
        }
    }
};


