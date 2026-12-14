const warung = require("../../lib/warung");
const akses = require("../../lib/akses");

let lastSync = 0;
const SYNC_INTERVAL = 10 * 60 * 1000;

function box(title, lines) {
    return "╭─ *" + title + "* ─\n" + lines.map((x) => "│ " + x).join("\n") + "\n╰──────────────";
}

async function syncRoles() {
    const r = await warung.get("/api/bot/users");
    const users = r.data || [];
    const changes = [];
    for (const u of users) {
        if (u.role === "admin") {
            if (akses.addAccess("reseller", u.waNumber).success) {
                changes.push("@" + u.username + " (admin web) → reseller bot");
            }
            if (akses.addAccess("premium", u.waNumber).success) {
                changes.push("@" + u.username + " (admin web) → premium bot");
            }
        } else if (u.role === "reseller") {
            if (akses.addAccess("premium", u.waNumber).success) {
                changes.push("@" + u.username + " (reseller web) → premium bot");
            }
        }
        if (u.role === "member" && akses.hasAccess("reseller", u.waNumber)) {
            const res = await warung.post("/api/bot/role", { wa: u.waNumber, role: "reseller" });
            if (res.data && res.data.changed) {
                changes.push("@" + u.username + " (reseller bot) → reseller web");
            }
        }
    }
    return { total: users.length, changes };
}

module.exports = {
    name: "sinkron",
    command: ["sinkron", "sync"],
    category: "Owner",
    ownerOnly: true,
    async before(sock, m, context) {
        const now = Date.now();
        if (now - lastSync < SYNC_INTERVAL) return;
        lastSync = now;
        syncRoles().catch(() => {});
    },
    async run(sock, m) {
        try {
            const result = await syncRoles();
            lastSync = Date.now();
            const lines = ["Akun terhubung: " + result.total, ""];
            if (result.changes.length) {
                result.changes.forEach((c) => lines.push("✅ " + c));
            } else {
                lines.push("Tidak ada perubahan, semua sudah sinkron.");
            }
            return m.reply(box("Sinkron Role", lines));
        } catch (e) {
            return m.reply("Gagal sinkron: " + warung.errMessage(e));
        }
    }
};


