async function restartBot() {
    const domain = String(global.domain || "").replace(/\/+$/, "");
    const capikey = String(global.capikey || "").trim();
    const serverId = String(global.botServerId || "f1506035").trim();
    if (!domain || !capikey) {
        throw new Error("global.domain atau global.capikey belum diisi di config.js");
    }
    const res = await fetch(`${domain}/api/client/servers/${serverId}/power`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${capikey}`,
            "Content-Type": "application/json",
            Accept: "application/json"
        },
        body: JSON.stringify({ signal: "restart" })
    });
    if (!res.ok) {
        throw new Error("Panel menolak restart (HTTP " + res.status + ")");
    }
    return true;
}

module.exports = { restartBot };

