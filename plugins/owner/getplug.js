const fs = require("fs");
const path = require("path");

module.exports = {
    name: "Get/Delete Plugin",
    command: ["getp", "getplug", "getplugin", "getplugins", "delp", "delplug", "delplugin", "delplugins"],
    category: "Owner",
    ownerOnly: true,

    async run(sock, m, { text, prefix, command }) {
        try {
            const pluginDir = path.join(__dirname, "..");
            const isDelete = String(command || "").startsWith("del");
            const listPlugins = (dir, base = "") => {
                const out = [];
                if (!fs.existsSync(dir)) return out;
                for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                    const full = path.join(dir, entry.name);
                    const rel = base ? `${base}/${entry.name}` : entry.name;
                    if (entry.isDirectory()) out.push(...listPlugins(full, rel));
                    else if (entry.isFile() && entry.name.endsWith(".js")) out.push({ full, rel, name: entry.name });
                }
                return out;
            };

            if (!text) {
                const available = listPlugins(pluginDir);

                return m.reply(
                    `❌ *Masukkan nama plugin!*\n\n` +
                    `Contoh:\n` +
                    `• *${prefix + command} ping.js*\n` +
                    `• *${prefix + command} ping*\n\n` +
                    `📂 *Total Plugin:* ${available.length} file`
                );
            }

            let fileName = String(text).trim().split(/\s+/)[0];
            if (!fileName.endsWith(".js")) {
                fileName += ".js";
            }

            if (!/^[a-zA-Z0-9_\/-]+\.js$/.test(fileName) || fileName.includes("..")) {
                return m.reply(
                    `❌ *Nama plugin tidak valid!*\n\n` +
                    `Gunakan hanya huruf, angka, underscore (_), atau strip (-).`
                );
            }

            const allPlugins = listPlugins(pluginDir);
            const found = fileName.includes("/")
                ? allPlugins.find((item) => item.rel === fileName)
                : allPlugins.find((item) => item.name === fileName);
            if (!found) {
                throw new Error(`Plugin \`${fileName}\` tidak ditemukan!`);
            }
            const filePath = found.full;
            fileName = found.name;
            if (isDelete) {
                fs.unlinkSync(filePath);
                await m.react("✅");
                return m.reply(`🗑️ Plugin berhasil dihapus!\n\n📂 Lokasi: plugins/${found.rel}`);
            }

            await m.react("⏳");

            const code = fs.readFileSync(filePath, "utf8");
            const sourcePath = `plugins/${found.rel}`;

            try {
                await sock.sendMessage(m.chat, {
                    richMessage: {
                        richmsg: {
                            title: "ReyCodeBot",
                            text: `# ${fileName}\nSource: \`${sourcePath}\``,
                            code: {
                                language: "javascript",
                                code
                            },
                            tip: "richmessage",
                            suggestions: [
                                `getp ${fileName}`,
                                "menu",
                                "ping"
                            ],
                            footer: "ReyCodeBot"
                        }
                    }
                }, {
                    quoted: m.raw
                });
            } catch {
                if (code.length <= 3500) {
                    await m.reply(
                        `📂 *GET PLUGIN:* \`${fileName}\`\n📂 Source: ${sourcePath}\n\n` +
                        `\`\`\`javascript\n${code}\n\`\`\``
                    );
                } else {
                    await sock.sendMessage(
                        m.chat,
                        {
                            document: Buffer.from(code, "utf8"),
                            fileName,
                            mimetype: "application/javascript",
                            caption: `📂 Source code plugin: *${fileName}*\n📂 Source: ${sourcePath}`
                        },
                        { quoted: m.raw }
                    );
                }
            }

            await m.react("✅");
        } catch (err) {
            console.error("[GET PLUGIN ERROR]", err);
            await m.react("❌");

            return m.reply(
                `❌ *Gagal mengambil plugin!*\n\n${err.message}`
            );
        }
    }
};
