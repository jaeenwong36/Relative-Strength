# Testing Patterns

**Analysis Date:** 2026-07-07

## Current State

**No formal test suite exists.** No test runner, no test files, no fixtures, no test config.

- Frontend `package.json`: No test dependencies (no Jest, Vitest, React Testing Library)
- Backend `package.json`: No test dependencies
- Python scripts: No test framework installed

The project operates with **manual testing and linting only**.

## Test Framework

**Runner:** Not installed.

Available linting only:
- `npm run lint` in `frontend/` runs ESLint (frontend/eslint.config.js)
- `npm run build` in `frontend/` catches type and import errors
- No linter for backend or Python

**Assertion Library:** Not applicable (no test runner).

**Manual Test Commands:**
```bash
npm run dev              # Start backend + frontend; manually test in browser
npm run build            # Verify frontend builds (catches some errors)
npm run lint             # Check frontend ESLint violations
npm run dev:backend      # Start backend only
npm run dev:frontend     # Start frontend only
```

## Test Coverage

**Status:** Not tracked. No coverage tool installed.

## Integration Testing

**Manual workflow:**
1. Run `npm run dev` to start both backend (port 3000) and frontend (port 5173)
2. Open browser to `http://localhost:5173`
3. Click tabs, test Refresh buttons, verify data loads
4. Check browser console for errors
5. Check terminal for backend logs and Python subprocess output

**Key workflows to verify manually:**
- Tab switching and data fetching (each tab calls its own hook → backend API)
- Universe screener: search, filter, sort, virtualized scroll
- Chart modal: click ticker card, verify lightweight-charts loads
- Refresh buttons: verify cache invalidation, progress polling
- Background jobs: Universe Data refresh (watch progress updates)
- Error recovery: disconnect backend, verify stale data returns with error banner

## Python Script Testing

**Manual approach:**
1. Call script directly from bash:
   ```bash
   cd backend/scripts
   python fetch_market_data.py
   # Expect JSON output to stdout
   ```
2. Check stdout for valid JSON structure
3. Verify stderr is empty (or contains only progress lines like `PROGRESS 123 456`)
4. Check exit code (0 = success, non-zero = error)

**pythonRunner.js error handling:** Tests by trying to parse stdout as JSON; if parse fails or exit code ≠ 0, error is thrown and caught by service.

## Browser/E2E Verification

**Current status:** Not automated. No Playwright suite in the project.

**Manual verification for critical flows:**
- Market tape updates on page load
- Tab switching preserves scroll position
- Chart loads when ticker is clicked (lightweight-charts renders)
- Universe table filters and sorts correctly
- Refresh buttons update cache and show new timestamps

**If formal E2E testing is needed later:**
- Playwright is available in session scratchpad: `npx playwright install --with-deps chromium`
- Target: `http://localhost:5173` (frontend dev server)
- Use `channel: 'msedge'` for Windows (Edge is available)

## Testing Anti-Patterns

**What NOT to do:**
- Do not add unit tests for formatters or small utility functions; manual spot-checks during browser testing are sufficient for this dashboard use case
- Do not test third-party libraries (React, lightweight-charts, Recharts) or yfinance
- Do not mock fetch in frontend tests; verify real API calls work end-to-end

## Debugging Tips

**Frontend:**
- Browser DevTools → Console for JS errors and logging
- React DevTools browser extension for component state inspection
- Network tab to watch API calls and responses
- `?` key in Universe tab opens the help text explaining the RS metrics

**Backend:**
- Terminal logs show `[service-name]` tagged console output
- Check `backend/cache/` for stale JSON files (universe.json, etc.)
- Python subprocess errors appear in backend terminal
- DELETE cache files to force fresh fetch on next Refresh

**Python scripts:**
- Run directly from `backend/scripts/` to debug yfinance calls
- Add `print(json.dumps(debug_value))` to stderr before final stdout JSON output
- Note: pythonRunner.js captures stderr for progress parsing; don't pollute it

## Known Gaps

**No automated tests for:**
- Frontend component rendering (could use React Testing Library)
- Backend route handlers (could use supertest + Jest)
- Python script JSON output format (could use pytest)
- Cache invalidation and TTL logic
- Progress polling and background job state machines
- API contract compliance (shape of responses)

**Why:** This is a personal trading dashboard for one user. Manual testing cycle is faster than maintaining a test suite for features that rarely change. If the codebase becomes collaborative or used by others, add Vitest for frontend and Jest for backend.

## Suggested Future Testing Setup

**If formal testing becomes needed:**

**Frontend (Vitest + React Testing Library):**
```bash
npm install -D vitest @testing-library/react @testing-library/jest-dom jsdom
```

**Backend (Jest + Supertest):**
```bash
npm install -D jest supertest --prefix backend
```

**Python (pytest):**
```bash
pip install pytest
```

---

*Testing analysis: 2026-07-07*
