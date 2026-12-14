const axios = require("axios");
const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");
const warung = require("../../lib/warung");

const BASE = "https://nokos.meldapay.com/api/v1";

function rp(n) {
  return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

function px(m) {
  const p = (m.prefix || "").trim();
  return p || ".";
}

async function api(path, params) {
  const key = global.nokosApiKey;
  if (!key) throw new Error("NO_KEY");
  const res = await axios.get(BASE + path, { params: Object.assign({ apikey: key }, params || {}), timeout: 20000 });
  return res.data;
}

function box(title, lines) {
  return "╭─ *" + title + "* ─\n" + lines.map((x) => "│ " + x).join("\n") + "\n╰──────────────";
}

async function sendList(sock, m, bodyText, listTitle, sectionTitle, rows) {
  const chunks = [];
  for (let i = 0; i < rows.length; i += 10) chunks.push(rows.slice(i, i + 10));
  const sections = chunks.map((c, i) => ({ title: sectionTitle + " " + (i * 10 + 1) + "–" + (i * 10 + c.length), rows: c }));
  try {
    const selectMsg = generateWAMessageFromContent(
      m.chat,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
            interactiveMessage: proto.Message.InteractiveMessage.create({
              body: proto.Message.InteractiveMessage.Body.create({ text: bodyText }),
              footer: proto.Message.InteractiveMessage.Footer.create({ text: (global.botName || "ReyCodeBot") + " • Nokos" }),
              nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                buttons: [{ name: "single_select", buttonParamsJson: JSON.stringify({ title: listTitle, sections }) }]
              })
            })
          }
        }
      },
      { quoted: m.raw }
    );
    await sock.relayMessage(m.chat, selectMsg.message, { messageId: selectMsg.key.id });
    return true;
  } catch (e) {
    const shown = rows.slice(0, 20);
    const text = bodyText + "\n\n" + shown.map((r, i) => (i + 1) + ". " + r.title + " — ketik: " + r.id).join("\n") + "\n\n_Kalau layanannya banyak, cari aja: " + px(m) + "nokos cari <kata> (contoh: " + px(m) + "nokos cari wa)_";
    await m.reply(text);
    return false;
  }
}

async function sendButtons(sock, m, text, buttons) {
  try {
    await sock.sendMessage(m.chat, {
      text,
      footer: (global.botName || "ReyCodeBot") + " • Nokos",
      buttons: buttons.map((b) => ({ buttonId: b.id, buttonText: { displayText: b.label }, type: 1 }))
    }, { quoted: m.raw });
    return true;
  } catch (e) {
    await m.reply(text + "\n\n" + buttons.map((b) => "Ketik: *" + b.id + "* (" + b.label + ")").join("\n"));
    return false;
  }
}

function orderButtons(p, id) {
  return [
    { id: p + "nokos otp " + id, label: "🔄 Request OTP" },
    { id: p + "nokos batal " + id, label: "🚫 Batalkan Order" }
  ];
}

async function showOrderWithButtons(sock, m, d) {
  const lines = ["Berhasil order nomor:", ""];
  (d.orders || []).forEach((o) => {
    lines.push("ID: " + o.id);
    lines.push("Nomor: " + o.phone);
    lines.push("");
  });
  lines.push("Dipotong: " + rp(d.charged));
  lines.push("Saldo: " + rp(d.balance));
  const text = box("Order Nokos", lines);
  const firstId = (d.orders && d.orders[0] && d.orders[0].id) || "";
  if (firstId) {
    await sendButtons(sock, m, text, orderButtons(px(m), firstId));
  } else {
    await m.reply(text);
  }
}

async function priceReply(m, service, country) {
  const r = await api("/prices", { service, country });
  if (!r.success) return m.reply("Gagal mengambil harga: " + (r.message || "unknown error"));
  const rows = (r.data || []).slice(0, 10).map((pr) => {
    let line = "Provider " + pr.provider + " (server " + pr.server + ") — " + rp(pr.price) + " | stok " + pr.stock + " | sukses " + pr.success_rate + "%";
    if (pr.needs_operator) line += " | butuh operator";
    return line;
  });
  rows.unshift("Layanan: " + service + " | Negara: " + country + " | Max qty: " + (r.max_qty ?? "-"));
  rows.unshift("");
  return m.reply(box("Harga Nokos", rows));
}

async function placeOrder(sock, m, service, country, provider) {
  const order = await api("/order", { service, country, provider });
  if (!order.success) return m.reply("Gagal order: " + (order.message || "unknown error"));
  await showOrderWithButtons(sock, m, order.data || {});
}

async function ownerMenu(sock, m) {
  const p = px(m);
  const rows = [
    { title: "🛒 Order Nomor", description: "Sewa nomor virtual buat OTP", id: p + "nokos menu_order" },
    { title: "🔍 Cari Layanan", description: "Cari layanan, contoh: wa", id: p + "nokos menu_cari" },
    { title: "💰 Cek Harga", description: "Harga nomor per layanan & negara", id: p + "nokos menu_harga" },
    { title: "📋 Layanan", description: "Daftar layanan (WA, Telegram...)", id: p + "nokos layanan" },
    { title: "🌍 Negara", description: "Daftar negara", id: p + "nokos negara" },
    { title: "💳 Deposit Saldo", description: "Isi saldo Nokos via QRIS", id: p + "nokos menu_deposit" }
  ];
  await sendList(sock, m, box("NOKOS", ["Sewa nomor virtual buat OTP", "", "Pilih menu di bawah ini:"]), "Pilih Menu", "Menu Nokos", rows);
}

async function runOwner(sock, m, args, sub, p) {
  try {
    if (!sub) {
      await ownerMenu(sock, m);
      return;
    }
    if (sub === "menu_order") {
      const r = await api("/services", {});
      if (!r.success) return m.reply("Gagal mengambil layanan: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((s) => ({ title: s.name, description: "Kode: " + s.code, id: p + "nokos svc " + s.code }));
      await sendList(sock, m, box("Order Nomor", ["Pilih layanan:"]), "Pilih Layanan", "Layanan Nokos", rows);
      return;
    }
    if (sub === "svc") {
      const service = args[1] || "wa";
      const r = await api("/countries", {});
      if (!r.success) return m.reply("Gagal mengambil negara: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((c) => ({ title: c.name + " " + (c.flag || ""), description: "Kode: " + c.key, id: p + "nokos country " + service + " " + c.key }));
      await sendList(sock, m, box("Order Nomor", ["Layanan: " + service, "", "Pilih negara:"]), "Pilih Negara", "Negara Nokos", rows);
      return;
    }
    if (sub === "country") {
      const service = args[1] || "wa";
      const country = args[2] || "indonesia";
      const r = await api("/prices", { service, country });
      if (!r.success) return m.reply("Gagal mengambil harga: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((pr) => ({
        title: "Provider " + pr.provider + " — " + rp(pr.price),
        description: "Stok " + pr.stock + " | sukses " + pr.success_rate + "%" + (pr.needs_operator ? " | butuh operator" : ""),
        id: p + "nokos provider " + service + " " + country + " " + pr.provider
      }));
      await sendList(sock, m, box("Order Nomor", ["Layanan: " + service + " | Negara: " + country, "", "Pilih provider:"]), "Pilih Provider", "Provider Nokos", rows);
      return;
    }
    if (sub === "provider") {
      const service = args[1] || "wa";
      const country = args[2] || "indonesia";
      const provider = args[3] || "1";
      const r = await api("/prices", { service, country });
      if (!r.success) return m.reply("Gagal mengambil harga: " + (r.message || "unknown error"));
      const pr = (r.data || []).find((x) => String(x.provider) === String(provider));
      if (!pr) return m.reply("Provider tidak ditemukan.");
      const lines = ["Layanan: " + service, "Negara: " + country, "Provider: " + pr.provider + " (server " + pr.server + ")", "Stok: " + pr.stock, "Sukses: " + pr.success_rate + "%", "", "Harga: " + rp(pr.price), "", "Lanjut order nomor ini?"];
      await sendButtons(sock, m, box("Konfirmasi Order", lines), [
        { id: p + "nokos do_order " + service + " " + country + " " + provider, label: "✅ Order Sekarang" },
        { id: p + "nokos", label: "❌ Batal" }
      ]);
      return;
    }
    if (sub === "do_order") {
      await placeOrder(sock, m, args[1] || "wa", args[2] || "indonesia", args[3] || "1");
      return;
    }
    if (sub === "menu_harga") {
      const r = await api("/services", {});
      if (!r.success) return m.reply("Gagal mengambil layanan: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((s) => ({ title: s.name, description: "Kode: " + s.code, id: p + "nokos harga_svc " + s.code }));
      await sendList(sock, m, box("Cek Harga", ["Pilih layanan:"]), "Pilih Layanan", "Layanan Nokos", rows);
      return;
    }
    if (sub === "harga_svc") {
      const service = args[1] || "wa";
      const r = await api("/countries", {});
      if (!r.success) return m.reply("Gagal mengambil negara: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((c) => ({ title: c.name + " " + (c.flag || ""), description: "Kode: " + c.key, id: p + "nokos harga_country " + service + " " + c.key }));
      await sendList(sock, m, box("Cek Harga", ["Layanan: " + service, "", "Pilih negara:"]), "Pilih Negara", "Negara Nokos", rows);
      return;
    }
    if (sub === "harga_country") {
      await priceReply(m, args[1] || "wa", args[2] || "indonesia");
      return;
    }
    if (sub === "menu_deposit") {
      return m.reply(box("Deposit Nokos", ["Ketik: " + p + "nokos deposit <jumlah>", "Contoh: " + p + "nokos deposit 10000"]));
    }
    if (sub === "menu_cari") {
      return m.reply(box("Cari Layanan", ["Ketik: " + p + "nokos cari <kata>", "Contoh: " + p + "nokos cari wa", "Contoh: " + p + "nokos cari telegram"]));
    }
    if (sub === "cari") {
      const kata = (args.slice(1).join(" ") || "").toLowerCase();
      if (!kata) return m.reply("Ketik: " + p + "nokos cari <kata>\nContoh: " + p + "nokos cari wa");
      const r = await api("/services", {});
      if (!r.success) return m.reply("Gagal mengambil layanan: " + (r.message || "unknown error"));
      const found = (r.data || []).filter((s) => (s.code || "").toLowerCase().includes(kata) || (s.name || "").toLowerCase().includes(kata));
      if (!found.length) return m.reply("Tidak ketemu layanan yang mengandung \"" + kata + "\".");
      const rows = found.map((s) => ({ title: s.name, description: "Kode: " + s.code, id: p + "nokos svc " + s.code }));
      await sendList(sock, m, box("Cari Layanan", ["Kata kunci: " + kata, "Ketemu: " + found.length + " layanan", "", "Pilih layanan:"]), "Pilih Layanan", "Hasil Cari", rows);
      return;
    }
    if (sub === "layanan") {
      const r = await api("/services", {});
      if (!r.success) return m.reply("Gagal mengambil layanan: " + (r.message || "unknown error"));
      return m.reply(box("Layanan Nokos", (r.data || []).map((s) => s.code + " — " + s.name)));
    }
    if (sub === "negara") {
      const r = await api("/countries", {});
      if (!r.success) return m.reply("Gagal mengambil negara: " + (r.message || "unknown error"));
      return m.reply(box("Negara Nokos", (r.data || []).map((c) => c.key + " — " + c.name + " " + (c.flag || ""))));
    }
    if (sub === "harga") {
      await priceReply(m, args[1] || "wa", args[2] || "indonesia");
      return;
    }
    if (sub === "order") {
      await placeOrder(sock, m, args[1] || "wa", args[2] || "indonesia", args[3] || "1");
      return;
    }
    if (sub === "otp" || sub === "status") {
      const id = args[1];
      if (!id) return m.reply("Kasih ID ordernya: " + p + "nokos otp <id>");
      const r = await api("/order/status", { id });
      if (!r.success) return m.reply("Gagal cek status: " + (r.message || "unknown error"));
      const d = r.data || {};
      if (d.otp) {
        return m.reply(box("OTP Masuk ✅", [
          "ID: " + d.id,
          "Nomor: " + d.phone,
          "OTP: *" + d.otp + "*",
          "Status: " + d.status,
          "Harga: " + rp(d.price)
        ]));
      }
      const text = box("Status Order", [
        "ID: " + d.id,
        "Nomor: " + d.phone,
        "Layanan: " + d.service,
        "Negara: " + d.country,
        "Harga: " + rp(d.price),
        "Status: " + d.status,
        "OTP: belum masuk, tap Request OTP lagi ya"
      ]);
      await sendButtons(sock, m, text, orderButtons(p, d.id));
      return;
    }
    if (sub === "batal" || sub === "cancel") {
      const id = args[1];
      if (!id) return m.reply("Kasih ID ordernya: " + p + "nokos batal <id>");
      const r = await api("/order/cancel", { id });
      if (!r.success) return m.reply("Gagal batalkan: " + (r.message || "unknown error"));
      const d = r.data || {};
      return m.reply(box("Batal Order", ["ID: " + d.id, "Status: " + d.status, "Saldo: " + rp(d.balance)]));
    }
    if (sub === "deposit") {
      const amount = Number(args[1]);
      if (!amount || amount <= 0) return m.reply("Kasih jumlahnya: " + p + "nokos deposit <jumlah>\nContoh: " + p + "nokos deposit 10000");
      const r = await api("/deposit", { amount });
      if (!r.success) return m.reply("Gagal buat deposit: " + (r.message || "unknown error"));
      const d = r.data || {};
      return m.reply(box("Deposit Nokos", [
        "ID: " + d.id,
        "Jumlah: " + rp(d.amount),
        "Fee: " + rp(d.fee),
        "Total bayar: " + rp(d.total_pay),
        "Berakhir: " + (d.expired_at || "-"),
        "Bayar: " + (d.pay_url || "-")
      ]));
    }
    await ownerMenu(sock, m);
  } catch (e) {
    if (e.message === "NO_KEY") return m.reply("API key Nokos belum diatur di config.js (tambahin nokosApiKey)");
    const msg = (e.response && e.response.data && e.response.data.message) || e.message;
    return m.reply("Gagal menghubungi Nokos: " + msg);
  }
}

async function buyerMenu(sock, m, user) {
  const p = px(m);
  const rows = [
    { title: "🛒 Order Nomor", description: "Sewa nomor virtual buat OTP", id: p + "nokos menu_order" },
    { title: "🔍 Cari Layanan", description: "Cari layanan, contoh: wa", id: p + "nokos menu_cari" },
    { title: "💰 Cek Harga", description: "Harga nomor per layanan & negara", id: p + "nokos menu_harga" },
    { title: "📋 Layanan", description: "Daftar layanan (WA, Telegram...)", id: p + "nokos layanan" },
    { title: "🌍 Negara", description: "Daftar negara", id: p + "nokos negara" },
    { title: "🔑 Beli Kunci", description: "Harga kunci Nokos", id: p + "nokos menu_beli" },
    { title: "👤 Profil Saya", description: "Koin, saldo kunci, role", id: p + "profil" }
  ];
  const saldo = user.keyBalance === null || user.keyBalance === undefined ? "Belum punya kunci" : rp(user.keyBalance);
  const body = box("NOKOS", [
    "Halo " + (user.displayName || user.username) + " (@" + user.username + ")",
    "Saldo kunci: " + saldo,
    "",
    "Pilih menu di bawah ini:"
  ]);
  await sendList(sock, m, body, "Pilih Menu", "Menu Nokos", rows);
}

async function buyerServices() {
  const r = await warung.get("/api/bot/nokos/services");
  return r.data || [];
}

async function buyerCountries() {
  const r = await warung.get("/api/bot/nokos/countries");
  return r.data || [];
}

async function buyerPrices(service, country) {
  const r = await warung.get("/api/bot/nokos/prices", { service, country });
  return (r.data && r.data.rows) || [];
}

async function buyerPriceReply(m, service, country) {
  const rows = await buyerPrices(service, country);
  const lines = rows.slice(0, 10).map((pr) => {
    let line = "Provider " + pr.provider + " (server " + pr.server + ") — " + rp(pr.price) + " | stok " + pr.stock + " | sukses " + pr.success_rate + "%";
    if (pr.needs_operator) line += " | butuh operator";
    return line;
  });
  lines.unshift("Layanan: " + service + " | Negara: " + country);
  lines.unshift("");
  return m.reply(box("Harga Nokos", lines));
}

async function buyerPlaceOrder(sock, m, service, country, provider) {
  const p = px(m);
  const r = await warung.post("/api/bot/nokos/order", { wa: warung.waNumber(m), service, country, provider });
  const d = r.data || {};
  const lines = ["Berhasil order nomor:", ""];
  (d.orders || []).forEach((o) => {
    lines.push("ID: " + o.id);
    lines.push("Nomor: " + o.phone);
    lines.push("");
  });
  lines.push("Sisa saldo kunci: " + rp(d.keyBalance));
  const text = box("Order Nokos", lines);
  const firstId = (d.orders && d.orders[0] && d.orders[0].id) || "";
  if (firstId) {
    await sendButtons(sock, m, text, orderButtons(p, firstId));
  } else {
    await m.reply(text);
  }
}

async function runBuyer(sock, m, args, sub, p, user) {
  try {
    if (!sub) {
      await buyerMenu(sock, m, user);
      return;
    }
    if (sub === "menu_order" || sub === "menu_harga") {
      const services = await buyerServices();
      const next = sub === "menu_order" ? "svc" : "harga_svc";
      const rows = services.map((s) => ({ title: s.name, description: "Kode: " + s.code, id: p + "nokos " + next + " " + s.code }));
      await sendList(sock, m, box(sub === "menu_order" ? "Order Nomor" : "Cek Harga", ["Pilih layanan:"]), "Pilih Layanan", "Layanan Nokos", rows);
      return;
    }
    if (sub === "svc" || sub === "harga_svc") {
      const service = args[1] || "wa";
      const countries = await buyerCountries();
      const next = sub === "svc" ? "country" : "harga_country";
      const rows = countries.map((c) => ({ title: c.name + " " + (c.flag || ""), description: "Kode: " + c.key, id: p + "nokos " + next + " " + service + " " + c.key }));
      await sendList(sock, m, box(sub === "svc" ? "Order Nomor" : "Cek Harga", ["Layanan: " + service, "", "Pilih negara:"]), "Pilih Negara", "Negara Nokos", rows);
      return;
    }
    if (sub === "country") {
      const service = args[1] || "wa";
      const country = args[2] || "indonesia";
      const prices = await buyerPrices(service, country);
      const rows = prices.map((pr) => ({
        title: "Provider " + pr.provider + " — " + rp(pr.price),
        description: "Stok " + pr.stock + " | sukses " + pr.success_rate + "%" + (pr.needs_operator ? " | butuh operator" : ""),
        id: p + "nokos provider " + service + " " + country + " " + pr.provider
      }));
      await sendList(sock, m, box("Order Nomor", ["Layanan: " + service + " | Negara: " + country, "", "Pilih provider:"]), "Pilih Provider", "Provider Nokos", rows);
      return;
    }
    if (sub === "provider") {
      const service = args[1] || "wa";
      const country = args[2] || "indonesia";
      const provider = args[3] || "1";
      const prices = await buyerPrices(service, country);
      const pr = prices.find((x) => String(x.provider) === String(provider));
      if (!pr) return m.reply("Provider tidak ditemukan.");
      const saldo = user.keyBalance === null || user.keyBalance === undefined ? null : Number(user.keyBalance);
      const lines = [
        "Layanan: " + service,
        "Negara: " + country,
        "Provider: " + pr.provider + " (server " + pr.server + ")",
        "Stok: " + pr.stock,
        "Sukses: " + pr.success_rate + "%",
        "",
        "Harga: " + rp(pr.price),
        saldo === null ? "Saldo kunci: belum punya kunci" : "Saldo kunci: " + rp(saldo),
        saldo === null ? "" : "Sisa saldo: " + rp(saldo - pr.price),
        "",
        "Lanjut order nomor ini?"
      ];
      await sendButtons(sock, m, box("Konfirmasi Order", lines), [
        { id: p + "nokos do_order " + service + " " + country + " " + provider, label: "✅ Order Sekarang" },
        { id: p + "nokos", label: "❌ Batal" }
      ]);
      return;
    }
    if (sub === "do_order" || sub === "order") {
      await buyerPlaceOrder(sock, m, args[1] || "wa", args[2] || "indonesia", args[3] || "1");
      return;
    }
    if (sub === "harga_country" || sub === "harga") {
      await buyerPriceReply(m, args[1] || "wa", args[2] || "indonesia");
      return;
    }
    if (sub === "menu_cari") {
      return m.reply(box("Cari Layanan", ["Ketik: " + p + "nokos cari <kata>", "Contoh: " + p + "nokos cari wa", "Contoh: " + p + "nokos cari telegram"]));
    }
    if (sub === "cari") {
      const kata = (args.slice(1).join(" ") || "").toLowerCase();
      if (!kata) return m.reply("Ketik: " + p + "nokos cari <kata>\nContoh: " + p + "nokos cari wa");
      const services = await buyerServices();
      const found = services.filter((s) => (s.code || "").toLowerCase().includes(kata) || (s.name || "").toLowerCase().includes(kata));
      if (!found.length) return m.reply("Tidak ketemu layanan yang mengandung \"" + kata + "\".");
      const rows = found.map((s) => ({ title: s.name, description: "Kode: " + s.code, id: p + "nokos svc " + s.code }));
      await sendList(sock, m, box("Cari Layanan", ["Kata kunci: " + kata, "Ketemu: " + found.length + " layanan", "", "Pilih layanan:"]), "Pilih Layanan", "Hasil Cari", rows);
      return;
    }
    if (sub === "layanan") {
      const services = await buyerServices();
      return m.reply(box("Layanan Nokos", services.map((s) => s.code + " — " + s.name)));
    }
    if (sub === "negara") {
      const countries = await buyerCountries();
      return m.reply(box("Negara Nokos", countries.map((c) => c.key + " — " + c.name + " " + (c.flag || ""))));
    }
    if (sub === "menu_beli" || sub === "menu_deposit" || sub === "deposit") {
      const text = "Halo, saya " + user.username + " mau beli kunci Nokos";
      return m.reply(box("Harga Kunci Nokos", [
        "Kunci 5K — Rp5.000 (saldo Rp5.000)",
        "Kunci 10K — Rp10.000 (saldo Rp10.000)",
        "Kunci 20K — Rp20.000 (saldo Rp20.000)",
        "Kunci 50K — Rp50.000 (saldo Rp50.000)",
        "Kunci 100K — Rp100.000 (saldo Rp100.000)",
        "",
        "Beli lewat WhatsApp:",
        "https://wa.me/6281260512743?text=" + encodeURIComponent(text)
      ]));
    }
    if (sub === "otp" || sub === "status") {
      const id = args[1];
      if (!id) return m.reply("Kasih ID ordernya: " + p + "nokos otp <id>");
      const r = await warung.get("/api/bot/nokos/order/" + encodeURIComponent(id) + "/status", { wa: warung.waNumber(m) });
      const d = r.data || {};
      if (d.otp) {
        return m.reply(box("OTP Masuk ✅", [
          "ID: " + d.id,
          "Nomor: " + d.phone,
          "OTP: *" + d.otp + "*",
          "Status: " + d.status,
          "Harga: " + rp(d.price)
        ]));
      }
      if (r.refunded > 0) {
        return m.reply(box("Order Kedaluwarsa", [
          "ID: " + d.id,
          "Nomor: " + d.phone,
          "Status: " + d.status,
          "Saldo kunci kembali: " + rp(r.refunded)
        ]));
      }
      const text = box("Status Order", [
        "ID: " + d.id,
        "Nomor: " + d.phone,
        "Layanan: " + d.service,
        "Negara: " + d.country,
        "Harga: " + rp(d.price),
        "Status: " + d.status,
        "OTP: belum masuk, tap Request OTP lagi ya"
      ]);
      await sendButtons(sock, m, text, orderButtons(p, d.id));
      return;
    }
    if (sub === "batal" || sub === "cancel") {
      const id = args[1];
      if (!id) return m.reply("Kasih ID ordernya: " + p + "nokos batal <id>");
      const r = await warung.post("/api/bot/nokos/order/" + encodeURIComponent(id) + "/cancel", { wa: warung.waNumber(m) });
      const d = (r.data && r.data.data) || {};
      const refunded = (r.data && r.data.refunded) || 0;
      const lines = ["ID: " + (d.id || id), "Status: " + (d.status || "-")];
      if (refunded > 0) lines.push("Saldo kunci kembali: " + rp(refunded));
      return m.reply(box("Batal Order", lines));
    }
    await buyerMenu(sock, m, user);
  } catch (e) {
    return m.reply("Gagal: " + warung.errMessage(e));
  }
}

module.exports = {
  name: "nokos",
  command: ["nokos"],
  category: "tools",
  async run(sock, m) {
    const args = m.args || [];
    const sub = (args[0] || "").toLowerCase();
    const p = px(m);
    if (m.isOwner) return runOwner(sock, m, args, sub, p);
    if (m.isGroup) return m.reply("Chat pribadi bot ya buat order nokos 🙏");
    let user = null;
    try {
      user = await warung.getUser(m);
    } catch (e) {
      return m.reply("Gagal menghubungi Warung Panel: " + warung.errMessage(e));
    }
    if (!user) {
      return m.reply("Nomor kamu belum terhubung ke akun Warung Panel.\nChat *" + p + "hubungkan* buat sambungkan akunmu, terus beli kunci buat order nomor ya 🔗");
    }
    return runBuyer(sock, m, args, sub, p, user);
  }
};


