const axios = require("axios");

const BASE = "https://nokos.meldapay.com/api/v1";

async function request(path, params) {
  const key = global.nokosApiKey;
  if (!key || key === "ISI_SENDIRI") throw new Error("NO_KEY");
  const res = await axios.get(BASE + path, {
    params: Object.assign({ apikey: key }, params || {}),
    timeout: 20000
  });
  return res.data;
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
