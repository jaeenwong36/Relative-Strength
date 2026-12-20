/**
 * marketChecksCalc.js
 * -------------------
 * Pure rules behind the five-point checklist on Macro Overview — no I/O, unit-tested in
 * backend/test/marketChecksCalc.test.js. Thresholds are the constants below.
 *
 * Bars = { time (unix seconds), open, high, low, close }[], ascending.
 */
import { ema, num, nyParts, daysBetween, summarizeTrade } from './commentaryCalc.js'

export const MIN_R          = 0.5  // a trade inside ±0.5R is slippage, not a result
export const TRADE_SAMPLE   = 20   // newest meaningful trades looked at
export const MIN_WINNERS    = 9    // "more than 8" of them must be profitable
export const STALE_AFTER_DAYS = 4  // covers a holiday weekend

/** EMA9 above EMA21 on the closes. */
export function emaCross(bars) {
  const closes = bars.map((b) => b.close)
  const fast = ema(closes, 9).at(-1), slow = ema(closes, 21).at(-1)
  return fast == null || slow == null ? null : fast > slow
}

/** Monday (NY) of the week a bar belongs to. */
export function weekOf(bar) {
  const d = new Date(`${nyParts(bar.time * 1000).date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/** 21-week EMA higher this week than last. Yahoo can add a row for today inside the current week, so keep one bar per week. */
export function weeklySlope(bars) {
  const weeks = new Map(bars.map((b) => [weekOf(b), b.close]))   // later rows replace earlier ones
  const line = ema([...weeks.values()], 21)
  const now = line.at(-1), before = line.at(-2)
  return now == null || before == null ? null : now > before
}

export function isStale(bars, now) {
  const last = bars.at(-1)
  if (!last) return true
  return daysBetween(nyParts(last.time * 1000).date, nyParts(now).date) > STALE_AFTER_DAYS
}

/** P&L in R, the way the Trade Log works it out (first add × initial SL). null when it can't be known. */
export function tradeR(trade, price, today) {
  const position = summarizeTrade(trade, today)
  const firstAdd = (trade.actions ?? []).find((a) => a.type === 'add')
  const stop = num(trade.initialStopLoss ?? trade.stopLoss)   // the Trade Log saves a blank stop as 0
  if (!position.firstEntryDate || !firstAdd || !(stop > 0)) return null

  const risk = Math.abs(num(firstAdd.price) - stop) * num(firstAdd.shares)
  if (!(risk > 0)) return null

  let pnl = position.realizedPnl
  if (position.open) {
    if (price == null) return null
    const sign = position.direction === 'short' ? -1 : 1
    pnl += sign * (price - position.avgEntry) * position.shares
  }
  return { pnl, r: pnl / risk }
}

/** How many of the newest TRADE_SAMPLE meaningful trades (by entry date) made money. */
export function recentTradeCheck(trades, prices, today) {
  const newestFirst = trades
    .map((trade) => ({ trade, entered: summarizeTrade(trade, today).firstEntryDate }))
    .filter((x) => x.entered)
    .sort((a, b) => b.entered.localeCompare(a.entered))   // stable: same-day ties keep log order

  let sample = 0, winners = 0
  for (const { trade } of newestFirst) {
    const result = tradeR(trade, prices[trade.symbol], today)
    if (!result || Math.abs(result.r) < MIN_R - 1e-9) continue
    sample++
    if (result.pnl > 0) winners++
    if (sample === TRADE_SAMPLE) break
  }
  return { pass: sample < TRADE_SAMPLE ? null : winners >= MIN_WINNERS, winners, sample }
}
