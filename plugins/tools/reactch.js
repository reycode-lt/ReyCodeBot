const LINK_REGEX = /(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([\w-]+)(?:\/(\d+))?/i;

module.exports = {
    name: "React Channel",
    command: ["reactchannel"],
    category: "Tools",
    description: "Kasih reaksi ke postingan channel WhatsApp",

    async run(sock, m, { text, prefix, command }) {
        const input = String(text || "").trim();
        const match = input.match(LINK_REGEX);
        const emoji = input.includes(",") ? input.split(",").pop().trim() : "";

        if (!match || !match[2] || !emoji) {
            return m.reply(
                `📢 *REACT CHANNEL*\n\n` +
                `Contoh:\n` +
                `• *${prefix + command} https://whatsapp.com/channel/xxx/123,🔥*\n\n` +
                `Link-nya harus link postingan channel ya, ada nomor postingannya.`
            );
        }

        const code = match[1];
        const serverId = match[2];

        await m.react("⏳").catch(() => {});
        try {
            const meta = await sock.newsletterMetadata("invite", code);
            const rawId = String(meta?.id || "");
            const jid = rawId.includes("@") ? rawId : `${rawId}@newsletter`;
            if (!rawId) throw new Error("Channel tidak ditemukan.");
            await sock.newsletterReactMessage(jid, serverId, emoji);
            await m.react("✅").catch(() => {});
            return m.reply(`✅ Reaksi ${emoji} terkirim ke postingan channel ${meta?.name || ""}`.trim());
        } catch (err) {
            console.error("[REACTCH ERROR]", err?.message || err);
            await m.react("❌").catch(() => {});
            return m.reply(`❌ Gagal react channel: ${err.message || String(err)}`);
        }
    }
};
