# Ceki Card Assets + Game

Struktur awal aset kartu ceki Bali.

## Mainkan gamenya

```bash
cd app
npm install
npm run dev
```

Buka http://localhost:5173 — **Lawan Bot** (offline) atau **Multiplayer** (room).

Detail fitur & aturan: lihat [`app/README.md`](app/README.md).

### Kartu & Git / Vercel

- File kartu = **JPG lokal** di `suit/` + `honor/` (bukan load online).
- Saat build, di-copy ke `app/client/public/cards/` → URL `/cards/...`.
- Push ke Git: **kode `app/` + folder `suit/` + `honor/`** (bukan asset-only).
- **Deploy free (all-in-one):** [Render](https://render.com) — lihat `render.yaml` + langkah di [`app/README.md`](app/README.md).

### Jalankan dengan Docker

Docker akan membangun frontend dan server dalam satu image. Kartu lokal dari `suit/` dan `honor/` ikut disalin saat build.

```bash
docker compose up --build -d
```

Buka http://localhost. Socket.IO, UI, dan health check tersedia dari layanan yang sama. Untuk mengganti port host:

```bash
CEKI_PORT=8080 docker compose up --build -d
```

Periksa status dengan `docker compose ps`, log dengan `docker compose logs -f`, dan hentikan dengan `docker compose down`.

Build image secara langsung:

```bash
docker build -t ceki:latest .
docker run --rm -p 80:80 ceki:latest
```

---

## Aset

Folder:
- `raw/wikimedia/`: tempat file gambar asli jika nanti diunduh dari Wikimedia Commons.
- `suit/ban/`: kartu suit `ban` (1-9).
- `suit/sok/`: kartu suit `sok` (1-9).
- `suit/tong/`: kartu suit `tong` (1-9).
- `honor/`: tiga kartu kehormatan.
- `group/`: metadata grup kartu yang bisa dipasangkan/digabung di game.
- `docs/`: catatan sinkronisasi nama lokal.

File utama:
- `manifest.json`: daftar 30 kartu, suit, rank, sumber Wikimedia, dan objek `names` yang mendukung banyak versi nama.
- `groups.json`: grup kombinasi dasar untuk kebutuhan game logic.
- `docs/tiktok-name-sync.md`: tempat sinkronisasi nama kartu dari referensi TikTok.

Catatan:
- Struktur ini memakai nama canonical `ban`, `sok`, `tong` karena konsisten dengan sumber ceki yang terdokumentasi.
- Setiap kartu sekarang punya `names.international`, `names.local_bali`, dan `names.other` agar mudah ditambah nama lain nanti.
- Nama lokal Bali sudah diisi dari screenshot yang diberikan pengguna. Jika ada revisi istilah per daerah atau per meja bermain, cukup tambahkan ke `names.other` atau `aliases`.
- File mentah ada di `raw/wikimedia/`, sedangkan salinan siap pakai ada di `suit/` dan `honor/` dengan nama canonical `id`.

## Admin dan penyimpanan data

Buka `/admin` pada server aplikasi. Akun tetap adalah `superadmin` dengan kata sandi yang ditentukan pemilik. Server menyimpan hash scrypt, sesi berlaku delapan jam dan berakhir saat server restart. Jalankan dengan HTTPS di deployment.

Runtime minimum Node 22.12. Skrip npm sudah menyertakan flag SQLite untuk versi tersebut.

Dashboard mencatat pertandingan online yang dimulai, permainan bot yang dilaporkan saat perangkat terhubung, meja online dibuat, ronde online selesai, serta meja aktif. Pemain unik menggunakan ID browser yang sudah bermain. Menghapus penyimpanan browser atau berganti perangkat menghasilkan ID baru. Angka mulai dari pemasangan fitur ini dan bukan rekonstruksi riwayat sebelumnya.

Master kartu menyimpan seluruh nama dalam satu operasi. Nama disiarkan ke pemain terhubung dan dipakai pada kartu, hover, katalog, indikator tunggu dan hasil permainan. Pola kombinasi tetap memakai ID kartu. Browser menyimpan salinan nama untuk pemakaian saat koneksi terputus. Halaman panduan HTML statis merupakan konten editorial dan tidak diubah oleh editor nama.

Database berada di `CEKI_DATA_DIR/ceki.db`, dengan default `.ceki-data` relatif ke direktori proses. Docker memakai `/data` dan Compose menyediakan volume `ceki-data`. Pada Kubernetes/PaaS, mount persistent volume ke `/data` dan gunakan satu replika aplikasi. Data pada filesystem container tanpa volume akan hilang saat container diganti. SQLite dan sesi permainan saat ini tidak mendukung sinkronisasi beberapa replika. Backup direktori data sebelum mengganti deployment.

Sidebar kanan saat bermain menampilkan buangan terbaru lebih dahulu, dua kartu per baris dengan tumpukan setengah tinggi. Pada layar kecil, gunakan kartu buangan di kursi pemain atau tombol Lihat untuk membuka dialog yang dapat digulir.
