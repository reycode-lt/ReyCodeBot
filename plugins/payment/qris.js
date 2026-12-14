const MELDA_BASE_URL = "https://meldapay.com/api";
const DEFAULT_API_KEY = process.env.MELDAPAY_API_KEY || global.meldapayApiKey || "YOUR_API_KEY";

const POLL_INTERVAL_MS = 5000;
const MAX_POLL_DURATION_MS = 20 * 60 * 1000;
const activePollers = new Map();

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            method: options.method || "GET",
            signal: controller.signal,
            headers: {
                "Accept": "application/json",
                "User-Agent": "ReyCodeBot-MeldaPay/1.0",
                ...(options.headers || {})
            },
            ...(options.body ? { body: options.body } : {})
        });
        const text = await res.text();
        let data;
        try {
            data = JSON.parse(text);
        } catch {
            throw new Error(`Respon bukan JSON valid (HTTP ${res.status}): ${text.slice(0, 120)}`);
        }
        if (!res.ok) {
            throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
        }
        return data;
    } finally {
        clearTimeout(timer);
    }
}

function formatRupiah(num) {
    const value = Number(num || 0);
    return `Rp${value.toLocaleString("id-ID")}`;
}

async function createInvoice(amount, apiKey) {
    const endpoint =
        `${MELDA_BASE_URL}/invoice?apikey=${encodeURIComponent(apiKey)}` +
        `&amount=${encodeURIComponent(amount)}`;
    const data = await fetchJsonWithTimeout(endpoint, { method: "GET" }, 15000);
    if (data?.success === false) {
        throw new Error(data?.message || data?.error || "Gagal membuat invoice QRIS.");
    }
    if (!data?.invoice_id && !data?.qris_image && !data?.payment_link) {
        throw new Error("Data invoice dari MeldaPay tidak lengkap.");
    }
    return data;
}

async function checkInvoiceStatus(invoiceId, apiKey) {
    const endpoint =
        `${MELDA_BASE_URL}/invoice/status?apikey=${encodeURIComponent(apiKey)}` +
        `&invoice_id=${encodeURIComponent(invoiceId)}`;
    const data = await fetchJsonWithTimeout(endpoint, { method: "GET" }, 15000);
    if (data?.success === false) {
        throw new Error(data?.message || data?.error || "Gagal mengecek status invoice.");
    }
    return data;
}

async function cancelInvoice(invoiceId, apiKey) {
    const endpoint =
        `${MELDA_BASE_URL}/invoice/cancel?apikey=${encodeURIComponent(apiKey)}` +
        `&invoice_id=${encodeURIComponent(invoiceId)}`;
    const data = await fetchJsonWithTimeout(endpoint, { method: "POST" }, 15000);
    if (data?.success === false) {
        throw new Error(data?.error || data?.message || "Gagal membatalkan invoice.");
    }
    return data;
}

function stopPolling(invoiceId) {
    const key = String(invoiceId || "").trim();
    if (!key) return;
    const entry = activePollers.get(key);
    if (entry?.timer) {
        clearInterval(entry.timer);
    }
    activePollers.delete(key);
}

function startAutoCheckPolling(sock, m, invoiceId, apiKey) {
    const key = String(invoiceId || "").trim();
    if (!key) return;

    stopPolling(key);

    const startedAt = Date.now();
    const chatJid = m.chat;
    const senderJid = m.sender;
    const quotedRaw = m.raw;

    const timer = setInterval(async () => {
        if (!activePollers.has(key)) return;

        if (Date.now() - startedAt > MAX_POLL_DURATION_MS) {
            stopPolling(key);
            return;
        }

        try {
            const res = await checkInvoiceStatus(key, apiKey);
            const rawStatus = String(res?.status || "").toLowerCase();

            if (/^(paid|success|settled|completed)$/.test(rawStatus)) {
                stopPolling(key);

                const paidCaption =
                    `✅ *PEMBAYARAN QRIS DITERIMA (PAID)*\n\n` +
                    `🆔 *Invoice ID* : \`${res.invoice_id || key}\`\n` +
                    `📌 *Status*     : *PAID*\n` +
                    `💰 *Nominal*    : ${formatRupiah(res.amount)}\n` +
                    `🏷️ *Biaya Admin*: ${formatRupiah(res.fee)}\n` +
                    `💳 *Total Bayar*: *${formatRupiah(res.total)}*\n` +
                    `👤 *Pembayar*   : @${String(senderJid || "").split("@")[0]}`;

                await sock.sendMessage(
                    chatJid,
                    {
                        text: paidCaption,
                        mentions: senderJid ? [senderJid] : []
                    },
                    { quoted: quotedRaw }
                );
            } else if (/^(cancelled|canceled|expired|failed)$/.test(rawStatus)) {
                stopPolling(key);
            }
        } catch {
            // Abaikan error jaringan sementara agar polling tetap lanjut
        }
    }, POLL_INTERVAL_MS);

    activePollers.set(key, { timer, startedAt, chatJid, senderJid });
}

async function sendQrisWithCancelButton(sock, m, inv, caption, prefix) {
    const invoiceId = String(inv.invoice_id || "").trim();
    const cancelCommand = `${prefix}cancelqris ${invoiceId}`;

    if (inv.qris_image) {
        try {
            await sock.sendMessage(
                m.chat,
                {
                    image: { url: inv.qris_image },
                    caption,
                    footer: "ReyCodeBot • MeldaPay Auto-Check",
                    buttons: [
                        {
                            buttonId: cancelCommand,
                            buttonText: { displayText: "🚫 Batalkan Invoice" },
                            type: 1
                        }
                    ],
                    headerType: 4
                },
                { quoted: m.raw }
            );
            return;
        } catch {
            await sock.sendMessage(
                m.chat,
                {
                    image: { url: inv.qris_image },
                    caption: `${caption}\n\n_Ketik:_ *${cancelCommand}* _untuk membatalkan._`
                },
                { quoted: m.raw }
            );
            return;
        }
    }

    await sock.sendMessage(
        m.chat,
        {
            text: caption,
            footer: "ReyCodeBot • MeldaPay Auto-Check",
            buttons: [
                {
                    buttonId: cancelCommand,
                    buttonText: { displayText: "🚫 Batalkan Invoice" },
                    type: 1
                }
            ]
        },
        { quoted: m.raw }
    ).catch(async () => {
        await m.reply(`${caption}\n\n_Ketik:_ *${cancelCommand}* _untuk membatalkan._`);
    });
}

module.exports = {
    name: "QRIS MeldaPay",
    command: ["qris", "bayarqris", "cekqris", "statusqris", "cancelqris", "batalqris"],
    category: "Payment",

    async run(sock, m, { text, prefix, command }) {
        const apiKey = String(DEFAULT_API_KEY || "").trim();
        if (!apiKey || apiKey === "YOUR_API_KEY") {
            return m.reply(
                "⚠️ *API Key MeldaPay belum dikonfigurasi.*\n" +
                "Set `process.env.MELDAPAY_API_KEY` atau `global.meldapayApiKey` terlebih dahulu."
            );
        }

        const rawText = String(text || m.quoted?.text || "").trim();
        const isCancelCmd =
            /^(cancelqris|batalqris)$/i.test(command) ||
            /^(cancel|batal)\s+/i.test(rawText);
        const isCheckCmd =
            !isCancelCmd &&
            (/^(cekqris|statusqris)$/i.test(command) || /^(status|cek|check)\s+/i.test(rawText));

        await m.react("⏳");

        try {
            if (isCancelCmd) {
                const invoiceId = rawText
                    .replace(/^(cancel|batal)\s+/i, "")
                    .trim();

                if (!invoiceId) {
                    await m.react("❌");
                    return m.reply(
                        `🚫 *BATALKAN INVOICE QRIS*\n\n` +
                        `Contoh penggunaan:\n` +
                        `• *${prefix}cancelqris <invoice_id>*\n` +
                        `• *${prefix}qris cancel <invoice_id>*`
                    );
                }

                const res = await cancelInvoice(invoiceId, apiKey);
                stopPolling(invoiceId);

                const statusText = String(res.status || "cancelled").toUpperCase();
                await m.reply(
                    `🚫 *INVOICE QRIS DIBATALKAN*\n\n` +
                    `🆔 *Invoice ID* : \`${res.invoice_id || invoiceId}\`\n` +
                    `📌 *Status*     : *${statusText}*`
                );
                await m.react("✅");
                return;
            }

            if (isCheckCmd) {
                const invoiceId = rawText
                    .replace(/^(status|cek|check)\s+/i, "")
                    .trim();

                if (!invoiceId) {
                    await m.react("❌");
                    return m.reply(
                        `🧾 *CEK STATUS QRIS*\n\n` +
                        `Contoh penggunaan:\n` +
                        `• *${prefix}cekqris <invoice_id>*\n` +
                        `• *${prefix}qris status <invoice_id>*`
                    );
                }

                const res = await checkInvoiceStatus(invoiceId, apiKey);
                const statusText = String(res.status || "unknown").toUpperCase();
                const isPaid = /^(paid|success|settled|completed)$/i.test(String(res.status || ""));

                if (isPaid) {
                    stopPolling(invoiceId);
                }

                const caption =
                    `${isPaid ? "✅" : "⏳"} *STATUS INVOICE QRIS*\n\n` +
                    `🆔 *Invoice ID* : \`${res.invoice_id || invoiceId}\`\n` +
                    `📌 *Status*     : *${statusText}*\n` +
                    `💰 *Nominal*    : ${formatRupiah(res.amount)}\n` +
                    `🏷️ *Biaya Admin*: ${formatRupiah(res.fee)}\n` +
                    `💳 *Total Bayar*: *${formatRupiah(res.total)}*\n` +
                    `🕒 *Dibuat*     : ${res.created_at || "-"}\n` +
                    `⌛ *Expired*    : ${res.expired_at || "-"}\n` +
                    (res.payment_link ? `🔗 *Link Bayar* : ${res.payment_link}` : "");

                await m.reply(caption);
                await m.react(isPaid ? "✅" : "⏳");
                return;
            }

            const cleanAmount = parseInt(rawText.replace(/\D/g, ""), 10);
            if (!cleanAmount || cleanAmount <= 0) {
                await m.react("❌");
                return m.reply(
                    `💳 *BUAT TAGIHAN QRIS (MELDAPAY)*\n\n` +
                    `Contoh penggunaan:\n` +
                    `• *${prefix}qris 50000*\n` +
                    `• *${prefix}cekqris <invoice_id>*\n` +
                    `• *${prefix}cancelqris <invoice_id>*`
                );
            }

            const inv = await createInvoice(cleanAmount, apiKey);
            const invoiceId = String(inv.invoice_id || "").trim();

            const caption =
                `💳 *INVOICE QRIS BERHASIL DIBUAT*\n\n` +
                `🆔 *Invoice ID* : \`${invoiceId || "-"}\`\n` +
                `💰 *Nominal*    : ${formatRupiah(inv.amount)}\n` +
                `🏷️ *Biaya Admin*: ${formatRupiah(inv.fee)}\n` +
                `💳 *Total Bayar*: *${formatRupiah(inv.total)}*\n` +
                `⌛ *Expired*    : ${inv.expired_at || "-"}\n` +
                (inv.payment_link ? `🔗 *Link Bayar* : ${inv.payment_link}\n\n` : "\n") +
                `🔄 _Status pembayaran dicek otomatis setiap 5 detik..._`;

            await sendQrisWithCancelButton(sock, m, inv, caption, prefix);

            if (invoiceId) {
                startAutoCheckPolling(sock, m, invoiceId, apiKey);
            }

            await m.react("✅");
        } catch (err) {
            console.error("[QRIS MELDAPAY ERROR]", err);
            await m.react("❌");
            const msg = err?.name === "AbortError"
                ? "Koneksi ke server MeldaPay timeout."
                : (err.message || String(err));
            return m.reply(`❌ Gagal memproses QRIS:\n${msg}`);
        }
    }
};


