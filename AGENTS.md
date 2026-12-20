# AGENTS.md

## Commands

- **Install dependencies:** `npm install` (Node.js `>=18.0.0`, no build/lint/typecheck step).
- **Run full stack (backend + local agent):** `npm start` (`node start-all.js`)
  - Note: `start-all.js` polls `http://localhost:3000/api/health` specifically; if changing backend `PORT`, run backend and agent separately instead of `start-all.js`.
- **Run backend only:** `node backend/server.js`
- **Run agent only:** `npm run agent` (`node agent/agent.js`)
- **Run seeder standalone:** `npm run seed` (`node backend/services/seeder.js`)
- **Run tests:** `npm test` (`jest`, matches `**/tests/**/*.test.js`)
- **Run a single test file:** `npx jest tests/device-log.test.js`

## Architecture & Entrypoints

- **CommonJS throughout** (`"main": "start-all.js"`). No bundler, transpiler, or TypeScript.
- **`backend/`** — Express + `express-session` server (`backend/server.js`) serving `dashboard/` as static root and mounting route modules (`auth`, `agents`, `devices`, `events`, `account`, `stream`) at `/`.
- **`agent/`** — Cross-platform Node.js collector/sender (`agent/agent.js`). Buffers failed heartbeats to `agent/cache.json` (`agent/cache.js`) and flushes them on reconnect. Designed to also run standalone on remote hosts with only `systeminformation` and `uuid` installed inside `agent/`.
- **`dashboard/`** — Vanilla HTML5/CSS3/JS SPA (`index.html`, `css/`, `js/`) with a Service Worker (`dashboard/sw.js`).
- **`tests/`** — Jest tests in `node` environment (currently static source checks against backend/dashboard files).

## Database & Seeder Quirks (`sql.js`)

- `backend/db.js` runs **in-memory SQLite (`sql.js`)** and synchronously writes the full DB binary to `backend/data/database.sqlite` on every `db.run()`.
- No migration system exists; schema changes go in `SCHEMA` (`CREATE TABLE IF NOT EXISTS`) inside `backend/db.js`.
- `backend/services/seeder.js` runs automatically during `startServer()` and skips if `settings.seeder_done === 1` for `user_id = 1`. To re-seed from scratch, delete `backend/data/database.sqlite`.
- **Windows `sql.js` exit gotcha:** In standalone scripts using `backend/db.js`, do **not** call `db.close()` before process exit—`sql.js`'s WASM worker triggers a Windows libuv assertion (`UV_HANDLE_CLOSING`). Let the process exit naturally.
- `startServer()` refreshes `last_seen` on all `status = 'online'` nodes at boot so seeded nodes are not immediately marked offline by the 60s `startOfflineMonitor()` interval.

## Env & Config Loading

- Both `backend/server.js` (reads `backend/.env`) and `agent/agent.js` (reads `agent/.env`, then `agent/config.json`) use a custom zero-dependency `loadEnvFile()` that **does not overwrite** variables already set in `process.env`.
- `ensureConfiguredApiKey()` in `backend/server.js` auto-registers `process.env.API_KEY` into `api_keys` on startup.
- Default seeded admin: `admin@eitss.local` / `Admin@123` (overridable via `ADMIN_PASSWORD`).

## Dashboard & UI Conventions

- **No native browser dialogs:** Never use `alert()` or `confirm()` in `dashboard/js/` (enforced by `tests/device-log.test.js`); use in-page modals instead.
- **Theming:** Support both light and dark modes using existing CSS variables (e.g., `var(--bdr)`) and `body.dark-mode` selectors.
- **Service Worker (`dashboard/sw.js`):** Static assets are listed explicitly in `STATIC_ASSETS` under `CACHE_NAME`. If adding new CSS/JS files to `dashboard/`, add them to `STATIC_ASSETS` and bump `CACHE_NAME`. `/api/stream` (SSE) is bypassed; other `/api/*` calls are network-only.
