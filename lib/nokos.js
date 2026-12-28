const axios = require("axios");

const BASE = "https://nokos.meldapay.com/api/v1";

function cleanKey() {
  let key = global.nokosApiKey;
  if (typeof key !== "string") return "";
  key = key.trim().replace(/^["']+|["']+$/g, "").trim();
  if (!key || /^(ISI_SENDIRI|YOUR_API_KEY|APIKEY|xxx+)$/i.test(key)) return "";
  return key;
}

function apiError(status, data, key) {
  let msg = "";
  if (data && typeof data === "object") msg = data.error || data.message || data.detail || "";
  if (!msg && typeof data === "string") msg = data.slice(0, 200);
  if (!msg) msg = "HTTP " + status;
  if (key) msg = String(msg).split(key).join("[apikey]");
  const err = new Error(String(msg));
  err.status = status;
  err.apiData = data;
  return err;
}

async function request(path, params) {
  const key = cleanKey();
  if (!key) throw new Error("NO_KEY");
  let res;
  try {
    res = await axios.get(BASE + path, {
      params: Object.assign({ apikey: key }, params || {}),
      headers: { "X-API-Key": key },
      timeout: 20000,
      validateStatus: () => true
    });
  } catch (e) {
    if (e.code === "ECONNABORTED") throw new Error("Koneksi ke Nokos timeout, coba lagi ya");
    throw new Error("Tidak bisa menghubungi server Nokos (" + (e.code || e.message) + ")");
  }
  const data = res.data;
  if (res.status >= 400 || (data && data.success === false)) throw apiError(res.status, data, key);
  return data;
}

async function profile() {
  return request("/profile", {});
}

async function services() {
  return request("/services", {});
}

async function countries() {
  return request("/countries", {});
}

async function prices(service, country) {
  return request("/prices", { service, country });
}

async function order(service, country, provider) {
  return request("/order", { service, country, provider });
}

async function orderStatus(id) {
  return request("/order/status", { id });
}

async function orderResend(id) {
  return request("/order/resend", { id });
}

async function orderCancel(id) {
  return request("/order/cancel", { id });
}

module.exports = {
  BASE,
  request,
  profile,
  services,
  countries,
  prices,
  order,
  orderStatus,
  orderResend,
  orderCancel
};
