async function restartBot() {
    const domain = String(global.domain || "").trim().replace(/\/+$/, "");
    const capikey = String(global.capikey || "").trim();
    const serverId = String(global.botServerId || "f1506035").trim();
    if (!domain || !capikey) {
        throw new Error("global.domain atau global.capikey belum diisi di config.js");
    }
    if (!capikey.startsWith("ptlc_")) {
        throw new Error("global.capikey harus Client API Key ptlc_..., bukan ptla_...");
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
        const hint = res.status === 401 ? " (capikey ptlc_ tidak valid / sudah dihapus di panel)" : res.status === 403 ? " (capikey tidak punya akses ke server bot)" : res.status === 404 ? " (server ID bot tidak ditemukan)" : "";
        throw new Error("Panel menolak restart (HTTP " + res.status + ")" + hint);
    }
    return true;
}

module.exports = { restartBot };
