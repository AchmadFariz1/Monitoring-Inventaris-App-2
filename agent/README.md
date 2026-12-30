# EITSS Agent — Panduan Deploy ke PC Lain (LAN/Wi-Fi)

Agent ini mengirim heartbeat, telemetri, dan frame layar ke backend EITSS melalui HTTP. Untuk menjalankannya pada PC lain dalam satu jaringan LAN/Wi-Fi, ikuti langkah berikut.

## 1. Salin folder `agent/` ke PC target

Salin seluruh isi folder `agent/` (termasuk `agent.js`, `sender.js`, `cache.js`, `collector.js`, `.env`, `config.json`) ke PC lain. Tidak perlu menyalin folder `backend/` atau `dashboard/`.

## 2. Instal dependensi (hanya sekali di PC target)

Agent membutuhkan dua paket npm:

```bash
cd agent
npm install systeminformation uuid
```

Jika PC target tidak memiliki koneksi internet, salin folder `node_modules/` dari PC server (root proyek) ke folder `agent/` di PC target.

## 3. Konfigurasi URL server backend

Edit file `agent/.env` atau tentukan via environment variable / argumen CLI:

### Opsi A: Edit `agent/.env`
```ini
SERVER_URL=http://<IP_SERVER>:3000
API_KEY=<API_KEY_DARI_BACKEND>
NODE_ID=<ID_NODE_UNIK>
HEARTBEAT_INTERVAL=30
GROUP_NAME=LAB-404
MEDIA_ENABLED=true
```

### Opsi B: Via environment variable
```powershell
$env:SERVER_URL="http://10.0.0.5:3000"
$env:API_KEY="<API_KEY>"
$env:NODE_ID="42"
node agent/agent.js
```

### Opsi C: Via argumen CLI (prioritas tertinggi)
```bash
node agent/agent.js --server=http://<IP_SERVER>:3000 --group=LAB-404
```

### Jalankan agent desktop asli di laptop Windows

Dashboard yang sedang dipakai berjalan di `http://localhost:3001`. Arahkan agent ke port backend yang sama agar frame masuk ke instance yang dibuka di browser. Gunakan API key aktif milik backend tersebut. Jalankan agent dari sesi desktop Windows yang sedang login agar PowerShell dapat menangkap layar utama:

```powershell
$env:MEDIA_ENABLED = "true"
node agent/agent.js --server=http://localhost:3001 --group=LAB-404 --media-enabled=true --screen-interval=3 --max-width=1024
```

Biarkan `--name` tidak diisi pada laptop agar agent memakai hostname laptop. Jangan beri laptop nama node PC lab seperti `404-01`: backend mencocokkan heartbeat dengan hostname dan dapat memperbarui node tersebut memakai inventaris laptop. Untuk menampilkan frame di kartu `404-01`, agent perlu berjalan pada PC `404-01` itu sendiri. Frame baru dikirim tiap 3 detik dan tab Desktop hanya menampilkan frame JPEG asli yang masih segar.

## 4. Jalankan agent

```bash
cd agent
node agent/agent.js
```

Contoh output saat berhasil terhubung ke server LAN:
```
[Agent] Starting for http://10.0.0.5:3000 (group: LAB-404, interval: 30s)
[Agent] config nodeId=27 mediaEnabled=true hostname=NAMA-PC-LAIN ...
[HEARTBEAT 200 OK] NAMA-PC-LAIN | CPU: 12% | RAM: 45% | Disk: 38%
```

## 5. Verifikasi di dashboard

Buka `http://<IP_SERVER>:3000` dari browser, login, dan pastikan perangkat baru muncul di daftar perangkat dengan hostname sesuai `os.hostname()` dari PC target.

## Catatan Penting

- Pastikan firewall di PC server membuka port `3000` untuk trafik masuk dari LAN.
- Pastikan backend sudah dijalankan dengan listen di `0.0.0.0` (default setelah perubahan ini).
- Backend menentukan node agent dari hostname pada heartbeat. Jalankan satu agent dengan hostname unik untuk setiap perangkat.
- `MEDIA_ENABLED` dan `REMOTE_CONTROL_ENABLED` dikirim sebagai capability di heartbeat. Node simulasi tidak mengirim capability ini, sehingga remote control hanya aktif untuk agen nyata.
- Frame layar di-rescale lalu disimpan sebagai JPEG (default lebar maks 1024px) dan dikirim tiap `SCREEN_INTERVAL` detik. Remote control memakai PowerShell + `user32.dll` (khusus Windows, tanpa dependensi npm tambahan).
