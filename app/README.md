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
