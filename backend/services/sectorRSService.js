/**
 * sectorRSService.js
 * ------------------
 * Assembles the Sector Strength view from the shared Universe store — NO yfinance,
 * NO rate limiter. The Universe Data refresh fetches every sector-ETF + holding
 * metric and the ETF structure (full SSGA holdings per sector). Here we just shape
 * that into the { sectors, holdings } payload the frontend already expects.
 *
 * Only as fresh as the last Universe Data refresh; empty until the first refresh
 * writes `structure` into universe.json.
 */

import { getStocksMap, getStructure, getDataFetchedAt } from './universeService.js'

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
  if (!structure?.sectors) return null

  const order    = structure.sectorOrder ?? Object.keys(structure.sectors)
  const sectors  = {}
  const holdings = {}
  for (const sym of order) {
    const meta = structure.sectors[sym]
    if (!meta) continue
    const m = pickMetrics(stocks[sym])
    if (sym === 'SPY') { m.rsSts = 1.0; m.rsThrust = 100.0 }  // benchmark = neutral by definition
    sectors[sym] = { symbol: sym, name: meta.name, ...m }

    const hold = structure.sectorHoldings?.[sym]
    if (hold) {
      holdings[sym] = hold.map(h => ({
        symbol: h.symbol, name: h.name, weight: h.weight, ...pickMetrics(stocks[h.symbol]),
      }))
    }
  }

  const at = getDataFetchedAt()
  return { sectors, holdings, fetchedAt: at ? new Date(at).toISOString() : null }
}

export async function getSectorRS() {
  const data = assemble()
  if (data) return { data, fetchedAt: getDataFetchedAt(), cached: true }
  return { data: null, fetchedAt: null, cached: false }
}

export async function refreshSectorRS() {
  // No fetch — just re-shape the current Universe store.
  return { data: assemble(), fetchedAt: getDataFetchedAt(), error: null }
}
