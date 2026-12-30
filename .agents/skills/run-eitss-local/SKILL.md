---
name: run-eitss-local
description: >-
  Runbook langkah demi langkah untuk menjalankan backend, agent, dan dashboard EITSS
  di terminal Windows, termasuk penanganan port 3000 EADDRINUSE dan verifikasi endpoint.
  Gunakan skill ini saat diminta menjalankan atau me-restart aplikasi EITSS secara lokal.
---

# Menjalankan EITSS Secara Lokal (Terminal Windows)

## Prasyarat
1. Pastikan dependensi terpasang: `npm install`
2. Pastikan `backend/.env` (`PORT=3000`, `API_KEY=...`) dan `agent/.env` (`BACKEND_URL=http://localhost:3000`, `API_KEY=...`) memiliki `API_KEY` yang sama.

## Langkah Menjalankan
1. Cek dan bebaskan port `3000` jika masih dipakai proses `node.exe` lama (mencegah `EADDRINUSE`):
   ```powershell
   netstat -ano | findstr :3000
   # Jika ada PID, hentikan dengan:
   Stop-Process -Id <PID> -Force
   ```
2. Jalankan backend + agent secara bersamaan:
   ```powershell
   node start-all.js
   ```
   *(Atau gunakan `npm start`)*
3. Tunggu hingga muncul log:
   - `[Backend] EITSS server listening on http://localhost:3000`
   - `[Agent] [HEARTBEAT 200 OK] ...`
4. Buka `http://localhost:3000` di browser (login admin gunakan `ADMIN_PASSWORD` dari `backend/.env`). Gunakan `Ctrl+Shift+R` jika baru mengubah file di `dashboard/`.
