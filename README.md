<div align="center">

# 👑 ReyCodeBot

### By Muse Agent Uploaded

### WhatsApp Bot CommonJS — jalan di Pterodactyl & Termux

Bot WhatsApp serba bisa buat grup dan chat pribadi: edit video Alight Motion,
HD gambar, sound sticker, jualan panel, nokos, sampai penjaga grup otomatis.

![Version](https://img.shields.io/badge/version-1.8.0-blue?style=for-the-badge)
![Node](https://img.shields.io/badge/Node.js-%3E%3D18-339933?style=for-the-badge&logo=node.js&logoColor=white)
![Baileys](https://img.shields.io/badge/Baileys-ReyCodeBaileys-purple?style=for-the-badge)
![Platform](https://img.shields.io/badge/Pterodactyl%20%26%20Termux-ready-orange?style=for-the-badge)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)

**By [ReyCodeDGTL](https://github.com/reycode-lt)** 🤍

</div>

---

## ✨ Fitur Unggulan

| Fitur | Cara pakai | Keterangan |
|---|---|---|
| 🎬 **Edit AM** | `editam <linkpreset>` | Render preset Alight Motion, bisa di **grup & chat pribadi**. Kirim foto lalu reply `set1`, `set2`, dst. Ada `editam hd`, `editam status`, `editam batal`, progres render di-edit terus, hasil dikirim sebagai dokumen anti-compress |
| 🖼️ **HD Gambar** | reply foto + `hd` | Perbesar & pertajam gambar (bisa caption `hd` juga), grup & pribadi, hasil dokumen anti-compress |
| 🔊 **Sound Sticker** | reply foto + `saudio` | Bot minta audionya, kirim voice note/file audio biasa **tanpa reply**, langsung jadi sound sticker. Reply video + `saudio` juga bisa |
| 🛡️ **Anti SWGC** | `antiswgc on` | Status grup dari member biasa otomatis dihapus + peringatan (admin/owner bebas) |
| 🔇 **Anti Saudio** | otomatis | Sticker suara yang terlalu keras otomatis dihapus |
| ➕ **Add Member** | `add 628xx` | Tambah member ke grup, format `08xx` bisa, banyak nomor sekaligus. Privasi dikunci = link undangan terkirim otomatis |
| 🔗 **Hubungkan Akun** | `hubungkan` | Sambungkan nomor WA ke akun Warung Panel |
| 👤 **Profil & Saldo** | `profil` | Lihat akun, koin, dan saldo kunci Nokos |
| 🖥️ **Beli Panel** | `belipanel` | Beli panel Pterodactyl pakai koin Warung Panel |
| 📱 **Nokos** | `nokos` | Beli nomor virtual pakai saldo kunci |
| 🎮 **Fake FF Lobby** | `fakeff duo Nama1\|Nama2` | Gambar lobby Free Fire palsu solo/duo/squad4/squad5, tambah nomor lobby di belakang atau random, grup & pribadi |
| 👋 **Welcome Canvas** | `welcome on` | Member baru masuk grup disambut gambar canvas manga (foto profil, nama, member ke berapa) sambil di-tag. Admin grup: `welcome on/off/status/tes` |
| 🔄 **Cek Update** | `cekupdate` | Cek versi terbaru + daftar perubahan (Ditambahkan / Difix / Diperbarui) |

## 📦 Kategori Plugin

| Kategori | Isi |
|---|---|
| `tools` | editam, hd, saudio, hubungkan, profil, belipanel, nokos, removebg, tourl, cekresi, dll |
| `group` | add member, antiswgc, antisaudio, pengaturan grup |
| `sticker` | rstc (sticker pack spam owner) |
| `converter` | sticker maker |
| `downloader` | play, savefrom, tiktok |
| `maker` | img2img, tiktok-comment, dll |
| `reseller` | cpanel, addserver, listserver |
| `premium` | jadibot |
| `payment` | qris |
| `owner` | backup, restart, fixgroup, cekupdate, addp/getp/delp, dll |
| `info` / `main` / `fun` / `stalker` | ping, menu, dan lainnya |

Plugin di-load rekursif dari subfolder kategori dan **hot-reload** — tambah plugin baru tanpa restart bot.

---

## 🚀 Instalasi

### Syarat

- Node.js **≥ 18**
- ffmpeg (sudah termasuk lewat `ffmpeg-static`)
- Panel Pterodactyl (egg Node.js) atau Termux

### Langkah

```bash
git clone https://github.com/reycode-lt/ReyCodeBot.git
cd ReyCodeBot
npm install
cp config.example.js config.js
npm start
```

> ⚠️ **Catatan Baileys:** package `reycode-baileys` di npm sudah dicabut,
> jadi Baileys sekarang diambil langsung dari fork GitHub
> [`reycode-lt/ReyCodeBaileys`](https://github.com/reycode-lt/ReyCodeBaileys)
> (sudah diatur di `package.json`, tinggal `npm install` seperti biasa).

Saat pertama jalan, bot akan minta **pairing code** — masukkan nomor bot,
lalu tautkan dari WhatsApp di HP (Perangkat tertaut → Tautkan dengan nomor telepon).

Folder `database/`, `session/`, dan `session-backup/` dibuat otomatis saat bot
jalan dan **tidak** ikut di repo ini.

## ⚙️ Konfigurasi

Copy `config.example.js` menjadi `config.js`, lalu isi semua nilai
`ISI_SENDIRI` dengan data kamu sendiri:

| Key | Keterangan |
|---|---|
| `owner` | Nomor WhatsApp owner |
| `botName` / `ownerName` | Nama bot & nama owner |
| `prefix` | Prefix command (multi prefix bisa) |
| `pairingCode` | Nomor bot buat pairing |
| `domain` / `apikey` / `capikey` | Panel Pterodactyl kamu |
| `loc` / `nestid` | Location & nest panel |
| `meldapayApiKey` | API key MeldaPay |
| `nokosApiKey` | API key Nokos |
| `warungPanelUrl` / `warungBotSecret` | Koneksi ke Warung Panel |

> 🔒 **Penting:** `config.js` berisi rahasia — **jangan pernah di-push ke GitHub.**
> File itu sudah masuk `.gitignore`.

## 💬 Contoh Command

```text
menu
editam https://alightcreative.com/am/share/...   (lalu reply foto: set1, set2, ...)
hd                         (reply foto)
saudio                     (reply foto, lalu kirim voice note)
add 081234567890           (di grup, bot harus admin)
antiswgc on                (di grup)
hubungkan
profil
belipanel
nokos
cekupdate
```

## 🔄 Update

Bot otomatis ngasih tahu owner kalau ada versi baru di repo ini.
Cek manual kapan aja pakai `cekupdate` — notifikasinya berisi daftar
perubahan lengkap. Riwayat perubahan ada di [CHANGELOG.md](CHANGELOG.md).

Buat update manual:

```bash
git pull
npm install
npm start
```

Session WhatsApp tetap aman selama folder `session/` nggak dihapus.

---

## 📄 Lisensi

Bot ini dirilis di bawah lisensi [MIT](LICENSE) — bebas dipakai, diubah, dan
dibagikan, asalkan copyright ReyCodeDGTL / Monika tetap dicantumkan.

---

<div align="center">

### 👑 ReyCodeDGTL

Dibuat dengan 🤍 oleh **ReyCode**

⭐ Kasih bintang kalau bot ini ngebantu kamu ya!

</div>
