const https = require("https");

const API_URL = "https://apiii-xrina.my.id/fun/pap";

function fetchMediaOrJson(url, depth = 0) {
    return new Promise((resolve, reject) => {
        if (depth > 5) return reject(new Error("Terlalu banyak redirect."));

        const req = https.get(
            url,
            {
                timeout: 30000,
                headers: {
                    "User-Agent": "Mozilla/5.0"
                }
            },
            (res) => {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                    const nextUrl = new URL(res.headers.location, url).toString();
                    return resolve(fetchMediaOrJson(nextUrl, depth + 1));
                }

                const contentType = String(res.headers["content-type"] || "").toLowerCase();
                const chunks = [];

                res.on("data", (chunk) => chunks.push(chunk));
                res.on("end", () => {
                    const buffer = Buffer.concat(chunks);

                    if (res.statusCode < 200 || res.statusCode >= 300) {
                        return reject(new Error(`HTTP ${res.statusCode}`));
                    }

                    if (contentType.includes("application/json")) {
                        try {
                            const json = JSON.parse(buffer.toString("utf8"));
                            const imgUrl =
                                json.url ||
                                json.result ||
                                json.image ||
                                json.data?.url ||
                                json.data?.image ||
                                json.data;

                            if (typeof imgUrl === "string" && /^https?:\/\//i.test(imgUrl)) {
                                return resolve(fetchMediaOrJson(imgUrl, depth + 1));
                            }
                            return reject(new Error("URL foto tidak ditemukan dalam respons JSON."));
                        } catch {
                            return reject(new Error("Respons JSON tidak valid."));
                        }
                    }

                    if (!buffer.length) {
                        return reject(new Error("File foto kosong."));
                    }

                    resolve({
                        buffer,
                        mimetype: contentType.startsWith("image/") ? contentType : "image/jpeg"
                    });
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Request timeout.")));
        req.on("error", reject);
    });
}

module.exports = {
    name: "Random PAP",
    command: ["pap", "mintapap", "paprandom"],
    category: "Fun",

    async run(sock, m) {
        try {
            await m.react("📸");

            const { buffer, mimetype } = await fetchMediaOrJson(API_URL);

            await sock.sendMessage(
                m.chat,
                {
                    image: buffer,
                    mimetype,
                    caption: `📸 *Nih PAP buat kamu, ${m.pushName}~*`
                },
                { quoted: m.raw }
            );

            await m.react("✅");
        } catch (err) {
            console.error("[PAP ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal mengambil PAP.\nAlasan: ${err.message}`);
        }
    }
};


