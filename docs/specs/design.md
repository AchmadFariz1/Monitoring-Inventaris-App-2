# Design Document

## Overview

Monitoring Inventaris Cerdas adalah aplikasi web tiga-tier yang memungkinkan administrator jaringan memantau inventaris hardware dan kondisi kesehatan perangkat secara real-time. Sistem terdiri dari:

- **Backend** — Server Node.js + Express yang menyediakan REST API, SSE streaming, autentikasi berbasis session, dan logika bisnis (deteksi anomali, manajemen node).
- **Agent** — Program Node.js lintas platform yang berjalan di perangkat target, mengumpulkan data inventaris dan telemetri menggunakan library `systeminformation`, lalu mengirimkannya ke Backend secara periodik.
- **Dashboard** — SPA (Single Page Application) HTML5/CSS3/Vanilla JS yang menampilkan status node secara real-time, diperbarui melalui SSE tanpa page reload.

Penyimpanan data menggunakan SQLite via `sql.js` (pure JavaScript, tanpa binding native C++), sehingga kompatibel penuh dengan Node.js 18+ di semua platform target.

---

## Architecture

### Diagram Arsitektur Sistem

```mermaid
flowchart TB
    subgraph Devices["Perangkat Target (n devices)"]
        A1["Agent\n(Windows/Linux/macOS/Android)"]
        A2["Agent\n(Agent lain)"]
    end

    subgraph Backend["Backend (Node.js + Express :3000)"]
        direction TB
        MW["Middleware Layer\n(authSession, authApiKey)"]
        RT["Routes\n(auth, agents, devices,\nevents, stream, account)"]
        SVC["Services\n(anomaly.js, seeder.js)"]
        DB["Database Layer\n(db.js / sql.js)"]
        SSE["SSE Manager\n(stream.js)"]

        MW --> RT
        RT --> SVC
        RT --> DB
        SVC --> DB
        SVC --> SSE
        RT --> SSE
    end

    subgraph Dashboard["Dashboard (Browser)"]
        UI["SPA Shell\n(index.html)"]
        JS["JS Modules\n(app.js, devices.js,\nevents.js, account.js,\ncharts.js)"]
        UI --> JS
    end

    A1 -->|"POST /api/heartbeat\n(x-api-key header)"| MW
    A2 -->|"POST /api/heartbeat\n(x-api-key header)"| MW
    Dashboard -->|"GET /api/stream (SSE)"| SSE
    Dashboard -->|"REST API calls\n(session cookie)"| RT
    Backend -->|"Serve static files\n(/dashboard)"| Dashboard
    DB <-->|"sql.js (in-memory + file)"| FS["SQLite File\n(backend/data/)"]
```

### Diagram Aliran Data — Heartbeat & SSE

```mermaid
sequenceDiagram
    participant Agent
    participant Backend
    participant DB as SQLite (sql.js)
    participant SSE as SSE Manager
    participant Dashboard

    Agent->>Backend: POST /api/heartbeat (x-api-key, payload)
    Backend->>Backend: Validasi API Key (authApiKey)
    Backend->>DB: Upsert node + simpan telemetri
    Backend->>Backend: Deteksi anomali (anomaly.js)
    alt Anomali terdeteksi
        Backend->>DB: Simpan event anomali
        Backend->>SSE: Broadcast "anomaly" event
    end
    Backend->>SSE: Broadcast "node_update" event
    SSE-->>Dashboard: data: {type:"node_update", node, telemetry}
    Dashboard->>Dashboard: Perbarui kartu node & grafik Chart.js
```

### Diagram Aliran Autentikasi

```mermaid
sequenceDiagram
    participant Browser
    participant Backend
    participant DB as SQLite

    Browser->>Backend: POST /api/auth/login {email, password}
    Backend->>DB: SELECT user WHERE email = ?
    Backend->>Backend: bcrypt.compare(password, hash)
    alt Kredensial valid
        Backend->>Backend: req.session.userId = user.id
        Backend-->>Browser: {success: true, username}
    else Kredensial tidak valid
        Backend-->>Browser: HTTP 401 {error: "..."}
    end

    Browser->>Backend: GET /api/stream (dengan session cookie)
    Backend->>Backend: authSession middleware
    alt Session valid
        Backend-->>Browser: SSE stream (text/event-stream)
    else Session tidak valid
        Backend-->>Browser: HTTP 401
    end
```

### Diagram Offline Cache Agent

```mermaid
flowchart LR
    Agent -->|"Coba kirim heartbeat"| TrySend{Backend\nterjangkau?}
    TrySend -->|Ya| Backend
    TrySend -->|Tidak| Cache["cache.json\n(maks 1000 entri)"]
    Cache -->|"Koneksi pulih\n(FIFO replay)"| Backend
    Backend -->|"HTTP 200"| ClearEntry["Hapus entri\ndari cache"]
```

---

## Components and Interfaces

### Backend Components

#### `server.js` — Entry Point
- Inisialisasi Express app dengan middleware: `express-session`, `express.json`, `express.static`
- Mount semua route modules
- Jalankan HTTP server pada port `process.env.PORT || 3000`
- Jalankan Seeder setelah DB siap

#### `db.js` — Database Layer
- Load `sql.js` dan buka/buat file SQLite di `backend/data/database.sqlite`
- Ekspos fungsi query sinkron yang di-wrap: `run(sql, params)`, `get(sql, params)`, `all(sql, params)`
- Persist database ke disk menggunakan `fs.writeFileSync` setelah setiap mutasi (write-through strategy)
- Eksekusi DDL schema saat init jika tabel belum ada

**Interface:**
```javascript
// db.js exports
{
  run(sql, params = [])   // → {lastInsertRowid, changes}
  get(sql, params = [])   // → row object | undefined
  all(sql, params = [])   // → row[] 
  close()                 // → void
}
```

#### `middleware/authSession.js`
- Periksa `req.session.userId`; jika tidak ada, kembalikan HTTP 401 (API) atau redirect ke `/login` (halaman)
- Attach `req.user` dari DB untuk digunakan oleh route handlers

#### `middleware/authApiKey.js`
- Baca header `x-api-key`
- Query `api_keys` untuk key yang aktif (`is_active = 1`)
- Jika tidak ditemukan atau tidak ada header, kembalikan HTTP 401
- Attach `req.apiKey` ke request object

#### `routes/auth.js`
- `GET /login` → Sajikan `dashboard/index.html` (login state)
- `POST /api/auth/login` → Validasi credentials, buat session
- `POST /api/auth/logout` → Destroy session

#### `routes/agents.js`
- `POST /api/agent/register` (require session) → Generate UUID API key, simpan ke DB
- `POST /api/heartbeat` (require API key) → Proses heartbeat (upsert node, simpan telemetri, deteksi anomali, broadcast SSE)

#### `routes/devices.js`
- `GET /api/devices` (require session) → Return semua nodes dengan status
- `GET /api/devices/:id` (require session) → Return node detail + 20 telemetri terakhir
- `GET /api/groups` (require session) → Return groups dengan node count
- `POST /api/groups` (require session) → Buat group baru

#### `routes/events.js`
- `GET /api/events` (require session) → Query events dengan filter `type` dan `limit`
- `GET /api/events/export` (require session) → Stream CSV atau JSON response

#### `routes/stream.js`
- `GET /api/stream` (require session) → Set headers SSE, daftarkan klien, kirim `initial_state`
- Kelola `Set<Response>` untuk semua koneksi aktif
- Ekspos fungsi `broadcast(eventName, data)` untuk digunakan service lain

#### `routes/account.js`
- `GET /api/account/me` → Profile pengguna
- `PUT /api/account/email` → Update email
- `PUT /api/account/password` → Validasi old password, hash new password, update
- `GET /api/account/settings` → Return settings row
- `PUT /api/account/settings` → Update threshold & settings
- `POST /api/account/token` → Buat API key baru, return key (hanya sekali)

#### `services/anomaly.js`
- Fungsi `detectAnomalies(nodeId, telemetry, userId)`:
  - Load settings untuk user terkait
  - Bandingkan cpu/ram/disk dengan threshold
  - Jika melampaui: insert event anomali, broadcast SSE `anomaly` event
  - Jika sebelumnya anomali dan sekarang normal: insert event pemulihan, broadcast SSE `recovery` event
- State anomali aktif per node disimpan dalam memory Map (reset saat restart; event log di DB adalah sumber kebenaran)

#### `services/seeder.js`
- Periksa flag `settings.seeder_done` untuk user admin
- Jika belum, buat 3 grup, 26 node contoh, telemetri awal, dan 25 event log
- Tandai `seeder_done = 1` setelah selesai

### Agent Components

#### `agent.js` — Entry Point
- Baca konfigurasi dari `config.json` atau environment variables
- Jalankan loop utama: `collector.collect()` → `sender.send()` → tunggu interval
- Tangani startup: load cache yang ada, kirim ulang jika koneksi tersedia

#### `collector.js`
- Fungsi `collectInventory()` → Panggil `systeminformation` API untuk data statis
- Fungsi `collectTelemetry()` → Panggil `systeminformation` API untuk metrik real-time
- Tangani field yang tidak tersedia di platform tertentu dengan fallback `null`

**Interface:**
```javascript
// collector.js exports
{
  async collectInventory()  // → InventoryData | null
  async collectTelemetry()  // → TelemetryData
}
```

#### `sender.js`
- Fungsi `send(payload)` → HTTP POST ke `BACKEND_URL/api/heartbeat` dengan header `x-api-key`
- Timeout: 10 detik
- Jika gagal: return `false`, caller menyimpan ke cache
- Jika berhasil (HTTP 200): return `true`

#### `cache.js`
- Simpan/muat cache dari `agent/cache.json`
- Fungsi `push(payload)` → Tambah ke antrian, truncate ke 1000 entri (FIFO)
- Fungsi `getAll()` → Return semua entri terurut dari terlama ke terbaru
- Fungsi `removeFirst(n)` → Hapus n entri pertama setelah berhasil dikirim

### Dashboard Components

#### `app.js` — Inisialisasi & Routing
- Inisialisasi SSE connection ke `/api/stream`
- Router sederhana berbasis `location.hash` (#devices, #account, #events)
- Distribusikan SSE events ke modul yang sesuai
- Tangani auto-reconnect SSE dengan delay 5 detik

#### `devices.js` — Halaman My Devices
- Render node cards dalam accordion groups
- Dukung 4 view mode: Grid Card, List, Compact List, Detailed
- Filter real-time berdasarkan hostname/IP/OS/group
- Sort berdasarkan Group/Name/Status/OS
- Event handler klik kartu → buka modal detail
- Update kartu saat SSE `node_update` atau `node_offline` event diterima

#### `events.js` — Halaman My Events
- Render timeline events dikelompokkan per tanggal
- Filter berdasarkan tipe event dan limit
- Export CSV/JSON via `/api/events/export`

#### `account.js` — Halaman My Account
- Form update email dan password
- Generate API token baru
- Buat group baru
- Toggle dark mode (terapkan class ke `<body>`, simpan via `/api/account/settings`)
- Upload avatar (opsional, disimpan sebagai data URL atau path)

#### `charts.js` — Grafik Telemetri
- Fungsi `initChart(nodeId, canvasId)` → Buat Chart.js line chart untuk node
- Fungsi `updateChart(nodeId, telemetryData)` → Tambah data point, pertahankan maks 20 titik
- Satu chart instance per node per sesi, dibersihkan saat modal ditutup

---

## Data Models

### TypeScript-style Type Definitions (referensi implementasi)

```typescript
// Inventaris statis Node
interface InventoryData {
  hostname: string;
  os_name: string;
  os_platform: string;        // 'win32' | 'linux' | 'darwin' | 'android'
  architecture: string;
  cpu_model: string;
  cpu_cores: number;
  cpu_clock: number;          // GHz
  total_ram: number;          // MB
  total_disk: number;         // MB
  ip_address: string;
  mac_address: string;
}

// Data telemetri periodik
interface TelemetryData {
  cpu_percent: number;        // 0–100
  ram_percent: number;        // 0–100
  disk_percent: number;       // 0–100
  battery_percent: number | null;
  uptime: number;             // detik
}

// Payload heartbeat lengkap dari Agent
interface HeartbeatPayload {
  inventory: InventoryData;
  telemetry: TelemetryData;
}

// Node tersimpan di database
interface NodeRecord {
  id: number;
  group_id: number | null;
  hostname: string;
  os_name: string;
  os_platform: string;
  architecture: string;
  cpu_model: string;
  cpu_cores: number;
  cpu_clock: number;
  total_ram: number;
  total_disk: number;
  ip_address: string;
  mac_address: string;
  api_key_id: number;
  last_seen: number;          // Unix timestamp
  status: 'online' | 'offline' | 'anomaly';
  created_at: number;
}

// Entri telemetri tersimpan
interface TelemetryRecord {
  id: number;
  node_id: number;
  cpu_percent: number;
  ram_percent: number;
  disk_percent: number;
  battery_percent: number | null;
  uptime: number;
  recorded_at: number;        // Unix timestamp
}

// Event log
interface EventRecord {
  id: number;
  event_type: 'powered_on' | 'offline' | 'anomaly' | 'recovery' | 'group_change';
  node_id: number | null;
  group_id: number | null;
  user_id: number | null;
  description: string;
  created_at: number;
}

// Payload SSE event
interface SSENodeUpdate {
  type: 'node_update';
  node: NodeRecord;
  telemetry: TelemetryData;
}

interface SSEAnomaly {
  type: 'anomaly';
  node_id: number;
  node_name: string;
  metric: 'cpu' | 'ram' | 'disk';
  value: number;
  threshold: number;
}

interface SSENodeOffline {
  type: 'node_offline';
  node_id: number;
  node_name: string;
}

interface SSEInitialState {
  type: 'initial_state';
  nodes: NodeRecord[];
}

// Konfigurasi Agent
interface AgentConfig {
  backendUrl: string;         // e.g., "http://localhost:3000"
  apiKey: string;
  interval: number;           // detik, default 30
}

// Settings per akun
interface UserSettings {
  cpu_threshold: number;      // default 90
  ram_threshold: number;      // default 85
  disk_threshold: number;     // default 90
  heartbeat_interval: number; // default 30
  language: string;           // default 'id'
  timezone: string;           // default 'Asia/Jakarta'
  notifications_enabled: number; // 0 | 1
  seeder_done: number;        // 0 | 1
}
```

### Database Schema — Entity Relationship

```mermaid
erDiagram
    users {
        INTEGER id PK
        TEXT email UK
        TEXT password_hash
        TEXT username
        TEXT avatar_url
        TEXT theme
        INTEGER created_at
    }
    api_keys {
        INTEGER id PK
        TEXT key_value UK
        TEXT label
        INTEGER user_id FK
        INTEGER is_active
        INTEGER created_at
    }
    groups {
        INTEGER id PK
        TEXT name UK
        TEXT rights
        INTEGER user_id FK
        INTEGER created_at
    }
    nodes {
        INTEGER id PK
        INTEGER group_id FK
        TEXT hostname
        TEXT os_name
        TEXT os_platform
        TEXT architecture
        TEXT cpu_model
        INTEGER cpu_cores
        REAL cpu_clock
        INTEGER total_ram
        INTEGER total_disk
        TEXT ip_address
        TEXT mac_address
        INTEGER api_key_id FK
        INTEGER last_seen
        TEXT status
        INTEGER created_at
    }
    telemetry {
        INTEGER id PK
        INTEGER node_id FK
        REAL cpu_percent
        REAL ram_percent
        REAL disk_percent
        REAL battery_percent
        INTEGER uptime
        INTEGER recorded_at
    }
    events {
        INTEGER id PK
        TEXT event_type
        INTEGER node_id FK
        INTEGER group_id FK
        INTEGER user_id FK
        TEXT description
        INTEGER created_at
    }
    settings {
        INTEGER id PK
        INTEGER user_id UK
        INTEGER cpu_threshold
        INTEGER ram_threshold
        INTEGER disk_threshold
        INTEGER heartbeat_interval
        TEXT language
        TEXT timezone
        INTEGER notifications_enabled
        INTEGER seeder_done
    }

    users ||--o{ api_keys : "memiliki"
    users ||--o{ groups : "mengelola"
    users ||--|| settings : "punya satu"
    groups ||--o{ nodes : "berisi"
    api_keys ||--o{ nodes : "mengautentikasi"
    nodes ||--o{ telemetry : "menghasilkan"
    nodes ||--o{ events : "terlibat dalam"
    groups ||--o{ events : "terlibat dalam"
    users ||--o{ events : "terlibat dalam"
```

### Node Status State Machine

```mermaid
stateDiagram-v2
    [*] --> offline : Node dibuat (Heartbeat pertama\nbelum diproses)
    offline --> online : Heartbeat diterima\n(semua metrik normal)
    online --> anomaly : Heartbeat diterima\n(ada metrik > threshold)
    anomaly --> online : Heartbeat diterima\n(semua metrik kembali normal)
    online --> offline : Tidak ada Heartbeat\n> 60 detik
    anomaly --> offline : Tidak ada Heartbeat\n> 60 detik
```

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Penolakan Autentikasi untuk Kredensial Tidak Valid

*For any* kombinasi email dan password di mana email tidak terdaftar di database atau password tidak cocok dengan hash tersimpan, proses login SHALL mengembalikan error tanpa membuat session baru.

**Validates: Requirements 1.2**

---

### Property 2: Keamanan Penyimpanan Password (bcrypt invariant)

*For any* string password yang disimpan ke database, hash tersimpan SHALL dapat diverifikasi menggunakan `bcrypt.compare` dan SHALL memiliki cost factor (salt rounds) ≥ 10 yang terenkode di dalam hash string.

**Validates: Requirements 1.5**

---

### Property 3: Validasi API Key (accept/reject invariant)

*For any* request ke `POST /api/heartbeat`, jika header `x-api-key` berisi nilai yang terdaftar sebagai active key di tabel `api_keys` maka request SHALL diterima (HTTP 200); untuk semua nilai lainnya (tidak ada header, key tidak dikenal, key nonaktif) request SHALL ditolak dengan HTTP 401.

**Validates: Requirements 2.1, 2.2**

---

### Property 4: Persistensi Telemetri (round-trip invariant)

*For any* payload telemetri valid dengan nilai cpu_percent, ram_percent, disk_percent dalam rentang [0, 100], setelah Backend memproses Heartbeat tersebut, record telemetri yang tersimpan di database SHALL mengandung nilai yang identik dengan yang dikirimkan.

**Validates: Requirements 4.3**

---

### Property 5: Auto-registrasi Node Baru

*For any* Heartbeat yang dikirim menggunakan API key yang valid tetapi belum memiliki node terdaftar, setelah Backend memproses Heartbeat tersebut, tabel `nodes` SHALL mengandung tepat satu entri baru dengan hostname dan data inventaris yang sesuai dengan payload.

**Validates: Requirements 4.4**

---

### Property 6: Cache Agent — Penyimpanan saat Offline (round-trip)

*For any* payload Heartbeat yang gagal dikirim karena Backend tidak dapat dicapai, payload tersebut SHALL tersimpan di file cache lokal, dan setelah koneksi pulih payload SHALL berhasil dikirim ulang dan dihapus dari cache, sehingga cache akhir tidak mengandung entri yang sudah berhasil terkirim.

**Validates: Requirements 5.1, 5.2, 5.3**

---

### Property 7: Batas Ukuran Cache Agent (size invariant)

*For any* urutan penambahan entri ke cache (termasuk penambahan saat cache sudah penuh), ukuran cache setelah setiap operasi push SHALL selalu ≤ 1000, dengan entri terlama yang dihapus terlebih dahulu ketika batas tercapai.

**Validates: Requirements 5.4**

---

### Property 8: Deteksi Anomali (threshold crossing invariant)

*For any* node dan *for any* metrik (cpu_percent, ram_percent, disk_percent) dengan nilai aktual `v` dan threshold `t` yang dikonfigurasi: jika `v > t` maka Backend SHALL membuat entri event anomali di tabel `events`; jika `v ≤ t` untuk semua metrik maka tidak ada event anomali baru yang dibuat untuk Heartbeat tersebut.

**Validates: Requirements 7.1, 7.2, 7.3**

---

### Property 9: Pemulihan Anomali (state transition invariant)

*For any* node yang saat ini berstatus anomali (ada event anomali aktif), ketika Heartbeat berikutnya memiliki semua nilai metrik di bawah threshold masing-masing, Backend SHALL membuat tepat satu entri event pemulihan di tabel `events` dan status node SHALL berubah dari `anomaly` ke `online`.

**Validates: Requirements 7.5**

---

### Property 10: Filter Node (filter completeness invariant)

*For any* string filter `q` yang dimasukkan pengguna, semua node yang ditampilkan di Dashboard SHALL memiliki `q` sebagai substring dari setidaknya satu dari: hostname, ip_address, os_name, atau nama grup; dan tidak ada node yang tidak memenuhi kriteria tersebut yang ditampilkan.

**Validates: Requirements 8.3**

---

## Error Handling

### Backend Error Handling

#### Autentikasi & Otorisasi
- Login dengan kredensial salah → HTTP 401 dengan JSON `{error: "Email atau kata sandi tidak valid"}`
- Request ke endpoint protected tanpa session → HTTP 401 `{error: "Unauthorized"}` (untuk API) atau redirect ke `/login` (untuk halaman)
- Request heartbeat tanpa/dengan API key tidak valid → HTTP 401 `{error: "API Key tidak valid atau tidak aktif"}`

#### Validasi Input
- Body JSON tidak valid atau field wajib tidak ada → HTTP 400 `{error: "Payload tidak valid: field X wajib diisi"}`
- Nilai di luar rentang (mis. cpu_percent > 100) → Data tetap disimpan tapi di-clamp ke batas valid; log warning di console

#### Database Errors
- Semua query DB di-wrap dalam try/catch
- Kegagalan DB yang tidak terduga → HTTP 500 `{error: "Internal server error"}` (pesan detail hanya di console/log, tidak dikirim ke klien)
- Constraint violation (duplicate email) → HTTP 409 `{error: "Email sudah terdaftar"}`

#### SSE Connection Management
- Klien SSE terputus → `res.on('close', ...)` membersihkan entry dari set klien aktif
- Broadcast ke klien yang sudah terputus → error diabaikan (try/catch per klien, tidak mempengaruhi klien lain)

### Agent Error Handling

#### Koneksi & Jaringan
- Backend tidak dapat dicapai (ECONNREFUSED, ETIMEDOUT) → Log ke console, simpan ke cache, lanjutkan loop
- HTTP response non-200 dari Backend → Log status code, simpan ke cache jika 5xx; tidak di-cache jika 4xx (data bermasalah tidak diretry)
- Timeout 10 detik per request → Treat sebagai kegagalan koneksi

#### Pengumpulan Data
- `systeminformation` throw error untuk field tertentu (terutama di Android) → Tangkap per-field, gunakan `null` sebagai fallback
- File `config.json` tidak ditemukan → Log error deskriptif ke console dan `process.exit(1)`

#### Cache
- File cache tidak dapat dibaca (korup) → Log warning, inisialisasi cache kosong
- File cache tidak dapat ditulis (permission error) → Log error, operasi cache di-skip (data hilang di session ini)

### Dashboard Error Handling

#### SSE
- Koneksi SSE gagal atau terputus → Tampilkan indicator "Reconnecting..." di UI, coba ulang setelah 5 detik
- Event SSE dengan format tidak dikenal → Log ke console, abaikan (tidak crash)

#### API Calls
- Request gagal (network error) → Tampilkan toast/pesan error di UI
- HTTP 401 dari server → Redirect ke halaman login
- HTTP 4xx/5xx lainnya → Tampilkan pesan error kontekstual

---

## Testing Strategy

### Pendekatan Pengujian

Strategi pengujian menggunakan pendekatan dual: **unit tests** untuk perilaku spesifik dan edge case, dan **property-based tests** untuk memverifikasi invariant universal di seluruh ruang input.

### Library yang Digunakan

- **Property-based testing**: [`fast-check`](https://github.com/dubzzz/fast-check) (Node.js, v3.x)
- **Test runner**: Jest atau Node.js built-in test runner (`node:test`)
- **HTTP mocking**: `nock` untuk mock HTTP calls di test Agent
- **Minimum iterasi per property test**: 100 runs

### Unit Tests

#### Backend

| Modul | Skenario yang Diuji |
|---|---|
| `authApiKey.js` | Key valid diterima; key tidak ada ditolak; key nonaktif ditolak |
| `authSession.js` | Session valid lolos; tanpa session di-redirect; API endpoint return 401 |
| `anomaly.js` | CPU tepat di threshold tidak trigger anomali; CPU di atas threshold trigger anomali |
| `db.js` | `run` mengembalikan lastInsertRowid; `get` mengembalikan undefined jika tidak ada; `all` mengembalikan array kosong |
| `auth route` | Login berhasil membuat session; login gagal tidak membuat session |
| `events export` | Export CSV memiliki header yang benar; Export JSON valid parse |

#### Agent

| Modul | Skenario yang Diuji |
|---|---|
| `cache.js` | Push ke cache kosong; cache dengan tepat 1000 entri menggeser yang terlama; getAll mengembalikan urutan FIFO; removeFirst menghapus n entri pertama |
| `sender.js` | HTTP 200 return true; ECONNREFUSED return false; timeout return false |
| `collector.js` | Semua field inventaris ada di output; field yang tidak tersedia di-null-kan bukan throw error |

### Property-Based Tests

Setiap property test di bawah mengacu pada Correctness Properties di design document ini.

#### `tests/auth.property.test.js`

```javascript
// Feature: monitoring-inventaris-cerdas, Property 1: invalid credentials rejected
test('Property 1: Kredensial tidak valid selalu ditolak', () => {
  fc.assert(fc.asyncProperty(
    fc.record({ email: fc.emailAddress(), password: fc.string({ minLength: 1 }) }),
    async ({ email, password }) => {
      // Email tidak terdaftar di DB → harus ditolak
      const result = await loginAttempt(email, password);
      expect(result.status).toBe(401);
      expect(result.session).toBeUndefined();
    }
  ), { numRuns: 100 });
});
```

#### `tests/auth.property.test.js`

```javascript
// Feature: monitoring-inventaris-cerdas, Property 2: bcrypt invariant
test('Property 2: Hash password memenuhi bcrypt invariant', () => {
  fc.assert(fc.asyncProperty(
    fc.string({ minLength: 8, maxLength: 72 }),
    async (password) => {
      const hash = await hashPassword(password);
      // Hash harus valid bcrypt
      expect(hash).toMatch(/^\$2[aby]\$\d+\$/);
      // Cost factor harus >= 10
      const costFactor = parseInt(hash.split('$')[2]);
      expect(costFactor).toBeGreaterThanOrEqual(10);
      // Verifikasi round-trip
      expect(await bcrypt.compare(password, hash)).toBe(true);
    }
  ), { numRuns: 100 });
});
```

#### `tests/apikey.property.test.js`

```javascript
// Feature: monitoring-inventaris-cerdas, Property 3: API key accept/reject invariant
test('Property 3: API key valid selalu diterima, tidak valid selalu ditolak', () => {
  fc.assert(fc.asyncProperty(
    fc.oneof(fc.constant(null), fc.string()),  // null = tanpa header, string = key acak
    async (keyValue) => {
      const isValid = keyValue !== null && registeredActiveKeys.includes(keyValue);
      const response = await sendHeartbeat({ apiKey: keyValue, payload: validPayload });
      if (isValid) {
        expect(response.status).toBe(200);
      } else {
        expect(response.status).toBe(401);
      }
    }
  ), { numRuns: 100 });
});
```

#### `tests/telemetry.property.test.js`

```javascript
// Feature: monitoring-inventaris-cerdas, Property 4: telemetry round-trip
test('Property 4: Telemetri tersimpan identik dengan yang dikirim', () => {
  fc.assert(fc.asyncProperty(
    fc.record({
      cpu_percent: fc.float({ min: 0, max: 100 }),
      ram_percent: fc.float({ min: 0, max: 100 }),
      disk_percent: fc.float({ min: 0, max: 100 }),
      battery_percent: fc.option(fc.float({ min: 0, max: 100 })),
      uptime: fc.nat()
    }),
    async (telemetry) => {
      await sendHeartbeat({ payload: { inventory: validInventory, telemetry } });
      const stored = await getLastTelemetry(testNodeId);
      expect(stored.cpu_percent).toBeCloseTo(telemetry.cpu_percent, 5);
      expect(stored.ram_percent).toBeCloseTo(telemetry.ram_percent, 5);
      expect(stored.disk_percent).toBeCloseTo(telemetry.disk_percent, 5);
    }
  ), { numRuns: 100 });
});
```

#### `tests/cache.property.test.js`

```javascript
// Feature: monitoring-inventaris-cerdas, Property 7: cache size invariant
test('Property 7: Ukuran cache tidak pernah melebihi 1000', () => {
  fc.assert(fc.property(
    fc.array(fc.anything(), { minLength: 1, maxLength: 1500 }),
    (entries) => {
      const cache = new Cache();
      entries.forEach(e => cache.push(e));
      expect(cache.getAll().length).toBeLessThanOrEqual(1000);
    }
  ), { numRuns: 100 });
});
```

#### `tests/anomaly.property.test.js`

```javascript
// Feature: monitoring-inventaris-cerdas, Property 8: anomaly detection invariant
test('Property 8: Deteksi anomali sesuai threshold', () => {
  fc.assert(fc.property(
    fc.record({
      cpu_percent: fc.float({ min: 0, max: 100 }),
      ram_percent: fc.float({ min: 0, max: 100 }),
      disk_percent: fc.float({ min: 0, max: 100 }),
    }),
    fc.record({
      cpu_threshold: fc.integer({ min: 1, max: 100 }),
      ram_threshold: fc.integer({ min: 1, max: 100 }),
      disk_threshold: fc.integer({ min: 1, max: 100 }),
    }),
    (telemetry, thresholds) => {
      const anomalies = detectAnomalies(telemetry, thresholds);
      const shouldHaveCpu = telemetry.cpu_percent > thresholds.cpu_threshold;
      const shouldHaveRam = telemetry.ram_percent > thresholds.ram_threshold;
      const shouldHaveDisk = telemetry.disk_percent > thresholds.disk_threshold;
      expect(anomalies.includes('cpu')).toBe(shouldHaveCpu);
      expect(anomalies.includes('ram')).toBe(shouldHaveRam);
      expect(anomalies.includes('disk')).toBe(shouldHaveDisk);
    }
  ), { numRuns: 200 });
});
```

#### `tests/filter.property.test.js`

```javascript
// Feature: monitoring-inventaris-cerdas, Property 10: filter completeness invariant
test('Property 10: Filter menampilkan tepat node yang match', () => {
  fc.assert(fc.property(
    fc.array(fc.record({
      hostname: fc.string(),
      ip_address: fc.ipV4(),
      os_name: fc.string(),
      group_name: fc.string()
    }), { minLength: 0, maxLength: 50 }),
    fc.string({ minLength: 1 }),
    (nodes, query) => {
      const filtered = filterNodes(nodes, query);
      const q = query.toLowerCase();
      filtered.forEach(node => {
        const matches =
          node.hostname.toLowerCase().includes(q) ||
          node.ip_address.includes(q) ||
          node.os_name.toLowerCase().includes(q) ||
          node.group_name.toLowerCase().includes(q);
        expect(matches).toBe(true);
      });
      // Semua node yang match harus ada di hasil
      nodes.filter(n =>
        n.hostname.toLowerCase().includes(q) ||
        n.ip_address.includes(q) ||
        n.os_name.toLowerCase().includes(q) ||
        n.group_name.toLowerCase().includes(q)
      ).forEach(n => expect(filtered).toContainEqual(n));
    }
  ), { numRuns: 100 });
});
```

### Integration Tests

| Skenario | Deskripsi |
|---|---|
| Full heartbeat flow | Kirim heartbeat dari agent simulasi → verifikasi node terdaftar + telemetri tersimpan + SSE event diterima |
| SSE multi-client broadcast | Hubungkan 3 klien SSE → kirim heartbeat → verifikasi semua 3 klien menerima event dalam 1 detik |
| Offline cache replay | Matikan mock backend → kirim 5 heartbeat → hidupkan kembali → verifikasi 5 heartbeat terkirim berurutan |
| Node offline detection | Simulasikan node tidak kirim heartbeat 61+ detik → verifikasi status berubah ke offline dan event log dibuat |
| Event export | Buat 100 event dummy → export CSV → verifikasi jumlah baris dan format; export JSON → verifikasi parse |
| Anomaly full cycle | Kirim heartbeat dengan CPU > threshold → verifikasi anomaly event → kirim heartbeat normal → verifikasi recovery event |

### Test Configuration

```json
// jest.config.json
{
  "testEnvironment": "node",
  "testMatch": ["**/tests/**/*.test.js"],
  "collectCoverage": true,
  "coverageThreshold": {
    "global": {
      "branches": 70,
      "functions": 80,
      "lines": 80
    }
  }
}
```

```
// Jalankan test (single run, bukan watch mode):
npx jest --runInBand --forceExit
```
