const scraper = require("../../lib/scraper");

const cooldown = new Map();

function usage(prefix, command) {
    return (
        `🕷️ *SCRAPER GENERIK*\n\n` +
        `Format:\n` +
        `• *${prefix + command} <link>,home*\n` +
        `• *${prefix + command} <link>,search <kata>*\n` +
        `• *${prefix + command} <link>,download*\n` +
        `• *${prefix + command} <link>,home,search,download <kata>*\n` +
        `• *${prefix + command} <link>,code,home,search,download*\n\n` +
        `Contoh:\n` +
        `• *${prefix + command} https://example.com,home*\n` +
        `• *${prefix + command} https://id.wikipedia.org,search kucing*\n` +
        `• *${prefix + command} https://example.com,code,home,search,download*\n\n` +
        `Hanya situs publik biasa. Situs dewasa, host lokal/IP privat, dan halaman login/paywall tidak didukung.`
    );
}

function formatItems(items, emptyText) {
    if (!items?.length) return emptyText;
    return items.map((item, index) => `${index + 1}. *${item.title}*\n${item.url}`).join("\n\n");
}

module.exports = {
    name: "Scraper Generik",
    command: ["scrape", "scraper", "scrap"],
    category: "Tools",
    ownerOnly: true,
    async run(sock, m, { text, prefix, command }) {
        const input = scraper.parseInput(text || m.quoted?.text || "");
        if (!input.url) return m.reply(usage(prefix, command));
        const sender = m.sender || m.chat;
        const last = cooldown.get(sender) || 0;
        if (Date.now() - last < 8000) return m.reply("⏳ Tunggu sebentar, scrape sebelumnya baru jalan.");
        cooldown.set(sender, Date.now());
        await m.react("⏳");
        try {
            await scraper.assertSafeUrl(input.url);
            if (input.extraUrl) await scraper.assertSafeUrl(input.extraUrl);
            const sections = [`🕷️ *SCRAPER GENERIK*\n🌐 ${input.url}`];
            for (const action of input.actions) {
                if (action === "code") continue;
                if (action === "home") {
                    const result = await scraper.scrapeHome(input.url);
                    sections.push(
                        `🏠 *HOME*\n📌 *${result.title}*` +
                        (result.description ? `\n${result.description}` : "") +
                        `\n\n${formatItems(result.items, "Tidak ada daftar link/konten yang terbaca dari halaman ini.")}`
                    );
                }
                if (action === "info") {
                    const result = await scraper.scrapeInfo(input.url);
                    sections.push(
                        `ℹ️ *INFO*\n📌 *${result.title}*` +
                        (result.description ? `\n${result.description}` : "") +
                        (result.headings.length ? `\n\n*Heading:*\n${result.headings.map((heading) => `• ${heading}`).join("\n")}` : "") +
                        `\n\n🔎 Pola search: ${result.searchUrl}`
                    );
                }
                if (action === "search") {
                    const result = await scraper.scrapeSearch(input.url, input.query);
                    if (result.needsQuery) {
                        sections.push(
                            `🔎 *SEARCH*\nButuh kata kunci.\nContoh: *${prefix + command} ${input.url},search kucing*\nPola terdeteksi: ${result.searchUrl}`
                        );
                    } else {
                        sections.push(
                            `🔎 *SEARCH: ${result.query}*\n${result.searchUrl}\n\n` +
                            formatItems(result.items, "Tidak ada hasil yang terbaca. Situsnya mungkin pakai JavaScript/login atau pola search berbeda.")
                        );
                    }
                }
                if (action === "download") {
                    const target = input.extraUrl || input.url;
                    const result = await scraper.scrapeDownload(target);
                    sections.push(
                        `📥 *DOWNLOAD*\n📌 *${result.title}*\n${result.url}\n\n` +
                        formatItems(result.items, "Tidak ada link download/media publik yang terbaca dari halaman ini.")
                    );
                }
            }
            let output = sections.join("\n\n━━━━━━━━━━━━━━\n\n");
            if (output.length > 12000) output = output.slice(0, 12000) + "\n\n...hasil dipotong, persempit aksinya.";
            await m.reply(output);
            if (input.actions.includes("code")) {
                const code = scraper.generateCode(input.url, input.actions);
                await sock.sendMessage(m.chat, {
                    document: Buffer.from(code, "utf8"),
                    fileName: "scrape.js",
                    mimetype: "application/javascript",
                    caption:
                        `💻 *CODE SCRAPER*\n\nInstall:\nnpm i axios cheerio\n\nCara run:\n` +
                        `node scrape.js home\nnode scrape.js search kucing\nnode scrape.js download`
                }, { quoted: m.raw });
            }
            await m.react("✅");
        } catch (error) {
            console.error("[SCRAPE ERROR]", error);
            await m.react("❌");
            return m.reply(`❌ Gagal scrape:\n${error.message || String(error)}`);
        }
    }
};
