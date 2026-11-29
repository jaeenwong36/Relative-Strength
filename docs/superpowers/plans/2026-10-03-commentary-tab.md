# Commentary Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new **Commentary** tab that, on a Generate click, sends a compact digest of the dashboard's cached data to OpenAI and renders a structured, playbook-framed market read, kept in an append-only journal.

**Architecture:** Same three-layer pattern as every other tab: `Commentary.jsx` → `useCommentary` hook → `GET /api/commentary` + `POST /api/commentary/generate` → `commentaryService.js`. The service reads existing services (Universe store, MA breadth, adv/dec, Stockbee, NAAIM, sector/theme views, market tape, trade log) plus cached daily bars from `chartDataService`, computes the rule-based signals in pure helpers (`commentaryCalc.js`), calls the OpenAI Responses API with a strict JSON schema (`commentaryPrompt.js`), and appends to `backend/cache/commentary.json`. No new Python, no new npm dependencies.

**Tech Stack:** Node 24 (ESM, built-in `fetch`, `node:test`), Express 5, React 19 + Vite + Tailwind 3, OpenAI Responses API (`POST https://api.openai.com/v1/responses`, `text.format.type = "json_schema"`, `strict: true`).

**Spec:** `docs/superpowers/specs/2026-10-03-commentary-tab-design.md`

## Global Constraints

- **No git commits.** The repo rule (CLAUDE.md) forbids commits unless the user explicitly asks, and the working tree holds the user's unrelated uncommitted edits (including `server.js` and `App.jsx`). Each task ends with a **Checkpoint** instead. If the user later authorises commits, stage only the exact paths listed in that task (`git add <paths>`), never `git add -A`.
- **No new dependencies** (backend or frontend). Use Node built-in `fetch`, `crypto.randomUUID`, `node:test`.
- **Never read, print or commit `backend/.env`.** The user adds `OPENAI_API_KEY` and `OPENAI_MODEL` themselves. `backend/.env` and `backend/cache/` are already gitignored.
- **yfinance is rate-limit sensitive.** Daily bars are fetched sequentially through `getChartData()` (in-memory cache, 60-min TTL for `1d`). Never loop or retry fetches.
- **Do not call `getBreadthData()`** — it pulls an S&P sample through yfinance on a cold cache. Fear & Greed is intentionally excluded.
- **Never delete or blindly overwrite `backend/cache/*.json`.** The journal is append-only, written via temp file + rename, and generation refuses to run if an existing journal can't be parsed.
- **Design language:** gray-900 page / gray-800 cards, Inter for text, `font-mono` (JetBrains Mono) for tickers/numbers, blue is the UI accent, emerald/red only for up/down data.
- **Tunable thresholds live only in the constants block at the top of `commentaryCalc.js`.**
- Breadth for mean reversion = % of S&P 500 proxy above the **20-day and 50-day** (`getMaBreath().s5tw` / `.s5fi`), both < 30 by default. ADR floor = **ADR% ≥ 4.5**.
- The model name is never hard-coded: it comes from `OPENAI_MODEL`.

## Review Focus

1. **Unreadable existing journal** (corrupt/half-edited `commentary.json`) → generation must refuse with a clear error and leave the file byte-for-byte unchanged. Pinned in Task 4, Step 9.
2. **Open position not in the Universe store** (e.g. 2× single-stock ETFs AMDL/MUU/SNDU) → price falls back to last daily bar, then manual `currentPrice`; with no price at all it's excluded from the traction vote instead of producing `NaN`. Pinned in Task 2 tests (`traction ignores open positions without a price`) and Task 4 fallback code.
3. **Malformed Trade Log fields** (numbers stored as strings, empty `price`, empty `stopLoss`, unknown action types) → no `NaN`, bad actions skipped. Pinned in Task 2 test `summarizeTrade tolerates string numbers and blanks`.
4. **Double-click / concurrent Generate** → only one paid OpenAI call; the second request gets HTTP 409. Button is disabled while generating. Pinned in Task 4, Step 10 and Task 5, Step 6.
5. **OpenAI failure** (bad model name, invalid key, quota exhausted, timeout) → readable error surfaces in the tab and nothing is appended to the journal. Pinned in Task 4, Step 8.

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `backend/services/commentaryCalc.js` | Create | Pure rule helpers: NY session/freshness, EMA/SMA/ADR, down-on-volume streak, index snapshot, mean-reversion check, trade-log position derivation, traction vote, cushion, stop check. No I/O. |
| `backend/services/commentaryPrompt.js` | Create | Pure model-facing helpers: strict JSON schema, STRATEGY.md section extraction, message assembly, Responses-API output parsing. No I/O. |
| `backend/services/commentaryService.js` | Create | I/O orchestration: digest from existing services + cached bars, OpenAI call, journal load/append, `getCommentary()` / `generateCommentary()`. |
| `backend/prompts/commentary.md` | Create | The user's current playbook + tone/output rules (system prompt, wins over STRATEGY.md). User-owned. |
| `backend/test/commentaryCalc.test.js` | Create | `node:test` unit tests for `commentaryCalc.js`. |
| `backend/test/commentaryPrompt.test.js` | Create | `node:test` unit tests for `commentaryPrompt.js`. |
| `backend/.env.example` | Create | Documents `PORT`, `PYTHON_CMD`, `OPENAI_API_KEY`, `OPENAI_MODEL`. |
| `backend/package.json` | Modify | Add `"test": "node --test"`. |
| `backend/server.js` | Modify | Import + two routes, inserted just before `app.listen`. |
| `frontend/src/hooks/useCommentary.js` | Create | GET on mount, `generate({ staleOverride })` POST. |
| `frontend/src/components/tabs/Commentary.jsx` | Create | The tab UI. |
| `frontend/src/App.jsx` | Modify | Import + one `TABS` entry. |
| `../CLAUDE.md` (workspace root, outside the repo) | Modify | Prose: new data flow + env vars + journal file. |

---

### Task 1: Session/freshness and bar-math helpers

**Files:**
- Create: `backend/services/commentaryCalc.js`
- Create: `backend/test/commentaryCalc.test.js`
- Modify: `backend/package.json` (scripts)

**Interfaces:**
- Consumes: nothing.
- Produces (all exported from `backend/services/commentaryCalc.js`):
  - constants `NY_TZ, CLOSE_MINUTES, BREADTH_THRESHOLD, BREADTH_MODE, MIN_DOWN_STREAK, MIN_ADR_BELOW_EMA8, ADR_FLOOR_PCT, TRACTION_CLOSED_LOOKBACK, RECENT_ENTRY_DAYS, CUSHION_ADR_MULT, CUSHION_FALLBACK_PCT, NEW_POSITION_STOP_FACTOR`
  - `nyParts(instant: Date|number) → { date: 'YYYY-MM-DD', minutes: number, weekday: 0-6 }`
  - `daysBetween(a: 'YYYY-MM-DD', b: 'YYYY-MM-DD') → number`
  - `lastSession(now: Date) → 'YYYY-MM-DD'`
  - `freshness(pricesAsOfMs: number|null, now: Date) → { pricesAsOf: string|null, lastSession: string, pricesStale: boolean }`
  - `ema(values: number[], period: number) → (number|null)[]`
  - `sma(values: number[], period: number) → number|null`
  - `adrDollars(bars, period = 20) → number|null` (bars = `{ time, open, high, low, close, volume }[]` ascending)
  - `downOnVolumeStreak(bars) → number`
  - `barOnDate(bars, isoDate) → bar|null`
  - `indexSnapshot(symbol, bars) → { symbol, close, ema8, ema10, ema21, sma50, sma200, adrDollars, adrBelowEma8, downOnVolumeStreak } | { symbol, error }`
  - `meanReversionCheck(maBreath, snap) → { symbol, breadth:{met,pctAbove20d,pctAbove50d}, downDays:{met,streak}, belowEma8:{met,adrUnits}, met }`

- [ ] **Step 1: Add the test script**

In `backend/package.json`, change the `scripts` block to:

```json
  "scripts": {
    "dev": "node server.js",
    "start": "node server.js",
    "test": "node --test"
  },
```

- [ ] **Step 2: Write the failing tests**

Create `backend/test/commentaryCalc.test.js`:

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  nyParts, daysBetween, lastSession, freshness,
  ema, sma, adrDollars, downOnVolumeStreak, barOnDate,
  indexSnapshot, meanReversionCheck,
} from '../services/commentaryCalc.js'

// ── Session / freshness ──────────────────────────────────────────────────────

test('nyParts converts an instant to New York wall-clock parts', () => {
  const p = nyParts(new Date('2026-10-02T20:30:00Z'))   // Fri 16:30 EDT
  assert.deepEqual(p, { date: '2026-10-02', minutes: 16 * 60 + 30, weekday: 5 })
})

test('daysBetween counts calendar days', () => {
  assert.equal(daysBetween('2026-10-01', '2026-10-03'), 2)
})

test('lastSession: Saturday → Friday', () => {
  assert.equal(lastSession(new Date('2026-10-03T15:00:00Z')), '2026-10-02')
})

test('lastSession: Monday before the close → previous Friday', () => {
  assert.equal(lastSession(new Date('2026-10-05T14:00:00Z')), '2026-10-02')   // 10:00 EDT
})

test('lastSession: Monday after the close → Monday', () => {
  assert.equal(lastSession(new Date('2026-10-05T20:30:00Z')), '2026-10-05')   // 16:30 EDT
})

test('lastSession: winter time (EST) handled', () => {
  assert.equal(lastSession(new Date('2026-12-07T20:30:00Z')), '2026-12-04')   // Mon 15:30 EST → Fri
})

test('freshness: pulled after Friday close is fresh on Saturday', () => {
  const f = freshness(Date.parse('2026-10-02T20:30:00Z'), new Date('2026-10-03T15:00:00Z'))
  assert.equal(f.pricesStale, false)
  assert.equal(f.lastSession, '2026-10-02')
})

test('freshness: a Sep 28 pull is stale on Oct 3', () => {
  assert.equal(freshness(Date.parse('2026-09-28T16:57:42Z'), new Date('2026-10-03T15:00:00Z')).pricesStale, true)
})

test('freshness: pull before the last session close is stale', () => {
  // Fri 15:00 EDT pull, checked Saturday → missed Friday's close
  assert.equal(freshness(Date.parse('2026-10-02T19:00:00Z'), new Date('2026-10-03T15:00:00Z')).pricesStale, true)
})

test('freshness: intraday pull today is fresh', () => {
  // Tue 10:00 EDT pull, checked Tue 11:00 EDT → last session is Monday
  assert.equal(freshness(Date.parse('2026-10-06T14:00:00Z'), new Date('2026-10-06T15:00:00Z')).pricesStale, false)
})

test('freshness: no data → stale', () => {
  const f = freshness(null, new Date('2026-10-03T15:00:00Z'))
  assert.equal(f.pricesStale, true)
  assert.equal(f.pricesAsOf, null)
})

// ── Bar math ─────────────────────────────────────────────────────────────────

test('ema seeds with the SMA and follows a linear series', () => {
  const out = ema([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3)
  assert.equal(out[1], null)
  assert.equal(out[2], 2)
  assert.equal(out[9], 9)
})

test('ema returns all nulls when there are too few values', () => {
  assert.deepEqual(ema([1, 2], 3), [null, null])
})

test('sma averages the last N values', () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5)
  assert.equal(sma([1], 2), null)
})

const bar = (close, volume, high = close + 1, low = close - 1, time = 0) =>
  ({ time, open: close, high, low, close, volume })

test('adrDollars averages high-low over the window', () => {
  assert.equal(adrDollars([bar(10, 1, 11, 9), bar(10, 1, 12, 8)]), 3)
  assert.equal(adrDollars([]), null)
})

test('downOnVolumeStreak counts consecutive down closes on rising volume', () => {
  const bars = [bar(10, 100), bar(11, 100), bar(10.5, 120), bar(10.2, 130), bar(10.0, 140)]
  assert.equal(downOnVolumeStreak(bars), 3)
})

test('downOnVolumeStreak stops at a down day on lighter volume', () => {
  const bars = [bar(11, 100), bar(10.5, 90), bar(10.2, 130)]
  assert.equal(downOnVolumeStreak(bars), 1)
})

test('barOnDate finds the bar stamped at New York midnight', () => {
  const t = Math.floor(Date.parse('2026-10-01T04:00:00Z') / 1000)   // 00:00 EDT
  const bars = [bar(10, 1, 11, 9, t - 86400), bar(12, 1, 13, 11, t)]
  assert.equal(barOnDate(bars, '2026-10-01').close, 12)
  assert.equal(barOnDate(bars, '2026-09-01'), null)
})

test('indexSnapshot measures distance below the 8 EMA in ADR units', () => {
  const bars = Array.from({ length: 25 }, () => bar(100, 1000, 101, 99))
  bars.push(bar(96, 2000, 97, 95))
  const snap = indexSnapshot('SPY', bars)
  assert.equal(snap.close, 96)
  assert.equal(snap.adrDollars, 2)
  assert.equal(snap.adrBelowEma8, 1.56)     // (99.111 − 96) / 2
  assert.equal(snap.downOnVolumeStreak, 1)
  assert.equal(snap.sma200, null)           // not enough bars
})

test('indexSnapshot reports missing bars instead of throwing', () => {
  assert.deepEqual(indexSnapshot('QQQ', []), { symbol: 'QQQ', error: 'no bars' })
})

test('meanReversionCheck: all three conditions met', () => {
  const m = meanReversionCheck({ s5tw: 25, s5fi: 28 }, { symbol: 'SPY', downOnVolumeStreak: 3, adrBelowEma8: 1.2 })
  assert.equal(m.met, true)
  assert.deepEqual(m.breadth, { met: true, pctAbove20d: 25, pctAbove50d: 28 })
})

test('meanReversionCheck: breadth needs BOTH 20d and 50d under 30', () => {
  const m = meanReversionCheck({ s5tw: 25, s5fi: 35 }, { symbol: 'SPY', downOnVolumeStreak: 4, adrBelowEma8: 1.5 })
  assert.equal(m.breadth.met, false)
  assert.equal(m.met, false)
})

test('meanReversionCheck: missing breadth and bars → not met, no throw', () => {
  const m = meanReversionCheck(null, { symbol: 'QQQ', error: 'no bars' })
  assert.equal(m.met, false)
  assert.equal(m.downDays.streak, null)
})
```

- [ ] **Step 3: Run the tests to verify they fail**

Run (in `market-dashboard/backend`): `npm test`
Expected: FAIL — `Cannot find module '.../services/commentaryCalc.js'`.

- [ ] **Step 4: Implement the helpers**

Create `backend/services/commentaryCalc.js`:

```js
/**
 * commentaryCalc.js
 * -----------------
 * Pure helpers for the Commentary tab — no I/O and no imports from other
 * services, so everything here is unit-tested (backend/test/commentaryCalc.test.js).
 *
 * These encode the user's playbook rules (see backend/prompts/commentary.md).
 * Tunable thresholds are the constants below — change them here, nowhere else.
 */

export const NY_TZ                    = 'America/New_York'
export const CLOSE_MINUTES            = 16 * 60   // 16:00 ET regular close
export const BREADTH_THRESHOLD        = 30        // % of S&P 500 proxy above MA
export const BREADTH_MODE             = 'both'    // 'both' | 'either' of 20d / 50d
export const MIN_DOWN_STREAK          = 3         // down-on-volume sessions in a row
export const MIN_ADR_BELOW_EMA8       = 1         // ADR units below the 8 EMA
export const ADR_FLOOR_PCT            = 4.5       // minimum ADR% for longs
export const TRACTION_CLOSED_LOOKBACK = 10        // last N closed positions
export const RECENT_ENTRY_DAYS        = 7         // calendar days ≈ 5 sessions
export const CUSHION_ADR_MULT          = 2         // cushioned once up ≥ 2 × ADR%
export const CUSHION_FALLBACK_PCT     = 10        // …or ≥ 10% when ADR is unknown
export const NEW_POSITION_STOP_FACTOR = 0.95      // new-position stop = LOD × 0.95

// ── New York calendar ────────────────────────────────────────────────────────

const NY_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: NY_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
})
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

/** Wall-clock parts of an instant in New York. */
export function nyParts(instant) {
  const p = Object.fromEntries(NY_FMT.formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  return {
    date:    `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    weekday: WEEKDAYS[p.weekday],
  }
}

const noonUtc = (isoDate) => new Date(`${isoDate}T12:00:00Z`)

function shiftDate(isoDate, days) {
  const d = noonUtc(isoDate)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function daysBetween(a, b) {
  return Math.round((noonUtc(b) - noonUtc(a)) / 86_400_000)
}

/**
 * Most recent weekday whose 16:00 ET close has passed, as 'YYYY-MM-DD'.
 * ponytail: US market holidays aren't encoded — a holiday shows a false stale
 * warning and the UI's "Generate anyway" covers it. Add a holiday list if it nags.
 */
export function lastSession(now) {
  const { date, minutes, weekday } = nyParts(now)
  let d = weekday >= 1 && weekday <= 5 && minutes >= CLOSE_MINUTES ? date : shiftDate(date, -1)
  while ([0, 6].includes(noonUtc(d).getUTCDay())) d = shiftDate(d, -1)
  return d
}

/** Is the Universe store's timestamp from before the last completed session close? */
export function freshness(pricesAsOfMs, now) {
  const session = lastSession(now)
  if (!pricesAsOfMs) return { pricesAsOf: null, lastSession: session, pricesStale: true }
  const p = nyParts(pricesAsOfMs)
  const stale = p.date < session || (p.date === session && p.minutes < CLOSE_MINUTES)
  return { pricesAsOf: new Date(pricesAsOfMs).toISOString(), lastSession: session, pricesStale: stale }
}

// ── Bar math (bars = { time, open, high, low, close, volume }[], ascending) ──

const round2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2))

/** EMA aligned with `values` (null until seeded); seeded with the SMA of the first `period`. */
export function ema(values, period) {
  const out = new Array(values.length).fill(null)
  if (values.length < period) return out
  let prev = values.slice(0, period).reduce((s, v) => s + v, 0) / period
  out[period - 1] = prev
  const k = 2 / (period + 1)
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

export function sma(values, period) {
  if (values.length < period) return null
  return values.slice(-period).reduce((s, v) => s + v, 0) / period
}

/** Average daily range in dollars over the last `period` bars. */
export function adrDollars(bars, period = 20) {
  const slice = bars.slice(-period)
  if (slice.length === 0) return null
  return slice.reduce((s, b) => s + (b.high - b.low), 0) / slice.length
}

/**
 * Most-recent consecutive sessions that closed down on higher volume than the
 * session before (IBD distribution-day convention). Note: the live intraday
 * candle has partial volume, so mid-session this usually reads 0.
 */
export function downOnVolumeStreak(bars) {
  let n = 0
  for (let i = bars.length - 1; i > 0; i--) {
    if (bars[i].close < bars[i - 1].close && bars[i].volume > bars[i - 1].volume) n++
    else break
  }
  return n
}

/** Daily bar for a New York calendar date (bar.time is unix seconds at NY midnight). */
export function barOnDate(bars, isoDate) {
  if (!isoDate) return null
  return bars.find((b) => nyParts(b.time * 1000).date === isoDate) ?? null
}

export function indexSnapshot(symbol, bars) {
  if (!bars?.length) return { symbol, error: 'no bars' }
  const closes = bars.map((b) => b.close)
  const close  = closes.at(-1)
  const ema8   = ema(closes, 8).at(-1)
  const adr    = adrDollars(bars)
  return {
    symbol,
    close:        round2(close),
    ema8:         round2(ema8),
    ema10:        round2(ema(closes, 10).at(-1)),
    ema21:        round2(ema(closes, 21).at(-1)),
    sma50:        round2(sma(closes, 50)),
    sma200:       round2(sma(closes, 200)),
    adrDollars:   round2(adr),
    adrBelowEma8: adr && ema8 != null ? round2((ema8 - close) / adr) : null,
    downOnVolumeStreak: downOnVolumeStreak(bars),
  }
}

/** The user's mean-reversion setup: weak breadth + down-on-volume streak + stretched below the 8 EMA. */
export function meanReversionCheck(maBreath, snap) {
  const b20 = maBreath?.s5tw ?? null
  const b50 = maBreath?.s5fi ?? null
  const under = (v) => v != null && v < BREADTH_THRESHOLD
  const breadthMet = BREADTH_MODE === 'both' ? under(b20) && under(b50) : under(b20) || under(b50)
  const streak     = snap.downOnVolumeStreak ?? null
  const adrUnits   = snap.adrBelowEma8 ?? null
  const streakMet  = streak != null && streak >= MIN_DOWN_STREAK
  const ema8Met    = adrUnits != null && adrUnits >= MIN_ADR_BELOW_EMA8
  return {
    symbol:    snap.symbol,
    breadth:   { met: breadthMet, pctAbove20d: b20, pctAbove50d: b50 },
    downDays:  { met: streakMet, streak },
    belowEma8: { met: ema8Met, adrUnits },
    met:       breadthMet && streakMet && ema8Met,
  }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test`
Expected: PASS — all tests in `commentaryCalc.test.js` green, 0 failures.

- [ ] **Step 6: Checkpoint (no commit)**

Confirm `git status --short` shows only the new/modified files from this task in addition to the user's pre-existing changes: `backend/package.json`, `backend/services/commentaryCalc.js`, `backend/test/`.

---

### Task 2: Trade-log derivations, traction vote, stop check

**Files:**
- Modify: `backend/services/commentaryCalc.js` (append)
- Modify: `backend/test/commentaryCalc.test.js` (append)

**Interfaces:**
- Consumes: `daysBetween`, constants from Task 1.
- Produces (exported from `commentaryCalc.js`):
  - `num(v) → number|null` — tolerant number parse.
  - `summarizeTrade(trade, today: 'YYYY-MM-DD') → { id, symbol, direction, open, shares, avgEntry, firstEntryDate, lastActionDate, realizedPnl, realizedPct, loggedStop, manualPrice, skipped: string[] }`
  - `unrealizedPct(position, price) → number|null`
  - `isCushioned(unrealized: number|null, adrPct: number|null) → boolean`
  - `traction(positions, today) → { on: boolean, signals: { name, value: boolean|null, detail }[] }` — `positions` are `summarizeTrade()` results; open ones carry `unrealizedPct` (may be null).
  - `stopCheck({ direction, cushioned, loggedStop, entryDayLow, entryDayHigh, lastClose, ema10, ema21 }) → { mode: 'new'|'cushioned', status: 'ok'|'watch'|'act'|'unknown', note, ruleStop?, ema10?, ema21? }`

Trade Log shape (from `backend/cache/trade_log.json`): array of `{ id, symbol, direction: 'long'|'short', stopLoss: string|number, initialStopLoss, currentPrice: string, createdAt, actions: [{ id, type: 'add'|'trim'|'close', date: 'YYYY-MM-DD', price, shares }] }`.

- [ ] **Step 1: Write the failing tests**

Append to `backend/test/commentaryCalc.test.js`:

```js
import {
  num, summarizeTrade, unrealizedPct, isCushioned, traction, stopCheck,
} from '../services/commentaryCalc.js'

const act = (type, date, price, shares) => ({ id: `${type}-${date}`, type, date, price, shares })
const TODAY = '2026-10-03'

test('num parses strings and rejects blanks', () => {
  assert.equal(num('14.4'), 14.4)
  assert.equal(num(''), null)
  assert.equal(num(undefined), null)
})

test('summarizeTrade: adds average in, trims realise against the average', () => {
  const p = summarizeTrade({ id: 't1', symbol: 'ABC', direction: 'long', stopLoss: '10.5', actions: [
    act('add', '2026-09-01', 10, 100), act('add', '2026-09-02', 12, 100), act('trim', '2026-09-05', 15, 50),
  ] }, TODAY)
  assert.equal(p.open, true)
  assert.equal(p.shares, 150)
  assert.equal(p.avgEntry, 11)
  assert.equal(p.realizedPnl, 200)
  assert.equal(p.firstEntryDate, '2026-09-01')
  assert.equal(p.loggedStop, 10.5)
})

test('summarizeTrade: close exits the whole remainder', () => {
  const p = summarizeTrade({ id: 't2', symbol: 'ABC', direction: 'long', actions: [
    act('add', '2026-09-01', 10, 100), act('add', '2026-09-02', 12, 100),
    act('trim', '2026-09-05', 15, 50), act('close', '2026-09-08', 9, 150),
  ] }, TODAY)
  assert.equal(p.open, false)
  assert.equal(p.realizedPnl, -100)
  assert.equal(p.lastActionDate, '2026-09-08')
  assert.ok(Math.abs(p.realizedPct - (-100 / 2200 * 100)) < 1e-9)
})

test('summarizeTrade: shorts profit when price falls', () => {
  const p = summarizeTrade({ id: 't3', symbol: 'XYZ', direction: 'short', actions: [
    act('add', '2026-09-01', 50, 100), act('close', '2026-09-03', 40, 100),
  ] }, TODAY)
  assert.equal(p.realizedPnl, 1000)
})

test('summarizeTrade: future-dated actions are skipped and reported', () => {
  const p = summarizeTrade({ id: 't4', symbol: 'LABX', direction: 'long', actions: [
    act('add', '2026-10-01', 14.4, 350), act('close', '2026-10-30', 20, 350),
  ] }, TODAY)
  assert.equal(p.open, true)
  assert.deepEqual(p.skipped, ['2026-10-30'])
})

test('summarizeTrade tolerates string numbers and blanks', () => {
  const p = summarizeTrade({ id: 't5', symbol: 'ABC', direction: 'long', stopLoss: '', currentPrice: '12.5', actions: [
    act('add', '2026-09-01', '10', '100'), act('add', '2026-09-02', '', 50), act('weird', '2026-09-03', 11, 10),
  ] }, TODAY)
  assert.equal(p.shares, 100)
  assert.equal(p.avgEntry, 10)
  assert.equal(p.loggedStop, null)
  assert.equal(p.manualPrice, 12.5)
  assert.ok(!Number.isNaN(p.realizedPnl))
})

test('unrealizedPct handles long, short and missing price', () => {
  assert.equal(unrealizedPct({ open: true, avgEntry: 10, direction: 'long' }, 11), 10)
  assert.equal(unrealizedPct({ open: true, avgEntry: 10, direction: 'short' }, 9), 10)
  assert.equal(unrealizedPct({ open: true, avgEntry: 10, direction: 'long' }, null), null)
})

test('isCushioned uses 2 × ADR%, else 10%', () => {
  assert.equal(isCushioned(10, 4.5), true)
  assert.equal(isCushioned(8, 4.5), false)
  assert.equal(isCushioned(12, null), true)
  assert.equal(isCushioned(null, 4.5), false)
})

const pos = (o) => ({ open: false, realizedPnl: 0, unrealizedPct: null, firstEntryDate: '2026-08-01', lastActionDate: '2026-08-10', ...o })

test('traction: closed net positive + open mostly up → on', () => {
  const t = traction([
    pos({ realizedPnl: 500 }), pos({ realizedPnl: -200 }),
    pos({ open: true, unrealizedPct: 5 }), pos({ open: true, unrealizedPct: -1 }),
  ], TODAY)
  assert.equal(t.on, true)
  assert.deepEqual(t.signals.map((s) => s.value), [true, true, null])
})

test('traction: recent entries underwater and closed net negative → off', () => {
  const t = traction([
    pos({ realizedPnl: -300 }),
    pos({ open: true, unrealizedPct: -4, firstEntryDate: '2026-10-01' }),
    pos({ open: true, unrealizedPct: -2, firstEntryDate: '2026-10-02' }),
  ], TODAY)
  assert.equal(t.on, false)
  assert.deepEqual(t.signals.map((s) => s.value), [false, false, false])
})

test('traction ignores open positions without a price', () => {
  const t = traction([pos({ open: true, unrealizedPct: null }), pos({ open: true, unrealizedPct: 3 })], TODAY)
  assert.deepEqual(t.signals[1].detail, { up: 1, of: 1 })
})

test('traction: no trades at all → off, every signal null', () => {
  const t = traction([], TODAY)
  assert.equal(t.on, false)
  assert.deepEqual(t.signals.map((s) => s.value), [null, null, null])
})

test('stopCheck new long: logged stop looser than LOD × 0.95 → watch', () => {
  const s = stopCheck({ direction: 'long', cushioned: false, loggedStop: 9, entryDayLow: 10 })
  assert.equal(s.ruleStop, 9.5)
  assert.equal(s.status, 'watch')
})

test('stopCheck new long: logged stop within rule → ok; missing → watch', () => {
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: 9.6, entryDayLow: 10 }).status, 'ok')
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: null, entryDayLow: 10 }).note, 'no stop logged')
})

test('stopCheck new short mirrors to HOD × 1.05', () => {
  const s = stopCheck({ direction: 'short', cushioned: false, loggedStop: 22, entryDayHigh: 20 })
  assert.equal(s.ruleStop, 21)
  assert.equal(s.status, 'watch')
})

test('stopCheck new: entry bar missing → unknown', () => {
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: 9, entryDayLow: null }).status, 'unknown')
})

test('stopCheck cushioned long: judged on the close vs 10/21 EMA', () => {
  const base = { direction: 'long', cushioned: true, ema10: 106, ema21: 100 }
  assert.equal(stopCheck({ ...base, lastClose: 110 }).status, 'ok')
  assert.equal(stopCheck({ ...base, lastClose: 105 }).status, 'watch')
  assert.equal(stopCheck({ ...base, lastClose: 99 }).status, 'act')
  assert.equal(stopCheck({ ...base, lastClose: 99, ema10: null }).status, 'unknown')
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL — `SyntaxError: The requested module '../services/commentaryCalc.js' does not provide an export named 'num'`.

- [ ] **Step 3: Implement**

Append to `backend/services/commentaryCalc.js`:

```js
// ── Trade log (array of { symbol, direction, stopLoss, currentPrice, actions[] }) ──

export function num(v) {
  if (v === '' || v == null) return null
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : null
}

/**
 * Walk one trade's actions into a position summary. Adds average in; trims
 * realise against the running average; 'close' exits the whole remainder.
 * Actions dated after `today` are skipped and listed in `skipped`. Actions with
 * an unusable price/quantity or an unknown type are ignored.
 */
export function summarizeTrade(trade, today) {
  const sign = trade.direction === 'short' ? -1 : 1
  const skipped = []
  const actions = (trade.actions ?? [])
    .filter((a) => {
      if (a.date > today) { skipped.push(a.date); return false }
      return true
    })
    .sort((a, b) => a.date.localeCompare(b.date))

  let shares = 0, avg = 0, realized = 0, invested = 0
  let firstEntryDate = null, lastActionDate = null

  for (const a of actions) {
    const px = num(a.price), qty = num(a.shares)
    if (px == null) continue
    if (a.type === 'add') {
      if (!qty || qty <= 0) continue
      avg = (avg * shares + px * qty) / (shares + qty)
      shares   += qty
      invested += px * qty
      firstEntryDate ??= a.date
    } else if (a.type === 'trim' || a.type === 'close') {
      const q = a.type === 'close' ? shares : Math.min(qty ?? 0, shares)
      realized += sign * (px - avg) * q
      shares   -= q
    } else {
      continue
    }
    lastActionDate = a.date
  }

  return {
    id: trade.id, symbol: trade.symbol, direction: trade.direction === 'short' ? 'short' : 'long',
    open: shares > 0, shares, avgEntry: shares > 0 ? avg : null,
    firstEntryDate, lastActionDate,
    realizedPnl: realized, realizedPct: invested > 0 ? (realized / invested) * 100 : null,
    loggedStop: num(trade.stopLoss), manualPrice: num(trade.currentPrice),
    skipped,
  }
}

export function unrealizedPct(position, price) {
  if (!position.open || price == null || !position.avgEntry) return null
  const sign = position.direction === 'short' ? -1 : 1
  return (sign * (price - position.avgEntry)) / position.avgEntry * 100
}

/** "Built cushion" = up at least CUSHION_ADR_MULT × ADR% (or CUSHION_FALLBACK_PCT). */
export function isCushioned(unrealized, adrPct) {
  if (unrealized == null) return false
  return unrealized >= (adrPct != null ? CUSHION_ADR_MULT * adrPct : CUSHION_FALLBACK_PCT)
}

/**
 * "Gaining traction" vote over closed AND open trades. Each signal is
 * true/false, or null when there's nothing to judge; traction is on when true
 * votes outnumber false ones (no votes → off).
 * ponytail: three-signal majority vote; weight the signals if it misjudges.
 */
export function traction(positions, today) {
  const closed = positions
    .filter((p) => !p.open && p.firstEntryDate)
    .sort((a, b) => (b.lastActionDate ?? '').localeCompare(a.lastActionDate ?? ''))
    .slice(0, TRACTION_CLOSED_LOOKBACK)
  const open   = positions.filter((p) => p.open && p.unrealizedPct != null)
  const result = (p) => (p.open ? p.unrealizedPct : p.realizedPnl)
  const recent = positions.filter((p) =>
    p.firstEntryDate && daysBetween(p.firstEntryDate, today) <= RECENT_ENTRY_DAYS && result(p) != null)

  const closedNet = closed.reduce((s, p) => s + p.realizedPnl, 0)
  const openUp    = open.filter((p) => p.unrealizedPct > 0).length
  const recentUp  = recent.filter((p) => result(p) > 0).length

  const signals = [
    { name: `last ${closed.length} closed positions net positive`,
      value: closed.length ? closedNet > 0 : null, detail: { netPnl: +closedNet.toFixed(2) } },
    { name: 'at least half of open positions above entry',
      value: open.length ? openUp * 2 >= open.length : null, detail: { up: openUp, of: open.length } },
    { name: `entries from the last ${RECENT_ENTRY_DAYS} days mostly working`,
      value: recent.length ? recentUp * 2 >= recent.length : null, detail: { up: recentUp, of: recent.length } },
  ]
  const yes = signals.filter((s) => s.value === true).length
  const no  = signals.filter((s) => s.value === false).length
  return { on: yes > no, signals }
}

/**
 * Stop rule for one open position.
 *  - new (no cushion): rule stop = entry-day LOD × 0.95 (shorts: HOD × 1.05);
 *    flags a logged stop that's missing or looser than the rule.
 *  - cushioned: structural — the last close vs the 10/21 EMA. One lost → watch,
 *    both lost → act.
 */
export function stopCheck({ direction, cushioned, loggedStop, entryDayLow, entryDayHigh, lastClose, ema10, ema21 }) {
  const long = direction !== 'short'

  if (!cushioned) {
    const ref = long ? entryDayLow : entryDayHigh
    if (ref == null) return { mode: 'new', ruleStop: null, status: 'unknown', note: 'entry-day bar not found' }
    const ruleStop = +(long ? ref * NEW_POSITION_STOP_FACTOR : ref * (2 - NEW_POSITION_STOP_FACTOR)).toFixed(2)
    const looser = loggedStop == null || (long ? loggedStop < ruleStop : loggedStop > ruleStop)
    const note = loggedStop == null ? 'no stop logged'
      : looser ? `logged stop ${loggedStop} is looser than rule ${ruleStop}` : 'stop within rule'
    return { mode: 'new', ruleStop, status: looser ? 'watch' : 'ok', note }
  }

  if (lastClose == null || ema10 == null || ema21 == null)
    return { mode: 'cushioned', status: 'unknown', note: 'not enough daily bars for 10/21 EMA' }
  const lost   = (ma) => (long ? lastClose < ma : lastClose > ma)
  const lost10 = lost(ema10), lost21 = lost(ema21)
  const status = lost10 && lost21 ? 'act' : lost10 || lost21 ? 'watch' : 'ok'
  const note = status === 'act' ? 'closed through both the 10 and 21 EMA — exit signal'
    : lost10 ? 'closed through the 10 EMA, 21 EMA still holding'
    : lost21 ? 'closed through the 21 EMA'
    : 'holding the 10/21 EMA'
  return { mode: 'cushioned', status, note, ema10: +ema10.toFixed(2), ema21: +ema21.toFixed(2) }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test`
Expected: PASS — 0 failures.

- [ ] **Step 5: Sanity-run against the real Trade Log (read-only)**

Run in `market-dashboard/backend`:

```bash
node -e "
import('./services/commentaryCalc.js').then(({ summarizeTrade }) => {
  const trades = JSON.parse(require('fs').readFileSync('cache/trade_log.json','utf8'))
  const ps = trades.map(t => summarizeTrade(t, new Date().toISOString().slice(0,10)))
  console.log('open:', ps.filter(p => p.open).map(p => p.symbol).join(','))
  console.log('NaN fields:', ps.filter(p => Number.isNaN(p.realizedPnl) || Number.isNaN(p.avgEntry)).length)
})"
```

Expected: `open:` lists the user's open positions (on 2026-10-03 that was LABX, OKTA, AMDL, MUU, NBIL, SNDU), `NaN fields: 0`.

- [ ] **Step 6: Checkpoint (no commit)**

---

### Task 3: Model-facing helpers — schema, prompt assembly, response parsing

**Files:**
- Create: `backend/services/commentaryPrompt.js`
- Create: `backend/test/commentaryPrompt.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces (exported from `backend/services/commentaryPrompt.js`):
  - `COMMENTARY_SCHEMA` — strict-mode JSON Schema object. Model output shape:
    `{ environment: 'strong'|'selective'|'weak', cyclePhase: 'early'|'mid'|'late', playbook: { primary: 'breakouts'|'ema_6_20_cross_5m'|'shorts'|'mean_reversion', why: string }, tractionSummary: string, evidence: string[], narrative: string, themes: { leading: {symbol, reason}[], fading: {symbol, reason}[] }, openTrades: { symbol, status: 'ok'|'watch'|'act', note }[], flipTriggers: string[], changeSincePrevious: string }`
  - `STRATEGY_SECTIONS = [2, 7, 9, 10, 11, 12, 13]`
  - `extractSections(md: string, numbers: number[]) → string`
  - `buildMessages({ playbookMd, strategyMd, digest, previous }) → [{ role: 'system', content }, { role: 'user', content }]`
  - `parseResponseOutput(body) → object` (throws on refusal / no output)

- [ ] **Step 1: Write the failing tests**

Create `backend/test/commentaryPrompt.test.js`:

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COMMENTARY_SCHEMA, extractSections, buildMessages, parseResponseOutput,
} from '../services/commentaryPrompt.js'

test('schema is strict-mode valid: every object requires all keys and forbids extras', () => {
  const walk = (node, path) => {
    if (node.type === 'object') {
      assert.equal(node.additionalProperties, false, path)
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort(), path)
      for (const [k, v] of Object.entries(node.properties)) walk(v, `${path}.${k}`)
    }
    if (node.type === 'array') walk(node.items, `${path}[]`)
  }
  walk(COMMENTARY_SCHEMA, '$')
})

const MD = [
  '# Title', '## 0. Coach', 'COACH-TEXT', '## 2. Core', 'CORE-TEXT', '### Sub', 'SUB-TEXT',
  '## 3. Score', 'SCORE-TEXT', '## 7. Gates', 'GATES-TEXT', '## Appendix A', 'APPENDIX-TEXT', '',
].join('\n')

test('extractSections keeps only the requested numbered sections (with subheadings)', () => {
  const out = extractSections(MD, [2, 7])
  for (const s of ['CORE-TEXT', '### Sub', 'SUB-TEXT', 'GATES-TEXT']) assert.ok(out.includes(s), s)
  for (const s of ['COACH-TEXT', 'SCORE-TEXT', 'APPENDIX-TEXT', '# Title']) assert.ok(!out.includes(s), s)
})

test('buildMessages: playbook first, STRATEGY excerpt after, digest + previous in the user message', () => {
  const [sys, user] = buildMessages({
    playbookMd: 'PLAYBOOK-RULES', strategyMd: MD, digest: { a: 1 }, previous: { environment: 'weak' },
  })
  assert.equal(sys.role, 'system')
  assert.ok(sys.content.indexOf('PLAYBOOK-RULES') < sys.content.indexOf('CORE-TEXT'))
  assert.ok(!sys.content.includes('COACH-TEXT'))
  assert.equal(user.role, 'user')
  assert.deepEqual(JSON.parse(user.content), { previousCall: { environment: 'weak' }, digest: { a: 1 } })
})

test('buildMessages tolerates a missing STRATEGY.md', () => {
  const [sys] = buildMessages({ playbookMd: 'P', strategyMd: '', digest: {}, previous: null })
  assert.ok(sys.content.startsWith('P'))
})

const okBody = (text) => ({
  output: [
    { type: 'reasoning', id: 'rs_1' },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] },
  ],
})

test('parseResponseOutput returns the parsed output_text JSON', () => {
  assert.deepEqual(parseResponseOutput(okBody('{"environment":"weak"}')), { environment: 'weak' })
})

test('parseResponseOutput throws on a refusal', () => {
  const body = { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'nope' }] }] }
  assert.throws(() => parseResponseOutput(body), /refused: nope/)
})

test('parseResponseOutput throws on an incomplete response', () => {
  assert.throws(() => parseResponseOutput({ output: [], incomplete_details: { reason: 'max_output_tokens' } }),
    /incomplete \(max_output_tokens\)/)
  assert.throws(() => parseResponseOutput({}), /no text output/)
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: FAIL — `Cannot find module '.../services/commentaryPrompt.js'`.

- [ ] **Step 3: Implement**

Create `backend/services/commentaryPrompt.js`:

```js
/**
 * commentaryPrompt.js
 * -------------------
 * Pure, model-facing helpers for the Commentary tab: the strict JSON schema
 * the model must fill, prompt assembly, and parsing the OpenAI Responses API
 * output. No I/O — tested in backend/test/commentaryPrompt.test.js.
 *
 * Request shape (OpenAI Responses API, checked against the docs 2026-10-03):
 *   POST /v1/responses { model, input: [messages], text: { format: { type: 'json_schema', name, schema, strict: true } } }
 * The JSON comes back in output[].content[] items of type 'output_text'.
 */

const str    = { type: 'string' }
const strArr = { type: 'array', items: str }
const obj    = (properties) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})
const symbolReason = obj({ symbol: str, reason: str })

export const COMMENTARY_SCHEMA = obj({
  environment: { type: 'string', enum: ['strong', 'selective', 'weak'] },
  cyclePhase:  { type: 'string', enum: ['early', 'mid', 'late'] },
  playbook: obj({
    primary: { type: 'string', enum: ['breakouts', 'ema_6_20_cross_5m', 'shorts', 'mean_reversion'] },
    why:     str,
  }),
  tractionSummary: str,
  evidence:        strArr,
  narrative:       str,
  themes: obj({
    leading: { type: 'array', items: symbolReason },
    fading:  { type: 'array', items: symbolReason },
  }),
  openTrades: {
    type: 'array',
    items: obj({ symbol: str, status: { type: 'string', enum: ['ok', 'watch', 'act'] }, note: str }),
  },
  flipTriggers:        strArr,
  changeSincePrevious: str,
})

// STRATEGY.md sections that matter for a market read (§0 coach/grading-card is excluded).
export const STRATEGY_SECTIONS = [2, 7, 9, 10, 11, 12, 13]

/** Keep only the `## N.` sections of a markdown doc whose number is in `numbers`. */
export function extractSections(md, numbers) {
  const want = new Set(numbers.map(String))
  return md
    .split(/^(?=## )/m)
    .filter((chunk) => {
      const m = chunk.match(/^## (\d+)\./)
      return m && want.has(m[1])
    })
    .join('')
    .trim()
}

export function buildMessages({ playbookMd, strategyMd, digest, previous }) {
  const excerpt = strategyMd ? extractSections(strategyMd, STRATEGY_SECTIONS) : ''
  const system = excerpt
    ? `${playbookMd.trim()}\n\n# Reference framework — STRATEGY.md excerpts (lower precedence than everything above)\n\n${excerpt}`
    : playbookMd.trim()
  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify({ previousCall: previous, digest }) },
  ]
}

/** Pull the structured JSON out of a Responses API body. */
export function parseResponseOutput(body) {
  for (const item of body?.output ?? []) {
    if (item.type !== 'message') continue
    for (const c of item.content ?? []) {
      if (c.type === 'refusal') throw new Error(`Model refused: ${c.refusal}`)
      if (c.type === 'output_text') return JSON.parse(c.text)
    }
  }
  const why = body?.incomplete_details?.reason
  throw new Error(why ? `Model response incomplete (${why})` : 'Model returned no text output')
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test`
Expected: PASS — both test files green, 0 failures.

- [ ] **Step 5: Checkpoint (no commit)**

---

### Task 4: Commentary service, prompt file, env example, routes

**Files:**
- Create: `backend/services/commentaryService.js`
- Create: `backend/prompts/commentary.md`
- Create: `backend/.env.example`
- Modify: `backend/server.js` (one import line after the `tradeLogService` import; two routes inserted immediately before `app.listen(`)

**Interfaces:**
- Consumes: everything exported by Tasks 1–3; existing services:
  `getStocksMap()`, `getDataFetchedAt()` (`universeService.js`); `getMaBreath()` → `{ s5fd, s5tw, s5fi, s5th, updatedAt } | null`; `getAdvDec()` → `{ advancing, declining, ratio, pctAdvancing, … } | null`; `getSecondaryBreadth()` → `{ data: { perf: {...}, date, fetchedAt } | null }`; `getNaaim()` → `{ value, date, updatedAt }`; `getSectorRS()` → `{ data: { sectors: { [sym]: { symbol, name, perf1d, perf1w, perf1m, rsSts, extension, … } } } | null }`; `getThemeTracker()` → `{ data: { themes: { [sym]: { symbol, name, theme, perf1w, perf1m, rsSts, extension, … } } } | null }`; `getMarketData()` → `{ data: { [sym]: { symbol, name, price, perf1d, perf1w, perfYtd } } }`; `getChartData(symbol, '1d', period)` → `{ data: bars[] }`; `getTrades()` → trade array.
- Produces:
  - `getCommentary(now = new Date()) → { latest: Entry|null, journal: Entry[] (newest first), freshness, journalError: string|null }`
  - `generateCommentary({ staleOverride }) → Promise<Entry>`; throws `Error` with `.status` (400/409/500) and optional `.extra` (`{ freshness }`).
  - `Entry = { id, generatedAt, dataAsOf, staleOverride, model, usage, computed: { riskTier, traction, stage2Relevance, meanReversion, stops: { symbol, cushioned, unrealizedPct, daysHeld, mode, status, note, ruleStop?, ema10?, ema21? }[], warnings: string[] }, result: <COMMENTARY_SCHEMA shape> }`
  - HTTP: `GET /api/commentary`, `POST /api/commentary/generate` (body `{ staleOverride?: boolean }`).

- [ ] **Step 1: Write the playbook prompt**

Create `backend/prompts/commentary.md`:

```markdown
# Commentary instructions — current playbook

You write a daily market read for one discretionary momentum / theme-rotation swing
trader. You receive a JSON digest built from their own dashboard. Your job: classify
the environment, pick the playbook that fits it, and explain why using numbers from
the digest.

## Precedence and honesty
- This file is the source of truth. Where the STRATEGY.md excerpt further down conflicts with it, this file wins.
- Use only numbers that are in the digest. Never invent prices, levels, events, earnings dates or news. If something is not in the digest, do not mention it.
- `traction`, `riskTier`, `meanReversion` and `openPositions[].stop` are computed by code and are authoritative. Explain them; never contradict them.
- If `asOf.pricesStale` is true, the first evidence bullet must say the data is stale and as of when.
- `dataWarnings` lists gaps; mention any that affect the call.
- Be blunt and skeptical. Short sentences. No hype, no filler.

## Environment → playbook
- **strong** → breakouts (VCP / HTF / clean pivots).
- **selective** → the Gil Morales 6/20 EMA cross on the 5-minute chart; fewer, tighter entries.
- **weak** → if traction has stopped and tech looks poor: shorts against the 50/200 SMA or the 21 EMA, 3–5 day downside momentum bursts. If the computed mean-reversion check is met: mean reversion.
- Choose `mean_reversion` only when `meanReversion[].met` is true for at least one index.

## Cycle phase
- **early**: a sector or the market is coming out of a prolonged drawdown (e.g. the start of 2026, DOCN). Stage 2 breakouts are in play.
- **mid / late**: consolidation after an extended advance. Stage 2 breakouts fail more often — say so and do not recommend them.

## The trader's rules
- Minimum ADR 4.5% for longs. Flag open positions with `belowAdrFloor: true`.
- Stops: a new position's stop is the entry-day low × 0.95. Once a position has cushion the stop is structural — a close below the 10/21 EMA, judged on the close only.
- Risk per trade is 1–1.5% when traction is on, otherwise 0.5–1%, building concentrated 15–20% positions.
- **No circuit breakers.** Do not flag repeated stop-outs, re-entries into the same name, two-strike rules or weekly trade counts. Re-attempting a structurally sound name is part of the style.
- Theme is the heaviest factor: read leadership from `themes` and `sectors` (rsSts, perf1w, perf1m).

## Output fields
- `environment`, `cyclePhase`, and `playbook.primary` with `playbook.why` (one or two sentences).
- `tractionSummary`: one sentence explaining the computed traction vote and what today's risk tier means.
- `evidence`: 3–6 bullets, each citing at least one digest number.
- `narrative`: 2–4 short paragraphs — what the indices did, breadth, sector and theme rotation, overall tone.
- `themes.leading` / `themes.fading`: 3–5 each, an ETF symbol from the digest plus a one-line reason.
- `openTrades`: exactly one item per `openPositions` entry, same symbols. `status` is `act` when the computed stop status is `act`; otherwise your judgement of fit with today's playbook (`ok` / `watch`). `note` at most 25 words.
- `flipTriggers`: 2–3 concrete, measurable conditions (e.g. "% above 50-day drops below 30", "QQQ closes below its 21 EMA") that would change the environment or playbook call.
- `changeSincePrevious`: one sentence compared with `previousCall`; if it is null, write "First commentary."
```

- [ ] **Step 2: Write the service**

Create `backend/services/commentaryService.js`:

```js
/**
 * commentaryService.js
 * --------------------
 * Commentary tab backend. On Generate it builds a compact digest from data the
 * app already holds (Universe store, MA breadth, adv/dec, Stockbee, NAAIM,
 * sector/theme views, market tape, trade log) plus daily bars for SPY/QQQ and
 * each open position (chartDataService, cached), asks OpenAI for a structured
 * read framed by the user's playbook (prompts/commentary.md + STRATEGY.md), and
 * appends the result to an append-only journal (cache/commentary.json).
 *
 * Fear & Greed is deliberately not used: getBreadthData() pulls an S&P sample
 * through yfinance on a cold cache.
 *
 * Reads OPENAI_API_KEY and OPENAI_MODEL from .env (never logged).
 */

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'fs'
import { randomUUID } from 'crypto'
import { getStocksMap, getDataFetchedAt } from './universeService.js'
import { getMaBreath }         from './maBreathService.js'
import { getAdvDec }           from './advDecService.js'
import { getSecondaryBreadth } from './secondaryBreadthService.js'
import { getNaaim }            from './naaimService.js'
import { getSectorRS }         from './sectorRSService.js'
import { getThemeTracker }     from './themeTrackerService.js'
import { getMarketData }       from './marketDataService.js'
import { getChartData }        from './chartDataService.js'
import { getTrades }           from './tradeLogService.js'
import {
  ADR_FLOOR_PCT, nyParts, daysBetween, freshness, ema, barOnDate,
  indexSnapshot, meanReversionCheck, summarizeTrade, unrealizedPct,
  isCushioned, traction, stopCheck,
} from './commentaryCalc.js'
import { COMMENTARY_SCHEMA, buildMessages, parseResponseOutput } from './commentaryPrompt.js'

const __dirname      = dirname(fileURLToPath(import.meta.url))
const CACHE_DIR      = join(__dirname, '../cache')
const JOURNAL_FILE   = join(CACHE_DIR, 'commentary.json')
const PLAYBOOK_FILE  = join(__dirname, '../prompts/commentary.md')
const STRATEGY_FILE  = join(__dirname, '../../STRATEGY.md')
const OPENAI_URL     = 'https://api.openai.com/v1/responses'
const OPENAI_TIMEOUT = 120_000
const INDEX_SYMBOLS  = ['SPY', 'QQQ']

mkdirSync(CACHE_DIR, { recursive: true })

// ── Journal (chronological on disk; newest last) ─────────────────────────────

let journal       = []
let journalBroken = null   // set when an existing file can't be parsed → never overwrite it
let inflight      = null

try {
  const parsed = JSON.parse(readFileSync(JOURNAL_FILE, 'utf8'))
  if (!Array.isArray(parsed)) throw new Error('not an array')
  journal = parsed
  console.log(`[commentary] Loaded ${journal.length} journal entries from disk`)
} catch (err) {
  if (err.code === 'ENOENT') console.log('[commentary] No journal yet')
  else {
    journalBroken = err.message
    console.error('[commentary] commentary.json unreadable — generation disabled:', err.message)
  }
}

function persistJournal() {
  // Write-then-rename so a crash mid-write never leaves a half-written journal.
  const tmp = `${JOURNAL_FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(journal, null, 2))
  renameSync(tmp, JOURNAL_FILE)
}

function httpError(status, message, extra) {
  const err = new Error(message)
  err.status = status
  if (extra) err.extra = extra
  return err
}

const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2))

function readText(path) {
  try { return readFileSync(path, 'utf8') } catch { return '' }
}

async function dailyBars(symbol, period) {
  try {
    const { data } = await getChartData(symbol, '1d', period)
    return Array.isArray(data) ? data : []
  } catch (err) {
    console.warn(`[commentary] daily bars ${symbol}:`, err.message)
    return []
  }
}

// ── Digest ───────────────────────────────────────────────────────────────────

async function buildDigest(now) {
  const today    = nyParts(now).date
  const stocks   = getStocksMap()
  const warnings = []

  // Indices. Sequential on purpose: each cache miss is one yfinance call.
  const indices = []
  for (const sym of INDEX_SYMBOLS) {
    const bars = await dailyBars(sym, '1y')
    if (!bars.length) warnings.push(`no daily bars for ${sym}`)
    indices.push(indexSnapshot(sym, bars))
  }
  const maBreath      = getMaBreath()
  const meanReversion = indices.map((s) => meanReversionCheck(maBreath, s))

  // Trades → positions. Open positions get bars first so price can fall back
  // to the last daily close (2× single-stock ETFs aren't in the Universe store).
  const positions = getTrades().map((t) => summarizeTrade(t, today))
  for (const p of positions) {
    if (p.skipped.length) warnings.push(`${p.symbol}: ignored future-dated action(s) ${p.skipped.join(', ')}`)
  }

  const openPositions = []
  for (const p of positions.filter((x) => x.open)) {
    const s      = stocks[p.symbol]
    const bars   = await dailyBars(p.symbol, '6mo')
    const closes = bars.map((b) => b.close)
    const price  = s?.price ?? closes.at(-1) ?? p.manualPrice
    if (price == null) warnings.push(`${p.symbol}: no price available`)
    p.unrealizedPct = unrealizedPct(p, price)

    const adrPct    = s?.adrPct ?? null
    const cushioned = isCushioned(p.unrealizedPct, adrPct)
    const entryBar  = barOnDate(bars, p.firstEntryDate)
    openPositions.push({
      symbol: p.symbol, direction: p.direction,
      firstEntryDate: p.firstEntryDate, daysHeld: daysBetween(p.firstEntryDate, today),
      avgEntry: r2(p.avgEntry), price: r2(price), unrealizedPct: r2(p.unrealizedPct),
      loggedStop: p.loggedStop,
      adrPct: r2(adrPct), belowAdrFloor: adrPct != null ? adrPct < ADR_FLOOR_PCT : null,
      extension: r2(s?.extension ?? null), rsSts: r2(s?.rsSts ?? null),
      sector: s?.sector ?? null, industry: s?.industry ?? null,
      cushioned,
      stop: stopCheck({
        direction: p.direction, cushioned, loggedStop: p.loggedStop,
        entryDayLow: entryBar?.low ?? null, entryDayHigh: entryBar?.high ?? null,
        lastClose: closes.at(-1) ?? null,
        ema10: closes.length ? ema(closes, 10).at(-1) : null,
        ema21: closes.length ? ema(closes, 21).at(-1) : null,
      }),
    })
  }
  const tr = traction(positions, today)

  // Sectors and themes, ranked by RS.
  const byRs = (a, b) => (b.rsSts ?? -Infinity) - (a.rsSts ?? -Infinity)
  const sectors = Object.values((await getSectorRS()).data?.sectors ?? {})
    .map((x) => ({ symbol: x.symbol, name: x.name, perf1d: r2(x.perf1d), perf1w: r2(x.perf1w),
      perf1m: r2(x.perf1m), rsSts: r2(x.rsSts), extension: r2(x.extension) }))
    .sort(byRs)
  const themesRanked = Object.values((await getThemeTracker()).data?.themes ?? {})
    .filter((x) => x.rsSts != null)
    .map((x) => ({ symbol: x.symbol, theme: x.theme, name: x.name, perf1w: r2(x.perf1w),
      perf1m: r2(x.perf1m), rsSts: r2(x.rsSts), extension: r2(x.extension) }))
    .sort(byRs)

  let tape = null
  try {
    const { data } = await getMarketData()
    tape = Object.values(data ?? {}).filter((q) => q.price != null)
      .map((q) => ({ symbol: q.symbol, name: q.name, perf1d: r2(q.perf1d), perf1w: r2(q.perf1w), perfYtd: r2(q.perfYtd) }))
  } catch (err) {
    warnings.push(`market tape unavailable: ${err.message}`)
  }

  const sb = (await getSecondaryBreadth()).data
  return {
    asOf: { today, ...freshness(getDataFetchedAt(), now) },
    indices,
    meanReversion,
    breadth: {
      pctAboveMa: maBreath,
      advDec:     getAdvDec(),
      stockbee:   sb ? { date: sb.date, ...sb.perf } : null,
      naaim:      getNaaim(),
    },
    sectors,
    themes: { top: themesRanked.slice(0, 10), bottom: themesRanked.slice(-6).reverse() },
    tape,
    traction: tr,
    riskTier: tr.on ? '1-1.5%' : '0.5-1%',
    openPositions,
    dataWarnings: warnings,
  }
}

// ── OpenAI ───────────────────────────────────────────────────────────────────

async function callOpenAI(messages) {
  const key   = process.env.OPENAI_API_KEY
  const model = process.env.OPENAI_MODEL
  if (!key)   throw httpError(500, 'OPENAI_API_KEY is not set in backend/.env')
  if (!model) throw httpError(500, 'OPENAI_MODEL is not set in backend/.env')

  let res
  try {
    res = await fetch(OPENAI_URL, {
      method:  'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: messages,
        text: { format: { type: 'json_schema', name: 'market_commentary', schema: COMMENTARY_SCHEMA, strict: true } },
      }),
      signal: AbortSignal.timeout(OPENAI_TIMEOUT),
    })
  } catch (err) {
    throw httpError(502, `OpenAI request failed: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw httpError(502, `OpenAI ${res.status}: ${body?.error?.message ?? 'request failed'}`)
  try {
    return { result: parseResponseOutput(body), model: body.model ?? model, usage: body.usage ?? null }
  } catch (err) {
    throw httpError(502, err.message)
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

export function getCommentary(now = new Date()) {
  const newestFirst = [...journal].reverse()
  return {
    latest:       newestFirst[0] ?? null,
    journal:      newestFirst,
    freshness:    freshness(getDataFetchedAt(), now),
    journalError: journalBroken,
  }
}

export async function generateCommentary({ staleOverride = false } = {}) {
  if (inflight) throw httpError(409, 'A commentary is already being generated')
  if (journalBroken)
    throw httpError(500, `commentary.json could not be read (${journalBroken}) — fix or move it before generating`)
  if (!getDataFetchedAt()) throw httpError(400, 'No Universe data yet — run a Universe Data refresh first')

  const now   = new Date()
  const fresh = freshness(getDataFetchedAt(), now)
  if (fresh.pricesStale && !staleOverride)
    throw httpError(409, 'Prices are stale — refresh first, or generate anyway', { freshness: fresh })

  inflight = (async () => {
    const digest   = await buildDigest(now)
    const prev     = journal.at(-1)
    const previous = prev
      ? { generatedAt: prev.generatedAt, environment: prev.result.environment,
          cyclePhase: prev.result.cyclePhase, playbook: prev.result.playbook.primary }
      : null
    const messages = buildMessages({
      playbookMd: readFileSync(PLAYBOOK_FILE, 'utf8'),
      strategyMd: readText(STRATEGY_FILE),
      digest, previous,
    })
    const { result, model, usage } = await callOpenAI(messages)

    const warnings = [...digest.dataWarnings]
    if (result.playbook.primary === 'mean_reversion' && !digest.meanReversion.some((m) => m.met))
      warnings.push('Model chose mean reversion, but the computed mean-reversion check is not met for SPY or QQQ.')

    const entry = {
      id:            randomUUID(),
      generatedAt:   now.toISOString(),
      dataAsOf:      digest.asOf.pricesAsOf,
      staleOverride: fresh.pricesStale,
      model, usage,
      computed: {
        riskTier:        digest.riskTier,
        traction:        digest.traction,
        stage2Relevance: result.cyclePhase === 'early' ? 'on' : 'deemphasised',
        meanReversion:   digest.meanReversion,
        stops: digest.openPositions.map((p) => ({
          symbol: p.symbol, cushioned: p.cushioned, unrealizedPct: p.unrealizedPct, daysHeld: p.daysHeld, ...p.stop,
        })),
        warnings,
      },
      result,
    }
    journal.push(entry)
    persistJournal()
    return entry
  })().finally(() => { inflight = null })

  return inflight
}
```

- [ ] **Step 3: Wire the routes**

In `backend/server.js`, add after the line `import { getTrades, setTrades }                       from './services/tradeLogService.js'`:

```js
import { getCommentary, generateCommentary }          from './services/commentaryService.js'
```

and insert immediately **before** `app.listen(PORT, () => {`:

```js
// Commentary — on-demand AI market read (OpenAI); journal in cache/commentary.json
app.get('/api/commentary', (req, res) => {
  res.json(getCommentary())
})

app.post('/api/commentary/generate', async (req, res) => {
  try {
    res.json(await generateCommentary({ staleOverride: req.body?.staleOverride === true }))
  } catch (err) {
    console.error('[commentary generate]', err.message)
    res.status(err.status ?? 500).json({ error: err.message, ...(err.extra ?? {}) })
  }
})

```

- [ ] **Step 4: Document the env vars**

Create `backend/.env.example`:

```bash
# Copy to backend/.env and fill in. backend/.env is gitignored — never commit it.
PORT=3000
# Optional — defaults to the workspace .venv interpreter
# PYTHON_CMD=
# Commentary tab (OpenAI Responses API)
OPENAI_API_KEY=
# A model from platform.openai.com/docs/models that supports Structured Outputs
OPENAI_MODEL=
```

- [ ] **Step 5: Ask the user to set the key (do not read `.env`)**

Tell the user: add `OPENAI_API_KEY=<key>` and `OPENAI_MODEL=<model id>` to `backend/.env`, picking a model that supports Structured Outputs from platform.openai.com/docs/models, then restart the backend. Wait for confirmation.

- [ ] **Step 6: Unit tests still green**

Run: `npm test` (in `backend/`)
Expected: PASS, 0 failures.

- [ ] **Step 7: Restart the backend and smoke-test GET (free — no OpenAI call)**

Check listeners first (`Get-NetTCPConnection -State Listen -LocalPort 3000`). The user usually runs `npm run dev`; ask them to restart it (or restart only the backend process) so the new routes load. Then:

Run: `curl -s http://localhost:3000/api/commentary`
Expected: `{"latest":null,"journal":[],"freshness":{"pricesAsOf":"…","lastSession":"…","pricesStale":…},"journalError":null}` and the backend log shows `[commentary] No journal yet`.

- [ ] **Step 8: Error path — bad model name (free: OpenAI rejects before generating)**

With the user's OK, temporarily set `OPENAI_MODEL=does-not-exist` in `backend/.env` (user edits it), restart, then:

Run: `curl -s -X POST http://localhost:3000/api/commentary/generate -H "Content-Type: application/json" -d "{\"staleOverride\":true}"`
Expected: HTTP 502 JSON `{"error":"OpenAI 400: …model…"}` (exact wording from OpenAI), and `backend/cache/commentary.json` does **not** exist / is unchanged. The user then restores the real model name and restarts.

- [ ] **Step 9: Error path — unreadable journal is never overwritten**

Only if `backend/cache/commentary.json` does not exist yet (true before the first live run): create it with the content `{` (one character), restart the backend, then:

Run: `curl -s -X POST http://localhost:3000/api/commentary/generate -H "Content-Type: application/json" -d "{\"staleOverride\":true}"`
Expected: HTTP 500 `{"error":"commentary.json could not be read (…) — fix or move it before generating"}`; the file still contains exactly `{`. Then delete that test file (it was created by this step, contains no user data), restart the backend.

- [ ] **Step 10: First live generation + concurrency guard (costs one model call)**

Confirm with the user before running (it spends API credit). Run two requests back-to-back:

```bash
curl -s -X POST http://localhost:3000/api/commentary/generate -H "Content-Type: application/json" -d "{\"staleOverride\":true}" > /tmp/gen1.json &
sleep 1
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:3000/api/commentary/generate -H "Content-Type: application/json" -d "{\"staleOverride\":true}"
wait; node -e "const e=require('/tmp/gen1.json'); console.log(e.error ?? [e.result.environment, e.result.playbook.primary, e.computed.riskTier, e.computed.stops.length, e.usage?.total_tokens].join(' | '))"
```

Expected: the second request prints `409`; the first prints something like `selective | ema_6_20_cross_5m | 0.5-1% | 6 | 5321`; `backend/cache/commentary.json` holds exactly one entry. (Use the session scratchpad instead of `/tmp` if running from the agent.)

- [ ] **Step 11: Checkpoint (no commit)**

Review the generated entry's `computed.warnings` and `result.openTrades` symbols vs `computed.stops` symbols; they should match one-to-one. Note any data gaps for the user.

---

### Task 5: Frontend hook, Commentary tab, tab registration

**Files:**
- Create: `frontend/src/hooks/useCommentary.js`
- Create: `frontend/src/components/tabs/Commentary.jsx`
- Modify: `frontend/src/App.jsx` (one import, one `TABS` entry)

**Interfaces:**
- Consumes: `GET /api/commentary` → `{ latest, journal, freshness, journalError }`; `POST /api/commentary/generate` → `Entry` or `{ error, freshness? }` (Task 4 shapes).
- Produces: `useCommentary() → { journal: Entry[], freshness, journalError, loading, generating, error, load(), generate({ staleOverride }) → Promise<Entry|null> }`; `export function Commentary()`.

- [ ] **Step 1: Write the hook**

Create `frontend/src/hooks/useCommentary.js`:

```js
/**
 * useCommentary.js
 * ----------------
 * Commentary journal + freshness (GET on mount) and on-demand generation.
 *
 * Calls:  GET  {API_BASE}/api/commentary
 *         POST {API_BASE}/api/commentary/generate   body { staleOverride }
 */

import { useState, useEffect, useCallback } from 'react'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

export function useCommentary() {
  const [journal,      setJournal]      = useState([])
  const [freshness,    setFreshness]    = useState(null)
  const [journalError, setJournalError] = useState(null)
  const [loading,      setLoading]      = useState(true)
  const [generating,   setGenerating]   = useState(false)
  const [error,        setError]        = useState(null)

  const load = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await fetch(`${API_BASE}/api/commentary`)
      if (!res.ok) throw new Error(`Server error ${res.status}`)
      const body = await res.json()
      setJournal(body.journal ?? [])
      setFreshness(body.freshness ?? null)
      setJournalError(body.journalError ?? null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  const generate = useCallback(async ({ staleOverride = false } = {}) => {
    try {
      setGenerating(true)
      setError(null)
      const res = await fetch(`${API_BASE}/api/commentary/generate`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ staleOverride }),
      })
      const body = await res.json().catch(() => ({}))
      if (body.freshness) setFreshness(body.freshness)
      if (!res.ok) throw new Error(body.error ?? `Server error ${res.status}`)
      setJournal((j) => [body, ...j])
      return body
    } catch (err) {
      setError(err.message)
      return null
    } finally {
      setGenerating(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load() }, [load])

  return { journal, freshness, journalError, loading, generating, error, load, generate }
}
```

- [ ] **Step 2: Write the tab**

Create `frontend/src/components/tabs/Commentary.jsx`:

```jsx
/**
 * Commentary.jsx  —  "Commentary" tab
 * ------------------------------------
 * On-demand AI market read (OpenAI) framed by the user's playbook. Shows one
 * journal entry at a time (latest by default). Risk tier, traction, the
 * mean-reversion check and stop checks are computed in code (entry.computed);
 * the prose comes from the model (entry.result).
 *
 * Data: useCommentary → GET /api/commentary, POST /api/commentary/generate.
 * Generating spends OpenAI credit, so it only runs on a click.
 */

import { useState } from 'react'
import { useCommentary } from '../../hooks/useCommentary'

const fmtTime = (iso) => (iso
  ? new Date(iso).toLocaleString('en-US', {
      timeZone: 'America/New_York', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
    })
  : '—')
const fmtPct = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`)

const ENV_CLS = { strong: 'text-emerald-400', selective: 'text-amber-400', weak: 'text-red-400' }
const PLAYBOOK_LABEL = {
  breakouts:         'Breakouts',
  ema_6_20_cross_5m: '6/20 EMA cross (5-min)',
  shorts:            'Shorts — 50/200 SMA · 21 EMA',
  mean_reversion:    'Mean reversion',
}
const STATUS_CLS = {
  ok:      'bg-gray-700/60 text-gray-300 border-gray-600',
  watch:   'bg-amber-950/60 text-amber-300 border-amber-800/50',
  act:     'bg-red-950/60 text-red-300 border-red-900/50',
  unknown: 'bg-gray-800 text-gray-500 border-gray-700',
}

function Card({ title, children }) {
  return (
    <section className="bg-gray-800 rounded-xl border border-gray-700 p-4">
      {title && <h2 className="text-[11px] font-semibold uppercase tracking-widest text-gray-500 mb-3">{title}</h2>}
      {children}
    </section>
  )
}

function Field({ label, children }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-widest text-gray-500">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-gray-100">{children}</div>
    </div>
  )
}

function Chip({ on, children }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${
      on ? 'bg-blue-950/60 text-blue-300 border-blue-800/50' : 'bg-gray-800 text-gray-500 border-gray-700'
    }`}>
      {on ? '●' : '○'} {children}
    </span>
  )
}

const vote = (v) => (v === true ? '✓' : v === false ? '✗' : '–')

function EntryView({ entry }) {
  const { result: r, computed: c } = entry
  const notes = Object.fromEntries((r.openTrades ?? []).map((t) => [t.symbol, t]))

  return (
    <div className="space-y-4">
      {/* Playbook */}
      <Card title="Playbook">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <Field label="Environment"><span className={`capitalize ${ENV_CLS[r.environment] ?? ''}`}>{r.environment}</span></Field>
          <Field label="Cycle"><span className="capitalize">{r.cyclePhase}</span></Field>
          <Field label="Playbook">{PLAYBOOK_LABEL[r.playbook.primary] ?? r.playbook.primary}</Field>
          <Field label="Stage 2">{c.stage2Relevance === 'on' ? 'In play' : 'De-emphasised'}</Field>
          <Field label="Risk / trade">
            <span className="font-mono">{c.riskTier}</span>
            <span className="ml-2 text-xs font-normal text-gray-500">traction {c.traction.on ? 'on' : 'off'}</span>
          </Field>
        </div>
        <p className="mt-4 text-sm text-gray-300">{r.playbook.why}</p>
        <p className="mt-2 text-sm text-gray-400">{r.tractionSummary}</p>
        <ul className="mt-3 space-y-1">
          {c.traction.signals.map((s) => (
            <li key={s.name} className="text-xs text-gray-500">
              <span className="font-mono text-gray-400 mr-2">{vote(s.value)}</span>{s.name}
            </li>
          ))}
        </ul>
        {r.changeSincePrevious && <p className="mt-3 text-xs text-gray-500 italic">{r.changeSincePrevious}</p>}
      </Card>

      {c.warnings.length > 0 && (
        <div className="rounded-lg border border-amber-800/50 bg-amber-950/30 px-4 py-2.5">
          {c.warnings.map((w) => <p key={w} className="text-xs text-amber-300">{w}</p>)}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Evidence">
          <ul className="space-y-1.5 list-disc pl-4">
            {r.evidence.map((e) => <li key={e} className="text-sm text-gray-300">{e}</li>)}
          </ul>
        </Card>
        <Card title="Mean-reversion check">
          <div className="space-y-3">
            {c.meanReversion.map((m) => (
              <div key={m.symbol} className="flex flex-wrap items-center gap-2">
                <span className="w-12 font-mono font-bold text-sm text-gray-200">{m.symbol}</span>
                <Chip on={m.breadth.met}>
                  breadth 20d {m.breadth.pctAbove20d ?? '—'}% · 50d {m.breadth.pctAbove50d ?? '—'}%
                </Chip>
                <Chip on={m.downDays.met}>down on volume ×{m.downDays.streak ?? '—'}</Chip>
                <Chip on={m.belowEma8.met}>{m.belowEma8.adrUnits ?? '—'} ADR under 8 EMA</Chip>
                <span className={`text-xs font-semibold ${m.met ? 'text-blue-300' : 'text-gray-600'}`}>
                  {m.met ? 'SET UP' : 'not met'}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card title="Narrative">
        <p className="text-sm leading-relaxed text-gray-300 whitespace-pre-line">{r.narrative}</p>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Themes leading">
          <ul className="space-y-1.5">
            {r.themes.leading.map((t) => (
              <li key={t.symbol} className="text-sm text-gray-300">
                <span className="font-mono font-bold text-emerald-400 mr-2">{t.symbol}</span>{t.reason}
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Themes fading">
          <ul className="space-y-1.5">
            {r.themes.fading.map((t) => (
              <li key={t.symbol} className="text-sm text-gray-300">
                <span className="font-mono font-bold text-red-400 mr-2">{t.symbol}</span>{t.reason}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Open trades vs playbook">
        {c.stops.length === 0 ? (
          <p className="text-sm text-gray-500">No open positions in the Trade Log.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-widest text-gray-500">
                  <th className="py-1.5 pr-3">Symbol</th><th className="py-1.5 pr-3">P/L</th>
                  <th className="py-1.5 pr-3">Days</th><th className="py-1.5 pr-3">Stop rule</th>
                  <th className="py-1.5 pr-3">Check</th><th className="py-1.5">Model note</th>
                </tr>
              </thead>
              <tbody>
                {c.stops.map((s) => {
                  const note = notes[s.symbol]
                  const status = s.status === 'act' ? 'act' : (note?.status ?? s.status)
                  return (
                    <tr key={s.symbol} className="border-t border-gray-700/60 align-top">
                      <td className="py-2 pr-3 font-mono font-bold text-gray-100">{s.symbol}</td>
                      <td className={`py-2 pr-3 font-mono tabular-nums ${
                        s.unrealizedPct == null ? 'text-gray-500' : s.unrealizedPct >= 0 ? 'text-emerald-400' : 'text-red-400'
                      }`}>{fmtPct(s.unrealizedPct)}</td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-gray-400">{s.daysHeld ?? '—'}</td>
                      <td className="py-2 pr-3 text-xs text-gray-400">
                        {s.mode === 'new' ? `new · LOD×0.95${s.ruleStop != null ? ` = ${s.ruleStop}` : ''}` : 'cushioned · 10/21 EMA'}
                      </td>
                      <td className="py-2 pr-3">
                        <span className={`inline-block rounded-md border px-2 py-0.5 text-xs ${STATUS_CLS[status] ?? STATUS_CLS.unknown}`}>
                          {status}
                        </span>
                        <div className="mt-1 text-xs text-gray-500">{s.note}</div>
                      </td>
                      <td className="py-2 text-xs text-gray-400">{note?.note ?? '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="What would change my mind">
        <ul className="space-y-1.5 list-disc pl-4">
          {r.flipTriggers.map((f) => <li key={f} className="text-sm text-gray-300">{f}</li>)}
        </ul>
      </Card>
    </div>
  )
}

export function Commentary() {
  const { journal, freshness, journalError, loading, generating, error, generate } = useCommentary()
  const [selectedId, setSelectedId] = useState(null)
  const entry = journal.find((e) => e.id === selectedId) ?? journal[0] ?? null
  const stale = !!freshness?.pricesStale

  const onGenerate = async () => {
    const created = await generate({ staleOverride: stale })
    if (created) setSelectedId(created.id)
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">Commentary</h1>
          <p className="text-xs text-gray-600 mt-0.5">
            AI market read framed by your playbook · prices as of {fmtTime(freshness?.pricesAsOf)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {journal.length > 0 && (
            <select
              value={entry?.id ?? ''}
              onChange={(e) => setSelectedId(e.target.value)}
              className="px-2 py-1.5 text-xs bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
            >
              {journal.map((e) => (
                <option key={e.id} value={e.id}>
                  {fmtTime(e.generatedAt)}{e.staleOverride ? ' · stale data' : ''}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={onGenerate}
            disabled={generating || loading || !!journalError}
            className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              stale
                ? 'bg-gray-800 border border-amber-700 text-amber-300 hover:bg-gray-700'
                : 'bg-blue-600 hover:bg-blue-500 text-white'
            }`}
          >
            {generating ? 'Generating… (10–30 s)' : stale ? 'Generate anyway' : 'Generate'}
          </button>
        </div>
      </div>

      {/* Freshness gate */}
      {stale && (
        <div className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-4 py-3">
          <p className="text-sm text-amber-300">
            Prices last updated {fmtTime(freshness.pricesAsOf)} — older than the {freshness.lastSession} close.
            Refresh before generating.
          </p>
          <p className="text-xs text-amber-400/70 mt-1">
            Universe tab → Quick Refresh updates prices (~30 s). SMAs, ATR% and RS only update on the full Universe Data pull (~15–20 min).
          </p>
        </div>
      )}

      {journalError && (
        <div className="bg-red-950/50 border border-red-900 rounded-lg px-4 py-3">
          <span className="text-red-400 text-sm font-mono">
            backend/cache/commentary.json could not be read ({journalError}). Generation is disabled so it isn't overwritten.
          </span>
        </div>
      )}

      {error && (
        <div className="bg-red-950/50 border border-red-900 rounded-lg px-4 py-3">
          <span className="text-red-400 text-sm font-mono">{error}</span>
        </div>
      )}

      {loading && journal.length === 0 && (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-24 rounded-xl border border-gray-800 bg-gray-800 animate-pulse" style={{ opacity: 1 - i * 0.15 }} />
          ))}
        </div>
      )}

      {!loading && !error && !entry && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-400 text-sm">No commentary yet.</p>
          <p className="text-gray-600 text-xs mt-1">Click Generate for your first market read (uses OpenAI credit).</p>
        </div>
      )}

      {entry && (
        <>
          <p className="text-xs text-gray-600">
            Generated {fmtTime(entry.generatedAt)} · data as of {fmtTime(entry.dataAsOf)} · {entry.model}
            {entry.staleOverride && <span className="ml-2 text-amber-400">generated on stale data</span>}
          </p>
          <EntryView entry={entry} />
        </>
      )}
    </div>
  )
}
```

- [ ] **Step 3: Register the tab**

In `frontend/src/App.jsx`, add after `import { MySetups }          from './components/tabs/MySetups'`:

```jsx
import { Commentary }        from './components/tabs/Commentary'
```

and in the `TABS` array, after the `macro-overview` line, add:

```jsx
  { id: 'commentary',    label: 'Commentary',        component: Commentary        },
```

- [ ] **Step 4: Lint**

Run (in `frontend/`): `npm run lint`
Expected: no errors in `useCommentary.js`, `Commentary.jsx`, `App.jsx` (pre-existing warnings elsewhere may remain — compare against a run before this task if any appear).

- [ ] **Step 5: Build**

Run (in `frontend/`): `npm run build`
Expected: `✓ built in …`, no errors.

- [ ] **Step 6: Visual check (headless Edge, existing scratchpad pattern)**

Check ports first (`Get-NetTCPConnection -State Listen -LocalPort 5173,3000`); use the user's running dev servers. In the session scratchpad, with `playwright-core` available there, run a script equivalent to:

```js
import { chromium } from 'playwright-core'
const browser = await chromium.launch({ channel: 'msedge' })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
await page.goto('http://localhost:5173')
await page.getByRole('button', { name: 'Get started →' }).click()
await page.getByRole('button', { name: 'Commentary' }).click()
await page.waitForTimeout(1500)
await page.screenshot({ path: 'commentary-desktop.png', fullPage: true })
await page.setViewportSize({ width: 390, height: 900 })
await page.screenshot({ path: 'commentary-mobile.png', fullPage: true })
const btn = page.getByRole('button', { name: /Generate/ })
console.log('generate label:', await btn.textContent())
await browser.close()
```

Expected: both screenshots show the header, the freshness banner if prices are stale, and the Task 4 entry rendered (playbook card, evidence, mean-reversion chips, narrative, themes, open-trades table, flip triggers). Do **not** click Generate in this script (it spends credit). Then ask the user to click Generate once in their browser: the button must show "Generating… (10–30 s)" and be disabled until the entry appears (Review Focus #4).

- [ ] **Step 7: Checkpoint (no commit)**

---

### Task 6: Workspace docs

**Files:**
- Modify: `C:\Users\jaeen\Downloads\Market Data\CLAUDE.md` (prose section "Key data-flow facts", outside the AUTO-GENERATED markers)

**Interfaces:**
- Consumes: final shape of Tasks 1–5.
- Produces: nothing in code.

- [ ] **Step 1: Add the data-flow bullet**

In `CLAUDE.md`, append to the "Key data-flow facts" bullet list (after the Universe ticker-list bullet, before "Shared frontend UI"):

```markdown
- **Commentary tab** (`commentaryService.js`) is the only feature that calls a paid
  API: OpenAI Responses API, `OPENAI_API_KEY` / `OPENAI_MODEL` in `backend/.env`
  (see `backend/.env.example`). It runs only on a Generate click, reads existing
  caches plus cached daily bars (SPY/QQQ + open positions via `chartDataService`),
  and appends to `backend/cache/commentary.json` — an append-only journal, never
  delete it. Rule thresholds live in `commentaryCalc.js`; the user's current
  playbook (which wins over `STRATEGY.md`) is `backend/prompts/commentary.md`.
  Backend unit tests: `npm test` in `backend/` (`node --test`).
```

- [ ] **Step 2: Regenerate the auto section**

Run (in the workspace root): `node .claude/update-claude-md.mjs`
Expected: the AUTO-GENERATED block now lists `GET /api/commentary`, `POST /api/commentary/generate`, the `Commentary` tab, `useCommentary.js`, `commentaryService.js`, and the `test` npm script.

- [ ] **Step 3: Final checkpoint (no commit)**

Run `npm test` (backend) and `npm run lint && npm run build` (frontend) one last time. Report files changed / not touched / follow-ups to the user per CLAUDE.md.

---

## Self-Review

**Spec coverage:** §2 output fields → Task 3 schema + Task 4 `computed`; §3 architecture/endpoints → Task 4; §4 prompt precedence → Task 3 `buildMessages` + Task 4 Step 1; §5 digest, mean-reversion, traction, guards → Tasks 1, 2, 4; §6 stop check → Task 2 + Task 4; §7 freshness gate → Task 1 + Task 4 (409 + override) + Task 5 banner; §8 journal (atomic, never overwrite, previous call) → Task 4; §9 UI incl. loading/empty/error/history → Task 5; §10 testing → Tasks 1–5; §11 open items → resolved (model via env, EMA from cached bars, breadth 20d+50d, ADR%); §12 risks → Review Focus.

**Known deviations from spec, intentional:** Fear & Greed dropped (yfinance cost); `stage2Relevance` and `riskTier` computed in code rather than by the model.
