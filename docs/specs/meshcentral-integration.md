# Integrasi MeshCentral

## Implementation plan

1. Jalankan MeshCentral Server secara terpisah pada host yang sama sebagai sidecar atau gunakan instance yang sudah tersedia. Backend ini tidak memasang atau mengelola lifecycle server MeshCentral.
2. Pasang/daftarkan MeshCentral Agent pada perangkat yang memang mendapat izin pengelolaan.
3. Backend menjalankan MeshCtrl dari instalasi MeshCentral menggunakan akun service yang dibatasi pada device group yang diperlukan. Login pass/token diwariskan melalui environment process, bukan argumen command line.
4. MeshCtrl menjalankan ListDevices dalam JSON dan mode details. Service menormalkan node ID, nama/grup, koneksi, OS, arsitektur, CPU, RAM, disk, IP, dan MAC bila field tersedia.
5. Service mencocokkan node berdasarkan mesh_node_id; untuk data lama ia mencoba hostname yang hanya cocok satu record. Data disimpan pada tabel nodes yang sudah ada.
6. Sync manual tersedia untuk admin pada GET /api/devices/mesh-sync. Jika kredensial telah diatur, backend juga menarik snapshot berkala sesuai MESHCENTRAL_SYNC_INTERVAL_SECONDS.
7. Perubahan inventaris disiarkan lewat event SSE node_update yang sudah dipakai dashboard.
8. Tombol Remote Terminal, Remote Desktop, dan MeshFiles membuat tautan ke halaman perangkat di MeshCentral. Pengguna harus login pada MeshCentral dan memilih tab terkait. Backend tidak menjalankan shell command bebas dan tidak meneruskan stream remote.
9. Dashboard adalah Vanilla JavaScript. Badge kartu dan detail modal menampilkan MeshCentral agent status. RBAC admin ditambahkan sebagai role; group rights proyek tetap diperiksa pada remote-action.

## Data mapping

| MeshCentral | Database nodes |
| --- | --- |
| Node ID | mesh_node_id |
| Device group ID | mesh_id |
| Connection state | mesh_status |
| Device name | hostname |
| OS description/platform | os_name, os_platform |
| CPU description, cores, clock | cpu_model, cpu_cores, cpu_clock |
| Memory and disk capacity | total_ram, total_disk (MB) |
| Network interface addresses | ip_address, mac_address |
| source marker | source = meshcentral |

MeshCtrl detail fields differ by MeshCentral version and agent platform. If the remote output does not provide a value, the service preserves the inventory already stored rather than fabricating a value. Android agent capabilities can differ from Windows, Linux, and macOS.

## Configuration

Copy backend/.env.example to backend/.env and set:

- MESHCENTRAL_URL to the MeshCentral server URL. The service maps https to wss for MeshCtrl.
- MESHCENTRAL_WEB_URL to the browser-visible HTTPS URL.
- MESHCENTRAL_MESHCTRL_PATH to meshctrl.js installed with MeshCentral.
- MESHCENTRAL_USER and MESHCENTRAL_PASS for a dedicated service account, or MESHCTRL_LOGIN_KEY_FILE for a protected login key file.
- MESHCENTRAL_TOKEN is a short-lived one-time second-factor code. Do not use a fixed value for periodic background sync; configure a dedicated service account for unattended sync or implement a rotating TOTP source.
- For a password login to a non-default domain, include the domain path in MESHCENTRAL_URL. MESHCENTRAL_DOMAIN is used for login-key authentication.

Use a service account with access only to the required MeshCentral device groups. Keep backend/.env and any login-key file out of source control. Use HTTPS for a non-local server. This repository's app login and MeshCentral login remain separate; this integration does not create SSO.

## API and access control

- GET /api/devices/mesh-sync — admin only; obtains and applies a fresh device snapshot.
- POST /api/devices/:id/remote-action — admin only, checks request Origin and existing device group rights. Supported actions are terminal, desktop, and files. It returns a MeshCentral browser URL and an audit event; users still need MeshCentral access.
- GET /api/devices and the existing SSE initial_state include mesh_node_id, mesh_status, and source fields through nodes.*.

The users table receives a role column with viewer as its default. The seeded admin@eitss.local account is migrated to admin. Unknown/future accounts remain viewers unless explicitly promoted.

## Thesis architecture

~~~mermaid
flowchart LR
  A[MeshCentral Agent on managed device] -->|TLS WebSocket heartbeat and device data| M[MeshCentral Server]
  B[Windows / Linux / macOS / Android agents] -->|enrollment and secure channel| M
  E[Express backend] -->|MeshCtrl JSON over WebSocket| M
  M -->|device snapshot and status| E
  E -->|inventory mapping| D[(sql.js SQLite nodes)]
  E -->|SSE node_update| W[Vanilla JS dashboard]
  W -->|admin session and RBAC| E
  W -->|authorized device URL| U[MeshCentral Web UI]
  U -->|remote desktop / terminal / files after login| M
~~~

## Kamera privacy boundary

MeshCentral's documented device tabs cover desktop, terminal, and files. This integration does not stream a selected remote device's webcam. A browser getUserMedia preview would access the camera on the browser's own device and requires user permission in a secure context. Remote camera video requires a separately installed, consent-based capture/stream component and an approved WebRTC or camera gateway design; no hidden capture or arbitrary shell command is implemented here.