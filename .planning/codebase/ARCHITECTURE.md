# Architecture

**Analysis Date:** 2026-07-07

## System Overview

```text
┌────────────────────────────────────────────────────────────────────┐
│                     Frontend (React 19 + Vite)                      │
│                         Port 5173                                   │
├─────────────┬──────────────┬────────────────────────────────────────┤
│   Theme     │   Sector     │     Universe Screener    │  Breadth    │
│  Tracker    │ Strength (RS)│   (7 tabs total)         │ Indicators  │
│             │              │     + Trade Log + Movers │             │
│ `components/│ `components/ │  + Macro Overview        │             │
│  tabs/*.jsx`│  tabs/*.jsx` │  `components/tabs/*.jsx` │             │
└──────┬──────┴──────┬───────┴────────────────┬────────┴──────┬───────┘
       │             │                        │               │
       └─────────────┴────────────────────────┴───────────────┘
                     │ via fetch() to
                     │ VITE_API_URL (default http://localhost:3000)
                     ▼
       ┌──────────────────────────────────────────────────────────────┐
       │          Backend (Express 5 ESM, Port 3000)                   │
       │                 `backend/server.js`                           │
       ├───────┬─────────┬────────────┬──────────┬──────────┬──────────┤
       │Market │ Chart   │ Breadth    │  Sector  │ Theme    │ Universe │
       │Data   │ Data    │ Data       │  RS      │ Tracker  │ Service  │
       │Service│Service  │Service     │Service   │Service   │Service   │
       │       │         │            │          │          │(2 stages)│
       │       │         │            │          │          │  - List  │
       │       │         │            │          │          │  - Data  │
       └───┬───┴────┬────┴──────┬─────┴──┬───────┴──┬───────┴────┬─────┘
           │        │           │        │          │            │
           └────────┴───────────┴────────┴──────────┴────────┬───┘
                                                              │
                                    pythonRunner.js (child_process spawn)
                                                              │
                     ┌────────────────────────────────────────┘
                     ▼
       ┌──────────────────────────────────────────────────────────────┐
       │              Python Fetchers & Utilities                      │
       │               `backend/scripts/*.py`                          │
       ├───────────────────┬──────────────────┬──────────────────────┤
       │ fetch_universe    │ fetch_sector     │ fetch_breadth        │
       │ fetch_theme       │ fetch_chart      │ fetch_market_data    │
       │ holdings_sources  │ fetch_secondary  │ + 5 analysis scripts │
       │ (underscore-      │ fetch_trade      │ (_*.py)              │
       │ prefixed)         │ quotes           │                      │
       └───────────┬───────┴─────────┬────────┴──────────────┬───────┘
                   │                 │                       │
                   └─────────────────┴───────────┬───────────┘
                                                 │
                                    yfinance / requests
                                                 │
                     ┌───────────────────────────┴────────────────────┐
                     ▼                                                ▼
       ┌──────────────────────────────────┐  ┌──────────────────────┐
       │      Yahoo Finance API           │  │  NASDAQ Trader Files │
       │      (rate-limited)              │  │  (free, no yfinance) │
       │                                  │  │                      │
       │  live quotes, OHLCV, metrics     │  │  ticker universe list│
       │  screener data, sector/theme     │  │                      │
       │  holdings, breadth indicators    │  │                      │
       └──────────────────────────────────┘  └──────────────────────┘

           ▲
           │ JSON (stdout)
           │
       ┌───┴──────────────────────────────────────────────────────────┐
       │ Cache Layer (plain JSON files in `backend/cache/`)           │
       │ Loaded at boot, rewritten on refresh                         │
       │                                                              │
       │ - universe.json        (1.4MB, stocks + structure)           │
       │ - universe_list.json   (465KB, tickers only)                 │
       │ - secondary_breadth.json (64KB, NYSE counts)                 │
       │ - trade_log.json       (49KB, user trades)                   │
       │ - ma_breadth.json      (0KB, moving avg counts)              │
       │ - naaim.json           (0KB, exposure index)                 │
       └────────────────────────────────────────────────────────────┘
```

## Component Responsibilities

| Component | Responsibility | File |
|-----------|----------------|------|
| **App** | Root component; renders sticky tab bar and swaps active tab panel | `frontend/src/App.jsx` |
| **Tab Components** | Each owns its state and data fetching via a dedicated hook; renders UI for one market view | `frontend/src/components/tabs/*.jsx` (7 tabs) |
| **Hooks** | Fetch data from backend, manage loading/error/polling state, expose refresh functions | `frontend/src/hooks/use*.js` (6 hooks) |
| **Server (Express)** | HTTP API entry point; routes to services; handles CORS | `backend/server.js` |
| **Services** | Owns one domain (Universe, Sector, Theme, etc.); manages caching, Python invocation, background jobs, state | `backend/services/*.js` (13 services) |
| **pythonRunner** | Spawns Python child process, collects stdout, parses JSON, handles progress parsing | `backend/services/pythonRunner.js` |
| **Python Fetchers** | Calls yfinance/requests, prints JSON to stdout, emits progress on stderr | `backend/scripts/fetch_*.py` (8 active, 5 analysis-only) |
| **Cache** | Plain JSON files; loaded at boot; rewritten by services on refresh | `backend/cache/*.json` |

## Pattern Overview

**Overall:** Service-oriented backend with polling-based frontend. Three clean layers: React UI, Node caching/API, Python data fetching.

**Key Characteristics:**
- **No cross-tab data sharing:** Each tab's hook calls its own service. Exception: Universe Data is the single heavy pull that feeds Theme/Sector/Trade/Movers (all read from `universeService`'s cached stocks map via `getStocksMap()`).
- **Manual refresh philosophy:** All tabs render from cache; user clicks Refresh to trigger a fetch. No auto-polling except during long-running jobs (e.g., Universe Data).
- **Background jobs:** Long fetches (Universe Data, ~15–20 min) run as non-blocking jobs. Frontend polls for progress; backend spawns Python in background.
- **Rate limiting:** yfinance is sensitive; services apply per-endpoint cooldowns (e.g., Secondary Breadth: 1 refresh per 10 min).
- **JSON caching:** Plain files on disk; loaded at server boot; rewritten on refresh. No database.

## Layers

**Frontend (React 19 + Vite, Port 5173):**
- Purpose: User-facing market dashboard with 7 tabs; forms, charts, tables, real-time status.
- Location: `frontend/src/`
- Contains: React components (`App.jsx`, tabs in `components/tabs/`, shared UI in `components/`), hooks (`hooks/use*.js`), styles (Tailwind CSS via `frontend/tailwind.config.js`).
- Depends on: React, Recharts (charts), lightweight-charts (advanced charts), @tanstack/react-virtual (table virtualization), Tailwind CSS.
- Used by: User's browser.

**Backend (Express 5 ESM, Port 3000):**
- Purpose: API layer; caches data; shells out to Python; serves HTTP requests; manages background jobs.
- Location: `backend/server.js` + `backend/services/`
- Contains: Express app setup, CORS middleware, 20+ endpoints, 13 services (one per domain), pythonRunner utility, cache loading/writing.
- Depends on: Express 5, dotenv, node-cron.
- Used by: Frontend via fetch(); Python via pythonRunner.

**Python Layer (yfinance + requests, scripts):**
- Purpose: Fetch market data from Yahoo Finance and NASDAQ files; compute metrics; output JSON.
- Location: `backend/scripts/`
- Contains: 8 active fetch scripts (fetch_*.py), 1 utility (holdings_sources.py), 5 one-off analysis scripts (_*.py).
- Depends on: yfinance, requests, pandas, numpy.
- Used by: Backend services via pythonRunner.

## Data Flow

### Primary Request Path

1. **Frontend tab renders** (`frontend/src/components/tabs/*.jsx`, e.g., `Universe.jsx`)
2. **Hook fetches** — `useUniverse()` calls `fetch('/api/universe')` at mount (`frontend/src/hooks/useUniverse.js:47`)
3. **Backend routes** — `/api/universe` endpoint in `backend/server.js:200` calls `getUniverse()`
4. **Service checks cache** — `universeService.js:187` returns cached `universe.json` if present (`cache` variable is loaded at boot from disk)
5. **Frontend renders cache** — UI displays stocks from `data.stocks`
6. **User clicks Refresh** — `refreshData()` is called (`useUniverse.js:111`)
7. **Refresh POST to backend** — `POST /api/universe/data/refresh` triggers background job (`server.js:220`)
8. **Service spawns Python** — `universeService.js:107` calls `runPythonBackground()`
9. **Python fetches yfinance** — `backend/scripts/fetch_universe_data.py` calls yfinance for 5–6k symbols, emits `PROGRESS` to stderr
10. **Backend receives progress** — `pythonRunner.js:92` parses `PROGRESS <done> <total>` lines, calls `onProgress()` callback
11. **Service updates state** — progress stored in `progress` variable (`universeService.js:49`)
12. **Frontend polls** — `useUniverse.js:60` sets up a 5-second polling loop while `status === 'running'`
13. **Polling fetches again** — Each `GET /api/universe` returns updated progress (`universeService.js:176`)
14. **Python completes** — Outputs final JSON to stdout
15. **Service writes cache** — `universeService.js:114` writes `universe.json` to disk
16. **Polling stops** — Frontend sees `status === 'idle'`, stops polling, renders new data

### Secondary Flow: Cross-Tab Data Reuse

1. **Universe Data refresh completes** (as above)
2. **Theme Tracker tab opens** — `themeTrackerService.js` calls `getStocksMap()` (re-exported from `universeService.js:194`)
3. **Theme Tracker fetches theme ETFs** — Python script fetches ETF prices + holdings, but uses `universe.json`'s stocks data for pricing (no duplicate yfinance calls)
4. **Sector Strength tab** — Same pattern via `sectorRSService.js`
5. **Trade Log tab** — Reads from both `universeService` stocks and `trade_log.json`

**State Management:**
- Frontend: React hooks (useState, useCallback, useRef) per tab. No global state manager.
- Backend: Module-level variables (e.g., `cache`, `status`, `progress` in `universeService.js`). Cached to JSON files on disk.
- Cache flushing: Manual (user clicks Refresh). No TTL or auto-expiry.

## Key Abstractions

**Service Pattern:**
- Purpose: Encapsulate one domain's logic (cache, refresh cooldown, Python invocation).
- Examples: `universeService.js`, `sectorRSService.js`, `breadthDataService.js`
- Pattern: Export async `get*()` and `refresh*()` functions; store state as module-level variables.

**Hook Pattern:**
- Purpose: Encapsulate frontend data fetching and polling.
- Examples: `useUniverse.js`, `useSectorRS.js`, `useThemeTracker.js`
- Pattern: Fetch on mount, manage loading/error/polling state, expose refresh callbacks.

**pythonRunner Abstraction:**
- Purpose: Decouple child_process management from service logic.
- Variants: `runPython()` (synchronous) for fast fetches; `runPythonBackground()` (async + progress) for slow jobs.

**Cache Enrichment:**
- Purpose: Combine cached data with filtered/computed views without re-fetching.
- Example: `universeService.js:147` merges ticker list metadata onto stock prices; memoizes result.

## Entry Points

**Backend Server:**
- Location: `backend/server.js`
- Triggers: `npm run dev` in root or `backend/`
- Responsibilities: Listen on PORT 3000, set up CORS, route all 20+ endpoints, load cache files from disk on startup.

**Frontend App:**
- Location: `frontend/src/main.jsx` → `frontend/src/App.jsx`
- Triggers: `npm run dev` in root or `frontend/` (Vite dev server)
- Responsibilities: Render React tree, manage active tab state, dispatch to tab components.

**Individual Fetch Scripts:**
- Location: `backend/scripts/fetch_*.py`
- Triggers: Called by backend via pythonRunner (when user clicks Refresh)
- Responsibilities: Fetch data from yfinance or file sources, emit progress, output JSON to stdout.

## Architectural Constraints

- **Threading:** Node event loop (single-threaded). Python child processes are spawned for I/O-bound work (network, file I/O). Background jobs run in separate processes so they don't block the event loop.
- **Global state:** Backend services use module-level variables (`cache`, `status`, `progress`) shared across requests. No synchronization primitives; Node's event loop guarantees single-threaded safety.
- **Circular imports:** None detected. Frontend hooks do not import tabs; tabs do not import hooks directly (hooks are used inside components). Services are layered: higher services can import `pythonRunner`, but not vice versa.
- **Cache persistence:** JSON files on disk. No automatic invalidation; manual refresh only. Cache files are read at server startup and rewritten on refresh.
- **Single-flight guards:** Universe Data refresh uses `status === 'running'` flag to prevent concurrent jobs. Secondary Breadth uses a 10-min cooldown.
- **Error handling:** Python errors are captured in `stderr` and re-thrown as Error objects with the stderr message. Failed Python runs are logged but do not crash the server.
- **Rate limiting:** yfinance rate-limit sensitivity is managed by (a) limiting concurrency in batch fetches (e.g., 100-symbol chunks in `fetch_universe_data.py`), (b) per-endpoint cooldown timers (e.g., 10 min for Secondary Breadth), (c) not auto-polling the heavy endpoints.

## Anti-Patterns

### Over-fetching (avoided)

**What happens:** Early design might have had each tab fetch its own holdings independently via yfinance.

**Why it's wrong:** yfinance rate limits hard. Fetching 5-6k Universe stocks + Sector + Theme holdings independently in separate tabs would trigger rate limits, cause timeouts, and make the app unusable.

**Do this instead:** Run one heavy Universe Data fetch that pulls UNION of all symbols (stocks + ETF holdings). All other tabs (Theme Tracker, Sector Strength, Trade Log, Movers) read from this cached store via `getStocksMap()` / `getStructure()` with no additional yfinance calls. See `universeService.js:194` and `themeTrackerService.js`'s use of that export.

### Sync-on-fetch (avoided)

**What happens:** Fetching theme data on every `GET /api/theme-tracker` instead of caching.

**Why it's wrong:** yfinance calls take seconds to minutes. Users expect quick responses; blocking every GET would make the UI unresponsive.

**Do this instead:** Cache in memory and on disk. User clicks Refresh to trigger a background job (or awaited job for fast endpoints). GET returns cached data immediately + job status. See `universeService.js` (long jobs) vs. `sectorRSService.js` (short jobs).

## Error Handling

**Strategy:** Errors in Python fetches are captured in `stderr` by `pythonRunner.js`, logged to console, and returned to frontend in the `error` field.

**Patterns:**
- Python script fails (non-zero exit): `pythonRunner.js:102` rejects with `stderr` message.
- JSON parse fails: `pythonRunner.js:105` rejects with "JSON parse failed" and first 300 chars of stdout.
- yfinance rate limit: Python script catches and retries with backoff (see `fetch_universe_data.py`).
- Missing Python interpreter: `pythonRunner.js:112` suggests installing Python.
- Service error: Caught in route handler (`server.js:50`), logged, returned as 500 JSON error.
- Frontend error: Caught in hook, stored in `error` state, displayed in UI (e.g., as error banner).

## Cross-Cutting Concerns

**Logging:** Console-based (`console.log`, `console.error`). All major steps are logged with a domain prefix (e.g., `[universe]`, `[theme-tracker]`). Production deployment would integrate external logging.

**Validation:** Input validation at trust boundaries:
- Backend routes validate query params (e.g., `server.js:60` validates symbol regex, interval set).
- Python scripts validate CLI args (e.g., `fetch_universe_data.py` checks `--list` path).
- Frontend hooks validate response shape (e.g., `useUniverse.js:35` unpacks `body.data`, `body.status`).

**Authentication:** None. Dashboard assumes local network access only (Workspace machine). No auth tokens, no session management.

---

*Architecture analysis: 2026-07-07*
