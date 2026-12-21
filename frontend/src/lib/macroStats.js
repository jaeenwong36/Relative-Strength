// Figures for the Macro Overview cards and panels. Pure, no imports — tested in test/macroStats.test.js.
// Bars = { time (unix seconds), high, low, close }[], ascending.

const SESSIONS_1M = 21   // same look-back as perf1m in the Universe store

const NY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

function nyParts(instant) {
  const p = Object.fromEntries(NY.formatToParts(instant).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour * 60 + +p.minute }
}

// The bar's trading date in its own market. Daily bars are stamped at the exchange's midnight (UTC for
// crypto, HKT for Hang Seng…), so half a day later is that same date in UTC for every exchange.
const barDate = (bar) => new Date((bar.time + 43_200) * 1000).toISOString().slice(0, 10)
const lastIndexOn = (bars, date) => (date ? bars.findLastIndex((b) => barDate(b) <= date) : bars.length - 1)

/** The session a Universe snapshot describes: before the 09:30 open it is still the previous day's. */
export function asOfDate(fetchedAtIso) {
  if (!fetchedAtIso) return undefined
  const at = new Date(fetchedAtIso)
  const { date, minutes } = nyParts(at)
  return minutes < 9 * 60 + 30 ? nyParts(at - 86_400_000).date : date
}

/** % change over 21 sessions, ending at the last bar on or before `asOf`. */
export function perf1mPct(bars, asOf) {
  if (!bars?.length) return null
  const end = lastIndexOn(bars, asOf)
  return end < SESSIONS_1M ? null : (bars[end].close / bars[end - SESSIONS_1M].close - 1) * 100
}

/**
 * 1M % minus RSP's, in points. Both sides are read on RSP's two dates, so 7-day markets line up,
 * and the window ends where both have data, so an older card is never set against a newer RSP.
 */
export function relPerf1m(bars, rspBars, asOf) {
  if (!bars?.length || !rspBars?.length) return null
  const last = barDate(bars.at(-1))
  const end = lastIndexOn(rspBars, asOf && asOf < last ? asOf : last)
  if (end < SESSIONS_1M) return null
  const closeOn = (date) => bars[lastIndexOn(bars, date)]?.close ?? null
  const from = closeOn(barDate(rspBars[end - SESSIONS_1M]))
  const to   = closeOn(barDate(rspBars[end]))
  if (from == null || to == null) return null
  return (to / from - 1) * 100 - (rspBars[end].close / rspBars[end - SESSIONS_1M].close - 1) * 100
}

/** ATR units from the 50-day average — same formula as calc_extension ("Ext") in fetch_sector_data.py. */
export function atrIndex(bars) {
  if (!bars || bars.length < 50) return null
  const close = bars.at(-1).close
  const sma50 = bars.slice(-50).reduce((s, b) => s + b.close, 0) / 50
  const ranges = bars.slice(-15).slice(1).map((b, i) => {
    const prev = bars[bars.length - 15 + i].close
    return Math.max(b.high, prev) - Math.min(b.low, prev)
  })
  const atrPct = ranges.reduce((s, r) => s + r, 0) / ranges.length / close * 100
  return atrPct ? ((close - sma50) / sma50 * 100) / atrPct : null
}

/** Why a ranked panel has no rows. `undefined` = still loading, `null` = nothing came back. */
export function panelReason(source, rspBars, rspPct) {
  if (source === undefined || rspBars === undefined) return 'Loading…'
  if (source === null) return 'Run a Universe refresh'
  if (rspBars === null) return 'No RSP prices from Yahoo'
  return rspPct == null ? 'No RSP prices for that date' : 'Nothing to rank'
}

const ranked = (rows, rspPct) => (rspPct == null ? [] : Object.values(rows ?? {})
  .filter((r) => r.perf1m != null)
  .map((r) => ({ ...r, rel: r.perf1m - rspPct }))
  .sort((a, b) => b.rel - a.rel))

export function rankSectors(sectors, rspPct) {
  const rows = ranked(sectors, rspPct).filter((r) => r.symbol !== 'SPY')
  return { top: rows.slice(0, 4), bottom: rows.slice(Math.max(4, rows.length - 2)) }
}

export function rankThemes(themes, rspPct) {
  const rows  = ranked(themes, rspPct)
  const today = rows.filter((r) => r.perf1d != null).sort((a, b) => b.perf1d - a.perf1d)
  return { top: rows.slice(0, 5), best: rows[0] ?? null, strongest: today[0] ?? null, weakest: today.at(-1) ?? null }
}
