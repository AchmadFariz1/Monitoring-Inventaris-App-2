# Requirements Document

## Introduction

Monitoring Inventaris Cerdas (Smart Inventory Monitoring) adalah aplikasi berbasis web bergaya MeshCentral/EITSS untuk memonitor inventaris perangkat jaringan secara real-time. Sistem terdiri dari tiga komponen: (1) backend Node.js + Express dengan database SQLite via sql.js, (2) agent lintas platform berbasis Node.js yang berjalan di Android (Termux), Linux, Windows, dan macOS, dan (3) dashboard web HTML5/CSS3/Vanilla JS. Agent mengumpulkan data inventaris hardware dan metrik telemetri berkala, lalu mengirimkannya ke backend. Dashboard menampilkan data secara real-time menggunakan Server-Sent Events (SSE) dan grafik Chart.js.

## Glossary

- **Backend**: Server Node.js + Express yang berjalan di `backend/`, menyediakan REST API dan SSE endpoint
- **Agent**: Program Node.js lintas platform di `agent/` yang mengumpulkan data inventaris dan telemetri perangkat
- **Dashboard**: Antarmuka web di `dashboard/` yang diakses via browser pada `http://localhost:3000`
- **Node**: Satu perangkat fisik atau virtual yang terhubung ke Backend via Agent
- **Heartbeat**: Paket data periodik yang dikirim Agent ke Backend berisi metrik telemetri terkini
- **SSE**: Server-Sent Events, mekanisme streaming satu arah dari Backend ke Dashboard
- **API_Key**: Token autentikasi yang digunakan Agent untuk berkomunikasi dengan Backend
- **Session**: Sesi login pengguna yang dikelola Backend menggunakan express-session
- **Anomali**: Kondisi di mana metrik telemetri Node melampaui ambang batas yang dikonfigurasi
- **Grup**: Kelompok logis Node dalam Dashboard (contoh: LAB-404, Android-Devices, Server-Lab)
- **Telemetri**: Data metrik berkala meliputi CPU%, RAM%, Disk%, Baterai%, dan Uptime
- **Inventaris**: Data statis perangkat meliputi Hostname, OS, Arsitektur, CPU Model, Core/Clock, Total RAM, Total Disk, IP Address, MAC Address
- **Launcher**: File `start-all.js` yang menjalankan Backend dan menyajikan Dashboard sekaligus
- **Seeder**: Proses inisialisasi data awal (Node, Grup, Event contoh) saat Backend pertama kali dijalankan

---

## Requirements

### Requirement 1: Autentikasi Pengguna

**User Story:** Sebagai administrator, saya ingin masuk ke Dashboard menggunakan akun dan kata sandi, agar hanya pengguna yang berwenang dapat mengakses data inventaris.

#### Acceptance Criteria

1. WHEN pengguna mengirimkan formulir login dengan email dan kata sandi yang valid, THE Backend SHALL membuat Session pengguna dan mengarahkan pengguna ke halaman Dashboard utama
2. WHEN pengguna mengirimkan formulir login dengan email atau kata sandi yang tidak valid, THE Backend SHALL mengembalikan pesan kesalahan autentikasi tanpa membuat Session
3. WHILE pengguna belum memiliki Session aktif, THE Backend SHALL mengarahkan setiap permintaan halaman Dashboard ke halaman login
4. WHEN pengguna memilih aksi Logout dari dropdown profil, THE Backend SHALL menghapus Session dan mengarahkan pengguna ke halaman login
5. THE Backend SHALL menyimpan kata sandi pengguna menggunakan bcryptjs dengan salt rounds minimal 10 sebelum disimpan ke database
6. THE Backend SHALL menyediakan akun default administrator dengan email `admin@eitss.local` dan kata sandi yang dapat dikonfigurasi via environment variable saat Seeder berjalan

---

### Requirement 2: Autentikasi Agent via API Key

**User Story:** Sebagai operator jaringan, saya ingin setiap Agent menggunakan API_Key unik saat mengirim data, agar Backend dapat memvalidasi sumber data dan mencegah akses tidak sah.

#### Acceptance Criteria

1. WHEN Agent mengirim permintaan ke `POST /api/heartbeat` dengan header `x-api-key` yang valid, THE Backend SHALL memproses data Heartbeat dari Agent tersebut
2. IF Agent mengirim permintaan ke `POST /api/heartbeat` tanpa header `x-api-key` atau dengan API_Key yang tidak dikenali, THEN THE Backend SHALL menolak permintaan dengan status HTTP 401 dan pesan kesalahan deskriptif
3. THE Backend SHALL menyediakan endpoint `POST /api/agent/register` yang menerima nama Agent dan mengembalikan API_Key baru yang unik
4. WHEN administrator membuka halaman My Account dan memilih "Create login token", THE Dashboard SHALL menampilkan API_Key baru yang dihasilkan Backend untuk digunakan Agent
5. THE Backend SHALL menyimpan setiap API_Key dalam tabel dedicated di database SQLite beserta metadata pembuatan dan status aktif/nonaktif

---

### Requirement 3: Pengumpulan Data Inventaris oleh Agent

**User Story:** Sebagai administrator, saya ingin Agent secara otomatis mengumpulkan data inventaris hardware perangkat saat pertama kali terhubung, agar saya memiliki catatan lengkap spesifikasi setiap Node.

#### Acceptance Criteria

1. WHEN Agent pertama kali dijalankan, THE Agent SHALL mengumpulkan data Inventaris berikut menggunakan library systeminformation: Hostname, nama OS, versi OS, arsitektur CPU, model CPU, jumlah core CPU, kecepatan clock CPU (GHz), total kapasitas RAM (GB), total kapasitas Disk (GB), IP Address utama, dan MAC Address antarmuka jaringan utama
2. WHEN Agent berhasil mengumpulkan data Inventaris, THE Agent SHALL menyertakan data Inventaris tersebut dalam Heartbeat pertama yang dikirim ke `POST /api/heartbeat`
3. THE Agent SHALL berjalan pada platform Windows 10/11, Linux (Ubuntu 20.04+), macOS 11+, dan Android via Termux tanpa modifikasi kode sumber
4. THE Agent SHALL menggunakan Node.js versi 18 atau lebih tinggi sebagai runtime
5. THE Agent SHALL menggunakan library `systeminformation` versi terbaru untuk mengakses data hardware lintas platform
6. WHERE Agent berjalan di Android via Termux, THE Agent SHALL mengumpulkan data Inventaris yang tersedia dan menandai field yang tidak didukung platform sebagai `null`

---

### Requirement 4: Pengiriman Telemetri Berkala (Heartbeat)

**User Story:** Sebagai administrator, saya ingin Agent mengirimkan metrik kesehatan perangkat secara periodik, agar saya dapat memonitor kondisi setiap Node secara real-time.

#### Acceptance Criteria

1. WHEN Agent berjalan, THE Agent SHALL mengirim Heartbeat ke `POST /api/heartbeat` pada interval yang dapat dikonfigurasi dengan nilai default 30 detik
2. THE Agent SHALL menyertakan metrik Telemetri berikut dalam setiap Heartbeat: persentase penggunaan CPU (0–100), persentase penggunaan RAM (0–100), persentase penggunaan Disk (0–100), persentase kapasitas baterai (0–100 atau `null` jika tidak ada baterai), dan Uptime perangkat dalam detik
3. WHEN Backend menerima Heartbeat yang valid, THE Backend SHALL menyimpan data Telemetri ke database SQLite dan memperbarui timestamp `last_seen` Node yang sesuai
4. WHEN Backend menerima Heartbeat dari Agent yang belum pernah terdaftar, THE Backend SHALL membuat entri Node baru secara otomatis menggunakan data Inventaris dari Heartbeat tersebut
5. THE Backend SHALL menyediakan interval Heartbeat yang dapat dikonfigurasi per-Node melalui modal Settings di Dashboard dengan rentang nilai 10–300 detik

---

### Requirement 5: Offline Cache Agent

**User Story:** Sebagai administrator, saya ingin Agent menyimpan data sementara ketika koneksi ke Backend terputus, agar tidak ada data Telemetri yang hilang saat jaringan tidak stabil.

#### Acceptance Criteria

1. IF Agent gagal mengirim Heartbeat karena Backend tidak dapat dicapai, THEN THE Agent SHALL menyimpan data Heartbeat yang gagal ke file cache lokal dalam format JSON
2. WHEN koneksi ke Backend pulih, THE Agent SHALL mengirim ulang semua data Heartbeat yang tersimpan di cache lokal secara berurutan dari yang terlama ke yang terbaru
3. WHEN Agent berhasil mengirim ulang data dari cache lokal, THE Agent SHALL menghapus entri yang berhasil dari file cache lokal
4. THE Agent SHALL membatasi ukuran file cache lokal maksimal 1000 entri Heartbeat; WHEN batas tercapai, THE Agent SHALL menghapus entri Heartbeat tertua untuk memberi ruang entri baru
5. WHEN Agent memulai ulang setelah sebelumnya offline, THE Agent SHALL membaca file cache lokal yang ada dan melanjutkan proses pengiriman ulang

---

### Requirement 6: Streaming Real-Time via SSE

**User Story:** Sebagai administrator, saya ingin Dashboard menerima pembaruan status Node secara real-time tanpa perlu me-refresh halaman, agar saya selalu melihat kondisi terkini seluruh perangkat.

#### Acceptance Criteria

1. THE Backend SHALL menyediakan endpoint `GET /api/stream` yang mengirimkan aliran Server-Sent Events kepada klien Dashboard yang terhubung
2. WHEN Backend menerima Heartbeat baru dari Agent mana pun, THE Backend SHALL menyiarkan event pembaruan Node ke semua klien SSE yang aktif dalam waktu kurang dari 1 detik
3. WHEN klien Dashboard terhubung ke `/api/stream`, THE Backend SHALL segera mengirimkan snapshot status terkini seluruh Node aktif sebagai event pertama
4. WHEN klien SSE terputus, THE Backend SHALL membersihkan koneksi SSE tersebut dari daftar klien aktif tanpa memengaruhi koneksi SSE lainnya
5. WHERE fitur "Auto" diaktifkan di Dashboard, THE Dashboard SHALL secara otomatis mencoba menyambung ulang ke `/api/stream` dalam waktu 5 detik setelah koneksi terputus

---

### Requirement 7: Deteksi Anomali Otomatis

**User Story:** Sebagai administrator, saya ingin Backend secara otomatis mendeteksi kondisi abnormal pada perangkat, agar saya mendapat notifikasi segera tanpa harus memantau setiap Node secara manual.

#### Acceptance Criteria

1. WHEN Backend memproses Heartbeat dan nilai CPU% Node melebihi ambang batas CPU yang dikonfigurasi (default 90%), THE Backend SHALL membuat entri Anomali di log My Events dan menyiarkan event anomali via SSE
2. WHEN Backend memproses Heartbeat dan nilai RAM% Node melebihi ambang batas RAM yang dikonfigurasi (default 85%), THE Backend SHALL membuat entri Anomali di log My Events dan menyiarkan event anomali via SSE
3. WHEN Backend memproses Heartbeat dan nilai Disk% Node melebihi ambang batas Disk yang dikonfigurasi (default 90%), THE Backend SHALL membuat entri Anomali di log My Events dan menyiarkan event anomali via SSE
4. THE Backend SHALL menyimpan konfigurasi ambang batas Anomali per-akun di database SQLite dengan nilai default yang dapat diubah melalui modal Settings di Dashboard
5. WHEN Node yang sebelumnya terdeteksi Anomali kembali ke kondisi normal pada Heartbeat berikutnya, THE Backend SHALL membuat entri pemulihan di log My Events
6. THE Backend SHALL menyertakan nama Node, nama metrik, nilai aktual, dan nilai ambang batas dalam setiap entri log Anomali

---

### Requirement 8: Dashboard My Devices

**User Story:** Sebagai administrator, saya ingin melihat semua Node yang terdaftar dalam tampilan kartu atau daftar yang dapat disaring dan diurutkan, agar saya dapat dengan cepat menemukan dan memeriksa status perangkat tertentu.

#### Acceptance Criteria

1. THE Dashboard SHALL menampilkan semua Node yang terdaftar dalam tampilan Grid Card View sebagai mode tampilan default saat halaman My Devices pertama kali dibuka
2. THE Dashboard SHALL menyediakan empat mode tampilan yang dapat dipilih: List View, Compact List, Grid Card View, dan Detailed View
3. WHEN administrator mengisi input Filter, THE Dashboard SHALL memfilter Node yang ditampilkan secara real-time berdasarkan kecocokan parsial pada Hostname, IP Address, nama OS, atau nama Grup
4. THE Dashboard SHALL mengelompokkan Node ke dalam accordion Grup yang dapat dibuka dan ditutup, dengan nama Grup dan jumlah Node ditampilkan di header accordion
5. WHEN Node memiliki Session Heartbeat aktif dalam 60 detik terakhir, THE Dashboard SHALL menampilkan indikator status berwarna hijau pada kartu Node tersebut
6. WHEN Node tidak mengirim Heartbeat dalam lebih dari 60 detik, THE Dashboard SHALL menampilkan indikator status berwarna merah atau abu-abu pada kartu Node tersebut
7. THE Dashboard SHALL menampilkan ikon OS yang sesuai (Windows, Linux, macOS, Android) pada setiap kartu Node
8. THE Dashboard SHALL menyediakan dropdown Sort dengan opsi: Group, Name, Status, OS
9. THE Dashboard SHALL menyediakan dropdown Size dengan opsi: Small, Medium, Large untuk mengubah ukuran kartu Node

---

### Requirement 9: Modal Detail Perangkat

**User Story:** Sebagai administrator, saya ingin membuka detail lengkap setiap Node dalam modal overlay, agar saya dapat melihat spesifikasi inventaris, grafik telemetri real-time, dan status anomali tanpa berpindah halaman.

#### Acceptance Criteria

1. WHEN administrator mengklik kartu Node di halaman My Devices, THE Dashboard SHALL membuka modal overlay yang menampilkan data Inventaris lengkap Node tersebut
2. THE Dashboard SHALL menampilkan grafik real-time CPU%, RAM%, Disk%, dan Baterai% menggunakan Chart.js di dalam modal detail Node, diperbarui setiap kali SSE event diterima untuk Node tersebut
3. THE Dashboard SHALL menampilkan status Anomali aktif pada modal detail Node menggunakan indikator visual yang jelas
4. WHEN administrator mengklik tombol ekspor di modal detail Node, THE Dashboard SHALL mengunduh laporan inventaris Node tersebut dalam format JSON
5. THE Dashboard SHALL mempertahankan riwayat metrik Telemetri dalam grafik Chart.js maksimal 20 titik data terakhir per Node per sesi

---

### Requirement 10: Halaman My Account

**User Story:** Sebagai pengguna terdaftar, saya ingin mengelola pengaturan akun saya dari satu halaman terpusat, agar saya dapat mengubah kredensial, mengatur notifikasi, dan mengelola Grup perangkat sesuai kebutuhan.

#### Acceptance Criteria

1. THE Dashboard SHALL menampilkan halaman My Account yang dapat diakses dari sidebar dan dropdown profil di navbar
2. THE Dashboard SHALL menyediakan aksi perubahan email dan perubahan kata sandi pada halaman My Account; WHEN perubahan disimpan, THE Backend SHALL memvalidasi dan memperbarui data di database
3. THE Dashboard SHALL menyediakan aksi "Create login token" yang memanggil Backend untuk membuat API_Key baru dan menampilkan API_Key tersebut kepada pengguna sekali saja
4. THE Dashboard SHALL menyediakan toggle Switch Theme untuk beralih antara tampilan terang bergaya EITSS dan tampilan gelap (dark mode)
5. THE Dashboard SHALL menampilkan section "Device Groups" dengan tombol "+ New" untuk membuat Grup baru; WHEN Grup baru dibuat, THE Backend SHALL menyimpan Grup ke database dan Dashboard SHALL menampilkan kartu Grup baru
6. THE Dashboard SHALL menampilkan panel avatar profil dengan opsi "Change image" untuk mengunggah foto profil pengguna
7. THE Dashboard SHALL menyediakan aksi pengaturan notifikasi yang membuka modal untuk mengatur ambang batas CPU, RAM, dan Disk per akun

---

### Requirement 11: Halaman My Events

**User Story:** Sebagai administrator, saya ingin melihat log kronologis semua kejadian sistem dalam satu halaman, agar saya dapat mengaudit aktivitas perangkat, mendeteksi insiden, dan mengekspor laporan.

#### Acceptance Criteria

1. THE Dashboard SHALL menampilkan halaman My Events dengan timeline kronologis semua event yang dikelompokkan berdasarkan tanggal
2. THE Dashboard SHALL menampilkan setiap entri event dengan informasi berikut: ikon tipe event, timestamp, nama pengguna atau nama Agent, tautan ke Node terkait, dan deskripsi kejadian
3. THE Dashboard SHALL menyediakan dropdown filter tipe event dengan opsi: All logs, Device Powered On, Device Powered Off, Group Changes, Anomalies
4. THE Dashboard SHALL menyediakan dropdown filter jumlah tampilan dengan opsi: Last 50, Last 100, Last 500
5. WHEN administrator memilih tab "Reports" di halaman My Events, THE Dashboard SHALL menampilkan opsi ekspor log dalam format CSV dan JSON
6. WHEN administrator mengklik tautan Node di entri event, THE Dashboard SHALL membuka modal detail Node yang sesuai
7. THE Backend SHALL mencatat event berikut ke log My Events: Device Powered On (Heartbeat pertama diterima), Device Offline (Node tidak mengirim Heartbeat lebih dari 60 detik), Group Changes, dan semua kejadian Anomali beserta pemulihan

---

### Requirement 12: Instalasi dan Koneksi Agent Lintas Platform

**User Story:** Sebagai operator jaringan, saya ingin mendapatkan perintah instalasi Agent yang sudah siap pakai untuk setiap platform, agar saya dapat dengan mudah menghubungkan perangkat baru ke sistem monitoring.

#### Acceptance Criteria

1. THE Dashboard SHALL menampilkan perintah instalasi Agent yang sudah dikonfigurasi (berisi URL Backend dan API_Key) untuk platform Windows, Linux, macOS, dan Android Termux melalui tombol "+ Add Agent Command" di toolbar Grup
2. THE Agent SHALL dapat dipasang pada perangkat target menggunakan perintah yang ditampilkan Dashboard tanpa memerlukan konfigurasi tambahan
3. THE Agent SHALL membaca konfigurasi URL Backend dan API_Key dari file konfigurasi lokal `agent/config.json` atau dari environment variable `BACKEND_URL` dan `API_KEY`
4. IF file konfigurasi `agent/config.json` tidak ditemukan saat Agent pertama dijalankan, THEN THE Agent SHALL menampilkan pesan kesalahan deskriptif di console dan menghentikan eksekusi

---

### Requirement 13: Seeder Data Awal dan Simulasi

**User Story:** Sebagai pengembang atau penguji, saya ingin sistem menyediakan data contoh yang realistis sejak pertama dijalankan, agar tampilan Dashboard dapat langsung dievaluasi tanpa perlu menghubungkan perangkat nyata.

#### Acceptance Criteria

1. WHEN Backend dijalankan untuk pertama kali pada database kosong, THE Backend SHALL menjalankan Seeder yang membuat tiga Grup: LAB-404 dengan 21 Node contoh, Android-Devices dengan minimal 3 Node contoh, dan Server-Lab dengan minimal 2 Node contoh
2. WHEN Seeder berjalan, THE Backend SHALL membuat data Inventaris dan Telemetri awal yang realistis untuk setiap Node contoh dengan variasi nilai CPU%, RAM%, Disk%, dan status Online/Offline
3. WHEN Seeder berjalan, THE Backend SHALL membuat minimal 10 entri contoh di log My Events yang mencakup berbagai tipe event (Device Powered On, Device Offline, Anomali, Group Changes) dengan timestamp pada tanggal 12/6/2026 dan 12/7/2026
4. THE Backend SHALL mendeteksi apakah Seeder sudah pernah berjalan sebelumnya menggunakan flag di database, sehingga Seeder tidak dijalankan ulang pada setiap restart Backend

---

### Requirement 14: Launcher dan Struktur Proyek

**User Story:** Sebagai pengembang, saya ingin menjalankan seluruh sistem dengan satu perintah dari direktori root, agar proses pengembangan dan deployment menjadi sederhana.

#### Acceptance Criteria

1. THE Launcher SHALL menyediakan file `start-all.js` di direktori root proyek yang menjalankan proses Backend menggunakan `child_process.spawn`
2. WHEN `node start-all.js` dijalankan dari direktori root, THE Launcher SHALL memulai Backend dan mencetak URL akses Dashboard (`http://localhost:3000`) ke console
3. THE Backend SHALL menyajikan file statis direktori `dashboard/` pada path root `/` sehingga Dashboard dapat diakses di `http://localhost:3000`
4. THE Launcher SHALL menghentikan semua proses anak secara graceful WHEN proses Launcher menerima sinyal SIGINT atau SIGTERM
5. THE Backend SHALL menggunakan port default 3000 yang dapat dikonfigurasi via environment variable `PORT`

---

### Requirement 15: Desain Visual EITSS

**User Story:** Sebagai pengguna, saya ingin antarmuka Dashboard memiliki tampilan visual yang konsisten dengan gaya MeshCentral/EITSS, agar pengalaman penggunaan terasa profesional dan mudah dikenali.

#### Acceptance Criteria

1. THE Dashboard SHALL menampilkan navbar setinggi 48 piksel dengan gradasi warna dari biru tua (#0b3d91) di sisi kiri ke hijau lime (#7cc51d) di sisi kanan
2. THE Dashboard SHALL menampilkan logo, teks "EITSS", dan teks "Engineering IT Solution Service" di sisi kiri navbar
3. THE Dashboard SHALL menampilkan dropdown profil pengguna dengan label berisi nama akun yang sedang aktif dan tanda panah ke bawah (▾) di sisi kanan navbar; dropdown tersebut SHALL berisi opsi "My Account" dan "Logout"
4. THE Dashboard SHALL menampilkan sidebar kiri selebar 54 piksel dengan warna latar #7cc51d yang berisi tiga ikon navigasi: ikon Monitor/PC untuk "My Devices", ikon User+Gear untuk "My Account", dan ikon Kalender/Log untuk "My Events"
5. WHEN ikon navigasi di sidebar aktif (halaman sedang dibuka), THE Dashboard SHALL menampilkan ikon tersebut dengan latar putih dan ikon berwarna biru gelap sebagai indikator halaman aktif
6. THE Dashboard SHALL tidak menggunakan framework CSS eksternal (Bootstrap, Tailwind, dll.) dan mengandalkan CSS3 murni untuk seluruh styling

---

### Requirement 16: Kualitas Kode dan README

**User Story:** Sebagai pengembang, saya ingin semua file kode bebas dari kesalahan sintaks dan proyek dilengkapi README yang jelas, agar proyek dapat dijalankan tanpa hambatan dan mudah dipahami oleh siapa pun.

#### Acceptance Criteria

1. THE Backend SHALL tidak menghasilkan error sintaks JavaScript saat dijalankan dengan `node backend/server.js`
2. THE Agent SHALL tidak menghasilkan error sintaks JavaScript saat dijalankan dengan `node agent/agent.js`
3. THE Dashboard SHALL tidak menghasilkan error JavaScript di browser console saat halaman pertama kali dibuka
4. THE Backend SHALL menggunakan hanya package yang kompatibel dengan Node.js 18+ dan tidak memerlukan kompilasi native C++ (tidak menggunakan `better-sqlite3` atau paket native SQLite lainnya)
5. THE Launcher SHALL menyertakan file `README.md` di direktori root yang berisi: cara menginstal dependensi (`npm install`), cara menjalankan sistem (`node start-all.js`), cara mengakses Dashboard (`http://localhost:3000`), dan perintah koneksi Agent untuk platform Windows, Linux, macOS, dan Android Termux
6. THE Launcher SHALL menyertakan file `package.json` di direktori root dengan semua dependensi yang diperlukan terdefinisi, sehingga `npm install` di direktori root cukup untuk menyiapkan seluruh proyek
