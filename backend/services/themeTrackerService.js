/**
 * themeTrackerService.js
 * ----------------------
 * Assembles the Theme Tracker view from the shared Universe store — NO yfinance,
 * NO rate limiter. The Universe Data refresh is the single heavy pull: it fetches
 * every theme-ETF + holding metric and the ETF structure (AUM filter + full,
 * all-issuer holdings). Here we just shape that into the { themes, holdings }
 * payload the frontend already expects.
 *
 * Note: the view is only as fresh as the last Universe Data refresh, and is empty
 * until the first refresh writes `structure` into universe.json.
 */

import { getStocksMap, getStructure, getDataFetchedAt } from './universeService.js'

// The per-symbol fields every theme/holding row carries (from the store).
const METRIC_KEYS = [
  'price', 'perf1d', 'perf1w', 'perf1m', 'perfYtd',
  'extension', 'adrPct', 'rsSts', 'rsThrust', 'rs1m', 'sma50', 'atr14Pct', 'rsRatio22',
]

function pickMetrics(s) {
  const o = {}
  for (const k of METRIC_KEYS) o[k] = s ? (s[k] ?? null) : null
  return o
}

function assemble() {
  const stocks    = getStocksMap()
  const structure = getStructure()
  if (!structure?.themes) return null

  const themes   = {}
  const holdings = {}
  for (const [sym, t] of Object.entries(structure.themes)) {
    const s = stocks[sym]
    if (!s || s.price == null) continue        // mirror old output: skip ETFs with no price
    themes[sym]   = { symbol: sym, name: t.name, theme: t.theme, aum: t.aum, ...pickMetrics(s) }
    holdings[sym] = (structure.themeHoldings?.[sym] ?? []).map(h => ({
      symbol: h.symbol, name: h.name, weight: h.weight, ...pickMetrics(stocks[h.symbol]),
    }))
  }

  const at = getDataFetchedAt()
  return { themes, holdings, fetchedAt: at ? new Date(at).toISOString() : null }
}

export async function getThemeTracker() {
  const data = assemble()
  if (data) return { data, fetchedAt: getDataFetchedAt(), cached: true }
  return { data: null, fetchedAt: null, cached: false }
}

export async function refreshThemeTracker() {
  // No fetch — just re-shape the current Universe store.
  return { data: assemble(), fetchedAt: getDataFetchedAt(), error: null }
}
