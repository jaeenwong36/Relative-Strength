# Coding Conventions

**Analysis Date:** 2026-07-07

## Naming Patterns

**Files:**
- React components: PascalCase (`App.jsx`, `Universe.jsx`, `ThemeTracker.jsx`)
- Hooks: PascalCase with `use` prefix (`useMarketData.js`, `useUniverse.js`)
- Backend services: camelCase with `Service` suffix (`marketDataService.js`, `universeService.js`)
- Python scripts: snake_case with underscore prefix for internal/analysis scripts (`fetch_market_data.py`, `_trade_audit.py`)

**Functions:**
- JavaScript/React: camelCase (`getMarketData()`, `fetchOne()`, `toggleSort()`)
- Python: snake_case (`safe_float()`, `_fetch_ticker_data()`, `fetch_one()`)
- Private/internal: Underscore prefix (`_doListFetch()`, `_fetch_ticker_data()`)

**Variables:**
- JavaScript: camelCase (`allRows`, `minPrice`, `changePercent`, `sparklines`)
- Python: snake_case (`market_cap`, `prev_close`, `hist_daily`)
- React state: Paired state hooks with descriptive names (`[activeTab, setActiveTab]`, `[chartState, setChartState]`)

**Constants:**
- ALL_CAPS (`API_BASE`, `TTL`, `SYMBOLS`, `COLUMNS`, `ROW_H`)
- Module-level configuration objects: ALL_CAPS (`SESSION_DOT`, `TABS`, `GRID`)
- Regex patterns: ALL_CAPS with `_RE` suffix (`PLAIN_SYM_RE`, `EXCLUDE_NAME_RE`, `CLASS_SYM_RE`)
- Sets for lookups: ALL_CAPS (`VALID_INTERVALS`, `VALID_PERIODS`, `YIELD_SYMBOLS`)

## Code Style

**Formatting:**
- No Prettier configured; files use manual formatting
- Indentation: 2 spaces (consistent across all files)
- Line length: Generally kept under 100–120 characters
- Semicolons: Present at statement ends (JavaScript)

**Linting:**
- Frontend: ESLint with `eslint.config.js` at `frontend/`
- Configuration includes:
  - `@eslint/js` recommended rules
  - `eslint-plugin-react-hooks` for Hook exhaustiveness
  - `eslint-plugin-react-refresh` for Fast Refresh
  - Global browser APIs enabled
  - JSX parsing enabled
- Backend: No formal linting (ESLint not installed)
- Python: No linter configured

## Import Organization

**Order (JavaScript):**
1. React/framework imports (`import { useState } from 'react'`)
2. Third-party libraries (`import express from 'express'`, `import { useVirtualizer } from '@tanstack/react-virtual'`)
3. Local utilities and services (`import { getMarketData } from './services/marketDataService.js'`)
4. Components (`import { ChartModal } from '../ChartModal'`)
5. Hooks (`import { useMarketData } from '../../hooks/useMarketData.js'`)

**Pattern:** Named imports grouped by source; organized by dependency depth (external → local).

**Path Aliases:** None configured; relative paths used throughout (`./`, `../`).

**Python:**
- Standard library first (`import json`, `import sys`)
- Third-party libraries (`import yfinance as yf`, `from concurrent.futures import ThreadPoolExecutor`)
- Local imports (rare; scripts are standalone)

## Error Handling

**Frontend patterns:**
- Try/catch blocks in async functions
- Set error state before throwing: `setError(null)` on retry
- Catch blocks transform errors to user-readable messages: `throw new Error(body.error ?? 'Server error ${res.status}')`
- Non-critical fetches silently fail: `.catch(() => {})`
- Fallback values provided: `quote?.changePercent ?? 0`

Example (`frontend/src/hooks/useMarketData.js`):
```javascript
try {
  setError(null)
  const res = await fetch(`${API_BASE}/api/market-data`)
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.error ?? `Server error ${res.status}`)
  }
  // ... process response
} catch (err) {
  setError(err.message)
} finally {
  setLoading(false)
}
```

**Backend patterns:**
- Route handlers wrap service calls in try/catch
- Errors logged with bracketed context tags: `console.error('[market-data]', err.message)`
- HTTP status codes chosen appropriately (400 for validation, 429 for rate limit, 500 for server errors)
- Services return stale cache on error rather than propagating: "serve degraded response" pattern
- Input validation before processing: Check `!VALID_SYMBOL.test(symbol)` before service call

Example (`backend/server.js`):
```javascript
app.get('/api/market-data', async (req, res) => {
  try {
    res.json(await getMarketData())
  } catch (err) {
    console.error('[market-data]', err.message)
    res.status(500).json({ error: err.message })
  }
})
```

**Python patterns:**
- Graceful fallback: Try primary symbol, then fallbacks, then return error object with the message
- Safe float conversion: `safe_float()` wrapper handles NaN/Inf/None
- Exception message capture: `last_exc` tracks the last exception to report

Example (`backend/scripts/fetch_market_data.py`):
```python
for candidate in [yf_sym] + fallbacks:
    try:
        fi, hist_1h, hist_daily = _fetch_ticker_data(candidate)
        if hist_1h is not None and len(hist_1h) > 0:
            break
    except Exception as exc:
        last_exc = exc
        fi = hist_1h = hist_daily = None

if fi is None:
    exc_msg = str(last_exc) if last_exc else "no data returned"
    return symbol, { "error": exc_msg, ... }
```

## Logging

**Framework:** `console.error()`, `console.log()` (plain Node.js stdout).

**Patterns:**
- Log level prefixes: `[service-name]` in brackets for context
- Startup: `console.log('[universe] Loaded ticker list from disk (${list?.count ?? 0} tickers)')`
- Errors: `console.error('[universe] List refresh failed:', err.message)`
- Progress: Logged by Python scripts with `PROGRESS <done> <total>` on stderr

**When to log:**
- Service initialization and cache loads (info level)
- Errors and retries (error level)
- Background job start/completion (info level)
- Python subprocess output capture via `runPythonBackground()`

**When NOT to log:**
- Individual data point transforms (too verbose)
- UI component renders (React already warns about issues)

## Comments

**When to Comment:**
- Complex business logic that doesn't fit the code alone (e.g., "Universe refresh philosophy is MANUAL")
- Workarounds and justifications (e.g., why a specific ticker symbol maps to a different yfinance symbol)
- State machine transitions (idle → running → idle/error)
- Performance optimizations (e.g., memoization keys, why a `useRef` is needed)

**JSDoc/TSDoc:**
- Used liberally in services and utilities to document function signatures and return types
- Format: `@param {type} name Description`, `@returns {type} Description`

Example (`backend/services/pythonRunner.js`):
```javascript
/**
 * @param {string}   scriptPath  Absolute path to the .py file
 * @param {string[]} args        Command-line arguments passed to the script
 * @param {number}   timeout     Process timeout in ms (default 60 s)
 * @returns {Promise<any>}       Parsed JSON from the script's stdout
 */
export function runPython(scriptPath, args = [], timeout = 60_000) { ... }
```

**File-level comments:**
- Top-of-file block comment explaining the module's purpose, inputs, and outputs
- Example (`backend/services/marketDataService.js`):
  ```javascript
  /**
   * marketDataService.js
   * --------------------
   * Fetches live quotes and 5-day sparkline data...
   * Results are cached for 55 seconds...
   * If Python fails, the last good cache is returned...
   */
  ```

**Inline step numbering:**
- Numbered comments (①, ②, ③) used to mark logical flow steps in complex functions
- Example (`backend/services/marketDataService.js`):
  ```javascript
  // ① Fresh cache → return immediately
  if (cache && now - cacheAt < TTL) return ...
  
  // ② No in-flight fetch → start one
  if (!inflight) { inflight = runPython(SCRIPT) ... }
  ```

## Function Design

**Size:** Generally 20–50 lines; larger functions broken into descriptive helper functions.

**Parameters:**
- Positional arguments for essentials (`symbol`, `interval`)
- Options objects for optional/configuration params (`{ timeout, onProgress }`)
- Default values with `??` for nullish coalescing

**Return Values:**
- Objects over tuples (e.g., `{ data, fetchedAt, cached }` not `[data, fetchedAt]`)
- Consistent shape across success/error paths (e.g., all returns from a service have `{ data?, error?, status }`)
- Python: Tuples used for paired returns (e.g., `(symbol, result_object)`)

## Module Design

**Exports:**
- Named exports preferred: `export function getMarketData() { ... }`
- Each service exports 1–3 main functions that represent its public API
- Internal functions prefixed with `_` and not exported

**Barrel Files:** None used; imports always specify exact module.

**Module State:**
- Module-level `let` for caching and in-flight tracking
  - Example (`backend/services/marketDataService.js`):
    ```javascript
    let cache    = null      // last successful fetch result
    let cacheAt  = 0        // epoch ms of last successful fetch
    let inflight = null     // in-flight Promise
    ```
- State encapsulated within the service; not exported
- Initialization code runs at module load time (e.g., `mkdirSync(CACHE_DIR, { recursive: true })`)

## React Patterns

**Component structure:**
- Comments at top explain tab/component purpose
- Constants (COLUMNS, TABS, formatters) defined above component function
- State hooks listed first, then side effects, then render
- Nested functions for inline helpers (formatters, icons, sub-renders)
- Return JSX at end

**Hooks:**
- `useState` for local UI state (filters, sort, modals)
- `useCallback` for stable function refs (event handlers, fetch callbacks)
- `useMemo` for expensive derived state (filtered/sorted rows, unique values)
- `useRef` for DOM references and non-render state (chart instances, loaded flags)
- `useEffect` for side effects, with explicit dependency arrays

**Data flow:**
- Each tab owns its data hook (e.g., `useUniverse()` pulls from `universeService`)
- Hooks call backend endpoints directly (no Redux/Context)
- Loading/error state managed in hooks, passed down to components
- Refresh button calls hook-exposed `refresh()` function

## Platform-Specific Notes

**Windows:**
- Files are LF; git may print CRLF warnings on `git add` — these are harmless
- Python path resolution: Checks `.venv/Scripts/python.exe` first, then falls back to system Python

**Font stack:**
- UI text: Inter Variable (from `@fontsource-variable/inter`)
- Numbers/tickers: JetBrains Mono Variable (from `@fontsource-variable/jetbrains-mono`)

**Color conventions:**
- Up/positive: Emerald (`#10b981`, `bg-emerald-500`)
- Down/negative: Red (`#ef4444`)
- UI accent: Blue (`blue-500`, `blue-400`)
- Background: Dark gray (`gray-900`, `gray-800`)
- These colors are intentional and should be preserved

---

*Convention analysis: 2026-07-07*
