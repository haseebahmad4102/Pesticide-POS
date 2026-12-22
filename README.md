# Pesticide POS

Offline, bilingual (English / اردو) point of sale for pesticide and agrochemical shops.

| Layer | Technology | Folder |
|---|---|---|
| Business logic, database, services | C++20 + SQLite | `backend/` |
| User interface | React + TypeScript + Tailwind | `src/` |
| Desktop shell, printing | Electron | `electron/` |
| Schema and sample data | SQL | `database/` |
| Manuals and installation guide | Markdown | `docs/` |

## Quick start

```powershell
npm install
```
```powershell
npm run build
```
```powershell
npm start
```

First sign-in: `admin` / `admin123` (you must change it immediately).

See [docs/INSTALL.md](docs/INSTALL.md), [docs/USER_MANUAL_EN.md](docs/USER_MANUAL_EN.md) and
[docs/USER_MANUAL_UR.md](docs/USER_MANUAL_UR.md).

## Architecture

```
React UI  ──IPC──▶  Electron main  ──JSON lines (stdin/stdout)──▶  pos-backend.exe  ──▶  pos.db
```

* The packaged application opens **no network port** and works fully offline.
* All rules (totals, tax, stock, permissions) are enforced in C++. The UI only displays results.
* Money is stored as integer paisa to avoid rounding errors.
* Every change that touches several tables runs inside one database transaction.

## Extending

* **New feature:** add a file in `backend/src/services/`, register its routes with a permission in
  `app.route(...)`, add it to `CMakeLists.txt`, then add a page in `src/pages/`.
* **New text:** add one entry `[English, Urdu]` in `src/i18n/strings.ts`. A missing translation is a type error.
* **Multi-branch:** transactional tables already carry `branch_id` (currently always 1). Branch selection and
  data synchronisation are not implemented.
* **Mobile app / network clients:** `App::handle(json)` is transport independent. An HTTP adapter beside
  `main.cpp` can expose it; it must add TLS and session expiry before being reachable from a network.

## Tests

```powershell
npm run test:backend
```
```powershell
npm run typecheck
```

## Mobile web app

Sales and Khata on a phone through Supabase and GitHub Pages: see [docs/MOBILE_APP.md](docs/MOBILE_APP.md).
Source is in `mobile/`; `npm run build:mobile` writes the static site to `mobile/dist`.
