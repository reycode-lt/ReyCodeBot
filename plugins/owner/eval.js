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

async function handleEval(sock, m, code) {
    try {
        const result = await evaluate(code, sock, m);
        const out = truncate(formatValue(result));
        return m.reply(`🧮 > ${code}\n✅\n\n${out}`);
    } catch (err) {
        const msg = truncate(`${err.name || "Error"}: ${err.message || err}`);
        return m.reply(`🧮 > ${code}\n❌\n\n${msg}`);
    }
}

module.exports = {
    name: "Eval",
    command: ["eval", "ev", "js"],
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
                "Contoh: .eval 1+1\n" +
                "Fungsi: .eval function tambah(a, b) { return a + b }; return tambah(2, 3)\n" +
                "Atau: > 1+1"
            );
        }
        await m.react("🧮").catch(() => {});
        return handleEval(sock, m, code);
    }
};


