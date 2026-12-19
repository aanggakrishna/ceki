# Ceki Game

Game kartu Ceki Bali — **multiplayer realtime** + **offline vs bot**.

## Fitur

- Deck **120 kartu** (30 jenis × 4) dari aset di root repo
- Kombinasi **soca** (3 kartu identik) dan **serigat** (3 kartu satu frame)
- 11 kartu per pemain, giliran searah jarum jam
- Buka kocokan atau ambil buangan terakhir pemain sebelumnya. Hanya nyaga dapat melihat bukaan lawan selama ronde.
- Mecari = 1 soca + 2 serigat + medua. Nyaga = 2 soca + 1 serigat + 2 kartu setepi. Pola lima (AABBC) memakai pasangan terdepan sebagai target, dapat dipilih lewat tombol di meja.
- Bukaan kocokan diperiksa mulai dari pembuka lalu menurut urutan kursi. Pembuka yang melengkapi soca mendapat Ngandang (2 poin), kemenangan lainnya Ngambah (1 poin). Kocokan habis tanpa pemenang berarti Nyapih.
- Drag-drop urutkan hand
- Room online: create / join, owner start (≥2, maks 5)
- Offline: 1 manusia + 1–4 bot
- Supabase Auth guest sessions, optional email account linking, room snapshots, and PWA support (requires project configuration)

## Jalankan

```bash
cd app
npm install
npm run dev
```

- Client: http://localhost:5173  
- Server (Socket.IO): http://localhost:3001  

Vite mem-proxy `/socket.io` ke server.

### Production

```bash
cd app
npm install
npm run build
npm start
```

Server menyajikan `client/dist` di port `3001` (atau `PORT`).

### Test engine

```bash
cd app
npm test
```

## Struktur

```
app/
  shared/   # pure TS rules + bot (dipakai client & server)
  server/   # Express + Socket.IO
  client/   # Vite + React
```

Aset kartu di-copy ke `client/public/cards` lewat `npm run copy-assets`.

## Menyiapkan Supabase dan PWA

Migrasi database ada di `supabase/migrations/`. Terapkan berurutan `0001_game_persistence.sql` sampai `0015_sounds.sql` ke project Supabase sebelum menjalankan seluruh fitur. Migrasi menyiapkan profil, snapshot room, riwayat, leaderboard, pertemanan, notifikasi, check-in, tantangan harian deterministik, lokasi komunitas, avatar, dan tautan profil publik. Hasil latihan melawan bot tetap lokal dan tidak masuk riwayat atau statistik. Lokasi GPS hanya diminta setelah pemain memilih berbagi. Database membulatkan koordinat ke kisi 0,1 derajat, tidak pernah mengembalikan koordinat tersebut, dan hanya RPC pencarian sekitar yang menggunakannya. Daerah juga bisa dipilih manual. Tantangan harian berganti menurut pola enam hari yang berulang sepanjang bulan dan hadiah poin hanya klaim satu kali per tantangan/hari. Poin disiapkan sebagai progres dan kosmetik non-tunai, tidak untuk taruhan, transfer, atau penukaran uang. Kode dan nama publik tidak menampilkan email. Snapshot room berisi kartu privat dan akses klien langsung dicabut oleh RLS. Server game menggunakan service-role key.

Jika migrasi sebelumnya belum dijalankan, buka Supabase Dashboard → SQL Editor, lalu jalankan file migrasi satu per satu sesuai urutan. Tautan profil dan pengecualian statistik bot ada pada [0007_online_only_stats.sql](supabase/migrations/0007_online_only_stats.sql). Jika penyimpanan profil menampilkan pelanggaran constraint `profiles_avatar_style_check`, jalankan [0008_avatar_style_ids.sql](supabase/migrations/0008_avatar_style_ids.sql) di SQL Editor untuk menyelaraskan ID avatar. Jika fungsi check-in harian menampilkan kolom `current_streak` ambigu, jalankan [0009_fix_daily_checkin_ambiguity.sql](supabase/migrations/0009_fix_daily_checkin_ambiguity.sql).

Migrasi [0010_seasons_push_replays.sql](supabase/migrations/0010_seasons_push_replays.sql) menambahkan:

- **Musim 3 bulan.** Musim mengikuti kuartal kalender waktu Bali (Jan–Mar, Apr–Jun, Jul–Sep, Okt–Des). Poin hangus dan Peringkat 3 Bulanan berbasis poin dari migrasi ini diganti oleh Poin Rank dan koin di 0011. Peringkat tahunan dihapus; klien lama yang meminta `yearly` mendapat peringkat musim.
- **Undangan 5 menit.** Undangan meja kedaluwarsa setelah 5 menit; tombol Gabung/Tolak di notifikasi hilang setelah itu.
- **Token push Firebase** (`push_tokens`) dan tabel `player_notifications` dimasukkan ke publikasi Realtime agar server dapat meneruskan notifikasi baru ke FCM.
- **Replay publik** (`game_replays`). Pertandingan di meja publik dan Ceki Kilat disimpan sebagai pembagian kartu awal plus urutan langkah, dengan ID akun diganti ID kursi. Replay dapat ditonton 30 hari dari tab **Meja Publik → Tonton**. Meja privat tidak pernah disimpan sebagai replay dan tidak bisa ditonton.
- **Tonton langsung.** Di tab yang sama, permainan publik dan Ceki Kilat yang sedang berjalan bisa ditonton dengan jeda 1 menit (`CEKI_SPECTATE_DELAY_MS`, minimal 10 detik). Server hanya mengirim langkah yang sudah lebih tua dari jeda itu, dan pemain tidak bisa menonton mejanya sendiri. Catatan langkah ikut tersimpan di snapshot meja (`game_rooms.state`, kunci `__replay`, hanya bisa dibaca server), sehingga permainan yang berjalan tetap bisa ditonton dan tetap menghasilkan replay setelah server restart. Tidak perlu migrasi tambahan.

### Musim rank, koin, dan bingkai (0011)

Migrasi [0011_ranked_seasons.sql](supabase/migrations/0011_ranked_seasons.sql) mengganti poin musim dengan dua nilai terpisah:

- **Poin Rank (RP)** dihitung server dari pertandingan online (`record_online_match`). Hanya akun Google yang mendapat RP, dan hanya lawan manusia yang punya akun yang dihitung. Menang Ngambah +10 per lawan, Ngandang +15 per lawan, kemenangan pertama hari itu ×2, Nyapih +2, kalah −8 (0 di Kepeng dan Slaka, +2 jika sempat Mecari/Nyaga). Lebih dari 5 pertandingan melawan kelompok yang sama dalam sehari membuat RP dibagi dua. Pemain yang terputus total lebih dari 2 menit selama pertandingan (`CEKI_LEAVE_PENALTY_AFTER_MS`, minimal 30 detik) kena −1; putus sinyal sebentar tidak dihitung. Aturan −1 ada di [0012_gentler_leave_penalty.sql](supabase/migrations/0012_gentler_leave_penalty.sql). Setiap perubahan tercatat di `rank_point_ledger`.
- **Tier**: Kepeng (0), Slaka (200), Mas (500), Mirah (900), Gelungan (1400), Raja Ceki (2000+). Divisi III/II/I dihitung di `shared/src/rank.ts`.
- **Akhir musim**: `ensure_current_season()` (dipanggil server saat start, tiap jam, dan sebelum mencatat pertandingan) menutup musim yang sudah lewat. Hasil tiap pemain disimpan permanen di `season_results`, hadiah koin dan bingkai diberikan menurut tier tertinggi, lalu RP musim baru dimulai dari batas tier separuh RP akhir.
- **Koin** (`player_wallet`, `coin_ledger`) dari check-in, tantangan, dan hadiah musim. Koin tidak hangus. Poin musim berjalan dipindahkan 1:1 menjadi koin saat migrasi. RPC lama tetap memakai nama kolom `points` agar versi aplikasi lama tidak rusak.
- **Bingkai avatar** (`player_items`, `player_cosmetics`): `rank` (ikut tier, bawaan), `none`, dan bingkai hadiah musim. Dipilih di **Profil → Musim**.
- **Perbaikan**: klien tidak bisa lagi menulis `game_history`; `game_key` memakai `match_id` UUID per pertandingan; meja yang lawannya bot atau tamu tidak menaikkan peringkat; akun tamu tidak bisa mengklaim tantangan.
- **Google Play Billing (disiapkan, belum aktif)**: tabel `billing_products` dan `billing_purchases`, serta RPC `grant_billing_purchase` dan `refund_billing_purchase` (khusus service role). Alur nanti: aplikasi Android mengirim purchase token ke server, server memverifikasi lewat Google Play Developer API, menyimpan baris berstatus `verified`, lalu memanggil `grant_billing_purchase`. Variabel `GOOGLE_PLAY_*` di `.env.example` belum dibaca oleh server.

### Admin, setting, dan Store (0013)

Migrasi [0013_admin_settings_store.sql](supabase/migrations/0013_admin_settings_store.sql) menambahkan:

- **Login admin dengan Google.** `/admin` hanya bisa dibuka akun yang masuk dengan Google dan e-mail Google-nya ada di tabel `admin_users` (awal: `anggashin@gmail.com`). Pemeriksaan membaca `auth.identities`, jadi akun e-mail biasa dengan alamat yang sama tidak lolos. Login kata sandi `superadmin` yang lama dihapus. Tambah admin lain: `insert into public.admin_users (email) values ('nama@gmail.com');`.
- **Setting per grup** di tabel `app_settings` (Poin Rank, Hadiah Akhir Musim, Hadiah Harian, Meja & Permainan, Bot, Store), dengan batas minimal/maksimal dan nilai bawaan. Fungsi database (RP, check-in, tantangan, tutup musim) langsung memakai nilai baru. Server game memuat ulang setting meja dan bot setiap menit.
- **Master data:** nama bot (`bot_names`), kategori Store (`store_categories`: Motif Kartu, Bingkai, Meja) dan produk (`store_products`) beserta seeder contoh. Gambar contoh ada di `client/public/store/`.
- **Produk:** harga koin, jumlah stok (kosong = tanpa batas), foto, deskripsi, kelangkaan otomatis dari stok (Legendaris ≤ 10, Epik ≤ 50, Langka ≤ 200, bisa diubah di Setting), rank minimal, periode jual, unggulan, aktif, dan urutan. Bingkai punya warna dan gaya (polos, ganda, bersinar).
- **Foto produk** disimpan di disk server game, bukan di Supabase. Docker me-mount folder host `/var/www/html/storage` (ubah lewat `CEKI_STORAGE_HOST_DIR`) ke path yang sama di container, dan server menyajikannya di `/storage/…` dengan cache 1 tahun. Tanpa Docker, file masuk ke `app/server/.ceki-storage` (atau `CEKI_STORAGE_DIR`).
  - Gambar dikompres di browser admin sebelum diunggah: diperkecil (motif kartu maks 400×864, meja 1280×800, bingkai 512×512) lalu diubah ke WebP kualitas 82%. Safari yang tidak bisa membuat WebP memakai JPG, atau PNG kalau gambarnya transparan.
  - Server hanya menerima WebP, PNG, atau JPG yang isinya benar-benar gambar (dicek dari byte awal), maks 2 MB. SVG ditolak karena bisa berisi skrip; SVG yang dipilih admin sudah diubah ke WebP di browser.
  - File baru selalu punya nama acak, jadi gambar lama tidak tertimpa. File yang tidak dipakai lagi tidak dihapus otomatis.
- **Pembelian** lewat `buy_store_product` (cek stok, rank minimal, saldo, satu per pemain). Produk yang sudah terjual hanya bisa dinonaktifkan, tidak dihapus. Motif kartu dan tema meja berlaku di layar pemilik; bingkai terlihat semua pemain.
- **Kelola pengguna:** daftar akun Google dan tamu dengan rank, koin, statistik, detail pertandingan dan riwayat koin, serta ubah koin dengan alasan (tercatat di `coin_ledger`).

### Aksi meja dan emoji reaksi (0014)

Migrasi [0014_table_actions_reactions.sql](supabase/migrations/0014_table_actions_reactions.sql) memindahkan menu **Aksi** di pinggir meja dan pilihan **emoji reaksi** ke master data (`/admin` → Master Data → Aksi Meja / Emoji Reaksi).

- **Aksi meja** (`table_actions`): judul di menu, pesan yang muncul di meja, ikon (30 pilihan), efek (tanpa efek, meja bergoyang, asap, semut berjalan), aktif, dan urutan. Seeder berisi 5 aksi lama (aktif) dan 5 ide baru (nonaktif). Pesan, ikon, dan efek ikut dikirim bersama aksinya, jadi semua pemain melihat hal yang sama.
- **Emoji reaksi** (`reaction_emojis`): 28 emoji, 8 yang lama aktif. Admin menyalakan/mematikan dengan satu klik, mengatur urutan, atau menempel emoji baru.
- Server game memuat ulang kedua daftar setiap menit dan hanya menerima aksi/emoji yang aktif. Sebelum migrasi dijalankan, daftar bawaan tetap dipakai.

### Suara (0015)

Migrasi [0015_sounds.sql](supabase/migrations/0015_sounds.sql) menambahkan suara ke permainan:

- **Suara aksi meja.** Setiap aksi di Master Data → Aksi Meja bisa diberi suara (unggah file atau pilih dari daftar Suara). Seeder: Goncangkan meja → gemuruh, Nitip kopi → ting.
- **Tombol suara** (ikon speaker di samping tombol emoji). Pilihan suaranya diatur di Master Data → Suara: nama, emoji di tombol, file suara, aktif, dan urutan. Semua pemain di meja mendengar suara yang dipilih, dengan jeda per meja seperti aksi meja. Pemain bisa membisukan suara di perangkatnya sendiri dari menu itu.
- **Setting → Suara:** tombol suara aktif, jeda antarsuara (8 detik), volume (80%), durasi maksimal file (6 detik), dan aksi meja memutar suara.
- **File suara:** MP3, M4A, AAC, OGG, WAV, atau WebM, maks 1 MB, disimpan di folder storage server (`/storage/sounds/…`) seperti foto produk. Durasi dicek di browser admin sebelum diunggah; server mengecek jenis file dari isinya.
- Enam suara contoh (gong, kulkul, tepuk, ting, tadaa, gemuruh) ada di `client/public/sounds/`.

### Notifikasi push Firebase

1. Buat project Firebase, tambahkan aplikasi Web, lalu salin `apiKey`, `authDomain`, `projectId`, `messagingSenderId`, dan `appId` ke variabel `FIREBASE_*` di `.env` (lihat `.env.example`).
2. Di Project settings → Cloud Messaging → Web configuration, buat key pair Web Push dan isi `FIREBASE_VAPID_KEY`.
3. Di Project settings → Service accounts, buat private key dan isi `FIREBASE_SERVICE_ACCOUNT_JSON` (JSON mentah atau base64). Nilai ini hanya untuk server.
4. Pastikan Realtime aktif di Supabase dan migrasi 0010 sudah diterapkan. Server mencatat `Firebase push relay listening…` saat aktif.

Pemain mengaktifkan push dari **Profil → Pengaturan → Izin aplikasi**, yang juga menampilkan status izin mikrofon dan lokasi. Push butuh HTTPS dan service worker versi build; di iPhone aplikasi harus dipasang ke Layar Utama.

Mode Ceki Kilat memasangkan pemain ke room lima kursi. Jika kursi belum lengkap setelah dua menit, server mengisi kursi kosong dengan pemain komputer bernama acak lalu memulai permainan. Identitas internal tetap bertipe bot, sedangkan tampilan meja memperlakukannya seperti pemain biasa.

Untuk Docker lokal, salin `.env.example` dari root repo menjadi `.env`, lalu isi URL project, publishable key untuk browser, dan service-role key untuk server. Jangan masukkan service-role key ke variabel `VITE_*`. `docker compose up --build` hanya menyematkan URL dan publishable key ke frontend. Tanpa environment Supabase, aplikasi tetap berjalan dalam mode lama dan room online belum tersimpan ke database cloud.

Jika Auth sudah dikonfigurasi, klien otomatis membuat identitas tamu. Pemain dapat menautkan akun tamu ke Google atau masuk dengan Google dari halaman depan. Aktifkan anonymous sign-ins dan manual identity linking di pengaturan Supabase Auth. Aktifkan provider Google, isi OAuth Client ID/Secret dari Google Cloud, lalu atur URL callback Supabase (`https://<project-ref>.supabase.co/auth/v1/callback`) di Google Cloud. Tambahkan URL aplikasi lokal dan domain produksi ke daftar redirect URL yang diizinkan Supabase. Akun tamu akan ditautkan ke Google agar identitas dan progresnya tetap sama.

Pemain dengan akun permanen dapat membuka halaman profil dari tombol akun di landing atau navigasi mobile. Di sana pemain melihat dan menyalin kode unik, mengganti nama tampilan, serta melihat ringkasan menang, kalah, Nyapih, Ngandang, Ngambah, mode permainan, dan 60 hasil terakhir. Nama profil dipakai sebagai nama publik dan disinkronkan saat masuk dari perangkat lain. Hasil online ditulis server, hasil lawan bot ditulis untuk akun yang sedang masuk. Riwayat dimulai setelah migrasi 0002 diterapkan, hasil pertandingan lama tidak dapat dipulihkan.

Menu **Komunitas** di navigasi mobile menyediakan leaderboard harian, bulanan, dan 3 bulanan, pencarian pemain berdasarkan awalan nama atau kode, profil statistik publik, permintaan teman, status online, serta undangan ke meja tunggu. Data dibatasi di sisi database melalui RPC dan leaderboard maksimal 50 baris. Status online menggunakan socket game yang sudah tersedia, tanpa polling berkala.

Avatar menggunakan DiceBear yang dirender lokal sebagai SVG. Pengguna memilih salah satu dari empat gaya dan membuat variasi karakter baru tanpa mengunggah gambar atau mengirim data ke layanan avatar pihak ketiga. Avatar dimuat saat komponen profil/komunitas dibuka.

PWA menyimpan app shell dan aset lokal berversi untuk akses offline. API dan Socket.IO tidak dimasukkan ke cache. Pembaruan menunggu persetujuan pemain agar pertandingan tidak dimuat ulang tiba-tiba.

Room yang tersimpan dapat dipulihkan setelah server restart. Untuk saat ini jalankan satu replika server game. Banyak replika memerlukan Socket.IO adapter bersama dan mutasi room yang dikoordinasikan agar state tidak saling menimpa.

## Kartu: lokal, bukan online

Game **tidak** mengambil gambar kartu dari internet saat main.

| Sumber di git (wajib di-push) | Dipakai runtime |
|-------------------------------|-----------------|
| `suit/ban|sok|tong/*.jpg` | di-copy → `/cards/suit/...` |
| `honor/*.jpg` | di-copy → `/cards/honor/...` |
| `manifest.json` | metadata/nama |

URL di `manifest.json` (Wikimedia) hanya **referensi/atribusi**, bukan path load game.

Path di browser: `/cards/suit/ban/ban_1.jpg` (static file di Vercel/CDN).

## Apa yang di-push ke Git

**Jangan** push folder asset saja. Push minimal:

```
suit/          ← gambar kartu (wajib)
honor/         ← gambar honor (wajib)
manifest.json
group/
app/           ← kode game
vercel.json
```

Tidak perlu commit `app/client/public/cards/*` (dihasilkan saat `npm install` / build).

## Deploy Render (free) — all-in-one

Satu Web Service free: **UI + kartu + multiplayer Socket.IO**.

### Syarat di GitHub
Push **seluruh `ceki/`** termasuk `suit/`, `honor/`, `app/`, `render.yaml`.

### Langkah (manual)
1. Buka [dashboard.render.com](https://dashboard.render.com) → **New +** → **Web Service**
2. Connect repo GitHub `ceki`
3. Isi:
   - **Root Directory:** `app`
   - **Runtime:** Node
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
   - **Instance type:** Free
4. **Create Web Service** → tunggu build hijau
5. Buka URL `https://ceki-game-xxxx.onrender.com`

### Atau pakai Blueprint
**New +** → **Blueprint** → pilih repo (ada `render.yaml`) → Apply.

### Catatan free tier
| | |
|--|--|
| Sleep | ~15 menit idle → cold start 30–60 detik |
| Room | Hilang saat sleep/restart (state di memory) |
| Kartu | Lokal di repo, di-copy saat build |

Cek health: `https://YOUR-APP.onrender.com/health` → `{"ok":true}`

```bash
# cek lokal sebelum push
cd app && npm run copy-assets && ls client/public/cards/suit/ban | head
```
