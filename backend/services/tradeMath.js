/**
 * tradeMath.js
 * ------------
 * Small pure helpers shared by the Macro Overview checklist
 * (marketChecksCalc.js / marketChecksService.js): New York calendar parts, EMA,
 * trade-log walking and rate-limit detection. No I/O.
 * Tests: backend/test/tradeMath.test.js.
 */

const NY_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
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

export function daysBetween(a, b) {
  return Math.round((noonUtc(b) - noonUtc(a)) / 86_400_000)
}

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

/** Did a yfinance/Yahoo fetch fail because we're being rate limited? */
export function isRateLimitError(err) {
  const msg = typeof err === 'string' ? err : err?.message ?? ''
  return /too many requests|rate.?limit|\b429\b/i.test(msg)
}
