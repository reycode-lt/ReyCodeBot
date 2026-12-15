const vm = require("vm");
const util = require("util");

const MAX_OUTPUT = 4000;

function formatValue(value) {
    if (typeof value === "string") return value;
    if (value === undefined) return "undefined";
    try {
        return util.inspect(value, { depth: 3, maxArrayLength: 50 });
    } catch {
        return String(value);
    }
}

function runInSandbox(code, sandbox) {
    const context = vm.createContext(sandbox);
    const script = new vm.Script(code);
    return script.runInContext(context, { timeout: 10000 });
}

async function evaluate(code, sock, m) {
    const sandbox = {
        sock,
        m,
        require,
        console,
        process,
        Buffer,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        global
    };
    const asExpression = `(async () => { return (${code}) })()`;
    const asBlock = `(async () => { ${code} })()`;
    try {
        return await runInSandbox(asExpression, sandbox);
    } catch (err) {
        if (err instanceof SyntaxError) {
            return await runInSandbox(asBlock, sandbox);
        }
        throw err;
    }
}

function truncate(text) {
    if (text.length > MAX_OUTPUT) {
        return text.slice(0, MAX_OUTPUT) + `\n... (dipotong, total ${text.length} karakter)`;
    }
    return text;
}

function cleanCode(code) {
    let out = String(code || "").trim();
    out = out.replace(/^(?:x|eval|ev|js)\s+(?=(?:await|return|const|let|var|sock\.|m\.|console\.|require\(|\(|\[|\{|['"`]|\d))/i, "");
    return out.trim();
}

async function sendRich(sock, m, code, ok, out) {
    const text = `# ReyCodeBot Eval\n${ok ? "✅ Berhasil" : "❌ Error"}\n\nCode:\n\`\`\`javascript\n${truncate(code)}\n\`\`\``;
    try {
        return await sock.sendMessage(m.chat, {
            richResponse: {
                text,
                code: out,
                language: "javascript"
            }
        }, {
            quoted: m.raw
        });
    } catch (richErr) {
        console.error("[EVAL RICH ERROR]", richErr);
        return m.reply(`🧮 > ${code}\n${ok ? "✅" : "❌"}\n\n${out}`);
    }
}

async function handleEval(sock, m, rawCode) {
    const code = cleanCode(rawCode);
    if (!code) return m.reply("Contoh: x 1+1");
    try {
        const result = await evaluate(code, sock, m);
        const out = truncate(formatValue(result));
        return sendRich(sock, m, code, true, out);
    } catch (err) {
        const msg = truncate(`${err.name || "Error"}: ${err.message || err}`);
        return sendRich(sock, m, code, false, msg);
    }
}

module.exports = {
    name: "Eval",
    command: ["x", "eval", "ev", "js"],
    category: "Owner",
    ownerOnly: true,

    async before(sock, m, ctx) {
        const body = String(m.body || "");
        if (!body.startsWith("> ") || !ctx?.isOwner) return false;
        const code = body.slice(2).trim();
        if (!code) return true;
        await handleEval(sock, m, code).catch(() => {});
        return true;
    },

    async run(sock, m) {
        const code = String(m.text || "").trim();
        if (!code) {
            return m.reply(
                "Contoh: x 1+1\n" +
                "Contoh: x await sock.sendMessage(m.chat, { text: 'halo' })\n" +
                "Atau: > 1+1"
            );
        }
        await m.react("🧮").catch(() => {});
        return handleEval(sock, m, code);
    }
};
