# Implementation Plan: Monitoring Inventaris Cerdas

## Overview

Implementasi sistem monitoring inventaris tiga-tier menggunakan Node.js + Express (backend), Node.js cross-platform agent, dan SPA HTML5/CSS3/Vanilla JS (dashboard). Penyimpanan data menggunakan SQLite via `sql.js` (pure JavaScript). Urutan implementasi dirancang untuk memaksimalkan eksekusi paralel antar komponen yang independen.

## Tasks

- [x] 1. Setup root `package.json` dan struktur folder proyek
  - Buat `package.json` di direktori root dengan semua dependensi: `express`, `express-session`, `bcryptjs`, `sql.js`, `uuid`, `systeminformation`, `chart.js`, `fast-check`, `jest`
  - Buat struktur direktori: `backend/`, `backend/middleware/`, `backend/routes/`, `backend/services/`, `backend/data/`, `agent/`, `dashboard/`, `dashboard/css/`, `dashboard/js/`, `tests/`
  - _Requirements: 14.6, 16.4, 16.5_

- [x] 2. Buat `backend/db.js` — database setup, schema, dan seeder
  - Implementasikan inisialisasi `sql.js` yang membuka atau membuat file SQLite di `backend/data/database.sqlite`
  - Ekspos fungsi `run(sql, params)`, `get(sql, params)`, `all(sql, params)`, dan `close()` dengan write-through persist ke disk menggunakan `fs.writeFileSync` setelah setiap mutasi
  - Jalankan DDL untuk membuat tabel: `users`, `api_keys`, `groups`, `nodes`, `telemetry`, `events`, `settings` sesuai schema di design document
  - Implementasikan `services/seeder.js`: cek flag `seeder_done`, buat 3 grup (LAB-404 dengan 21 node, Android-Devices dengan 3 node, Server-Lab dengan 2 node), data inventaris dan telemetri realistis, 25 event log dengan timestamp 12/6/2026 dan 12/7/2026, buat akun admin default `admin@eitss.local` dengan password via env variable, tandai `seeder_done = 1`
  - _Requirements: 1.6, 13.1, 13.2, 13.3, 13.4, 14.3, 16.1, 16.4_

- [x] 3. Buat middleware autentikasi
  - [x] 3.1 Implementasikan `backend/middleware/authSession.js`
    - Periksa `req.session.userId`; jika tidak ada kembalikan HTTP 401 (API route) atau redirect ke `/login` (halaman)
    - Attach `req.user` dari DB ke request object
    - _Requirements: 1.3_

  - [x] 3.2 Implementasikan `backend/middleware/authApiKey.js`
    - Baca header `x-api-key`, query tabel `api_keys` untuk key aktif (`is_active = 1`)
    - Kembalikan HTTP 401 dengan pesan deskriptif jika tidak ditemukan atau header tidak ada
    - Attach `req.apiKey` ke request object
    - _Requirements: 2.1, 2.2_

  - [ ]* 3.3 Tulis property test untuk authApiKey (Property 3)
    - **Property 3: API key accept/reject invariant**
    - **Validates: Requirements 2.1, 2.2**
    - File: `tests/apikey.property.test.js`

- [ ] 4. Buat `backend/routes/auth.js` — login dan logout endpoints
  - [ ] 4.1 Implementasikan login, logout, dan serve login page
    - Implementasikan `GET /login` yang menyajikan `dashboard/index.html`
    - Implementasikan `POST /api/auth/login`: query user by email, `bcrypt.compare` password, buat session `req.session.userId = user.id`, return `{success: true, username}` atau HTTP 401
    - Implementasikan `POST /api/auth/logout`: destroy session, redirect ke `/login`
    - _Requirements: 1.1, 1.2, 1.4, 1.5_

  - [ ]* 4.2 Tulis property test untuk autentikasi (Property 1 & 2)
    - **Property 1: Kredensial tidak valid selalu ditolak**
    - **Property 2: bcrypt hash memiliki cost factor ≥ 10 dan valid verify**
    - **Validates: Requirements 1.2, 1.5**
    - File: `tests/auth.property.test.js`

- [ ] 5. Buat `backend/services/anomaly.js` — logika deteksi anomali
  - [ ] 5.1 Implementasikan fungsi detectAnomalies
    - Implementasikan fungsi `detectAnomalies(nodeId, telemetry, userId)` yang load settings user, bandingkan cpu/ram/disk dengan threshold
    - Jika melampaui threshold: insert event anomali ke tabel `events`, broadcast SSE `anomaly` event
    - Jika sebelumnya anomali (cek dari in-memory Map) dan sekarang normal: insert event pemulihan, broadcast SSE `recovery` event, update status node ke `online`
    - Gunakan in-memory Map untuk melacak state anomali aktif per node
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6_

  - [ ]* 5.2 Tulis property test untuk deteksi anomali (Property 8 & 9)
    - **Property 8: Anomaly detection threshold crossing invariant**
    - **Property 9: Recovery state transition invariant**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.5**
    - File: `tests/anomaly.property.test.js`

- [ ] 6. Buat `backend/routes/agents.js` — heartbeat dan registrasi agent
  - [ ] 6.1 Implementasikan endpoint register agent dan heartbeat
    - Implementasikan `POST /api/agent/register` (require session): generate UUID API key, simpan ke tabel `api_keys`, return key
    - Implementasikan `POST /api/heartbeat` (require authApiKey): upsert node di tabel `nodes` menggunakan data inventaris dari payload, simpan record telemetri baru ke tabel `telemetry`, update `last_seen` dan `status`, panggil `detectAnomalies`, broadcast SSE `node_update` event
    - Jika node baru (belum ada di DB): buat entri node baru, catat event `powered_on` di tabel `events`
    - _Requirements: 2.3, 4.1, 4.2, 4.3, 4.4, 11.7_

  - [ ]* 6.2 Tulis property test untuk persistensi telemetri (Property 4 & 5)
    - **Property 4: Telemetry round-trip invariant**
    - **Property 5: Auto-registration node baru**
    - **Validates: Requirements 4.3, 4.4**
    - File: `tests/telemetry.property.test.js`

- [ ] 7. Buat `backend/routes/devices.js` — CRUD devices dan groups
  - Implementasikan `GET /api/devices` (require session): return semua nodes dengan status online/offline berdasarkan `last_seen` (online jika < 60 detik)
  - Implementasikan `GET /api/devices/:id` (require session): return node detail beserta 20 record telemetri terakhir
  - Implementasikan `GET /api/groups` (require session): return groups dengan node count
  - Implementasikan `POST /api/groups` (require session): buat group baru, catat event `group_change`
  - _Requirements: 4.5, 8.4, 11.7_

- [ ] 8. Buat `backend/routes/events.js` — log events dan ekspor
  - Implementasikan `GET /api/events` (require session): query tabel `events` dengan filter `type` (all/powered_on/offline/anomaly/group_change) dan `limit` (50/100/500), urutkan descending
  - Implementasikan `GET /api/events/export` (require session): stream response CSV atau JSON berdasarkan query param `format`; CSV harus memiliki header yang benar
  - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5_

- [ ] 9. Buat `backend/routes/account.js` — manajemen akun
  - Implementasikan `GET /api/account/me`: return profil user (email, username, avatar_url, theme)
  - Implementasikan `PUT /api/account/email`: validasi email baru, update di DB, return HTTP 409 jika duplikat
  - Implementasikan `PUT /api/account/password`: verifikasi old password dengan bcrypt, hash new password dengan salt rounds ≥ 10, update DB
  - Implementasikan `GET /api/account/settings` dan `PUT /api/account/settings`: ambil/update threshold CPU/RAM/Disk dan pengaturan lain
  - Implementasikan `POST /api/account/token`: generate UUID API key baru, simpan ke `api_keys`, return key (hanya sekali)
  - _Requirements: 2.4, 2.5, 7.4, 10.2, 10.3, 10.7_

- [ ] 10. Buat `backend/routes/stream.js` — SSE streaming endpoint
  - Implementasikan `GET /api/stream` (require session): set headers `Content-Type: text/event-stream`, daftarkan `res` ke `Set<Response>` klien aktif
  - Kirim `initial_state` event berisi snapshot semua node aktif segera setelah koneksi
  - Handle `req.on('close', ...)` untuk membersihkan koneksi dari set klien aktif
  - Ekspos fungsi `broadcast(eventName, data)` yang menulis ke semua klien aktif, tangani error per-klien tanpa mempengaruhi klien lain
  - _Requirements: 6.1, 6.2, 6.3, 6.4_

- [ ] 11. Checkpoint — Verifikasi backend terintegrasi
  - Pastikan semua route di-mount dengan benar di `server.js` dan tidak ada circular dependency
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 12. Buat `backend/server.js` — Express app entry point
  - Inisialisasi Express app dengan middleware: `express-session` (secret dari env, resave false, saveUninitialized false), `express.json()`, `express.static('dashboard')`
  - Mount semua route modules: auth, agents, devices, events, stream, account
  - Jalankan `initDb()` dari `db.js`, kemudian jalankan seeder, kemudian `app.listen` pada `process.env.PORT || 3000`
  - Tambahkan job periodik (setInterval 60 detik) untuk mendeteksi node offline dan broadcast `node_offline` SSE event serta catat event di DB
  - _Requirements: 1.3, 6.4, 11.7, 14.3, 14.5, 16.1_

- [ ] 13. Buat `agent/collector.js` — pengumpul data systeminformation
  - Implementasikan `async collectInventory()`: panggil systeminformation API untuk hostname, OS name/platform/version, architecture, CPU model/cores/clock, total RAM (MB), total disk (MB), IP address utama, MAC address; gunakan try/catch per-field dengan fallback `null`
  - Implementasikan `async collectTelemetry()`: panggil systeminformation API untuk cpu.currentLoad, mem (used/total), fsSize (used/size), battery (percent/hasBattery), time.uptime
  - Return `null` untuk field yang tidak tersedia di platform (terutama Android/Termux), jangan throw error
  - _Requirements: 3.1, 3.2, 3.3, 3.5, 3.6_

- [ ] 14. Buat `agent/cache.js` — manajemen cache offline
  - [ ] 14.1 Implementasikan cache FIFO dengan batas 1000 entri
    - Implementasikan `push(payload)`: tambah payload ke array cache, truncate ke 1000 entri FIFO jika melebihi batas, simpan ke `agent/cache.json` dengan `fs.writeFileSync`
    - Implementasikan `getAll()`: baca `agent/cache.json`, return array terurut dari terlama ke terbaru; jika file tidak ada atau korup return array kosong dengan log warning
    - Implementasikan `removeFirst(n)`: hapus n entri pertama dari cache, simpan kembali ke file
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5_

  - [ ]* 14.2 Tulis property test untuk cache (Property 6 & 7)
    - **Property 6: Cache round-trip saat offline**
    - **Property 7: Cache size tidak pernah melebihi 1000**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4**
    - File: `tests/cache.property.test.js`

- [ ] 15. Buat `agent/sender.js` — HTTP sender dengan retry
  - Implementasikan `async send(payload)`: HTTP POST ke `${BACKEND_URL}/api/heartbeat` dengan header `x-api-key: ${API_KEY}` dan `Content-Type: application/json`
  - Set timeout 10 detik per request menggunakan `AbortController`
  - Return `true` jika response HTTP 200; return `false` untuk ECONNREFUSED, ETIMEDOUT, atau response non-200
  - Khusus response 4xx (selain 401): log warning, return `false` tanpa cache (data bermasalah tidak di-retry)
  - _Requirements: 4.1, 5.1_

- [ ] 16. Buat `agent/agent.js` — main entry point agent
  - Baca konfigurasi dari `agent/config.json` atau env variable `BACKEND_URL` dan `API_KEY`; jika `config.json` tidak ditemukan dan env tidak ada, log error deskriptif dan `process.exit(1)`
  - Saat startup: jalankan `collectInventory()` sekali, load cache yang ada via `cache.getAll()`
  - Jika cache ada: kirim ulang secara berurutan via `sender.send()`, hapus entri yang berhasil via `cache.removeFirst()`
  - Jalankan loop utama setiap `interval` detik: `collectTelemetry()`, susun payload `{inventory, telemetry}` (inventory di-include hanya pada heartbeat pertama), `sender.send()` → jika gagal `cache.push()`
  - _Requirements: 3.1, 3.2, 3.4, 4.1, 5.1, 5.2, 5.5, 12.3, 12.4_

- [ ] 17. Checkpoint — Verifikasi agent berjalan
  - Pastikan `node agent/agent.js` dapat dijalankan tanpa syntax error dan loop berjalan
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 18. Buat `dashboard/index.html` — SPA shell
  - Buat HTML5 shell dengan struktur: `<nav>` navbar 48px (gradasi #0b3d91 ke #7cc51d, logo EITSS, dropdown profil), `<aside>` sidebar 54px (warna #7cc51d, 3 ikon navigasi), `<main>` area konten
  - Buat section untuk setiap halaman: `#page-devices`, `#page-account`, `#page-events`, semua tersembunyi kecuali yang aktif
  - Sertakan modal overlay untuk detail node (canvas Chart.js, data inventaris, tombol ekspor JSON)
  - Sertakan modal settings (threshold CPU/RAM/Disk, interval heartbeat)
  - Link semua CSS files (`main.css`, `devices.css`, `events.css`, `account.css`) dan JS files (`app.js`, `devices.js`, `events.js`, `account.js`, `charts.js`)
  - _Requirements: 8.1, 9.1, 10.1, 11.1, 15.1, 15.2, 15.3, 15.4, 15.6_

- [ ] 19. Buat CSS dashboard
  - [ ] 19.1 Buat `dashboard/css/main.css` — layout dan variabel global
    - Definisikan CSS variables: `--primary-blue: #0b3d91`, `--primary-green: #7cc51d`, warna-warna tema terang dan gelap
    - CSS reset, layout flexbox utama (navbar + sidebar + konten), navbar 48px dengan gradient, sidebar 54px
    - Styling aktif ikon sidebar (latar putih, ikon biru gelap), dropdown profil navbar, responsive utilities
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6_

  - [ ] 19.2 Buat `dashboard/css/devices.css` — styles halaman My Devices
    - Grid Card View layout (default), List View, Compact List, Detailed View styles
    - Node card dengan status indicator (hijau = online, merah/abu = offline), ikon OS, card size variants (small/medium/large)
    - Accordion group styles, filter dan sort controls toolbar
    - Modal detail node styles, telemetri info panel
    - _Requirements: 8.1, 8.2, 8.5, 8.6, 8.7, 8.8, 8.9, 9.1, 15.6_

  - [ ] 19.3 Buat `dashboard/css/events.css` dan `dashboard/css/account.css`
    - `events.css`: timeline layout per tanggal, event entry dengan ikon tipe, filter controls, tabs Reports
    - `account.css`: profil avatar section, form input styles, group cards section, toggle switch theme, token display
    - _Requirements: 10.1, 10.4, 10.5, 10.6, 11.1, 11.2, 11.3, 15.6_

- [ ] 20. Buat `dashboard/js/app.js` — inisialisasi dan routing SPA
  - Implementasikan router berbasis `location.hash` (#devices, #account, #events): tampilkan section yang sesuai, sembunyikan yang lain, update state ikon sidebar aktif
  - Inisialisasi SSE connection ke `/api/stream`, parse event, distribusikan ke modul yang sesuai (`devices.js`, `events.js`)
  - Implementasikan auto-reconnect SSE dengan delay 5 detik setelah koneksi terputus; tampilkan indicator "Reconnecting..." saat putus
  - Fetch profil user dari `/api/account/me` untuk tampilkan nama di navbar dropdown
  - Handle HTTP 401 dari API calls dengan redirect ke login
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 10.1, 15.3_

- [ ] 21. Buat `dashboard/js/devices.js` — halaman My Devices
  - [ ] 21.1 Implementasikan render node cards, view modes, filter, dan sort
    - Implementasikan render node cards dalam accordion groups dengan 4 view mode: Grid Card, List, Compact List, Detailed
    - Implementasikan filter real-time berdasarkan hostname/IP/OS/group menggunakan input event
    - Implementasikan sort berdasarkan Group/Name/Status/OS via dropdown
    - Implementasikan size switcher (Small/Medium/Large) yang mengubah CSS class pada container
    - Implementasikan event handler klik kartu → open modal dengan data inventaris lengkap node
    - Update kartu saat SSE `node_update` event diterima: perbarui status indicator, metric values
    - Update kartu saat SSE `node_offline` event: ubah status indicator ke merah/abu
    - Tampilkan ikon OS yang sesuai (Windows, Linux, macOS, Android)
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 9.1, 9.3, 9.4, 11.6_

  - [ ]* 21.2 Tulis property test untuk filter nodes (Property 10)
    - **Property 10: Filter completeness invariant**
    - **Validates: Requirements 8.3**
    - File: `tests/filter.property.test.js`

- [ ] 22. Buat `dashboard/js/events.js` — halaman My Events
  - Implementasikan render timeline events dikelompokkan per tanggal, urutkan descending
  - Render setiap entri dengan: ikon tipe event, timestamp terformat, nama agent/user, link ke node terkait (klik buka modal node), deskripsi kejadian
  - Implementasikan filter dropdown tipe event (All logs/Device Powered On/Device Powered Off/Group Changes/Anomalies) dan filter limit (Last 50/100/500)
  - Implementasikan tab "Reports" dengan tombol ekspor CSV dan JSON yang memanggil `/api/events/export?format=csv|json`
  - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

- [ ] 23. Buat `dashboard/js/account.js` — halaman My Account
  - Implementasikan form update email (PUT /api/account/email) dan update password (PUT /api/account/password) dengan feedback error/sukses
  - Implementasikan tombol "Create login token": POST /api/account/token, tampilkan API key sekali kepada user
  - Implementasikan toggle Switch Theme: apply/remove class `.dark-mode` pada `<body>`, simpan preferensi via PUT /api/account/settings
  - Implementasikan section "Device Groups": render group cards dari GET /api/groups, tombol "+ New" membuat group baru via POST /api/groups
  - Implementasikan tombol "Change image" untuk upload avatar (simpan sebagai data URL)
  - Implementasikan modal settings: load GET /api/account/settings, form threshold CPU/RAM/Disk, interval heartbeat, PUT /api/account/settings saat save
  - _Requirements: 2.4, 4.5, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

- [ ] 24. Buat `dashboard/js/charts.js` — grafik telemetri Chart.js
  - Implementasikan `initChart(nodeId, canvasId)`: buat Chart.js line chart dengan 4 dataset (CPU%, RAM%, Disk%, Battery%), maksimal 20 titik data, label waktu dari timestamp
  - Implementasikan `updateChart(nodeId, telemetryData)`: tambah data point baru ke chart, geser titik tertua jika sudah 20 titik, panggil `chart.update()`
  - Implementasikan `destroyChart(nodeId)`: destroy chart instance saat modal ditutup untuk mencegah memory leak
  - Simpan chart instances dalam Map `{nodeId → ChartInstance}` per sesi
  - _Requirements: 9.2, 9.5_

- [ ] 25. Checkpoint — Verifikasi dashboard terintegrasi
  - Pastikan tidak ada JavaScript error di console saat halaman dibuka, semua page section render dengan benar
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 26. Buat launcher dan dokumen pendukung
  - [ ] 26.1 Buat `start-all.js` — launcher script
    - Gunakan `child_process.spawn` untuk menjalankan proses backend (`node backend/server.js`)
    - Pipe stdout/stderr proses anak ke console dengan prefix
    - Cetak URL akses `http://localhost:3000` ke console setelah proses backend mulai
    - Handle SIGINT dan SIGTERM: kirim sinyal kill ke semua proses anak secara graceful sebelum exit
    - _Requirements: 14.1, 14.2, 14.4_

  - [ ] 26.2 Buat `agent/config.json` — konfigurasi default agent
    - Buat file dengan struktur `{"backendUrl": "http://localhost:3000", "apiKey": "GANTI_DENGAN_API_KEY_ANDA", "interval": 30}`
    - _Requirements: 12.3, 4.1_

  - [ ] 26.3 Buat `README.md` — dokumentasi proyek
    - Instruksi instalasi dependensi (`npm install` di root)
    - Instruksi menjalankan sistem (`node start-all.js`)
    - Cara mengakses Dashboard (`http://localhost:3000`) dan login dengan akun default
    - Perintah koneksi agent untuk Windows, Linux, macOS, dan Android Termux
    - Penjelasan singkat struktur direktori proyek
    - _Requirements: 16.5_

- [ ] 27. Final checkpoint — Verifikasi sistem end-to-end
  - Pastikan `node backend/server.js` berjalan tanpa syntax error
  - Pastikan `node agent/agent.js` berjalan tanpa syntax error
  - Pastikan dashboard tidak menghasilkan JavaScript error saat dibuka di browser
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks bertanda `*` bersifat opsional dan dapat dilewati untuk delivery lebih cepat (MVP)
- Design dokumen menggunakan JavaScript (Node.js), sehingga tidak diperlukan pemilihan bahasa
- Setiap task mereferensikan requirement spesifik untuk traceability
- Checkpoint memastikan validasi inkremental sebelum lanjut ke komponen berikutnya
- Property tests menggunakan library `fast-check` v3.x dengan minimum 100 runs per property
- Database sql.js di-persist ke disk menggunakan write-through setelah setiap mutasi
- Agent tidak menggunakan framework HTTP — cukup Node.js built-in `fetch` atau `http` module
- Dashboard tidak menggunakan framework CSS eksternal (pure CSS3)
- Backend tidak menggunakan native SQLite bindings (tidak ada `better-sqlite3`)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2"] },
    { "id": 1, "tasks": ["3.1", "3.2"] },
    { "id": 2, "tasks": ["3.3", "4.1", "5.1", "7", "8", "9", "10"] },
    { "id": 3, "tasks": ["4.2", "5.2", "6.1"] },
    { "id": 4, "tasks": ["6.2", "11"] },
    { "id": 5, "tasks": ["12"] },
    { "id": 6, "tasks": ["13", "14.1"] },
    { "id": 7, "tasks": ["14.2", "15"] },
    { "id": 8, "tasks": ["16"] },
    { "id": 9, "tasks": ["17"] },
    { "id": 10, "tasks": ["18", "19.1", "19.2", "19.3"] },
    { "id": 11, "tasks": ["20", "21.1", "22", "23", "24"] },
    { "id": 12, "tasks": ["21.2", "25"] },
    { "id": 13, "tasks": ["26.1", "26.2", "26.3"] },
    { "id": 14, "tasks": ["27"] }
  ]
}
```
