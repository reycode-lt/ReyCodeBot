# Changelog ReyCodeBot

## v1.8.0

### 🔄 Diperbarui
- AM Finder sekarang otomatis lewat amfinder.web.id: bot menyelesaikan handshake + proof-of-work situsnya sendiri lalu memanggil /api/find (SSE) buat ambil preset dari deskripsi/bio/komentar creator TikTok dan YouTube, hasil didedupe per file Drive, kalau situsnya gagal otomatis fallback ke scraper lib/amfinder.js sendiri + paste komentar
- AM Finder alternatif kalau komentar TikTok diblokir dari server bot: bot ambil link bio creator dari profil (link preset di halaman bio ikut dipindai), kalau tetap tidak ketemu bot minta paste komentar creator dalam 5 menit lalu link preset XML/ZIP/Drive-nya langsung diambil dan dikasih tombol Buka/Salin, fallback mobile sekarang paralel biar tidak lama
- AM Finder: komentar diambil lewat API web TikTok bertanda tangan SDK TikTok sendiri (fallback mobile), komentar creator/pinned + balasannya diprioritaskan, link XML/ZIP/Drive/MediaFire dari creator langsung diterima walau tanpa kata preset/https, cookie TikTok sendiri bisa diisi lewat global.tiktokCookie di config kalau TikTok minta login
- AM Finder sekarang pakai lib/amfinder.js sendiri, tidak lagi API orang lain: resolve link TikTok, baca info video, pindai komentar + balasan cari link preset alightcreative/drive/mediafire
- Edit AM sekarang bisa link Google Drive XML/ZIP preset (maksimal 5MB) selain link alightcreative, di web Warung Panel dan bot
- TikTok foto sekarang dikirim sebagai carousel: tiap foto jadi kartu geser (Foto 1/N, judul, uploader, tombol Buka Foto), lebih dari 10 foto dibagi beberapa carousel, fallback album/foto biasa kalau carousel gagal, audio tetap dikirim

### 🆕 Ditambahkan
- Nomor tester Warung Panel boleh minta OTP lagi walau sudah terhubung (khusus tes kirim, pendaftaran final tetap ditolak), bridge bot tetap mengirim OTP tester ke JID nomornya walau onWhatsApp bilang tidak terdaftar
- OTP/detail panel Warung Panel: JID tujuan diresolve lewat onWhatsApp ke LID penerima (bukan nomor bot), nomor sama dengan bot/tidak terdaftar ditolak jelas, teks biasa dulu baru tombol salin
- WA outbox Warung Panel: bot memakai sesi WA saat ini mengirim OTP register/hubungkan akun dan detail panel dari cpanel (tombol salin username/password/OTP + login, fallback teks biasa)
- Command pay/bayar khusus owner: pay <nominal> <keterangan> kirim tombol pembayaran review_and_pay (BSI, DANA, GoPay), format singkat 15rb bisa, fallback teks daftar pembayaran kalau tombolnya gagal terkirim
- Game Speedy Dash: ketik dash (alias sonic/speedy/speeddash), game HTML lari landak bisa dimainkan langsung di chat (tombol BOOST & JUMP, kumpulin ring, hindari turret laser merah, boss tiap 50 ring, ada musik & sound, mute persisten), grup & pribadi
- Game Dino Runner: ketik dino, game HTML Dino Runner bisa dimainkan langsung di chat (tap layar buat lompat, ada skor & best score), grup & pribadi
- Car Display: cardisplay <teks> bikin gambar teks amber nyala di layar display mobil (pakai \n atau | buat ganti baris, alias cardisp, grup & pribadi)
- Command blockcmd/unblockcmd/listblockcmd khusus owner: blokir command bot biar tidak bisa dipakai (bisa banyak sekaligus, tersimpan di database, blockcmd sendiri tidak bisa diblokir biar tidak terkunci)
- Command del/delete/hapus: reply pesan lalu ketik del buat menghapusnya, atau react 🗑️/♻️ pada pesan (khusus owner/admin grup, di grup bot harus admin buat menghapus pesan member)
- Command block/unblock (alias blokir/unblokir) khusus owner: reply/tag/nomor target (format 08xx bisa, banyak nomor maks 10) buat blokir atau buka blokir dari akun bot, target LID di grup diubah ke nomor aslinya dulu
- swgc diganti code asli: swgb/swgc/swgch khusus owner di grup, status grup teks (font rounded) dan reply foto/video/audio jadi status grup media
- Command taggroup/tagall di grup: mention seluruh anggota pakai nama grup (group mention), cooldown 5 detik
- Command promote/demote admin grup: reply/tag/nomor target (format 08xx bisa, banyak nomor maks 10), alias up/down, admin grup saja dan bot harus admin, pemilik grup tidak bisa diturunkan
- Command me: canvas comic profil akun WhatsApp (foto profil, nama, nomor, bio/tentang, role Owner/Reseller/Premium/Member, status & aktivitas, kontak wa.me) persis contoh comic UI, alias profilku/myprofile, grup & pribadi
- Edit AM di bot WA: editam linkpreset, lalu set1/set2 dst reply foto, render otomatis, ada editam hd/status/batal
- Edit AM sekarang bisa di grup juga, bukan cuma chat pribadi (sesi per orang per chat, set1 di grup reply foto sendiri)
- Progres render persen, pesannya di-edit terus
- Command add nomor ke grup: add 628xx (format 08xx bisa, banyak nomor sekaligus, privasi dikunci = link undangan otomatis terkirim)
- Notifikasi update sekarang berisi daftar perubahan
- HD gambar di bot: reply foto + hd (atau caption hd), bisa di chat pribadi & grup, hasil dikirim sebagai dokumen anti-compress

- Fake FF Lobby: fakeff solo/duo/squad4/squad5 Nama1|Nama2 (tambah nomor lobby di belakang, tanpa nomor = random), bisa di grup & chat pribadi
- Welcome Canvas grup: member baru masuk disambut gambar canvas manga (foto profil, nama, nama grup, member ke berapa) sambil di-tag, aktifin pakai welcome on (admin grup), welcome off/status/tes
- Command accall/accallmember di grup: setujui permintaan masuk yang tertahan, accall = semua, accall 5 = 5 orang pertama (admin grup, bot harus admin)

- Jadibot dari Warung Panel: buka menu Jadibot di web, isi nomor WA, kode pairing muncul di web, ada status aktif dan tombol stop (satu akun satu jadibot)

- Stiker Brat: brat <teks> stiker teks gaya album Brat (putih, teks hitam), bratvid <teks> versi animasi mengetik, bisa di grup & chat pribadi, maks 100 karakter
- brat dan bratvid sekarang support emoji warna (😖🔥🤍 tampil berwarna, bukan kotak kosong)
- MediaFire Downloader: mediafire/mf <link> download file MediaFire, file di bawah 100MB dikirim sebagai dokumen, yang lebih besar dikasih link download langsung

### 🛠️ Difix
- me canvas: foto profil sekarang diambil dari JID nomor (participantAlt/LID mapping) bukan cuma LID, nama huruf fancy/emoji dinormalkan biar nggak jadi kotak/? di canvas
- Mode HD Edit AM yang sebelumnya jatuh ke preview
- Buffering video hasil Edit AM (streaming Range + faststart)
- API bot ke-block maintenance Warung Panel
- cekupdate gagal karena tabrakan cek otomatis/manual
- saudio gagal di video dengan channel audio aneh (LFE+LFE2), sekarang channel-nya dipaksa stereo/mono dan video tanpa suara dikasih pesan jelas
- cekidch: pengikut saluran sekarang kebaca, ID dilengkapi @newsletter, balasan teks biasa biar pasti kelihatan, link salah dikasih pesan jelas
- cekidch beneran jalan: kunci data saluran di Baileys fork salah nama (XWAPaths), sekarang metadata saluran kebaca

- Jadibot sekarang bangun lagi sendiri habis bot restart, nggak perlu pairing ulang
- rvo: ketahuan akar masalahnya, WhatsApp sekarang menahan media view once dari bot perangkat web (mediaKey dan URL kosong, isinya nggak pernah sampai ke bot). Bot sekarang mendeteksi view once yang ditahan dan kasih pesan jujur (kirim ulang nggak membantu), mencatat stub view once di log, dan langsung menyimpan view once yang payload-nya benar-benar sampai. Biar rvo jalan lagi bot perlu pairing ulang sebagai perangkat Android

- getp rich-nya beneran jalan: kemarin salah kunci (richMessage), fork Baileys kenalnya richResponse, jadi selalu jatuh ke file .js. Sekarang code tampil di blok code rich, fallback cuma kalau beneran gagal dan error-nya dicatat di log

- delete pesan sekarang jalan: m.quoted.key sekarang ada isinya (sebelumnya kosong jadi error Invalid media type), sendMessage { delete: m.quoted.key } menghapus pesan yang di-reply

### 🔄 Diperbarui
- play2 dikembalikan seperti semula: play2 <judul> (alias spotify/spplay) kirim foto cover + caption info lagu, lalu file MP3-nya (player HTML dihapus)
- Canvas me dan welcome sekarang pakai desain comic versi 2.0 yang rapi: foto profil besar di lingkaran burst, nama, nomor, bio/sapaan, detail akun/member, panel informasi WhatsApp/grup, kontak wa.me, pengaturan, dan tombol Edit Profil/Baca Aturan Grup. Welcome sekarang ambil PP dari JID nomor hasil LID mapping juga
- Kualitas render Edit AM: preview 720x1280 30fps CRF17, final CRF16, HD CRF14 resolusi asli
- Hasil editam bot dikirim sebagai dokumen, anti-compress WhatsApp
- Waktu tunggu render bot jadi 90 menit
- Saudio flow baru: reply foto/stiker + saudio, bot minta audionya, lalu kirim voice note/file audio biasa tanpa reply (sesi 5 menit, saudio batal buat batalin)
- Fitur swm (sticker watermark) dihapus
- accall sekarang diam kalau nggak ada yang tertahan, laporan cuma muncul kalau ada permintaan masuk
- Menu bot sekarang single-select kategori: tap tombol Pilih Kategori, pilih kategorinya (misal Tools), bot kirim teks baru berisi semua perintah di kategori itu (menu <kategori> tetap bisa, fallback teks daftar kategori kalau tombol gagal)
- Fake FF flow baru: ketik fakeff, pilih Solo/Duo/Squad4/Squad5 dari single-select, lalu kirim nama biasa tanpa reply (sesi 2 menit, batal buat batalin, cara langsung fakeff duo Nama1|Nama2 tetap bisa)
- Ping sekarang pakai canvas manga (PING, latency, uptime, bar CPU/RAM/Disk) dengan caption teks SERVER REAL-TIME MONITOR lengkap: latency & uptime, spesifikasi host, CPU, RAM & swap, process bot, storage, network, aktivitas sistem
- Fitur callgrup/obrolan suara grup dihapus
- Stiker brat/bratvid diperbaiki: teks sekarang tebal (bold + outline) dan nempel kiri atas kayak album Brat, nggak lagi tipis di tengah
- Fitur stiker quote dihapus
- fakemsg dikembalikan ke code asli: reply pesan lalu fakemsg <teks> (alias fmsg/fakedmsg), khusus owner
- getp sekarang pakai richMessage: code plugin tampil di dalam blok code, ada nama source-nya (plugins/...), khusus owner, fallback teks/dokumen kalau rich gagal terkirim
- Eval sekarang command-nya x (eval/ev/js tetap bisa, > juga), code dan hasilnya tampil di rich message blok code, nulis eval dobel otomatis dibersihkan
- Baileys fork sekarang kenal sendMessage product dan order format simpel ({ product: { title, price } }, { order: { title, total, items } }) jadi kartu interactive, location juga bisa pakai latitude/longitude

