# Changelog ReyCodeBot

## v2.0.0

### 🆕 Ditambahkan
- Scrape khusus owner: scrape <link>,api,home,search,download ambil endpoint API publik dari halaman/JS situs (termasuk wp-json), pakai endpoint itu buat home/search/download dan cuma fallback parse HTML kalau API tidak ketemu, tambah code buat terima file scrape.js siap run dengan endpoint tertanam (node scrape.js api/home/search/download), situs dewasa, host lokal/IP privat, dan login/paywall diblokir
- AM Finder: amfinder <link TikTok/YouTube> cari link preset Alight Motion otomatis dari deskripsi/bio/komentar creator (XML/ZIP/Drive/alightcreative, creator diprioritaskan), cuma pakai API amfinder.web.id
- Command pay/bayar khusus owner: pay <nominal> <keterangan> kirim tombol pembayaran review_and_pay (BSI, DANA, GoPay), format singkat 15rb bisa, fallback teks daftar pembayaran kalau tombolnya gagal terkirim
- WA outbox Warung Panel: bot memakai sesi WA saat ini mengirim OTP register/hubungkan akun dan detail panel dari cpanel (tombol salin username/password/OTP + login, fallback teks biasa)
- Mute grup: reply/tag member lalu ketik mute (durasi opsional 10m/1h/1d), pesan tipe apa pun dari member ter-mute langsung dihapus bot, unmute lewat reply/tag, listmute buat lihat daftar, tersimpan per grup dan bertahan setelah restart
- Getmsg khusus owner: reply pesan lalu ketik getmsg buat isi code di balik pesan (raw message utuh termasuk view once/media, bentuk relayMessage siap salin) tampil sebagai rich message, code terlalu panjang dikirim sebagai file .js

- Playch khusus owner: playch <judul lagu> kirim thumbnail + musik opus (ptt + waveform) ke channel, format playch <lagu>, <id_ch> buat channel lain, ambil audio YouTube via yt-dlp bila tersedia atau endpoint play2 + konversi ffmpeg ke opus
- Sendch khusus owner: sendch <teks> kirim teks ke channel, reply foto/video/audio/stiker/dokumen lalu sendch <caption> kirim media itu ke channel (audio diubah jadi opus asli), format sendch <teks>, <id_ch> buat channel lain
- Lyricdev: lyricdev <judul lagu> [start-end] bikin video lirik gaya code editor (lirik diketik jadi baris kode, popup autocomplete, progress bar), contoh lyricdev seize the day avenged sevenfold 0:58-1:25, tanpa rentang diambil 30 detik pertama lirik, rentang 5-60 detik, antre render satu-satu, bisa di grup & chat pribadi

- TempMail: tempmail tampilkan single-select pilih domain (5 domain ReyCode) plus Auto acak, tempmail <nama> buat nama custom lalu pilih domain, tempmail <nama>@<domain> langsung jadi, cekinbox lihat email masuk alamat terakhir (isi email terbaru + kode OTP ditonjolkan), bisa di grup & chat pribadi

### 🔄 Diperbarui
- Edit AM sekarang bisa link Google Drive XML/ZIP preset (maksimal 5MB) selain link alightcreative, di web Warung Panel dan bot
- TikTok foto sekarang dikirim sebagai carousel: tiap foto jadi kartu geser (Foto 1/N, judul, uploader, tombol Buka Foto), lebih dari 10 foto dibagi beberapa carousel, fallback album/foto biasa kalau carousel gagal, audio tetap dikirim

- Nama egg di bot dirapikan jadi ReyCodeDGTL • Golang, ReyCodeDGTL • Node.js, dan ReyCodeDGTL • Python di daftar egg cpanel/addserver/belipanel (tampilan bot saja, nama egg di panel tidak diubah)

### 🛠️ Difix
- OTP/detail panel Warung Panel: JID tujuan sekarang diresolve lewat onWhatsApp ke LID penerima (bukan nomor bot), nomor sama dengan bot ditolak jelas, teks biasa dikirim dulu baru tombol salin biar pasti kelihatan
- Nomor tester Warung Panel boleh minta OTP lagi walau sudah terhubung (khusus tes kirim, pendaftaran final tetap ditolak)
- Cekidch diperbaiki: cekidch <link channel> sekarang ambil metadata lewat query MEX manual + parser format Argo (nama channel, ID channel, tombol copy ID), tidak lagi pecah JSON.parse di newsletterMetadata
- RVO diperbaiki: reply pesan view once lalu ketik rvo sekarang memakai sendRvo ReyCodeBaileys (platform Android saat login, raw view once ditangkap dan disimpan terbatas 3 hari), media dikirim ulang sebagai foto/video/audio/sticker/dokumen biasa, thumbnail fallback berlabel jelas kalau media penuh gagal
- Lyricdev sekarang kirim hasil sebagai pesan video biasa yang langsung bisa diputar, bukan dokumen MP4
