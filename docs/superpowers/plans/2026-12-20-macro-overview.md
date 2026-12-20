# Macro Overview Revamp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Macro Overview tab into one page: three summary boxes, ticker cards six across, then Breadth, Sector leadership and Industry ETF panels.

**Architecture:** One new backend endpoint (`GET /api/market-checks`) computes the five checks from existing services. Everything else is the frontend reading existing endpoints; card and panel figures are pure functions in `frontend/src/lib/macroStats.js`.

**Tech Stack:** Node 24 ESM + Express 5, React 19 + Vite + Tailwind 3, lightweight-charts, `node --test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-20-macro-overview-design.md` — read it too.

All paths are relative to `market-dashboard/`.

## Global Constraints

- Reuse existing data only: no new data source, no change to the Python fetch scripts, no new dependency.
- Keep the current tickers, sections, mini candle charts and click-to-open chart popup.
- Keep the dark style (`gray-900` page, `gray-800` cards), Inter + JetBrains Mono; emerald/red only for up/down and pass/fail; blue for links.
- Manual refresh: the tab never starts a Universe pull or a Stockbee refresh.
- A missing value shows "—" with the reason, never a zero, a tick or a cross.
- At most 4 chart requests in flight at once.
- Tests never call Yahoo and never write to `backend/cache/`.
- No git commits unless the user asks. Do not restart the user's running servers; ask them to.

## Review Focus

1. Yahoo rate-limited or serving old cached bars: the EMA checks go grey, never green (Task 2).
2. Weekly bars carrying an extra row for today inside the current week: the slope still compares this week with last week (Task 1).
3. An open trade with no price anywhere (a leveraged ETF while rate-limited): it is skipped, not counted as a loss (Task 1).
4. A Universe refresh run pre-market or at the weekend: sector/theme vs RSP covers matching dates (Task 3).
5. A blank initial SL, which the Trade Log saves as `0`: the trade has no R and is skipped (Task 1).

---

### Task 1: Check calculations

**Files:**
- Create: `backend/services/marketChecksCalc.js`
- Test: `backend/test/marketChecksCalc.test.js`

**Interfaces:**
- Consumes from `commentaryCalc.js`: `ema(values, period)`, `num(v)` (blank → null), `nyParts(instantMs)`, `daysBetween(a, b)`, `summarizeTrade(trade, today)` → `{ open, shares, avgEntry, firstEntryDate, realizedPnl, direction }`.
- Bars are `{ time (unix seconds), open, high, low, close }[]`, ascending.
- Produces:
  - `MIN_R = 0.5`, `TRADE_SAMPLE = 20`, `MIN_WINNERS = 9`
  - `emaCross(bars): boolean|null` — EMA9 of closes > EMA21; null under 21 bars
  - `weeklySlope(bars): boolean|null` — keep only the last bar of each Monday-based NY week, then last EMA21 > previous EMA21; null under 22 weeks
  - `isStale(bars, now): boolean` — no bars, or last bar more than 4 calendar days before today (NY)
  - `tradeR(trade, price, today): { pnl, r } | null`
  - `recentTradeCheck(trades, prices, today): { pass: boolean|null, winners, sample }` where `prices` is `{ SYMBOL: number }`

- [ ] **Step 1: Write the failing tests**

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emaCross, weeklySlope, isStale, tradeR, recentTradeCheck } from '../services/marketChecksCalc.js'

const DAY = 86400
const bars = (closes, start = '2026-01-05', step = 1) => closes.map((c, i) => ({
  time: Date.parse(`${start}T05:00:00Z`) / 1000 + i * step * DAY, open: c, high: c + 1, low: c - 1, close: c,
}))
const up = (n) => Array.from({ length: n }, (_, i) => 100 + i)
const trade = (exit, { date = '2026-03-02', stop = 90, initial = stop, symbol = 'AAA', direction = 'long' } = {}) => ({
  symbol, direction, stopLoss: stop, initialStopLoss: initial,
  actions: [
    { type: 'add', date, price: 100, shares: 10 },
    ...(exit == null ? [] : [{ type: 'close', date, price: exit, shares: 10 }]),
  ],
})

test('emaCross: rising true, falling false, short history null', () => {
  assert.equal(emaCross(bars(up(60))), true)
  assert.equal(emaCross(bars(up(60).reverse())), false)
  assert.equal(emaCross(bars(up(20))), null)
})

test('weeklySlope: rising, falling, short history', () => {
  assert.equal(weeklySlope(bars(up(30), '2026-01-05', 7)), true)
  assert.equal(weeklySlope(bars(up(30).reverse(), '2026-01-05', 7)), false)
  assert.equal(weeklySlope(bars(up(21), '2026-01-05', 7)), null)
})

test('weeklySlope: an extra row in the current week replaces that week', () => {
  const weekly = bars(up(30), '2026-01-05', 7)
  const extra = { ...weekly.at(-1), time: weekly.at(-1).time + DAY, close: 1 }
  assert.equal(weeklySlope([...weekly, extra]), false)
})

test('isStale: 3 days old is fresh, 10 days old is stale, empty is stale', () => {
  assert.equal(isStale(bars([1], '2026-12-18'), new Date('2026-12-21T15:00:00Z')), false)
  assert.equal(isStale(bars([1], '2026-12-11'), new Date('2026-12-21T15:00:00Z')), true)
  assert.equal(isStale([], new Date()), true)
})

test('tradeR: closed long, open trade, short', () => {
  assert.equal(tradeR(trade(106), null, '2026-04-01').r, 0.6)
  assert.equal(tradeR(trade(null), 95, '2026-04-01').r, -0.5)
  assert.equal(tradeR(trade(94, { stop: 110, direction: 'short' }), null, '2026-04-01').r, 0.6)
})

test('tradeR: blank or zero initial SL, or an open trade without a price, has no R', () => {
  assert.equal(tradeR(trade(106, { initial: '' }), null, '2026-04-01'), null)
  assert.equal(tradeR(trade(106, { initial: 0 }), null, '2026-04-01'), null)
  assert.equal(tradeR(trade(null), null, '2026-04-01'), null)
})

test('tradeR: falls back to stopLoss only when initialStopLoss is absent', () => {
  const t = trade(106); delete t.initialStopLoss
  assert.equal(tradeR(t, null, '2026-04-01').r, 0.6)
})

const many = (n, exit, date) => Array.from({ length: n }, () => trade(exit, { date }))

test('recentTradeCheck: 9 winners of 20 passes, 8 fails', () => {
  assert.deepEqual(recentTradeCheck([...many(9, 110), ...many(11, 90)], {}, '2026-04-01'), { pass: true, winners: 9, sample: 20 })
  assert.equal(recentTradeCheck([...many(8, 110), ...many(12, 90)], {}, '2026-04-01').pass, false)
})

test('recentTradeCheck: scratches are skipped and it reaches further back, newest entry first', () => {
  const list = [
    ...many(10, 110, '2026-01-05'),        // oldest, listed first on purpose
    ...many(5, 102, '2026-03-20'),         // +0.2R scratches
    ...many(20, 90, '2026-03-10'),         // the 20 newest meaningful trades, all losers
  ]
  assert.deepEqual(recentTradeCheck(list, {}, '2026-04-01'), { pass: false, winners: 0, sample: 20 })
})

test('recentTradeCheck: fewer than 20 meaningful trades is unknown', () => {
  assert.deepEqual(recentTradeCheck(many(19, 110), {}, '2026-04-01'), { pass: null, winners: 19, sample: 19 })
})
```

- [ ] **Step 2: Run to verify failure** — `cd backend && node --test test/marketChecksCalc.test.js`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement the module.** Notes the tests do not settle:
  - Initial stop is `num(trade.initialStopLoss ?? trade.stopLoss)`; it must be > 0.
  - Risk = `|first add price − stop| × first add shares`, where "first add" is `actions.find(a => a.type === 'add')`, as in the Trade Log's `tradeInitialR`.
  - P&L = `realizedPnl`, plus `sign × (price − avgEntry) × shares` when open.
  - `|r| >= MIN_R - 1e-9` counts; winner means `pnl > 0`.
  - Sort by `firstEntryDate` descending with a stable sort, so same-day ties keep log order.

- [ ] **Step 4: Run to verify pass** — same command. Expected: all tests pass.

---

### Task 2: Checks service and endpoint

**Files:**
- Create: `backend/services/marketChecksService.js`
- Modify: `backend/server.js` (import; route beside `/api/ma-breadth`)
- Test: `backend/test/marketChecksService.test.js`

**Interfaces:**
- Consumes: Task 1; `getChartData(symbol, interval)` → `{ data, stale? }` (throws when nothing cached); `getTrades()`; `getStocksMap()`, `getDataFetchedAt()`; `isRateLimitError(err)` from `commentaryCalc.js`.
- Produces: `getMarketChecks({ now, fetchBars, trades, stocks, pricesAt } = {})`, each defaulting to the real service, resolving to
  `{ items: [{ id, label, pass: boolean|null, detail: string|null }], score, asOf: 'YYYY-MM-DD'|null, pricesAsOf: ISO|null }`.
- `GET /api/market-checks` returns that object; 500 `{ error }` on failure.

Item ids and labels, in order:

| id | label |
|---|---|
| `spy-daily` | `SPY 9 EMA above 21 EMA (daily)` |
| `qqq-daily` | `QQQ 9 EMA above 21 EMA (daily)` |
| `spy-weekly` | `SPY 21-week EMA rising` |
| `qqq-weekly` | `QQQ 21-week EMA rising` |
| `trades` | `9+ of last 20 meaningful trades profitable` |

Rules: `score` counts `pass === true`. Daily bars use interval `'1d'`, weekly `'1w'`. If a symbol's fetch throws or returns `stale: true`, its item is `pass: null`, detail `Yahoo unavailable`; if its daily bars are `isStale`, both its items are `null`, detail `price data is old`. `trades` detail is `n of 20`, or `only n meaningful trades`. Open-trade price: `stocks[sym].price`, else last daily close (not for stale results), else `num(trade.currentPrice)`. Fetch sequentially; after a rate-limit error make no more price fetches.

- [ ] **Step 1: Write the failing tests** (reuse `bars`/`up`/`trade` helpers copied from Task 1's test)

```js
const NOW = new Date('2026-12-21T15:00:00Z')
const fresh = (interval) => interval === '1w'
  ? { data: bars(up(30), '2026-06-01', 7) }
  : { data: bars(up(60), '2026-10-22') }          // last bar 2026-12-20
const run = (over = {}) => getMarketChecks({
  now: NOW, fetchBars: async (_s, i) => fresh(i), trades: [], stocks: {}, pricesAt: null, ...over,
})
const byId = (res) => Object.fromEntries(res.items.map((i) => [i.id, i]))

test('rising market with no trades: 4 passes, trades unknown', async () => {
  const res = await run()
  assert.equal(res.score, 4)
  assert.equal(byId(res).trades.pass, null)
  assert.equal(byId(res).trades.detail, 'only 0 meaningful trades')
})

test('a failed or stale fetch greys that symbol only', async () => {
  const failed = byId(await run({ fetchBars: async (s, i) => { if (s === 'QQQ') throw new Error('x'); return fresh(i) } }))
  assert.equal(failed['qqq-daily'].pass, null)
  assert.equal(failed['qqq-weekly'].detail, 'Yahoo unavailable')
  assert.equal(failed['spy-daily'].pass, true)
  const stale = await run({ fetchBars: async (_s, i) => ({ ...fresh(i), stale: true }) })
  assert.equal(stale.score, 0)
})

test('old daily bars are never a tick', async () => {
  const res = await run({ fetchBars: async (_s, i) => i === '1w' ? fresh(i) : { data: bars(up(60), '2026-10-01') } })
  assert.equal(res.score, 0)
  assert.equal(byId(res)['spy-weekly'].detail, 'price data is old')
})

test('open trade priced from the Universe store without a fetch', async () => {
  const asked = []
  await run({ trades: [trade(null)], stocks: { AAA: { price: 120 } },
    fetchBars: async (s, i) => { asked.push(s); return fresh(i) } })
  assert.ok(!asked.includes('AAA'))
})

test('after a rate limit no more price fetches are made', async () => {
  const asked = []
  await run({ trades: [trade(null, { symbol: 'AAA' }), trade(null, { symbol: 'BBB' })],
    fetchBars: async (s, i) => { asked.push(s); if (s === 'AAA') throw new Error('Too Many Requests'); return fresh(i) } })
  assert.ok(!asked.includes('BBB'))
})
```

- [ ] **Step 2: Run to verify failure** — `cd backend && node --test test/marketChecksService.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the service and add the route.**
- [ ] **Step 4: Run all backend tests** — `cd backend && npm test`. Expected: all pass, including the existing ones.

---

### Task 3: Card and panel figures

**Files:**
- Create: `frontend/src/lib/macroStats.js` (no imports)
- Test: `frontend/test/macroStats.test.js`
- Modify: `frontend/package.json` (add `"test": "node --test"`)

**Interfaces — produces:**
- `asOfDate(fetchedAtIso): string` — New York date; before 09:30 ET, the previous day
- `perf1mPct(bars, asOf?): number|null` — % change over 21 sessions, ending at the last bar on or before `asOf`
- `relPerf1m(bars, rspBars, asOf?): number|null` — percentage points; both sides use the close on or before the same two RSP dates (RSP's last and 21 bars earlier)
- `atrIndex(bars): number|null` — `((close − SMA50) / SMA50 × 100) / ATR14%`, ATR14% = mean true range of the last 14 bars ÷ close × 100; null under 50 bars. Same formula as `calc_extension` in `fetch_sector_data.py`.
- `rankSectors(sectors, rspPct): { top, bottom }` — 4 and 2 rows, each the input row plus `rel = perf1m − rspPct`
- `rankThemes(themes, rspPct): { top, best, strongest, weakest }` — top 5 by `rel`; `best = top[0] ?? null`; strongest/weakest by `perf1d`

- [ ] **Step 1: Write the failing tests**

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asOfDate, perf1mPct, relPerf1m, atrIndex, rankSectors, rankThemes } from '../src/lib/macroStats.js'

const bars = (closes, start = '2026-01-05') => closes.map((c, i) => ({
  time: Date.parse(`${start}T05:00:00Z`) / 1000 + i * 86400, high: c + 1, low: c - 1, close: c,
}))
const month = (a, b) => bars([a, ...Array(20).fill(a), b])   // 22 bars

test('asOfDate: after the open is that day, pre-market is the day before', () => {
  assert.equal(asOfDate('2026-12-18T21:30:00Z'), '2026-12-18')
  assert.equal(asOfDate('2026-12-20T13:44:00Z'), '2026-12-19')   // 08:44 ET
})

test('perf1mPct: 21 sessions back, null when short, honours asOf', () => {
  assert.equal(Math.round(perf1mPct(month(100, 110))), 10)
  assert.equal(perf1mPct(bars(Array(21).fill(1))), null)
  assert.equal(Math.round(perf1mPct([...month(100, 110), ...bars([500], '2026-03-01')], '2026-01-26')), 10)
})

test('relPerf1m: difference in points, aligned by date', () => {
  assert.equal(Math.round(relPerf1m(month(100, 110), month(100, 104))), 6)
  assert.equal(relPerf1m(month(100, 104), month(100, 104)), 0)
  // the asset trades one day longer than RSP (crypto weekend): the extra bar is ignored
  assert.equal(Math.round(relPerf1m([...month(100, 110), ...bars([999], '2026-01-27')], month(100, 104))), 6)
})

test('atrIndex: flat is 0, a jump matches the Ext formula, short history null', () => {
  assert.equal(atrIndex(bars(Array(60).fill(100))), 0)
  assert.ok(Math.abs(atrIndex(bars([...Array(59).fill(100), 110])) - 4.0708) < 0.001)
  assert.equal(atrIndex(bars(Array(49).fill(100))), null)
})

const row = (symbol, perf1m, perf1d = 0) => ({ symbol, perf1m, perf1d })

test('rankSectors: top 4, bottom 2, SPY and missing values left out', () => {
  const s = Object.fromEntries([row('SPY', 99), row('A', 8), row('B', 6), row('C', 4), row('D', 2),
    row('E', 0), row('F', -2), row('G', -4), row('H', null)].map((r) => [r.symbol, r]))
  const { top, bottom } = rankSectors(s, 1)
  assert.deepEqual(top.map((r) => r.symbol), ['A', 'B', 'C', 'D'])
  assert.deepEqual(bottom.map((r) => r.symbol), ['F', 'G'])
  assert.equal(top[0].rel, 7)
})

test('rankThemes: top 5, leader, today strongest and weakest', () => {
  const t = Object.fromEntries([row('A', 8, -3), row('B', 6, 5), row('C', 4), row('D', 2), row('E', 1), row('F', 0)]
    .map((r) => [r.symbol, r]))
  const res = rankThemes(t, 0)
  assert.equal(res.top.length, 5)
  assert.equal(res.best.symbol, 'A')
  assert.equal(res.strongest.symbol, 'B')
  assert.equal(res.weakest.symbol, 'A')
  assert.equal(rankThemes({}, 0).best, null)
})
```

- [ ] **Step 2: Run to verify failure** — `cd frontend && npm test`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the module.** `rankSectors` excludes `SPY`; `bottom` never repeats a row from `top`; both return empty lists when `rspPct` is null.
- [ ] **Step 4: Run to verify pass** — `cd frontend && npm test && npm run lint`. Expected: tests pass, no lint errors.

---

### Task 4: Ticker cards, six across

**Files:**
- Create: `frontend/src/lib/fetchQueue.js`, `frontend/test/fetchQueue.test.js`, `frontend/src/hooks/useMacroData.js`
- Modify: `frontend/src/components/TickerCard.jsx`, `frontend/src/components/tabs/MacroOverview.jsx`

**Interfaces:**
- Consumes: `relPerf1m`, `atrIndex` (Task 3).
- Produces: `createQueue(max)` → `run(task: () => Promise<T>): Promise<T>`; `chartQueue = createQueue(4)`; `useMacroData()` → `{ rspBars, reload }`; `TickerCard` gains prop `rspBars`.

- [ ] **Step 1: Write the failing test**

```js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createQueue } from '../src/lib/fetchQueue.js'

test('never more than max in flight; a rejection frees its slot', async () => {
  const run = createQueue(4)
  let live = 0, peak = 0
  const job = (i) => run(async () => {
    peak = Math.max(peak, ++live)
    await new Promise((r) => setTimeout(r, 5))
    live--
    if (i % 3 === 0) throw new Error('x')
    return i
  })
  const out = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => job(i)))
  assert.equal(peak, 4)
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 8)
})
```

- [ ] **Step 2: Run to verify failure** — `cd frontend && npm test`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the queue.**
- [ ] **Step 4: Cards.** `CandleMiniChart` fetches through `chartQueue` (same URL as today, `period=3mo`), reports the bars via `onBars`, and ignores a reply that lands after unmount. Under the 1D/1W/YTD row add two lines: `1M / RSP` (signed, 1 decimal, `%`) and `ATR index` (2 decimals) with a thin bar, centre tick at 0, marker at the value clamped to ±8. "—" while loading or when null.
- [ ] **Step 5: Grid.** `useMacroData` fetches RSP's bars (`symbol=RSP&interval=1d&period=3mo`, through `chartQueue`) and refetches on `reload` and `useOnActivate`. `CARD_COLS` becomes `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6`. The tab's Refresh button also calls `reload`.
- [ ] **Step 6: Verify** — `cd frontend && npm test && npm run lint && npm run build`. Expected: all pass (one existing lint warning in `Universe.jsx`).

---

### Task 5: Top boxes, bottom panels, wiring

**Files:**
- Create: `frontend/src/components/macro/TopBoxes.jsx`, `frontend/src/components/macro/Panels.jsx`
- Modify: `frontend/src/hooks/useMacroData.js`, `frontend/src/components/tabs/MacroOverview.jsx`, `frontend/src/App.jsx` (render `<Tab openTab={openTab} />`), `../CLAUDE.md`

**Interfaces:**
- `useMacroData()` → `{ rspBars, checks, themes, sectors, breadth, maBreadth, reload }`; each is null until loaded or on failure, and one failing does not block the others. Sources:
  `/api/market-checks` → Task 2 object; `/api/theme-tracker` → `data.{themes, fetchedAt}`; `/api/sector-rs` → `data.{sectors, fetchedAt}`; `/api/secondary-breadth` → `{ data: { perf, date }, history: [{ date, perf }] newest first }`; `/api/ma-breadth` → `{ updatedAt, s5fd, s5tw, s5fi, s5th } | null`.
- `<TopBoxes checks leader maBreadth />`; `<Panels breadth sectorRank themeRank dates onOpenTab />`.
- Sector and theme ranks pass `perf1mPct(rspBars, asOfDate(fetchedAt))` as `rspPct`.

Content:
- **Checklist:** heading `Checklist n/5`; per item a green tick, red cross or grey "—" (drawn SVG, with `aria-label`), the label and detail; underneath, the dates of the bars (`asOf`) and trade prices (`pricesAsOf`).
- **MA Breadth** shows its `updatedAt` date, and **Leadership** the Universe data date.
- **Leadership:** `SYMBOL · theme`, `+x.x% vs RSP over 1M`, `Today +x.x%`.
- **MA Breadth:** `% above 5 / 20 / 50 / 200-day` with `s5fd, s5tw, s5fi, s5th`.
- **Breadth panel:** SPX = `perf.spValue`, day % from `history[0]` vs `history[1]` `spValue`. Rows: `Daily ±4%` (`up4Today/down4Today`), `Quarter ±25%`, `34 days ±13%` (`up13In34Days/down13In34Days`), `Month ±25%`, `Month ±50%`, each with a green/red balance bar. `5D ratio`, `10D ratio` with change from `history[1]`; `Above 40-day average` (`t2108`) with change.
- **Sector leadership:** columns Sector, Session, 1M / RSP, Thrust (`rsThrust`); top 4 then bottom 2 with a divider.
- **Industry ETFs:** columns ETF + theme, Session, 1M / RSP, Thrust; footer `Session strongest` / `Session weakest`.
- Each panel: data date in its heading and an `Explore` link to `breadth`, `sector-rs` or `theme-tracker`.
- Empty states: `Run a Universe refresh` (sector, industry, MA breadth); `Refresh the Stockbee data in Breadth Indicators` (breadth).

- [ ] **Step 1: Extend the hook and build the two components; place TopBoxes above the ticker sections and Panels below them** (three equal columns from `xl`, stacked below).
- [ ] **Step 2: Verify** — `cd frontend && npm test && npm run lint && npm run build`.
- [ ] **Step 3: Browser check with a mocked API** (playwright-core, `channel: 'msedge'`, route `**/api/**` so nothing reaches Yahoo or the trade log), viewport 2000px wide. Expected: 5 checklist rows; 6 cards in the first row; three panels side by side; each `Explore` switches tab; no page errors. Repeat with every panel endpoint returning empty: the empty-state text shows and no tick or cross appears. Look at the screenshot.
- [ ] **Step 4: Update `CLAUDE.md`** (prose section): Macro Overview reads cached endpoints through `useMacroData` (refetch on tab activate); the five check rules live in `backend/services/marketChecksCalc.js`; chart requests go through `lib/fetchQueue.js`.
- [ ] **Step 5: Ask the user to restart `npm run dev`** (the backend does not auto-reload), then confirm `GET /api/market-checks` answers on the running backend.
