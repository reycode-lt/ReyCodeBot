const axios = require("axios");

function base() {
    return global.warungPanelUrl || "https://warungpanel.monikalabs.web.id";
}

function headers() {
    return { "x-bot-secret": global.warungBotSecret || "" };
}

async function get(path, params) {
    const res = await axios.get(base() + path, { params: params || {}, headers: headers(), timeout: 20000 });
    return res.data;
}

async function post(path, body) {
    const res = await axios.post(base() + path, body || {}, { headers: headers(), timeout: 20000 });
    return res.data;
}

function waNumber(m) {
    return String((m && m.sender) || "").split("@")[0].replace(/[^0-9]/g, "");
}

async function getUser(m) {
    try {
        const r = await get("/api/bot/user", { wa: waNumber(m) });
        return (r && r.data) || null;
    } catch (e) {
        if (e.response && e.response.status === 404) return null;
        throw e;
    }
}

function errMessage(e) {
    return (e.response && e.response.data && e.response.data.message) || e.message || "unknown error";
}

module.exports = { get, post, waNumber, getUser, errMessage };

