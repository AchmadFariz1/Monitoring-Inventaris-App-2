# EITSS Smart Inventory Monitoring
## Monitoring Inventaris Cerdas - Android, Linux, Windows, macOS

Aplikasi monitoring inventaris jaringan real-time bergaya MeshCentral/EITSS.

---

## Prasyarat

- **Node.js** v18 atau lebih baru  
- **npm** v8 atau lebih baru

---

## Instalasi

```bash
# Di direktori root proyek
npm install
```

---

## Menjalankan Sistem

```bash
node start-all.js
```

Perintah ini menjalankan **backend** dan **agent lokal** secara bersamaan.

**Buka Dashboard:** http://localhost:3000

**Login admin:**
- Email: `admin@eitss.local`
- Password: lihat nilai `ADMIN_PASSWORD` di `backend/.env`

---

## Struktur Proyek

```
monitoring-inventaris-app2/
├── backend/           # Server Node.js + Express + SQLite (sql.js)
│   ├── server.js      # Entry point backend
│   ├── db.js          # Database layer (sql.js)
│   ├── routes/        # auth, agents, devices, events, account, stream
│   ├── middleware/    # authSession, authApiKey
│   └── services/      # anomaly detection, seeder
├── agent/             # Agent Node.js lintas platform
│   ├── agent.js       # Entry point agent
│   ├── collector.js   # systeminformation collector
│   ├── sender.js      # HTTP sender dengan retry
│   ├── cache.js       # Offline cache (cache.json)
│   └── config.json    # Konfigurasi (URL, API Key, interval)
├── dashboard/         # UI HTML5/CSS3/Vanilla JS
│   ├── index.html     # SPA shell
│   ├── sw.js          # Service Worker (offline mode)
│   ├── css/           # main, devices, events, account
│   └── js/            # app, devices, events, account, charts
├── start-all.js       # Launcher (backend + agent)
└── package.json       # Dependensi root
```

---

## Menjalankan Agent Saja

Jika ingin menjalankan agent secara terpisah di perangkat lain:

```bash
# Salin agent/.env.example menjadi agent/.env, lalu isi:
# BACKEND_URL=http://IP_SERVER:3000
# API_KEY=API_KEY_DARI_MY_ACCOUNT
# HEARTBEAT_INTERVAL=30
# GROUP_NAME=LAB-404

node agent/agent.js
```

---

## Menghubungkan Agent dari Berbagai Platform

### Windows (PowerShell / CMD)
```powershell
# 1. Install Node.js dari https://nodejs.org
# 2. Clone atau copy folder agent/ ke PC target
# 3. Install dependensi
cd agent
npm install systeminformation uuid

# 4. Edit config.json dengan API Key yang dibuat dari My Account
# 5. Jalankan agent
node agent.js
```

### Linux (Ubuntu/Debian)
```bash
# 1. Install Node.js
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt-get install -y nodejs

# 2. Clone atau copy folder agent/
cd agent && npm install systeminformation uuid

# 3. Edit config.json
nano config.json

# 4. Jalankan agent
node agent.js

# Jalankan sebagai service (opsional)
# sudo nano /etc/systemd/system/eitss-agent.service
```

### macOS
```bash
# 1. Install Node.js via Homebrew
brew install node

# 2. Copy folder agent/
cd agent && npm install systeminformation uuid

# 3. Edit config.json
nano config.json

# 4. Jalankan agent
node agent.js
```

### Android (Termux)
```bash
# 1. Install Termux dari F-Droid (bukan Play Store)
# 2. Install Node.js di Termux
pkg update && pkg install nodejs

# 3. Copy folder agent/ ke Termux
# (gunakan scp, git clone, atau Termux:API)
cd ~/agent && npm install systeminformation uuid

# 4. Edit config.json
nano config.json

# 5. Jalankan agent
node agent.js
```

---

## Mendapatkan API Key

1. Login ke dashboard: http://localhost:3000
2. Buka **My Account** (ikon kiri tengah)
3. Klik **Create login token**
4. Salin API Key yang muncul (hanya tampil sekali!)
5. Masukkan ke `agent/.env` sebagai `API_KEY` (jangan commit file tersebut)

---

## Fitur Utama

| Fitur | Keterangan |
|---|---|
| Real-time SSE | Update status perangkat tanpa refresh |
| Deteksi Anomali | Alert otomatis jika CPU/RAM/Disk melampaui threshold |
| Offline Cache | Agent menyimpan data saat backend mati, kirim ulang saat online |
| Offline Dashboard | Service Worker menjaga dashboard tetap bisa dibuka meski server mati |
| Multi-Platform | Windows, Linux, macOS, Android (Termux) |
| Export CSV/JSON | Download log event dari halaman My Events > Reports |

---

## Environment Variables (Opsional)

| Variable | Default | Keterangan |
|---|---|---|
| `PORT` | `3000` | Port backend server |
| `SESSION_SECRET` | *wajib diisi di `backend/.env`* | Secret untuk session cookie |
| `ADMIN_PASSWORD` | *wajib diisi di `backend/.env`* | Password akun admin |
| `API_KEY` | *wajib diisi di `backend/.env` dan `agent/.env`* | API Key untuk agent |
| `BACKEND_URL` | `http://localhost:3000` | URL backend untuk agent |

---

## Akun Default

| Field | Value |
|---|---|
| Email | `admin@eitss.local` |
| Password | lihat `ADMIN_PASSWORD` di `backend/.env` |
| Username | `Asisten1` |

Data seeder akan otomatis membuat 26 node simulasi (LAB-404, Android-Devices, Server-Lab) beserta 25 log event saat pertama kali dijalankan.
