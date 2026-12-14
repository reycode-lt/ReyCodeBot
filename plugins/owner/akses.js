const {
    normalizeTargetNumber,
    normalizeTargetGroup,
    getAccessList,
    addAccess,
    delAccess,
    getGroupResellers,
    addGroupReseller,
    delGroupReseller
} = require("../../lib/akses");

const ROLE_MAP = {
    addowner: { role: "owner", action: "add", label: "Owner" },
    delowner: { role: "owner", action: "del", label: "Owner" },
    listowner: { role: "owner", action: "list", label: "Owner" },
    addprem: { role: "premium", action: "add", label: "Premium" },
    delprem: { role: "premium", action: "del", label: "Premium" },
    listprem: { role: "premium", action: "list", label: "Premium" },
    addreseller: { role: "reseller", action: "add", label: "Reseller" },
    addresseler: { role: "reseller", action: "add", label: "Reseller" },
    address: { role: "reseller", action: "add", label: "Reseller" },
    delreseller: { role: "reseller", action: "del", label: "Reseller" },
    delresseler: { role: "reseller", action: "del", label: "Reseller" },
    delress: { role: "reseller", action: "del", label: "Reseller" },
    listreseller: { role: "reseller", action: "list", label: "Reseller" },
    listresseler: { role: "reseller", action: "list", label: "Reseller" },
    listress: { role: "reseller", action: "list", label: "Reseller" },
    addgcress: { role: "gcreseller", action: "add", label: "Grup Reseller", isGroupRole: true },
    addgcreseller: { role: "gcreseller", action: "add", label: "Grup Reseller", isGroupRole: true },
    delgcress: { role: "gcreseller", action: "del", label: "Grup Reseller", isGroupRole: true },
    delgcreseller: { role: "gcreseller", action: "del", label: "Grup Reseller", isGroupRole: true },
    listgcress: { role: "gcreseller", action: "list", label: "Grup Reseller", isGroupRole: true },
    listgcreseller: { role: "gcreseller", action: "list", label: "Grup Reseller", isGroupRole: true }
};

module.exports = {
    name: "Manajemen Akses",
    command: Object.keys(ROLE_MAP),
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, command, prefix }) {
        const config = ROLE_MAP[command];
        if (!config) return;

        // ==========================================
        // 1. MANAJEMEN GRUP RESELLER (gcreseller.json)
        // ==========================================
        if (config.isGroupRole) {
            if (config.action === "list") {
                const list = getGroupResellers();
                if (!list.length) {
                    return m.reply("📋 Daftar *Grup Reseller* masih kosong.");
                }

                const lines = [];
                for (let i = 0; i < list.length; i++) {
                    const gJid = list[i];
                    let subject = "Nama Grup Tidak Diketahui";
                    try {
                        const meta = await sock.groupMetadata(gJid);
                        if (meta?.subject) subject = meta.subject;
                    } catch {}
                    lines.push(`${i + 1}. *${subject}*\n   └ \`${gJid}\``);
                }

                return m.reply(
                    `╭━━━〔 *DAFTAR GRUP RESELLER* 〕━━━╮\n` +
                    `${lines.join("\n\n")}\n` +
                    `╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n` +
                    `Total: *${list.length}* grup`
                );
            }

            const targetGroup = normalizeTargetGroup(m, text);
            if (!targetGroup) {
                return m.reply(
                    `❌ Jalankan perintah ini di dalam grup atau masukkan ID Grup!\n\n` +
                    `*Contoh:*\n` +
                    `• Ketik *${prefix}${command}* langsung di dalam grup target\n` +
                    `• ${prefix}${command} 120363012345678901@g.us`
                );
            }

            let groupName = targetGroup;
            try {
                const meta = await sock.groupMetadata(targetGroup);
                if (meta?.subject) groupName = meta.subject;
            } catch {}

            if (config.action === "add") {
                const res = addGroupReseller(targetGroup);
                if (!res.success) {
                    return m.reply(`⚠️ ${res.reason}\n• *Grup:* ${groupName}\n• *ID:* \`${targetGroup}\``);
                }

                await m.react("✅");
                return m.reply(
                    `✅ Berhasil menambahkan *${groupName}* sebagai *Grup Reseller*.\n` +
                    `• *ID Grup:* \`${res.groupJid}\`\n` +
                    `📁 Database: \`database/gcreseller.json\``
                );
            }

            if (config.action === "del") {
                const res = delGroupReseller(targetGroup);
                if (!res.success) {
                    return m.reply(`⚠️ ${res.reason}\n• *Grup:* ${groupName}\n• *ID:* \`${targetGroup}\``);
                }

                await m.react("🗑️");
                return m.reply(
                    `🗑️ Berhasil menghapus *${groupName}* dari daftar *Grup Reseller*.\n` +
                    `• *ID Grup:* \`${res.groupJid}\`\n` +
                    `📁 Database: \`database/gcreseller.json\``
                );
            }
            return;
        }

        // ==========================================
        // 2. MANAJEMEN USER (owner, premium, reseller)
        // ==========================================
        if (config.action === "list") {
            const list = getAccessList(config.role);
            if (!list.length) {
                return m.reply(`📋 Daftar *${config.label}* masih kosong.`);
            }

            const mentions = list.map((num) => `${num}@s.whatsapp.net`);
            const formatted = list.map((num, i) => `${i + 1}. @${num}`).join("\n");

            return m.reply(
                `╭━━━〔 *DAFTAR ${config.label.toUpperCase()}* 〕━━━╮\n` +
                `${formatted}\n` +
                `╰━━━━━━━━━━━━━━━━━━━━━━╯\n` +
                `Total: *${list.length}* pengguna`,
                { mentions }
            );
        }

        const targetNumber = normalizeTargetNumber(m, text, sock);
        if (!targetNumber) {
            return m.reply(
                `❌ Masukkan nomor, tag target, atau reply pesan!\n\n` +
                `*Contoh:*\n` +
                `• ${prefix}${command} 628123456789\n` +
                `• ${prefix}${command} @user\n` +
                `• Reply pesan target lalu ketik *${prefix}${command}*`
            );
        }

        const targetJid = `${targetNumber}@s.whatsapp.net`;

        if (config.action === "add") {
            const res = addAccess(config.role, targetNumber);
            if (!res.success) {
                return m.reply(`⚠️ Gagal menambahkan @${targetNumber}: ${res.reason}`, {
                    mentions: [targetJid]
                });
            }

            await m.react("✅");
            return m.reply(
                `✅ Berhasil menambahkan @${targetNumber} sebagai *${config.label}*.\n` +
                `📁 Database: \`database/${config.role}.json\``,
                { mentions: [targetJid] }
            );
        }

        if (config.action === "del") {
            const res = delAccess(config.role, targetNumber);
            if (!res.success) {
                return m.reply(`⚠️ Gagal menghapus @${targetNumber}: ${res.reason}`, {
                    mentions: [targetJid]
                });
            }

            await m.react("🗑️");
            return m.reply(
                `🗑️ Berhasil menghapus @${targetNumber} dari daftar *${config.label}*.\n` +
                `📁 Database: \`database/${config.role}.json\``,
                { mentions: [targetJid] }
            );
        }
    }
};


