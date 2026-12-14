const https = require("https");
const crypto = require("crypto");

const EKSPEDISI_MAP = {
    "shopee-express": "SPX",
    "spx": "SPX",
    "ninja": "NINJA",
    "lion-parcel": "LIONPARCEL",
    "lion": "LIONPARCEL",
    "pos-indonesia": "POS",
    "pos": "POS",
    "tiki": "TIKI",
    "acommerce": "ACOMMERCE",
    "gtl-goto-logistics": "GTL",
    "paxel": "PAXEL",
    "sap-express": "SAP",
    "sap": "SAP",
    "indah-logistik-cargo": "INDAH",
    "indah": "INDAH",
    "lazada-express-lex": "LEX",
    "lex": "LEX",
    "lazada-logistics": "LEL",
    "janio-asia": "JANIO",
    "jet-express": "JETEXPRESS",
    "pcp-express": "PCP",
    "pt-ncs": "NCS",
    "ncs": "NCS",
    "nss-express": "NSS",
    "grab-express": "GRAB",
    "rcl-red-carpet-logistics": "RCL",
    "qrim-express": "QRIM",
    "ark-xpress": "ARK",
    "standard-express-lwe": "LWE",
    "luar-negeri-bea-cukai": "BEACUKAI",
    "beacukai": "BEACUKAI"
};

function createTimers(resi) {
    try {
        const key = Buffer.from("79540e250fdb16afac03e19c46dbdeb3", "hex");
        const iv = Buffer.from("eb2bb9425e81ffa942522e4414e95bd0", "hex");
        const cipher = crypto.createCipheriv("aes-128-cbc", key, iv);
        let encrypted = cipher.update(resi, "utf8", "base64");
        encrypted += cipher.final("base64");
        return encrypted;
    } catch {
        return null;
    }
}

function httpRequest(url, options = {}, body = null) {
    return new Promise((resolve, reject) => {
        const parsed = new URL(url);
        const req = https.request(
            {
                hostname: parsed.hostname,
                path: parsed.pathname + parsed.search,
                method: options.method || "GET",
                timeout: 30000,
                headers: {
                    "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Mobile Safari/537.36",
                    ...(options.headers || {})
                }
            },
            (res) => {
                let data = "";
                res.on("data", (chunk) => {
                    data += chunk;
                });
                res.on("end", () => {
                    resolve({ statusCode: res.statusCode, headers: res.headers, body: data });
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Request timeout.")));
        req.on("error", reject);
        if (body) req.write(body);
        req.end();
    });
}

function decodeHtml(str = "") {
    return String(str)
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&quot;/gi, "\"")
        .replace(/&#039;/gi, "'")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/\s+/g, " ")
        .trim();
}

function getInputValue(html, name) {
    const regex = new RegExp(`<input[^>]*name=["']${name}["'][^>]*value=["']([^"']*)["']|<input[^>]*value=["']([^"']*)["'][^>]*name=["']${name}["']`, "i");
    const match = html.match(regex);
    return match ? (match[1] || match[2] || "") : "";
}

async function cekresi(noresi, ekspedisi) {
    try {
        if (!noresi) throw new Error("Nomor resi kosong!");
        if (!EKSPEDISI_MAP[ekspedisi]) {
            const listUtama = [
                "shopee-express", "ninja", "lion-parcel", "pos-indonesia",
                "tiki", "paxel", "sap-express", "indah-logistik-cargo",
                "lazada-express-lex", "grab-express", "luar-negeri-bea-cukai"
            ];
            throw new Error(`Ekspedisi tidak dikenali!\n\nContoh kode ekspedisi:\n${listUtama.join(", ")}`);
        }

        const cleanResi = noresi.toUpperCase().replace(/\s/g, "");
        const homeRes = await httpRequest("https://cekresi.com/");
        const cookies = Array.isArray(homeRes.headers["set-cookie"])
            ? homeRes.headers["set-cookie"].map((c) => c.split(";")[0]).join("; ")
            : "";

        const viewstate = getInputValue(homeRes.body, "viewstate");
        const secretKey = getInputValue(homeRes.body, "secret_key");
        const timers = createTimers(cleanResi);

        const payload = new URLSearchParams({
            viewstate,
            secret_key: secretKey,
            e: EKSPEDISI_MAP[ekspedisi],
            noresi: cleanResi,
            timers: timers || ""
        }).toString();

        const postRes = await httpRequest(
            `https://apa2.cekresi.com/cekresi/resi/initialize.php?ui=e0ad7e971ce77822056ba7a155f85c11&p=1&w=${Math.random().toString(36).substring(7)}`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded",
                    "Content-Length": Buffer.byteLength(payload),
                    Referer: "https://cekresi.com/",
                    Origin: "https://cekresi.com",
                    ...(cookies ? { Cookie: cookies } : {})
                }
            },
            payload
        );

        const html = postRes.body;
        const result = {
            success: false,
            message: "",
            data: {
                resi: cleanResi,
                ekspedisi: "",
                ekspedisiCode: EKSPEDISI_MAP[ekspedisi],
                status: "-",
                tanggalKirim: "-",
                lastPosition: "-",
                shareLink: "",
                history: []
            }
        };

        const successMatch = html.match(/<div[^>]*class=["'][^"']*alert-success[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
        if (successMatch) {
            result.success = true;
            result.message = decodeHtml(successMatch[1]);

            const expMatch = html.match(/id=["']nama_expedisi["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
            if (expMatch) result.data.ekspedisi = decodeHtml(expMatch[1]);

            const lastPosMatch = html.match(/id=["']last_position["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
            if (lastPosMatch) result.data.lastPosition = decodeHtml(lastPosMatch[1]);

            const linkMatch = html.match(/id=["']linkcekresi["'][^>]*value=["']([^"']*)["']/i);
            if (linkMatch) result.data.shareLink = linkMatch[1];

            const trMatches = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
            for (const tr of trMatches) {
                const tds = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => decodeHtml(m[1]));
                if (tds.length >= 3) {
                    if (tds[0] === "Tanggal Pengiriman" && tds[2]) result.data.tanggalKirim = tds[2];
                    if (tds[0] === "Status" && tds[2]) result.data.status = tds[2];
                } else if (tds.length === 2 && tds[0] && tds[1] && !/tanggal|keterangan|history/i.test(tds[0])) {
                    result.data.history.push({
                        tanggal: tds[0],
                        keterangan: tds[1]
                    });
                }
            }
        } else {
            const errorMatch = html.match(/<div[^>]*class=["'][^"']*alert-(?:danger|warning)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
            result.message = errorMatch
                ? decodeHtml(errorMatch[1])
                : "Resi tidak ditemukan atau tidak dapat mengambil informasi resi.";
        }

        return result;
    } catch (e) {
        return {
            success: false,
            message: e.message,
            data: null
        };
    }
}

module.exports = {
    name: "Cek Resi Paket",
    command: ["cekresi", "resi"],
    category: "Tools",

    async run(sock, m, { text, prefix, command }) {
        try {
            if (!text || !text.includes("|")) {
                return m.reply(
                    `📦 *CEK RESI EKSPEDISI*\n\n` +
                    `Format:\n` +
                    `• *${prefix + command} <no_resi>|<ekspedisi>*\n\n` +
                    `Contoh:\n` +
                    `• *${prefix + command} SPXID054330680586|shopee-express*\n` +
                    `• *${prefix + command} 1234567890|ninja*`
                );
            }

            const [resi, ekspedisi] = text.split("|").map((v) => v.trim().toLowerCase());
            if (!resi || !ekspedisi) {
                return m.reply(`❌ Format salah!\nContoh: *${prefix + command} SPXID054330680586|shopee-express*`);
            }

            await m.react("⏳");

            const result = await cekresi(resi, ekspedisi);

            if (!result.success) {
                await m.react("❌");
                return m.reply(`❌ *Gagal Cek Resi*\n\n${result.message}`);
            }

            await m.react("✅");

            const historyText = result.data.history.length
                ? result.data.history.map((h) => `• *${h.tanggal}*\n  _${h.keterangan}_`).join("\n")
                : "• Belum ada riwayat perjalanan.";

            const hasil =
                `╭━━━〔 *HASIL CEK RESI* 〕━━━╮\n` +
                `┃ 📦 *No Resi*   : ${result.data.resi}\n` +
                `┃ 🚚 *Ekspedisi* : ${result.data.ekspedisi || result.data.ekspedisiCode}\n` +
                `┃ 📋 *Status*    : ${result.data.status}\n` +
                `┃ 📅 *Tgl Kirim* : ${result.data.tanggalKirim}\n` +
                `┃ 📍 *Posisi*    : ${result.data.lastPosition}\n` +
                `╰━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                `📜 *RIWAYAT PENGIRIMAN:*\n${historyText}` +
                (result.data.shareLink ? `\n\n🔗 *Link:* ${result.data.shareLink}` : "");

            return m.reply(hasil);
        } catch (err) {
            console.error("[CEKRESI ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Terjadi kesalahan: ${err.message}`);
        }
    }
};


