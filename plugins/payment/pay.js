const PAYMENT_METHODS = [
    {
        type: "payment_account",
        payment_account: {
            account_type: "bank_account",
            identifier_type: "id_account_number",
            identifier_value: "7367571106",
            institution_name: "Bank Syariah Indonesia",
            beneficiary_name: "Raihan"
        }
    },
    {
        type: "payment_account",
        payment_account: {
            account_type: "digital_wallet",
            identifier_type: "phone_number",
            identifier_value: "81260512743",
            institution_name: "DANA",
            beneficiary_name: "Rey"
        }
    },
    {
        type: "payment_account",
        payment_account: {
            account_type: "digital_wallet",
            identifier_type: "phone_number",
            identifier_value: "87796862524",
            institution_name: "GoPay",
            beneficiary_name: "ReyCode"
        }
    }
];

const COOLDOWN_MS = 5000;
const cooldownUntil = new Map();

function formatRupiah(amount) {
    return "Rp" + Number(amount || 0).toLocaleString("id-ID");
}

function parseAmount(raw) {
    const value = String(raw || "").trim().toLowerCase().replace(/^rp\.?\s*/, "");
    const match = value.match(/^([\d.,]+)\s*(rb|ribu|k|jt|juta)?$/);
    if (!match) return 0;
    let number = match[1];
    const suffix = match[2] || "";
    if (suffix) {
        number = number.replace(/\./g, "").replace(",", ".");
    } else if (/^\d{1,3}(\.\d{3})+$/.test(number)) {
        number = number.replace(/\./g, "");
    } else {
        number = number.replace(",", ".");
    }
    let amount = Number(number);
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    if (suffix === "rb" || suffix === "ribu" || suffix === "k") amount *= 1000;
    if (suffix === "jt" || suffix === "juta") amount *= 1000000;
    return Math.round(amount);
}

function makeReferenceId() {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let id = "REY";
    for (let i = 0; i < 10; i++) {
        id += chars[Math.floor(Math.random() * chars.length)];
    }
    return id;
}

module.exports = {
    name: "Pay",
    command: ["pay", "bayar"],
    category: "Payment",
    description: "Kirim tombol pembayaran BSI, DANA, dan GoPay",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        const input = String(text || "").trim();
        const parts = input.split(/\s+/).filter(Boolean);
        const amount = parseAmount(parts[0]);
        if (!input || !amount || amount < 100 || amount > 100000000) {
            return m.reply(
                "💳 *Pembayaran*\n\n" +
                "Ketik nominalnya ya.\n" +
                "Contoh: *" + prefix + command + " 15000*\n" +
                "Pakai keterangan: *" + prefix + command + " 15000 Jasa edit video*\n" +
                "Format singkat juga bisa: *" + prefix + command + " 15rb Jasa edit video*"
            );
        }
        const description = (parts.slice(1).join(" ").trim() || "Pembayaran").slice(0, 80);
        const key = m.sender || m.chat;
        const now = Date.now();
        if ((cooldownUntil.get(key) || 0) > now) {
            return m.reply("⏳ Tunggu sebentar ya, jangan spam.");
        }
        cooldownUntil.set(key, now + COOLDOWN_MS);
        const referenceId = makeReferenceId();
        const buttonParams = {
            currency: "IDR",
            payment_type: "upr",
            total_amount: {
                value: amount * 100,
                offset: 100
            },
            reference_id: referenceId,
            type: "physical-goods",
            order: {
                status: "pending",
                order_type: "PAYMENT_REQUEST"
            },
            payment_settings: PAYMENT_METHODS,
            share_payment_status: false,
            is_soft_deleted: false
        };
        try {
            await sock.relayMessage(m.chat, {
                interactiveMessage: {
                    header: {
                        title: "Pembayaran ReyCode"
                    },
                    body: {
                        text: description + "\nTotal: " + formatRupiah(amount)
                    },
                    footer: {
                        text: "ReyCodeDGTL • " + referenceId
                    },
                    nativeFlowMessage: {
                        buttons: [
                            {
                                name: "review_and_pay",
                                buttonParamsJson: JSON.stringify(buttonParams)
                            }
                        ]
                    }
                }
            }, {});
        } catch (err) {
            console.error("[PAY ERROR]", err);
            const lines = PAYMENT_METHODS.map((method) => {
                const account = method.payment_account;
                return "• *" + account.institution_name + "*: " + account.identifier_value + " a.n. " + account.beneficiary_name;
            });
            await m.reply(
                "💳 *Pembayaran*\n\n" +
                description + "\n" +
                "Total: *" + formatRupiah(amount) + "*\n\n" +
                lines.join("\n") + "\n\n" +
                "Ref: " + referenceId
            );
        }
    }
};
