const nokos = require("../../lib/nokos");
const { proto, generateWAMessageFromContent } = require("@whiskeysockets/baileys");


function rp(n) {
  return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

function px(m) {
  const p = (m.prefix || "").trim();
  return p || ".";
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
    { id: p + "nokos otp " + id, label: "🔄 Cek OTP" },
    { id: p + "nokos resend " + id, label: "📩 Resend OTP" },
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
  if (d.balance !== undefined) lastBalance = Number(d.balance);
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
  const r = await nokos.prices(service, country);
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
  const order = await nokos.order(service, country, provider);
  if (!order.success) return m.reply("Gagal order: " + (order.message || "unknown error"));
  await showOrderWithButtons(sock, m, order.data || {});
}

let lastBalance = null;

function pickBalance(d) {
  if (!d || typeof d !== "object") return null;
  for (const k of ["balance", "saldo", "remaining", "amount"]) {
    if (d[k] !== undefined && d[k] !== null && !Number.isNaN(Number(d[k]))) return Number(d[k]);
  }
  if (d.data) return pickBalance(d.data);
  if (d.user) return pickBalance(d.user);
  return null;
}

async function fetchBalance() {
  const r = await nokos.profile();
  const b = pickBalance(r);
  if (b !== null) lastBalance = b;
  return b !== null ? b : lastBalance;
}

async function ownerMenu(sock, m) {
  const p = px(m);
  let saldoLine = "Sisa saldo: tidak tersedia dari API";
  try {
    const b = await fetchBalance();
    if (b !== null) saldoLine = "Sisa saldo: " + rp(b);
  } catch (e) {
    if (e.message === "NO_KEY") saldoLine = "Sisa saldo: apikey belum diatur di config.js (global.nokosApiKey)";
    else saldoLine = "Sisa saldo: gagal (" + (e.status ? "HTTP " + e.status + " " : "") + e.message + ")";
  }
  const rows = [
    { title: "🛒 Order Nomor", description: "Sewa nomor virtual buat OTP", id: p + "nokos menu_order" },
    { title: "🔍 Cari Layanan", description: "Cari layanan, contoh: wa", id: p + "nokos menu_cari" },
    { title: "💰 Cek Harga", description: "Harga nomor per layanan & negara", id: p + "nokos menu_harga" },
    { title: "📋 Layanan", description: "Daftar layanan (WA, Telegram...)", id: p + "nokos layanan" },
    { title: "🌍 Negara", description: "Daftar negara", id: p + "nokos negara" },
    { title: "💰 Sisa Saldo", description: "Cek sisa saldo Nokos", id: p + "nokos saldo" },
  ];
  await sendList(sock, m, box("NOKOS", ["Sewa nomor virtual buat OTP", saldoLine, "", "Pilih menu di bawah ini:"]), "Pilih Menu", "Menu Nokos", rows);
}

async function runOwner(sock, m, args, sub, p) {
  try {
    if (!sub) {
      await ownerMenu(sock, m);
      return;
    }
    if (sub === "menu_order") {
      const r = await nokos.services();
      if (!r.success) return m.reply("Gagal mengambil layanan: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((s) => ({ title: s.name, description: "Kode: " + s.code, id: p + "nokos svc " + s.code }));
      await sendList(sock, m, box("Order Nomor", ["Pilih layanan:"]), "Pilih Layanan", "Layanan Nokos", rows);
      return;
    }
    if (sub === "svc") {
      const service = args[1] || "wa";
      const r = await nokos.countries();
      if (!r.success) return m.reply("Gagal mengambil negara: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((c) => ({ title: c.name + " " + (c.flag || ""), description: "Kode: " + c.key, id: p + "nokos country " + service + " " + c.key }));
      await sendList(sock, m, box("Order Nomor", ["Layanan: " + service, "", "Pilih negara:"]), "Pilih Negara", "Negara Nokos", rows);
      return;
    }
    if (sub === "country") {
      const service = args[1] || "wa";
      const country = args[2] || "indonesia";
      const r = await nokos.prices(service, country);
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
      const r = await nokos.prices(service, country);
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
      const r = await nokos.services();
      if (!r.success) return m.reply("Gagal mengambil layanan: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((s) => ({ title: s.name, description: "Kode: " + s.code, id: p + "nokos harga_svc " + s.code }));
      await sendList(sock, m, box("Cek Harga", ["Pilih layanan:"]), "Pilih Layanan", "Layanan Nokos", rows);
      return;
    }
    if (sub === "harga_svc") {
      const service = args[1] || "wa";
      const r = await nokos.countries();
      if (!r.success) return m.reply("Gagal mengambil negara: " + (r.message || "unknown error"));
      const rows = (r.data || []).map((c) => ({ title: c.name + " " + (c.flag || ""), description: "Kode: " + c.key, id: p + "nokos harga_country " + service + " " + c.key }));
      await sendList(sock, m, box("Cek Harga", ["Layanan: " + service, "", "Pilih negara:"]), "Pilih Negara", "Negara Nokos", rows);
      return;
    }
    if (sub === "harga_country") {
      await priceReply(m, args[1] || "wa", args[2] || "indonesia");
      return;
    }
    if (sub === "saldo" || sub === "balance") {
      const b = await fetchBalance();
      if (b === null) return m.reply(box("Sisa Saldo Nokos", ["API tidak menyediakan info saldo.", "Saldo terakhir terlihat setelah order/batal order."]));
      return m.reply(box("Sisa Saldo Nokos", ["Sisa saldo: " + rp(b)]));
    }
    if (sub === "menu_cari") {
      return m.reply(box("Cari Layanan", ["Ketik: " + p + "nokos cari <kata>", "Contoh: " + p + "nokos cari wa", "Contoh: " + p + "nokos cari telegram"]));
    }
    if (sub === "cari") {
      const kata = (args.slice(1).join(" ") || "").toLowerCase();
      if (!kata) return m.reply("Ketik: " + p + "nokos cari <kata>\nContoh: " + p + "nokos cari wa");
      const r = await nokos.services();
      if (!r.success) return m.reply("Gagal mengambil layanan: " + (r.message || "unknown error"));
      const found = (r.data || []).filter((s) => (s.code || "").toLowerCase().includes(kata) || (s.name || "").toLowerCase().includes(kata));
      if (!found.length) return m.reply("Tidak ketemu layanan yang mengandung \"" + kata + "\".");
      const rows = found.map((s) => ({ title: s.name, description: "Kode: " + s.code, id: p + "nokos svc " + s.code }));
      await sendList(sock, m, box("Cari Layanan", ["Kata kunci: " + kata, "Ketemu: " + found.length + " layanan", "", "Pilih layanan:"]), "Pilih Layanan", "Hasil Cari", rows);
      return;
    }
    if (sub === "layanan") {
      const r = await nokos.services();
      if (!r.success) return m.reply("Gagal mengambil layanan: " + (r.message || "unknown error"));
      return m.reply(box("Layanan Nokos", (r.data || []).map((s) => s.code + " — " + s.name)));
    }
    if (sub === "negara") {
      const r = await nokos.countries();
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
      const r = await nokos.orderStatus(id);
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
        "OTP: belum masuk, tap Cek OTP lagi ya",
        "Berakhir dalam: " + (d.expires_in ?? "-"),
        "Bisa batal dalam: " + (d.cancel_in ?? "-")
      ]);
      await sendButtons(sock, m, text, orderButtons(p, d.id));
      return;
    }
    if (sub === "resend") {
      const id = args[1];
      if (!id) return m.reply("Kasih ID ordernya: " + p + "nokos resend <id>");
      const r = await nokos.orderResend(id);
      if (!r.success) return m.reply("Gagal resend OTP: " + (r.message || "unknown error"));
      const d = r.data || {};
      const lines = [
        "ID: " + d.id,
        "Nomor: " + d.phone,
        "Status: " + d.status,
        "OTP: " + (d.otp ? "*" + d.otp + "*" : "belum masuk"),
        "Resend ke: " + (d.resend_count ?? "-"),
        "Bisa resend lagi: " + (d.can_resend ? "ya" : "belum"),
        "Tunggu resend: " + (d.resend_waiting ?? "-"),
        "Berakhir dalam: " + (d.expires_in ?? "-"),
        "Bisa batal dalam: " + (d.cancel_in ?? "-")
      ];
      await sendButtons(sock, m, box("Resend OTP", lines), orderButtons(p, d.id || id));
      return;
    }
    if (sub === "batal" || sub === "cancel") {
      const id = args[1];
      if (!id) return m.reply("Kasih ID ordernya: " + p + "nokos batal <id>");
      const r = await nokos.orderCancel(id);
      if (!r.success) return m.reply("Gagal batalkan: " + (r.message || "unknown error"));
      const d = r.data || {};
      if (d.balance !== undefined) lastBalance = Number(d.balance);
      return m.reply(box("Batal Order", ["ID: " + d.id, "Status: " + d.status, "Sisa saldo: " + rp(d.balance)]));
    }
    await ownerMenu(sock, m);
  } catch (e) {
    if (e.message === "NO_KEY") return m.reply("API key Nokos belum diatur. Isi di config.js panel: global.nokosApiKey = \"apikey nokos meldapay\" lalu restart bot.");
    const d = e.response && e.response.data;
    const msg = (d && (d.error || d.message || d.detail)) || e.message;
    const status = e.status || (e.response && e.response.status);
    return m.reply("Gagal menghubungi Nokos" + (status ? " (HTTP " + status + ")" : "") + ": " + msg);
  }
}

module.exports = {
  name: "nokos",
  command: ["nokos"],
  category: "Owner",
  ownerOnly: true,
  description: "Nokos MeldaPay owner: order nomor, OTP, sisa saldo",
  async run(sock, m) {
    const args = m.args || [];
    const sub = (args[0] || "").toLowerCase();
    const p = px(m);
    if (m.isOwner) return runOwner(sock, m, args, sub, p);
    return m.reply(box("NOKOS", [
      "Order nomor virtual buat OTP bisa lewat admin ya.",
      "",
      "WhatsApp: https://wa.me/6281260512743?text=" + encodeURIComponent("Halo, saya mau order Nokos")
    ]));
  }
};


