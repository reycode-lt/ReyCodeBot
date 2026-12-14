const {
    startJadiBot,
    stopJadiBot,
    listJadiBot,
    sanitizePairingCode,
    normalizePhoneNumber
} = require("../../lib/jadibot");
const { resolveUserJid } = require("../../system/helper");

module.exports = {
    name: "JadiBot Clone",
    command: ["jadibot", "stopjadibot", "deljadibot", "listjadibot"],
    category: "Premium",
    premiumOnly: true,

    async run(sock, m, { text, command, prefix, isOwner }) {
        if (sock.isJadiBot) {
            return m.reply("❌ Perintah JadiBot hanya dapat dijalankan melalui bot utama.");
        }

        const senderResolved = resolveUserJid(sock, m.sender);
        const senderNum = normalizePhoneNumber(senderResolved);

        // ==========================================
        // 1. LIST JADIBOT AKTIF
        // ==========================================
        if (command === "listjadibot") {
            const active = listJadiBot();
            if (!active.length) {
                return m.reply("📋 Belum ada sesi *JadiBot* yang aktif saat ini.");
            }

            // User Premium hanya melihat sesi miliknya sendiri; Owner melihat semua sesi
            const visibleList = isOwner
                ? active
                : active.filter((item) => item.number === senderNum);

            if (!visibleList.length) {
                return m.reply("📋 Kamu tidak memiliki sesi *JadiBot* yang aktif saat ini.");
            }

            const lines = visibleList.map((item, idx) => {
                const uptimeMin = Math.max(1, Math.floor((Date.now() - item.startedAt) / 60000));
                return (
                    `${idx + 1}. *@${item.number}*\n` +
                    `   • Status: ${item.status}\n` +
                    `   • Code: \`${item.customCode}\` • Aktif: ${uptimeMin} menit`
                );
            });

            return m.reply(
                `╭━━━〔 *DAFTAR JADIBOT AKTIF* 〕━━━╮\n` +
                `┃ Total: *${visibleList.length} Sesi*\n` +
                `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` +
                lines.join("\n\n"),
                { mentions: visibleList.map((a) => `${a.number}@s.whatsapp.net`) }
            );
        }

        // ==========================================
        // 2. STOP / HAPUS SESI JADIBOT
        // ==========================================
        if (command === "stopjadibot" || command === "deljadibot") {
            const inputNum = normalizePhoneNumber(text);

            if (!isOwner && inputNum && inputNum !== senderNum) {
                return m.reply("❌ User *Premium* hanya dapat menghentikan sesi JadiBot miliknya sendiri.");
            }

            const targetNum = isOwner && inputNum ? inputNum : senderNum;
            if (!targetNum) {
                return m.reply(
                    `❌ Masukkan nomor JadiBot yang ingin dihentikan.\nContoh: *${prefix + command} 6287891422607*`
                );
            }

            await m.react("⏳");
            const res = await stopJadiBot(targetNum, true);
            if (!res.success) {
                await m.react("❌");
                return m.reply(`❌ ${res.reason}`);
            }

            await m.react("✅");
            return m.reply(
                `🛑 *Sesi JadiBot Dihentikan!*\n\n` +
                `• *Nomor:* @${res.number}\n` +
                `• *Status:* Sesi dihapus & perangkat diputuskan`,
                { mentions: [`${res.number}@s.whatsapp.net`] }
            );
        }

        // ==========================================
        // 3. START / PAIR JADIBOT (.jadibot CUSTOM,NOMOR)
        // ==========================================
        try {
            let customCode = "REYCODE1";
            let rawTargetNumber = "";

            const cleanInput = String(text || "").trim();

            if (cleanInput.includes(",")) {
                const [leftPart, rightPart] = cleanInput.split(",").map((s) => s.trim());
                customCode = sanitizePairingCode(leftPart || "REYCODE1");
                rawTargetNumber = rightPart || "";
            } else if (cleanInput) {
                const parts = cleanInput.split(/\s+/);
                if (parts.length >= 2) {
                    customCode = sanitizePairingCode(parts[0]);
                    rawTargetNumber = parts[1];
                } else {
                    const asNum = normalizePhoneNumber(parts[0]);
                    if (asNum) {
                        rawTargetNumber = asNum;
                        customCode = "REYCODE1";
                    } else {
                        customCode = sanitizePairingCode(parts[0]);
                    }
                }
            }

            if (!rawTargetNumber) {
                rawTargetNumber = senderNum;
            }

            const targetNumber = normalizePhoneNumber(rawTargetNumber);
            if (!targetNumber) {
                return m.reply(
                    `🤖 *JADIBOT (CLONE WHATSAPP BOT)*\n` +
                    `_(Khusus User Premium & Owner)_\n\n` +
                    `Format penggunaan:\n` +
                    `• *${prefix}jadibot CUSTOM,NOMOR*\n` +
                    `• *${prefix}jadibot NOMOR* (default code: \`REYCODE1\`)\n` +
                    `• *${prefix}jadibot* (otomatis ke nomor kamu)\n\n` +
                    `Contoh:\n` +
                    `• *${prefix}jadibot REYCLOUD,6287891422607*\n` +
                    `• *${prefix}jadibot 6287891422607*\n\n` +
                    `Perintah lainnya:\n` +
                    `• *${prefix}listjadibot* — Cek sesi clone aktif\n` +
                    `• *${prefix}stopjadibot* — Hentikan sesi clone`
                );
            }

            // User Premium (non-Owner) hanya diperbolehkan menautkan nomornya sendiri
            if (!isOwner && senderNum && targetNumber !== senderNum) {
                return m.reply(
                    `❌ Akses *Premium* hanya bisa menautkan JadiBot ke nomor kamu sendiri (*${senderNum}*).\n` +
                    `Gunakan *${prefix}jadibot ${customCode},${senderNum}*`
                );
            }

            await m.react("⏳");

            await startJadiBot({
                phoneNumber: targetNumber,
                customCode,
                parentSock: sock,
                notifyChat: m.chat,
                ownerJid: `${targetNumber}@s.whatsapp.net`,
                isRestore: false
            });

            await m.react("✅");
        } catch (err) {
            console.error("[JADIBOT CMD ERROR]", err);
            await m.react("❌");
            return m.reply(`❌ Gagal memulai JadiBot:\n${err.message || String(err)}`);
        }
    }
};


