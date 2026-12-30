# Catatan Perubahan (Changelog) — 16 Desember 2026

Berikut adalah ringkasan perubahan yang telah diterapkan pada kode backend, frontend/web dashboard, dan konfigurasi **EITSS (Smart Inventory Monitoring)**:

---

## 1. Tampilan Web — Halaman `My Devices` & Detail Grup
- **File:** `dashboard/index.html`, `dashboard/css/devices.css`, `dashboard/js/devices.js`, `dashboard/js/charts.js`
- **Toolbar Atas:**
  - Judul `My Devices` dengan 4 tombol *View Switcher* (`Compact List`, `List View`, `Grid Card View`, `Detailed View`) di pojok kanan atas.
  - Toolbar kontrol seragam (`height: 26px`): tombol reset filter `[✕]`, `Connect All` (`#28a745`), `Disconnect All` (`#dc3545`), checkbox `Auto`, `Scroll To Top`, `Settings` (`#2b579a`), `MeshSync`, input `Filter`, serta dropdown `Size` dan `Sort`.
- **Kartu Perangkat & Grup:**
  - Header grup menampilkan panah collapse (`▾`/`▸`), nama grup yang dapat diklik untuk membuka detail grup, dan jumlah node di sisi kanan.
  - Tautan `MeshCmd` dan `Router` dipindahkan ke bawah daftar kartu pada setiap grup.
  - Mode Grid menggunakan gaya *Screen Preview Tile* (`240px × 175px` pada ukuran Medium): header abu-abu `#e6e6e6` (ikon OS + hostname + badge `MC` jika dari MeshCentral + status dot) dan area preview hitam `#000000` (`Disconnected` saat offline, atau overlay metrik `ONLINE`, IP, OS, CPU, RAM, Disk saat online).
  - Mode List menggunakan baris tabel *zebra-striped* (`#ffffff` / `#f5f5f5`) dengan nama OS lengkap di tengah dan status `Powered` / `Offline` di kanan.
- **Sub-Halaman Detail Grup (`General` & `Summary`):**
  - Mengklik nama grup membuka sub-tab `General` (metadata grup, tombol `+ Add Agent` & `Invite`, *User Authorizations*, dan daftar *Devices* zebra-striped) serta sub-tab `Summary` (4 Donut Chart: *Power States*, *Agent Types*, *Connectivity*, *Security* melalui `EitssCharts.drawDonut()`).

---

## 2. Tampilan Web — Halaman `My Account` & Service Worker
- **File:** `dashboard/index.html`, `dashboard/css/account.css`, `dashboard/js/account.js`, `dashboard/sw.js`
- **Layout & Tipografi:**
  - Judul `My Account` (`font-weight: 400`, `28px`, `#222222`) dengan layout 2 kolom (`Account actions` + `Device Groups` di kiri, kotak avatar di kanan).
  - Seluruh 9 tautan `Account actions` (termasuk `Delete account`) diseragamkan berwarna biru link `#0056b3` dengan garis bawah.
  - Kartu `Device Groups` menggunakan tata letak menyamping (`flex-wrap: wrap`), lebar `250px`, ikon komputer + jaringan `36×36`, dan langsung membuka sub-tab `General` grup terkait saat diklik.
  - Kotak avatar `155×155` menampilkan SVG siluet pria berambut gelap berkemeja hijau dengan tautan `Change image` di bawah kotak.
  - Kotak error inline `"Izin ditolak."` saat load halaman diganti dengan toast transien yang hanya muncul jika aksi pengguna ditolak.
- **Service Worker (`dashboard/sw.js`):**
  - Cache diperbarui ke `eitss-v2` dengan strategi **network-first** untuk aset statis dan pembersihan otomatis cache lama (`eitss-v1`) saat `activate`.

---

## 3. Tampilan Web — Halaman `My Events` & `My Reports`
- **File:** `dashboard/index.html`, `dashboard/css/events.css`, `dashboard/js/events.js`
- **Sub-Tab Navigasi:** Block tabs klasik (`#e9ecef` non-aktif, `#0e2439` teks putih aktif tanpa garis bawah).
- **Sub-Tab `Events`:**
  - Toolbar abu-abu `#f2f2f2` dengan `Filter:`, `Show:`, dan tombol unduh cepat CSV `[↓]`.
  - Baris log 2 kolom horizontal: gutter ikon kiri (`42px`, `#f5f5f5`, ikon SVG `#555555` per kategori) dan teks log kanan (`waktu - actor - device link - deskripsi`) tanpa badge kotak.
- **Sub-Tab `Reports`:**
  - Toolbar penuh `#e9ecef` berisi tombol biru `Generate Report...` yang membuka panel pilihan jenis laporan (*Event Logs Summary*, *Device Inventory & Resource Report*, *Anomaly History*) dan format unduhan (`CSV`, `JSON`, `Print/PDF`).

---

## 4. Tampilan Web — Tombol Profil & Dropdown Navbar (`Asisten1`)
- **File:** `dashboard/index.html`, `dashboard/css/main.css`, `dashboard/js/app.js`
- **Tombol Profil:** Mini-avatar SVG lingkaran `26px` (menggantikan inisial `A`), tanpa outline fokus hitam, latar `rgba(0, 0, 0, 0.14)`, `border-radius: 6px`.
- **Menu Dropdown:** Kontainer putih (`min-width: 220px`, `border-radius: 10px`) berisi:
  1. `UI Settings` (submenu melayang: *Show Device Metrics*, *Compact Header*, *Refresh (s)* — tersimpan di `localStorage`).
  2. `Toggle Dark Mode` (mengubah `body.dark-mode` dan menyimpan ke `localStorage` + `/api/account/settings`).
  3. `Personal Notes` (membuka modal catatan pribadi tersimpan otomatis di `localStorage`).
  4. `My Account` (berpindah ke `#account`).
  5. `Logout` (warna abu-abu gelap `#374151`, konfirmasi sebelum keluar sesi).

---

## 5. Integrasi Backend MeshCentral & Database
- **File:** `backend/.env`, `backend/.env.example`, `backend/db.js`, `backend/services/meshcentralService.js`, `backend/routes/devices.js`
- **Konfigurasi:** Penambahan variabel `MESHCENTRAL_URL`, `MESHCENTRAL_USER`, `MESHCENTRAL_PASS`, `MESHCENTRAL_TOKEN`, `MESHCENTRAL_DOMAIN`, `MESHCENTRAL_CMD`.
- **Database (`backend/db.js`):** Penambahan kolom `mesh_node_id`, `mesh_id`, dan `source` pada tabel `nodes`.
- **Service & API:**
  - `backend/services/meshcentralService.js` untuk mengambil data perangkat via `meshctrl listdevices --json`, sinkronisasi ke tabel `nodes` + broadcast SSE `node_update`, serta membangun URL sesi / menjalankan aksi remote (`terminal`, `desktop`, `files`, `runcommand`, `power_wake`).
  - Endpoint `GET /api/devices/mesh-sync` dan `POST /api/devices/:id/remote-action` (dilindungi `authSession` dan pengecekan RBAC grup) pada `backend/routes/devices.js`.
  - Tombol `MeshSync` di toolbar `My Devices` serta tombol `Remote Terminal`, `Remote Desktop`, dan `MeshFiles` di modal detail perangkat.

---

## 6. Perbaikan GitHub Pages, Server Port 3001, Kredensial Admin & UI Refinement (OpenCode)
- **Commit terkait:** `d77de2d` (`fix: use relative asset paths for GitHub Pages`), `97d5818`, `b0d184d`, `4a74b49`
- **Path Aset Relatif untuk GitHub Pages:**
  - `dashboard/index.html`: seluruh `href="/css/..."`, `src="/js/..."`, dan registrasi `sw.js` diubah menjadi relatif (`./css/...`, `./js/...`, `./sw.js`).
  - `dashboard/sw.js`: cache fallback diubah dari `/` menjadi `./` (`eitss-v13`). Endpoint API `/api/...` tidak diubah.
- **Kredensial Admin & Server Port `3001`:**
  - Kredensial admin diperbarui melalui `ADMIN_PASSWORD` di `backend/.env` (nilai tidak disimpan di repo); variabel lain termasuk konfigurasi MeshCentral tidak diubah.
  - Hash bcrypt akun `admin@eitss.local` di `backend/data/database.sqlite` diperbarui langsung tanpa menghapus data tabel lain (`nodes: 27`, `events: 675`).
  - Server dijalankan lokal di `http://localhost:3001` dengan `PORT=3001 node backend/server.js`.
- **UI Refinement (`dashboard/index.html`, `dashboard/css/main.css`, `dashboard/css/devices.css`):**
  - Navbar menggunakan gradient biru-ke-hijau EITSS dengan subtitle `Engineering IT Solution Service` dan indikator `Live` yang lebih minimalis.
  - View switcher dipindahkan ke kanan toolbar; `+ Connect Agent`, `MeshSync`, dan status MeshCentral dipindahkan ke baris ringkas `device-extra-bar`.
  - Grid `Medium` 4 kolom (responsif 3/2/1), kartu perangkat lebih bersih dengan preview hitam dan tombol `Log` hanya tampil saat hover/focus, plus dukungan `dark-mode`.
