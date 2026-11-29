# Technology Stack

**Analysis Date:** 2026-07-07

## Languages

**Primary:**
- JavaScript (ES2020+, ESM modules) — Frontend (React) and Backend (Node.js Express)
- Python 3.x — Data fetchers and market analysis scripts (via workspace `.venv`)

**Secondary:**
- CSS (Tailwind) — Styling
- JSON — Configuration and data serialization

## Runtime

**Environment:**
- Node.js 18+ (backend server and build tooling)
- Python 3.8+ (data fetchers, accessed from workspace `.venv` three directories up)

**Package Manager:**
- npm (primary: manages root, frontend/, and backend/ separately)
- pip (Python: yfinance and requests)
- Lockfile: `package-lock.json` present in root

## Frameworks

**Core:**
- React 19.2.5 — Frontend UI component library (`frontend/src/`)
- Vite 8.0.10 — Frontend dev server and build tool
- Express 5.2.1 — Backend HTTP API server, ESM (`backend/server.js`)

**Styling:**
- Tailwind CSS 3.4.19 — Utility-first CSS framework (`frontend/tailwind.config.js`)
- PostCSS 8.5.14 — CSS transformation
- Autoprefixer 10.5.0 — Browser prefix injection

**Testing & Linting:**
- ESLint 10.2.1 with React plugins — Frontend code quality
- `eslint-plugin-react-hooks` 7.1.1 — React hook rules
- `eslint-plugin-react-refresh` 0.5.2 — Fast Refresh validation

**UI Components & Charting:**
- lightweight-charts 5.2.0 — Financial time-series charts (`ChartModal.jsx`)
- Recharts 3.8.1 — React charting library for breadth/sector visualizations
- @tanstack/react-virtual 3.14.2 — Virtual scrolling for large lists (Universe tab)

**Fonts:**
- @fontsource-variable/inter 5.2.8 — Inter Variable font for UI text
- @fontsource-variable/jetbrains-mono 5.2.8 — JetBrains Mono for tickers/numbers

**Scheduling & Process Management:**
- node-cron 4.2.1 — Scheduled tasks (cache refresh intervals)
- dotenv 16.5.0 — Environment variable loading

**Build & Dev:**
- @vitejs/plugin-react 6.0.1 — Vite React plugin (JSX/Fast Refresh)
- @types/react 19.2.14 — TypeScript type definitions (dev dependency)
- @types/react-dom 19.2.3 — TypeScript types for ReactDOM
- @eslint/js 10.0.1 — ESLint core config
- globals 17.5.0 — Global variable definitions for linters
- concurrently 9.2.1 — Run frontend and backend in parallel during dev

**Data Fetching (Python):**
- yfinance (latest) — Yahoo Finance market data (pip)
- requests — HTTP client for public data files (pip)

## Configuration

**Environment:**
- `.env` file in both `frontend/` and `backend/` (not committed; `.gitignore` excludes)
- Key variables:
  - `VITE_API_URL` (frontend) — Backend base URL, defaults to `http://localhost:3000`
  - `PORT` (backend) — Server port, defaults to 3000
  - `PYTHON_CMD` (backend) — Python executable path, auto-resolves to workspace `.venv` or system Python

**Build:**
- `vite.config.js` (`frontend/`) — No proxy; frontend calls backend directly
- `tailwind.config.js` (`frontend/`) — Extends Inter/JetBrains Mono fonts
- `postcss.config.js` (`frontend/`) — PostCSS pipeline (Tailwind)
- `eslint.config.js` (`frontend/`) — ESLint rules

**Backend Entry Point:**
- `backend/server.js` — Express app, loaded with `dotenv/config` to parse `.env`
- Python Resolution (`backend/services/pythonRunner.js`):
  - Checks `PYTHON_CMD` env var first
  - Falls back to workspace `.venv/Scripts/python.exe` (Windows) or `.venv/bin/python` (Mac/Linux)
  - Defaults to system `python` (Windows) or `python3` (Unix)

## Platform Requirements

**Development:**
- Windows, Mac, or Linux with Node.js 18+
- Python 3.8+ (local or in workspace `.venv`)
- `curl.exe` available (used by `fetch_secondary_breadth.py` for Google Sheets)
- npm for package management

**Production:**
- Local-only desktop app (no deployment)
- Dev server runs on localhost:3000 (backend) + localhost:5173 (frontend via Vite)
- Caches stored as JSON files in `backend/cache/` (committed to `.gitignore` for user data privacy; initial files included for seeding)

---

*Stack analysis: 2026-07-07*
