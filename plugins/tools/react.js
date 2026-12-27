const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseChannelLink(link) {
  const match = String(link || "").match(/whatsapp\.com\/channel\/([A-Za-z0-9]+)(?:\/(\d+))?/i);
  if (!match) return null;
  return { invite: match[1], postId: match[2] || null };
}

module.exports = {
  command: ["react", "reactch", "rch"],
  category: "tools",
  description: "Kirim reaksi emoji ke postingan channel WhatsApp. Contoh: .react link,🔥,❤️",
  owner: true,
  run: async (sock, m, args, ctx) => {
    const jid = m.key.remoteJid;
    const reply = (text) => sock.sendMessage(jid, { text }, { quoted: m });
    let input = "";
    if (Array.isArray(args)) input = args.join(" ").trim();
    else if (args && typeof args === "object") input = String(args.text || args.query || args.q || "").trim();
    else input = String(args || "").trim();
    if (!input && ctx && typeof ctx === "object") {
      input = String(ctx.text || ctx.args || ctx.query || ctx.q || "").trim();
    }
    if (!input) {
      const raw =
        m.message?.extendedTextMessage?.text ||
        m.message?.conversation ||
        m.text ||
        m.body ||
        "";
      input = String(raw).replace(/^\S+\s*/, "").trim();
    }

    if (!input) {
      return reply("Contoh: .react https://whatsapp.com/channel/xxx/123,🔥,❤️");
    }

    const parts = input.split(",").map((part) => part.trim()).filter(Boolean);
    const parsed = parseChannelLink(parts[0]);
    const emojis = parts.slice(1);

    if (!parsed) {
      return reply("Link channel tidak valid. Contoh: .react https://whatsapp.com/channel/xxx/123,🔥");
    }
    if (!parsed.postId) {
      return reply("Link-nya belum ada nomor postingannya. Buka postingan channel-nya, salin link postingan itu, contoh: https://whatsapp.com/channel/xxx/123");
    }
    if (!emojis.length) {
      return reply("Emoji-nya belum ada. Contoh: .react link,🔥,❤️");
    }

    try {
      let metadata = null;
      try {
        metadata = await sock.newsletterMetadata("invite", parsed.invite);
      } catch {
        const vars = {
          input: { key: parsed.invite, type: "INVITE", view_role: "GUEST" },
          fetch_viewer_metadata: true,
          fetch_full_image: true,
          fetch_creation_time: true,
        };
        const res = await sock.query({
          tag: "iq",
          attrs: { id: sock.generateMessageTag(), type: "get", xmlns: "w:mex", to: "s.whatsapp.net" },
          content: [{
            tag: "query",
            attrs: { query_id: "6563316087068696" },
            content: Buffer.from(JSON.stringify({ variables: vars })),
          }],
        });
        const child = (Array.isArray(res?.content) ? res.content : []).find((c) => c.tag === "result");
        const raw = Buffer.isBuffer(child?.content) ? child.content.toString("utf8") : String(child?.content || "");
        const id = (raw.match(/120363\d{10,}/) || [])[0] || "";
        if (!id) throw new Error("Channel tidak ditemukan.");
        metadata = { id: `${id}@newsletter`, name: "" };
      }
      const channelJid = String(metadata.id).includes("@") ? metadata.id : `${metadata.id}@newsletter`;

      try {
        await sock.newsletterFollow(channelJid);
      } catch (e) {}

      const hasil = [];
      for (const emoji of emojis) {
        try {
          await sock.newsletterReactMessage(channelJid, parsed.postId, emoji);
          hasil.push(`${emoji} terkirim`);
        } catch (e) {
          hasil.push(`${emoji} gagal: ${e.message || e}`);
        }
        await delay(1500);
      }

      return reply(`React channel ${metadata.name || channelJid} postingan ${parsed.postId}:\n${hasil.join("\n")}`);
    } catch (e) {
      return reply(`Gagal react channel: ${e.message || e}`);
    }
  },
};

