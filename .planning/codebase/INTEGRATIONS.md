# External Integrations

**Analysis Date:** 2026-07-07

## APIs & External Services

**Yahoo Finance:**
- Integration: yfinance Python library (pip)
- Used by: All market data fetchers
- Scope: Live stock/ETF/index quotes, OHLCV candles, historical performance, sector holdings (fallback)
- Rate-sensitive: Yes — throttled with retry/backoff in batch operations
- Entry points:
  - `backend/scripts/fetch_market_data.py` — Live quotes + 5-day sparklines (55s cache)
  - `backend/scripts/fetch_chart_data.py` — OHLCV bars for charting (interval/period configurable)
  - `backend/scripts/fetch_sector_data.py` — Sector ETF holdings (fallback after SSGA/issuer files)
  - `backend/scripts/fetch_universe_data.py` — Price + metrics for ~5-6k US stocks (15–20 min background job)
  - `backend/scripts/fetch_theme_data.py` — Theme ETF data

**Google Sheets (Public):**
- Service: Stockbee breadth data (Pradeep Bonde's public sheet)
- URL: `https://docs.google.com/spreadsheets/d/1O6OhS7ciA8zwfycBfGPbP2fWJnR0pn2UUvFZVDP9jpE`
- Fetched via: `curl.exe` (Windows native) in `backend/scripts/fetch_secondary_breadth.py`
- Data returned: NYSE up/down ratios, market breadth indicators (fear/greed proxy)
- Fallback: Two CSV export endpoints (pub + gviz) for redundancy
- No authentication needed (public sheet)

**ETF Issuer Files (Public, Daily):**
- **SSGA (SPDR funds):** Full holdings via State Street's daily XLSX files
  - Used by: `backend/scripts/fetch_sector_data.py`
  - Holdings downloaded from issuer; fallback to yfinance top-10 if unavailable
  
- **Global X ETFs:** Full holdings CSV (embedded on fund pages)
  - Used by: `backend/scripts/holdings_sources.py::fetch_globalx_holdings()`
  - Pattern: Scrape fund page for CSV link, download dated CSV from `assets.globalxetfs.com/funds/holdings/`
  - User-Agent header required (bot detection)
  
- **ARK ETFs:** Daily CSV with full constituents
  - Used by: `backend/scripts/holdings_sources.py::fetch_ark_holdings()`
  - Fixed URLs per fund: `https://assets.ark-funds.com/fund-documents/funds-etf-csv/{fund_file}.csv`
  - Supported funds: ARKK, ARKQ, ARKF, ARKG, ARKX
  
- **iShares:** Not integrated (Akamai bot gate blocks plain HTTP requests as of Jul 2026)
  - Fallback to yfinance top-10 for iShares funds
  - Documented in `backend/scripts/holdings_sources.py` (line 19)

## Data Storage

**Persistent Cache (Local JSON Files):**
- Location: `backend/cache/`
- Managed by: Individual services; loaded at server boot, rewritten on manual refresh or cron
- Files:
  - `universe.json` (~1.4 MB) — All stock metrics + structure (sectors/themes/holdings)
  - `universe_list.json` (~465 KB) — Ticker universe only (refreshed separately from data)
  - `secondary_breadth.json` (~64 KB) — NYSE breadth history (Stockbee)
  - `trade_log.json` (~50 KB) — User trade journal (manual entry, persisted to replace localStorage)
  - `ma_breadth.json` — Manually entered S&P 500 MA breadth counts (S5FD/S5TW/S5FI/S5TH)
  - `naaim.json` — Manually entered NAAIM Exposure Index readings

- Cache TTL philosophy:
  - In-memory caches (marketDataService): 55s (auto-refresh every 60s in browser)
  - File-based caches: Manually refreshed via UI buttons (POST `/api/.../refresh` endpoints)
  - No auto-scheduled refresh via cron (user controls via frontend)

**Databases:**
- Type: None (zero database)
- Data persistence: Plain JSON files only; lost on server restart unless cached

**File Storage:**
- Local filesystem only: `backend/cache/` and `backend/scripts/_audit_out/` (analysis outputs)
- No external file storage (S3, cloud blob, etc.)

**Caching Strategy:**
- Service-level: Synchronous in-memory + file cache (see `marketDataService.js`, `tradeLogService.js`)
- Deduplication: Concurrent requests share a single in-flight Python fetch (Promise pattern)
- Fallback: Stale cached data returned if Python script fails (`stale: true` flag in response)

## Authentication & Identity

**Auth Provider:**
- None (zero authentication)
- All data is public market data; no user accounts or secrets needed
- Trade log stored locally on user's machine in `backend/cache/trade_log.json`

## Monitoring & Observability

**Error Tracking:**
- None (no external error reporting)

**Logs:**
- console.error() to stdout/stderr in Node.js backend
- Python scripts print errors to stderr; captured and propagated by `pythonRunner.js`
- Example: `[market-data]` prefix in Express route error handlers
- No centralized log aggregation

**Debugging Aids:**
- One-off analysis scripts (underscore-prefixed, not part of app):
  - `backend/scripts/_trade_analyze.py` — Manual trade audit
  - `backend/scripts/_ema_check.py` — EMA slope checks
  - `backend/scripts/_regime.py` — Regime identification
  - `backend/scripts/_seed_notes.py` — Historical data labeling

## CI/CD & Deployment

**Hosting:**
- Local only (desktop app)
- Frontend dev server: `localhost:5173` (Vite)
- Backend API: `localhost:3000` (Express)

**CI Pipeline:**
- None (no automated testing, deployment, or version control integrations beyond git)

**Manual Development Workflow:**
- `npm run dev` in root — Concurrently starts backend (3000) + frontend (5173)
- `npm run build` in root — Vite static build to `frontend/dist/` (not deployed; for local preview)
- `npm run lint` in frontend/ — ESLint check

## Environment Configuration

**Required env vars:**
- Backend:
  - `PORT` (optional; default 3000)
  - `PYTHON_CMD` (optional; auto-resolves to workspace `.venv` or system Python)
  - No secrets required (all integrations are public APIs)

- Frontend:
  - `VITE_API_URL` (optional; default `http://localhost:3000` — backend origin for CORS requests)

**Secrets location:**
- None needed (no API keys, auth tokens, or secrets)
- `.env` files exist but contain only non-secret config
- `.gitignore` excludes `.env` to prevent accidental commits

## Webhooks & Callbacks

**Incoming:**
- None (backend only serves HTTP endpoints; no event subscriptions)

**Outgoing:**
- None (no push notifications, email, Slack, Discord integrations)

**Background Jobs:**
- Manual refresh endpoints only (POST `/api/.../refresh`):
  - `/api/universe/data/refresh` — Background job with progress polling (`PROGRESS` stderr events)
  - `/api/sector-rs/refresh` — Synchronous fetch (rate-limited 1 per 10 min)
  - `/api/theme-tracker/refresh` — Synchronous fetch
  - `/api/secondary-breadth/refresh` — Synchronous fetch (rate-limited)
  - `/api/trade-quotes/refresh` — Symbol list POST, fetches latest prices

---

*Integration audit: 2026-07-07*
