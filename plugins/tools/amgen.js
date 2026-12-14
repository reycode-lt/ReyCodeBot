const API_BASE = "https://api.monikalabs.web.id/tools/amgen";

function formatTanggalWIB(millis) {
    const num = Number(millis);
    if (!num || Number.isNaN(num)) return "-";
    return (
        new Date(num).toLocaleString("id-ID", {
            timeZone: "Asia/Jakarta",
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        }) + " WIB"
    );
}

function isValidEmail(str) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(str || "").trim());
}

function extractMagicLink(str) {
    const match = String(str || "").match(/https?:\/\/[^\s"'<>]+/i);
    return match ? match[0].trim() : null;
}

async function callAmgenApi(params) {
    const url = new URL(API_BASE);
    for (const [key, val] of Object.entries(params)) {
        if (val !== undefined && val !== null && val !== "") {
            url.searchParams.set(key, String(val));
        }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);

    try {
        const res = await fetch(url.toString(), {
            method: "GET",
            signal: controller.signal,
            headers: {
                "User-Agent": "Mozilla/5.0",
                "Accept": "application/json"
            }
        });

        const text = await res.text();
        let json;
        try {
            json = JSON.parse(text);
        } catch {
            throw new Error(`Respons API bukan JSON valid (HTTP ${res.status})`);
        }

        if (!res.ok || !json?.status || !json?.result?.success) {
            throw new Error(
                json?.result?.message ||
                json?.message ||
                `Gagal memproses permintaan (HTTP ${res.status})`
            );
        }

        return json;
    } catch (err) {
        if (err.name === "AbortError") {
            throw new Error("Koneksi ke server AMGen timeout (30 detik).");
        }
        throw err;
    } finally {
        clearTimeout(timeout);
    }
}

module.exports = {
    name: "Alight Motion Generator",
    command: ["amgen", "ampro", "alightmotion"],
    category: "Tools",

    async run(sock, m, { text, prefix, command }) {
        const rawInput = String(text || "").trim();

        if (!rawInput) {
            return m.reply(
                `🎬 *ALIGHT MOTION PRO GENERATOR*\n\n` +
                `*1. Kirim Magic Link:*\n` +
                `• *${prefix + command} email@gmail.com*\n\n` +
                `*2. Verifikasi Link:*\n` +
                `• *${prefix + command} verif email@gmail.com,link_verifikasi*`
            );
        }

        const isVerifMode = /^verif\b/i.test(rawInput);

        await m.react("⏳");

        try {
            // MODE VERIFIKASI: .amgen verif email,link
            if (isVerifMode) {
                const payload = rawInput.replace(/^verif\b[:\s]*/i, "").trim();
                const parts = payload.includes(",")
                    ? payload.split(",").map((s) => s.trim())
                    : payload.includes("|")
                        ? payload.split("|").map((s) => s.trim())
                        : payload.split(/\s+/).map((s) => s.trim());

                const email = parts.find((p) => isValidEmail(p)) || "";
                const link = extractMagicLink(parts.slice(1).join(" ") || payload);

                if (!email || !link) {
                    await m.react("❌");
                    return m.reply(
                        `❌ Format verifikasi salah!\n` +
                        `Gunakan format:\n` +
                        `*${prefix + command} verif email@gmail.com,link_verifikasi*`
                    );
                }

                const data = await callAmgenApi({
                    action: "veriflink",
                    email,
                    link
                });

                const resData = data.result || {};
                const subDetail = resData.response?.result || {};
                const statusValid = subDetail.valid ? "Aktif ✅" : "Tidak Valid ❌";
                const autoRenew = subDetail.autoRenewing ? "Ya" : "Tidak";

                const caption =
                    `✅ *ALIGHT MOTION PRO AKTIF*\n\n` +
                    `📧 *Email*        : ${resData.email || email}\n` +
                    `📦 *Paket*        : ${resData.subscription || "-"}\n` +
                    `🧾 *Order ID*     : \`${resData.orderId || "-"}\`\n` +
                    `🔗 *Link Status*  : ${subDetail.accountLinkStatus || "-"}\n` +
                    `🛡️ *Validitas*    : ${statusValid}\n` +
                    `🔄 *Auto Renew*   : ${autoRenew}\n` +
                    `📅 *Mulai*        : ${formatTanggalWIB(subDetail.startTimeMillis)}\n` +
                    `⏳ *Berakhir*     : ${formatTanggalWIB(subDetail.expiryTimeMillis)}\n\n` +
                    `_Silakan login pada aplikasi Alight Motion menggunakan email tersebut._`;

                await m.react("✅");
                return m.reply(caption);
            }

            // MODE KIRIM LINK: .amgen email
            const email = rawInput.split(/\s+/)[0].trim();
            if (!isValidEmail(email)) {
                await m.react("❌");
                return m.reply(
                    `❌ Format email tidak valid!\n` +
                    `Contoh:\n` +
                    `• *${prefix + command} email@gmail.com*\n` +
                    `• *${prefix + command} verif email@gmail.com,link_verifikasi*`
                );
            }

            const data = await callAmgenApi({
                action: "sendlink",
                email
            });

            const resData = data.result || {};
            const caption =
                `📩 *MAGIC LINK TERKIRIM*\n\n` +
                `📧 *Email*  : ${resData.email || email}\n` +
                `ℹ️ *Status* : ${resData.message || "Magic link berhasil dikirim ke email."}\n\n` +
                `*Langkah Verifikasi:*\n` +
                `Salin link dari email lalu ketik:\n` +
                `*${prefix + command} verif ${email},<link_verifikasi>*`;

            await m.react("✅");
            return m.reply(caption);
        } catch (err) {
            console.error("[AMGEN ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal memproses AMGen:\n${err.message || String(err)}`);
        }
    }
};


