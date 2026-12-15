const fs = require("fs");
const path = require("path");

const DB_FILE = path.join(__dirname, "../database/blockcmd.json");
const PROTECTED = ["blockcmd", "unblockcmd", "listblockcmd"];
let cache = null;
let cacheMtimeMs = -1;

function normalizeCommand(value) {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/^[^\w]+/, "")
        .split(/\s+/)[0]
        .replace(/[^a-z0-9_-]/g, "");
}

function readBlocked() {
    try {
        const stat = fs.statSync(DB_FILE);
        if (cache && stat.mtimeMs === cacheMtimeMs) return [...cache];
        const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
        const list = Array.isArray(parsed) ? parsed : parsed.blocked;
        cache = [...new Set((Array.isArray(list) ? list : []).map(normalizeCommand).filter(Boolean))];
        cacheMtimeMs = stat.mtimeMs;
    } catch {
        if (!cache) cache = [];
    }
    return [...cache];
}

function saveBlocked(list) {
    const clean = [...new Set(list.map(normalizeCommand).filter(Boolean))].sort();
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    const tmp = `${DB_FILE}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify({ blocked: clean }, null, 2));
    fs.renameSync(tmp, DB_FILE);
    cache = clean;
    try {
        cacheMtimeMs = fs.statSync(DB_FILE).mtimeMs;
    } catch {
        cacheMtimeMs = -1;
    }
    return [...clean];
}

function isProtected(command) {
    return PROTECTED.includes(normalizeCommand(command));
}

function isBlocked(command) {
    const cmd = normalizeCommand(command);
    if (!cmd || isProtected(cmd)) return false;
    return readBlocked().includes(cmd);
}

function blockCommands(commands) {
    const wanted = [...new Set((commands || []).map(normalizeCommand).filter(Boolean))];
    const rejected = wanted.filter((cmd) => isProtected(cmd));
    const accepted = wanted.filter((cmd) => !isProtected(cmd));
    const before = readBlocked();
    const added = accepted.filter((cmd) => !before.includes(cmd));
    const already = accepted.filter((cmd) => before.includes(cmd));
    const blocked = saveBlocked([...before, ...accepted]);
    return { added, already, rejected, blocked };
}

function unblockCommands(commands) {
    const wanted = [...new Set((commands || []).map(normalizeCommand).filter(Boolean))];
    const before = readBlocked();
    const removed = wanted.filter((cmd) => before.includes(cmd));
    const missing = wanted.filter((cmd) => !before.includes(cmd));
    const blocked = saveBlocked(before.filter((cmd) => !wanted.includes(cmd)));
    return { removed, missing, blocked };
}

module.exports = {
    PROTECTED,
    normalizeCommand,
    readBlocked,
    isProtected,
    isBlocked,
    blockCommands,
    unblockCommands
};
