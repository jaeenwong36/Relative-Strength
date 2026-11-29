# Codebase Concerns

**Analysis Date:** 2026-07-07

## Data Persistence & Atomicity

### Race condition in trade log writes

**Issue:** `backend/services/tradeLogService.js` modifies the in-memory `trades` array before the file write completes. If the async write fails or is interrupted, the client sees success but the data isn't persisted to disk.

**Files:** `backend/services/tradeLogService.js` (lines 44-49)

**Impact:** Trade log data loss — user adds a trade, frontend confirms it, but backend crash before fsync means the trade is gone.

**Fix approach:** Wrap the persist operation in a try/catch that throws before modifying in-memory state, or use atomic writes (write to temp file first, then rename).

---

### Silent cache loading failures

**Issue:** Universe data and trade log caches load with try/catch blocks that only log to console (lines 55-71 in `universeService.js`, lines 21-30 in `tradeLogService.js`). If a cache file is corrupted or unreadable, the service starts with null/empty state and doesn't signal this to the API caller. The frontend doesn't know the app started degraded.

**Files:** 
- `backend/services/universeService.js` (lines 55-71)
- `backend/services/tradeLogService.js` (lines 21-30)
- `backend/services/secondaryBreadthService.js` (lines 47-59)

**Impact:** App appears to work but shows no data until a manual refresh succeeds. User doesn't know data is missing because cache loading silently failed.

**Fix approach:** Add a startup health check endpoint or return a `cacheLoadError` flag in the GET responses so the frontend can warn the user.

---

### No atomic file writes

**Issue:** All cache writes use `writeFileSync()` without atomicity. If the process crashes or is killed mid-write, the JSON file is left in a partially-written state (truncated or corrupted).

**Files:**
- `backend/services/universeService.js` (line 114)
- `backend/services/tradeLogService.js` (line 34)
- `backend/services/secondaryBreadthService.js` (line 65)

**Impact:** A corrupted cache file will fail to parse on next startup, causing data loss.

**Fix approach:** Write to a temp file, then atomically rename: `fs.renameSync(tmpPath, targetPath)`.

---

### No schema validation on cache load

**Issue:** Cache JSON files are loaded and immediately used without validating the schema. If an old-version cache file or corrupted file is present, the app may behave unexpectedly.

**Files:**
- `backend/services/universeService.js` (lines 55-71)
- `backend/services/secondaryBreadthService.js` (lines 47-59)

**Impact:** Silent data corruption if cache format changes or file is hand-edited.

**Fix approach:** Add version/schema checks before accepting cache files (e.g., `secondaryBreadthService.js` already does this at line 49; apply the same pattern elsewhere).

---

## Concurrency & Race Conditions

### universeService data refresh single-flight guard is racy

**Issue:** `_startDataFetch()` in `backend/services/universeService.js` (lines 101-123) sets `status = 'running'` before awaiting the background job. Two concurrent POST requests to `/api/universe/data/refresh` could both pass the `if (status === 'running')` check (line 126) before either one sets `status`, causing multiple concurrent fetches.

**Files:** `backend/services/universeService.js` (lines 125-131)

**Impact:** Two simultaneous universe refreshes consume 2x resources and write cache files concurrently, potentially corrupting each other's output.

**Fix approach:** Set status synchronously inside `refreshUniverseData()` before calling `_startDataFetch()`, or wrap both in a critical section.

---

### Module-level state mutations without synchronization

**Issue:** All services use module-level `let` bindings (`cache`, `status`, `progress`, etc.) that are mutated by different request handlers without any locking. Under load, multiple requests can interleave reads/writes.

**Files:**
- `backend/services/universeService.js` (lines 39-50)
- `backend/services/marketDataService.js` (lines 20-22)
- `backend/services/chartDataService.js` (lines 33-34)
- `backend/services/breadthDataService.js` (lines 19-21)

**Impact:** On high concurrency, race conditions could produce inconsistent state (e.g., progress leaps backward, error flags overwrite success flags).

**Fix approach:** Node.js is single-threaded, so this is low-risk in practice. But if you add worker threads or cluster mode later, this will break. Consider wrapping critical operations in explicit async locks if concurrency becomes an issue.

---

## Frontend Data Fetching

### Silent error swallowing in polling loop

**Issue:** In `frontend/src/hooks/useUniverse.js` (lines 62-69), the polling loop catches all errors and continues silently. If the backend is down or consistently erroring, the user sees stale data without any indication that it's stale.

**Files:** `frontend/src/hooks/useUniverse.js` (lines 62-69)

**Impact:** User makes trading decisions based on data they don't know is stale/unreliable.

**Fix approach:** Count consecutive poll failures and set an error flag in state after N failures (e.g., 3 in a row), so the UI can display a warning.

---

### Polling interval continues after component unmount

**Issue:** `useUniverse.js` cleanup function (line 90) stops polling via `stopPolling()`, but if the component remounts (e.g., tab switch), a new polling loop starts. Under some conditions (rapid tab switching, memory pressure), old intervals might not be garbage collected.

**Files:** `frontend/src/hooks/useUniverse.js` (lines 33, 56-58, 87-91)

**Impact:** Memory leak; multiple stale polling intervals consume CPU and network.

**Fix approach:** Ensure `pollRef.current` is cleared in both `stopPolling()` (already done) and consider using `useEffect` cleanup with explicit ref reset.

---

### Missing error UI for stale cache

**Issue:** Services like `marketDataService.js` and `chartDataService.js` return `{ stale: true, error: '...' }` when falling back to cache after an error. The frontend receives this but doesn't always display it to the user.

**Files:**
- `backend/services/marketDataService.js` (line 50)
- `backend/services/chartDataService.js` (line 74)

**Impact:** User sees old data without warning that it's from a failed refresh.

**Fix approach:** Audit all fetch-error paths in frontend hooks to ensure `stale` and `error` flags are displayed prominently in the UI.

---

## External Data Sources & Limitations

### iShares holdings not fetched (Akamai bot-gate)

**Issue:** `backend/scripts/holdings_sources.py` (lines 16-20) intentionally skips iShares ETF holdings because the historical `.ajax?fileType=csv` endpoint is now bot-gated by Akamai. Plain HTTP requests get the login page shell instead of data.

**Files:** `backend/scripts/holdings_sources.py` (lines 9-20)

**Impact:** Major iShares ETFs (IVV, IJH, IJR, IXUS, IEMG, etc.) don't have full holdings in the universe structure. Theme Tracker and Sector Strength show incomplete data for these.

**Fix approach:** No easy fix without a paid iShares API or Selenium/Playwright automation. Documented as a known limitation. If critical, consider adding a fallback that warns the user about incomplete holdings.

---

### yfinance rate limiting not gracefully handled

**Issue:** `backend/scripts/fetch_universe_data.py` (lines 204-217) has per-chunk retry/backoff, but if yfinance globally rate-limits (HTTP 429), the entire script's 45-minute timeout could expire while retrying. The frontend shows an error after 45 minutes instead of failing fast.

**Files:** `backend/scripts/fetch_universe_data.py` (lines 204-217, 235-253)

**Impact:** User triggers a 5-minute universe refresh, it hits yfinance rate-limit, takes 45 minutes to timeout and fail. User has to wait nearly an hour for an error.

**Fix approach:** Add a per-script rate-limit detector that returns early with a clear error message rather than retrying for 45 minutes. Detect HTTP 429 and backoff longer or fail immediately.

---

### Live quote overlay is best-effort, can be stale

**Issue:** `fetch_universe_data.py` (lines 260-301) overlays live v7 quotes to update price and perf1d, but if the endpoint fails for a chunk, prices fall back to EOD closes. No indication to the user that prices are EOD, not live.

**Files:** `backend/scripts/fetch_universe_data.py` (lines 266-301)

**Impact:** User sees what they think is live data (from the daily OHLCV fetch), but it's actually from yesterday's close.

**Fix approach:** Add a `quotesStale: true` flag to the response if live-quote overlay fails for >10% of symbols, so the frontend can warn.

---

## Cache Management

### Large cache files (1.4MB universe.json)

**Issue:** `backend/cache/universe.json` is 1.4MB. Loading/parsing this on every server startup and every GET request adds latency. No pagination or partial-load strategy.

**Files:** `backend/cache/universe.json` (1.4MB)

**Impact:** Slow startup, slower API responses when cache is loaded from disk.

**Fix approach:** Consider lazy-loading only the top-level structure on boot, or splitting universe data into smaller shards (e.g., by sector). Low priority since requests are infrequent.

---

### No cache expiry strategy

**Issue:** Cache files are kept indefinitely. The last modified time reflects when the file was written, but there's no automatic invalidation for stale data.

**Files:** All cache files in `backend/cache/`

**Impact:** If universe data is stale (e.g., 2 weeks old), the user doesn't know unless they manually click "Refresh".

**Fix approach:** Add an optional `maxAgeMs` check when loading cache. If cache is older than (e.g.) 7 days, log a warning or return it with a `tooOld: true` flag.

---

## Security & Configuration

### CORS allows all origins

**Issue:** `backend/server.js` (line 35) sets `Access-Control-Allow-Origin: '*'`. Any website can make requests to this API.

**Files:** `backend/server.js` (lines 34-40)

**Impact:** Low risk for this personal dashboard, but if secrets or sensitive data end up in responses, they'd be exposed to any website.

**Fix approach:** Restrict to `localhost` or a specific frontend origin in production. For a local dev server, this is acceptable.

---

### No request/response size limits

**Issue:** Express doesn't have body-size or response-size limits configured.

**Files:** `backend/server.js` (lines 30-42)

**Impact:** A malicious request could send a huge payload, or a bug could cause the API to return massive responses, consuming memory.

**Fix approach:** Add `express.json({ limit: '50mb' })` and response-size middleware. Probably overkill for a personal tool, but good practice.

---

## Python Subprocess Error Handling

### Limited error context from Python failures

**Issue:** `backend/services/pythonRunner.js` (line 103) truncates stderr to the last 500 characters when a Python script fails. If stderr is long, the full error context is lost.

**Files:** `backend/services/pythonRunner.js` (lines 99-109)

**Impact:** Debugging Python script failures is harder because error messages are truncated.

**Fix approach:** Log full stderr to a file instead of truncating, or stream it to the frontend for inspection. Low priority.

---

### Python process timeouts don't distinguish between actual hangs and rate-limits

**Issue:** `pythonRunner.js` treats a timeout (code === null) the same as a non-zero exit. If yfinance rate-limits and loops forever, the script will timeout, and the error message is generic.

**Files:** `backend/services/pythonRunner.js` (lines 41-43, 100-101)

**Impact:** User sees "Python script timed out after 45s/2700s" but doesn't know why (rate-limit, network issue, or actual bug).

**Fix approach:** Have Python scripts emit a specific stderr line (e.g., `RATE_LIMITED`) that the runner can detect and convert to a more actionable error.

---

## Data Consistency

### Frontend doesn't refresh trade log on every visit

**Issue:** `frontend/src/tabs/MySetups.jsx` (trade log tab) loads trades once on mount and doesn't re-fetch when the tab is revisited. If another process or manual cache edit added a trade, the frontend won't see it.

**Files:** Likely in `frontend/src/tabs/MySetups.jsx` (not fully inspected)

**Impact:** Out-of-sync trade log if the user manually edits `backend/cache/trade_log.json` or uses another process to add trades.

**Fix approach:** Re-fetch trades on tab focus or add a "Refresh" button in the Trade Log UI.

---

## Fragile Areas

### Universe structure depends on everything working

**Issue:** The entire app (Theme Tracker, Sector Strength, Movers, Breadth) depends on the Universe Data refresh succeeding at least once. If it fails or hasn't run yet, these tabs show null/empty state.

**Files:** 
- `backend/services/universeService.js` (structure dependency)
- `backend/services/themeTrackerService.js` (line 31)
- `backend/services/sectorRSService.js` (line 29)
- `backend/services/advDecService.js` (line 25)

**Impact:** High fragility. If the first universe refresh fails, multiple tabs are broken until a successful refresh completes.

**Fix approach:** Each tab should show a helpful "Run Universe > Data Refresh first" message when structure is null. Already documented in comments but not in UI.

---

### No validation of required env vars at startup

**Issue:** `backend/server.js` doesn't check that required env vars (PYTHON_CMD if needed, API_URL) are present. Server starts even if configuration is incomplete.

**Files:** `backend/server.js` (lines 12-13, 31)

**Impact:** Server appears to start fine but crashes on first data fetch due to missing config.

**Fix approach:** Add a startup health check that validates the Python interpreter exists and is callable. Log a clear error if not.

---

## Potential Improvements (Lower Priority)

### Trade log doesn't support soft deletes or audit trail

**Issue:** `tradeLogService.js` doesn't support undoing deletes or viewing history. If a user accidentally clears the trade log, it's gone.

**Files:** `backend/services/tradeLogService.js`

**Impact:** Data recovery requires restoring from backup.

**Fix approach:** Add a `deletedAt` soft-delete flag instead of hard deletes, or keep a `.backup` copy of the last write.

---

### No endpoint for cache statistics or debugging

**Issue:** There's no way to inspect cache state, sizes, or refresh history from the API without directly reading files.

**Files:** All services

**Impact:** Debugging cache issues requires SSH access to the server.

**Fix approach:** Add a `GET /api/debug/cache-stats` endpoint (gated behind a simple auth check if exposed externally).

---

### Universe list refresh doesn't validate output

**Issue:** `fetch_universe_list.py` doesn't validate that the output has >0 symbols or required fields. A corrupted fetch could write an empty list.

**Files:** `backend/scripts/fetch_universe_list.py`

**Impact:** User runs "Refresh List" and gets an empty universe, breaking downstream refreshes silently.

**Fix approach:** Validate `count > 0` and required fields before returning success.

---

## Test Coverage Gaps

**Area:** No automated tests for cache loading/writing scenarios.

**Risk:** Race conditions and atomicity bugs in cache operations are not caught.

**Fix approach:** Add unit tests for `tradeLogService.js` and `universeService.js` that simulate cache corruption, concurrent writes, and startup scenarios.

---

*Concerns audit: 2026-07-07*
