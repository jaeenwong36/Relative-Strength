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
export const CUSHION_ADR_MULT         = 2         // cushioned once up ≥ 2 × ADR%
export const CUSHION_FALLBACK_PCT     = 10        // …or ≥ 10% when ADR is unknown
export const NEW_POSITION_STOP_FACTOR = 0.95      // new long stop  = low of day × 0.95
export const SHORT_STOP_FACTOR        = 1.02      // new short stop = high of day × 1.02
export const SMALL_PRICE_CUTOFF       = 10        // avg entry under $10 → bare low / high of day, no factor
export const STOP_TOLERANCE_PCT       = 0.5       // hand-entered stops won't match the rule to the cent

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

/**
 * Daily bars minus today's in-progress candle (fetch_chart_data.py folds the live
 * price into the last daily bar). Before the 16:00 ET close that candle isn't a
 * close yet, so stop checks and the down-on-volume streak must not use it.
 */
export function settledBars(bars, now) {
  const last = bars.at(-1)
  if (!last) return bars
  const { date, minutes } = nyParts(now)
  const partial = nyParts(last.time * 1000).date === date && minutes < CLOSE_MINUTES
  return partial ? bars.slice(0, -1) : bars
}

/** `streakBars` (default: all bars) feeds the down-on-volume streak; price stats use `bars`. */
export function indexSnapshot(symbol, bars, streakBars = bars) {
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
    downOnVolumeStreak: downOnVolumeStreak(streakBars),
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
    // The Trade Log UI saves a blank stop/price as 0, so 0 means "not set".
    loggedStop: num(trade.stopLoss) || null, manualPrice: num(trade.currentPrice) || null,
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
export function stopCheck({ direction, cushioned, loggedStop, entryDayLow, entryDayHigh, entryPrice, lastClose, ema10, ema21 }) {
  const long = direction !== 'short'

  if (!cushioned) {
    // Longs: low of day × 0.95. Shorts: high of day × 1.02. Priced under $10 (avg entry): the bare low / high of day.
    const small  = entryPrice != null && entryPrice < SMALL_PRICE_CUTOFF
    const factor = small ? 1 : long ? NEW_POSITION_STOP_FACTOR : SHORT_STOP_FACTOR
    const ruleText = `${long ? 'Low' : 'High'} of day${factor === 1 ? '' : ` × ${factor}`}`
    const ref = long ? entryDayLow : entryDayHigh
    if (ref == null) return { mode: 'new', ruleText, ruleStop: null, status: 'unknown', note: 'entry-day bar not found' }
    const ruleStop = +(ref * factor).toFixed(2)
    const tol    = STOP_TOLERANCE_PCT / 100
    const looser = loggedStop == null
      || (long ? loggedStop < ruleStop * (1 - tol) : loggedStop > ruleStop * (1 + tol))
    const note = loggedStop == null ? 'no stop logged'
      : looser ? `logged stop ${loggedStop} is looser than rule ${ruleStop}` : 'stop within rule'
    return { mode: 'new', ruleText, ruleStop, status: looser ? 'watch' : 'ok', note }
  }

  const ruleText = `${long ? 'Close under' : 'Close above'} the 10/21 EMA`
  if (lastClose == null || ema10 == null || ema21 == null)
    return { mode: 'cushioned', ruleText, status: 'unknown', note: 'not enough daily bars for 10/21 EMA' }
  const lost   = (ma) => (long ? lastClose < ma : lastClose > ma)
  const lost10 = lost(ema10), lost21 = lost(ema21)
  const status = lost10 && lost21 ? 'act' : lost10 || lost21 ? 'watch' : 'ok'
  const note = status === 'act' ? 'closed through both the 10 and 21 EMA — exit signal'
    : lost10 ? 'closed through the 10 EMA, 21 EMA still holding'
    : lost21 ? 'closed through the 21 EMA'
    : 'holding the 10/21 EMA'
  return { mode: 'cushioned', ruleText, status, note, ema10: +ema10.toFixed(2), ema21: +ema21.toFixed(2) }
}

/**
 * symbol → minimal group label for the UI ("SMH" → "Semiconductors").
 * ETF themes win, then sector-ETF names, then a stock's industry (text after the
 * "Sector: " prefix) or sector. Symbols with no label are simply absent.
 */
export function symbolLabels({ themes, sectors, openPositions } = {}) {
  const labels = {}
  const put = (symbol, label) => { if (symbol && label && !labels[symbol]) labels[symbol] = label }
  for (const t of [...(themes?.top ?? []), ...(themes?.bottom ?? [])]) put(t.symbol, t.theme)
  for (const s of sectors ?? []) put(s.symbol, s.name)
  for (const p of openPositions ?? []) put(p.symbol, p.industry?.split(': ').pop().trim() || p.sector)
  return labels
}

/** Did a yfinance/Yahoo fetch fail because we're being rate limited? (Generate aborts before OpenAI.) */
export function isRateLimitError(err) {
  const msg = typeof err === 'string' ? err : err?.message ?? ''
  return /too many requests|rate.?limit|\b429\b/i.test(msg)
}
