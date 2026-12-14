const { exec } = require("child_process");
const path = require("path");

const ROOT_DIR = path.join(__dirname, "../..");
const MAX_OUTPUT = 4000;

function runCommand(cmd) {
    return new Promise((resolve) => {
        exec(cmd, { cwd: ROOT_DIR, timeout: 30000, maxBuffer: 5 * 1024 * 1024 }, (err, stdout, stderr) => {
            resolve({ err, stdout: stdout || "", stderr: stderr || "" });
        });
    });
}

function formatResult(cmd, result) {
    const out = (result.stdout + (result.stderr ? `\n${result.stderr}` : "")).trim();
    const shown = out.length > MAX_OUTPUT ? out.slice(0, MAX_OUTPUT) + `\n... (dipotong, total ${out.length} karakter)` : out;
    const code = result.err ? (typeof result.err.code === "number" ? result.err.code : "error") : 0;
    return `💻 $ ${cmd}\n${code === 0 ? "✅" : `❌ exit ${code}`}\n\n${shown || "(tidak ada output)"}`;
}

module.exports = {
    name: "Exec",
    command: ["exec", "ex", "shell"],
    category: "Owner",
    ownerOnly: true,

    async before(sock, m, ctx) {
        const body = String(m.body || "");
        if (!body.startsWith("$ ") || !ctx?.isOwner) return false;
        const cmd = body.slice(2).trim();
        if (!cmd) return true;
        const result = await runCommand(cmd);
        await m.reply(formatResult(cmd, result)).catch(() => {});
        return true;
    },

    async run(sock, m) {
        const cmd = String(m.text || "").trim();
        if (!cmd) {
            return m.reply("Contoh: .exec ls -la\nAtau: $ ls -la");
        }
        await m.react("💻").catch(() => {});
        const result = await runCommand(cmd);
        return m.reply(formatResult(cmd, result));
    }
};


