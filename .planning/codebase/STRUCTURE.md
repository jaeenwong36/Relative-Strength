# Codebase Structure

**Analysis Date:** 2026-07-07

## Directory Layout

```
market-dashboard/
├── .git/                       # Git repo
├── .github/                    # (if present) CI config
├── .venv/                      # Python virtual environment (NOT in repo)
├── .planning/
│   └── codebase/              # This directory; GSD docs
│
├── frontend/                   # React 19 + Vite + Tailwind
│   ├── src/
│   │   ├── App.jsx            # Root component; tab bar, active tab routing
│   │   ├── main.jsx           # React entry point
│   │   ├── components/
│   │   │   ├── tabs/          # 7 tab panels (one per market view)
│   │   │   │   ├── Universe.jsx
│   │   │   │   ├── ThemeTracker.jsx
│   │   │   │   ├── SectorRS.jsx
│   │   │   │   ├── MacroOverview.jsx
│   │   │   │   ├── BreadthIndicators.jsx
│   │   │   │   ├── Movers.jsx
│   │   │   │   └── MySetups.jsx        # Trade Log
│   │   │   ├── ChartModal.jsx          # lightweight-charts modal (reused by tabs)
│   │   │   ├── MarketTape.jsx          # Sticky header tape (SPY, QQQ, etc.)
│   │   │   ├── TickerCard.jsx          # Card component for ticker display
│   │   │   └── cells.jsx               # Reusable table cells (perf heat, RS, etc.)
│   │   └── hooks/
│   │       ├── useUniverse.js          # Drives Universe tab + polling
│   │       ├── useSectorRS.js          # Sector Strength tab
│   │       ├── useThemeTracker.js      # Theme Tracker tab
│   │       ├── useMarketData.js        # Market tape + Macro tab
│   │       ├── useBreadthData.js       # Breadth Indicators tab
│   │       └── useMarketSession.js     # Market hours detection (pre/open/post/closed)
│   ├── dist/                  # Built output (created by `npm run build`)
│   ├── package.json
│   ├── vite.config.js
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   └── eslint.config.js
│
├── backend/                    # Express 5 ESM API server + services
│   ├── server.js              # Main entry point; routes, CORS, error handling
│   ├── services/              # Domain-specific service modules
│   │   ├── pythonRunner.js    # Utility: spawn Python child processes
│   │   ├── universeService.js # US stocks screener (2-stage: list + data)
│   │   ├── themeTrackerService.js
│   │   ├── sectorRSService.js
│   │   ├── marketDataService.js
│   │   ├── chartDataService.js
│   │   ├── breadthDataService.js
│   │   ├── advDecService.js   # Advance/Decline (computed from Universe Data)
│   │   ├── secondaryBreadthService.js
│   │   ├── naaimService.js    # NAAIM Exposure Index (manual entry)
│   │   ├── maBreathService.js # MA Breadth (manual entry)
│   │   ├── tradeLogService.js # Trade log persistence (backend store)
│   │   └── tradeQuoteService.js
│   ├── scripts/               # Python data fetchers
│   │   ├── fetch_*.py         # Active fetchers (8 total)
│   │   │   ├── fetch_universe_list.py    # Ticker universe from NASDAQ files
│   │   │   ├── fetch_universe_data.py    # Prices/metrics for ~6k stocks
│   │   │   ├── fetch_theme_data.py       # Thematic ETFs + holdings
│   │   │   ├── fetch_sector_data.py      # Sector ETFs (XLK, etc.) + holdings
│   │   │   ├── fetch_market_data.py      # SPY, QQQ, DIA, IWM, commodities
│   │   │   ├── fetch_chart_data.py       # OHLCV candles for one symbol
│   │   │   ├── fetch_breadth_data.py     # Fear & Greed, NAAIM index
│   │   │   └── fetch_secondary_breadth.py  # Finviz NYSE counts + ATR
│   │   ├── holdings_sources.py           # Utility: load ETF holdings from issuer files
│   │   └── _*.py              # Analysis scripts (not part of the app)
│   │       ├── _trade_audit.py
│   │       ├── _trade_analyze.py
│   │       ├── _ema_check.py
│   │       ├── _regime.py
│   │       └── _mrvl_intraday.py
│   ├── cache/                 # JSON cache files (loaded at boot, written on refresh)
│   │   ├── universe.json      # All US stocks + holdings + structure (~1.4MB)
│   │   ├── universe_list.json # Ticker universe only (~465KB)
│   │   ├── secondary_breadth.json
│   │   ├── trade_log.json     # User trades (persistent backend store)
│   │   ├── ma_breadth.json    # MA Breadth values (manual entry)
│   │   └── naaim.json         # NAAIM value (manual entry)
│   ├── package.json
│   └── .env                   # Environment: PORT, PYTHON_CMD (NOT in repo; create manually)
│
├── .env.example               # Template for .env (if present)
├── package.json               # Root workspace script orchestrator (concurrently)
├── CLAUDE.md                  # Project instructions (this repo)
└── .gitignore                 # Excludes .env, node_modules, .venv, cache/
```

## Directory Purposes

**frontend/src/components/tabs/:**
- Purpose: Each tab is a React component that owns one market view.
- Contains: 7 components (Universe, ThemeTracker, SectorRS, MacroOverview, BreadthIndicators, Movers, MySetups).
- Key files: `Universe.jsx` (virtualized table, 5–6k rows), `MySetups.jsx` (trade log form + table).

**frontend/src/hooks/:**
- Purpose: Encapsulate data fetching and state management per tab.
- Contains: 6 hooks, one per major data domain.
- Key files: `useUniverse.js` (two-stage refresh + polling), `useSectorRS.js`, `useThemeTracker.js`.

**backend/services/:**
- Purpose: Each service owns one domain's logic: cache, refresh, background jobs.
- Contains: 13 services; 1 utility (`pythonRunner.js`).
- Key files: `universeService.js` (largest, most complex), `pythonRunner.js` (used by all services).
- Pattern: Module-level state (`cache`, `status`, `progress`); export `get*()` and `refresh*()` functions.

**backend/scripts/:**
- Purpose: Python data fetchers; print JSON to stdout for services to cache.
- Contains: 8 active fetchers, 1 utility, 5 analysis-only scripts.
- Key files: `fetch_universe_data.py` (slowest, ~15–20 min), `fetch_universe_list.py` (fastest, ~seconds).

**backend/cache/:**
- Purpose: Persistent JSON file cache; loaded at server boot, rewritten on refresh.
- Contains: 6 JSON files (universe, trades, breadth, NAAIM, MA breadth).
- Not in git; generated at runtime.

## Key File Locations

**Entry Points:**

| File | Purpose |
|------|---------|
| `backend/server.js` | Express server; 20+ endpoints; loads caches at boot |
| `frontend/src/main.jsx` | React root; mounts App to DOM |
| `frontend/src/App.jsx` | Root component; tab bar and active tab routing |

**Configuration:**

| File | Purpose |
|------|---------|
| `backend/.env` | PORT=3000, PYTHON_CMD (not in repo) |
| `frontend/vite.config.js` | Vite dev server (port 5173 by default) |
| `frontend/tailwind.config.js` | Tailwind CSS config (dark theme, gray-900 page bg) |
| `package.json` (root) | Root scripts: `npm run dev` launches both layers |
| `package.json` (backend) | Backend dev: `npm run dev` → `node server.js` |
| `package.json` (frontend) | Frontend dev: `npm run dev` → `vite` |

**Core Logic:**

| File | Purpose |
|------|---------|
| `backend/services/universeService.js` | Universe screener (2-stage refresh, background job) |
| `backend/services/pythonRunner.js` | Child process spawner; progress parsing |
| `backend/scripts/fetch_universe_data.py` | Heavy yfinance pull (~6k stocks + holdings) |
| `frontend/src/hooks/useUniverse.js` | Frontend polling for Universe Data job progress |
| `frontend/src/components/tabs/Universe.jsx` | Virtualized screener table |

**Testing:**

- No tests in this codebase (yet).
- Manual testing via browser (frontend) and curl/Postman (backend).

## Naming Conventions

**Files:**

| Pattern | Example | Use |
|---------|---------|-----|
| `fetch_*.py` | `fetch_universe_data.py` | Active Python fetchers (8 total) |
| `_*.py` | `_trade_audit.py` | One-off analysis scripts (5 total; not part of app) |
| `use*.js` | `useUniverse.js` | React hooks |
| `*Service.js` | `universeService.js` | Backend services (13 total) |
| `*.jsx` | `Universe.jsx` | React components |
| `*.json` | `universe.json` | Cache files |

**Directories:**

| Pattern | Example | Use |
|---------|---------|-----|
| `components/tabs/` | (7 files) | Tab components, one per view |
| `components/` | shared UI | Reusable UI components (not tabs) |
| `hooks/` | (6 files) | Data-fetching hooks |
| `services/` | (13 files) | Domain services + pythonRunner |
| `scripts/` | (13 files) | Python fetchers + utilities + analysis |
| `cache/` | (6 files) | JSON caches |

**Functions/Exports:**

| Pattern | Example | Use |
|---------|---------|-----|
| `get*()` | `getUniverse()`, `getSectorRS()` | Synchronous cache reads |
| `refresh*()` | `refreshUniverseData()`, `refreshSectorRS()` | Trigger a fetch (async or background) |
| `use*()` | `useUniverse()`, `useSectorRS()` | React hooks |
| `runPython()` | `runPython(scriptPath, args, timeout)` | Synchronous Python invocation |
| `runPythonBackground()` | `runPythonBackground(scriptPath, args, {timeout, onProgress})` | Async Python + progress |

**Naming Style:**

- **camelCase** for functions, variables, imports.
- **PascalCase** for React components and ES6 classes.
- **UPPER_CASE** for constants (e.g., `PORT`, `LIST_TIMEOUT`, `API_BASE`).
- **kabab-case** for route paths (e.g., `/api/universe/data/refresh`).

## Where to Add New Code

**New Tab/Feature:**
1. Create a new component file: `frontend/src/components/tabs/[FeatureName].jsx`
2. Create a corresponding hook: `frontend/src/hooks/use[FeatureName].js` (follows the pattern in `useUniverse.js`)
3. Add the tab to `App.jsx` TABS array (`frontend/src/App.jsx:18`)
4. Create a backend service: `backend/services/[featureName]Service.js` (follows the pattern in `universeService.js`)
5. Create a backend endpoint in `backend/server.js` (e.g., `app.get('/api/[feature-name]', ...)`)
6. If data comes from yfinance or external APIs, create a Python fetcher: `backend/scripts/fetch_[feature_name].py`

**New Utility Component (Reused across tabs):**
- Add to `frontend/src/components/` (not `components/tabs/`).
- Example: `TickerCard.jsx`, `ChartModal.jsx`, `cells.jsx`.

**New Backend Service (for existing data source):**
1. Create `backend/services/[domain]Service.js`
2. Export `get*()` and `refresh*()` functions
3. Use `pythonRunner.js` or `runPython()` to invoke Python fetchers
4. Add endpoints in `backend/server.js`

**New Analysis Script (one-off, not in app):**
1. Prefix with `_`: `backend/scripts/_analysis_name.py`
2. Can be run manually; not invoked by the app

**Cache Cleanup:**
- Cache files live in `backend/cache/` and are JSON.
- Never delete cache files during development; they persist trade_log.json and Universe Data.
- To force a refresh, delete a cache file and restart the server (cache will be missing on boot), or click Refresh in the UI.

## Special Directories

**backend/cache/:**
- Purpose: Persistent JSON file cache.
- Generated: Yes, at runtime (services write after fetch).
- Committed: No (in .gitignore).
- Lifecycle: Loaded at server boot; rewritten on manual refresh (user clicks Refresh button); persists across server restarts.

**frontend/dist/:**
- Purpose: Built frontend (output of `npm run build`).
- Generated: Yes, by Vite.
- Committed: No (in .gitignore).

**node_modules/:**
- Purpose: Installed dependencies.
- Generated: Yes, by `npm install`.
- Committed: No (in .gitignore).

**.venv/:**
- Purpose: Python virtual environment (workspace-level, shared with other projects).
- Generated: Yes, by `python -m venv .venv`.
- Committed: No (in .gitignore).
- Location: Three levels up from `backend/` (i.e., `../../.venv/` relative to `backend/services/pythonRunner.js`).
- Used by: `pythonRunner.js` auto-detects it and uses it if available.

---

*Structure analysis: 2026-07-07*
