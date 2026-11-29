/**
 * maBreathService.js
 * ------------------
 * Automated % Above Moving Averages (S5FD / S5TW / S5FI / S5TH) — derived
 * entirely from the Universe Data store, no separate fetch or manual entry.
 *
 * Same S&P 500 proxy as advDecService.js: the union of holdings across the
 * 11 SPDR sector ETFs (structure.sectorHoldings, built by the Universe Data
 * refresh). Each member's price + sma5/sma20/sma50/sma200 (from
 * getStocksMap()) buckets it as above/below that moving average.
 *
 * Keys map to S&P 500 breadth indicators:
 *   s5fd — % of S&P 500 above 5-day SMA
 *   s5tw — % of S&P 500 above 20-day SMA
 *   s5fi — % of S&P 500 above 50-day SMA
 *   s5th — % of S&P 500 above 200-day SMA
 *
 * Returns null until the first Universe Data refresh has populated
 * structure.sectorHoldings.
 */

import { getStocksMap, getStructure, getDataFetchedAt } from './universeService.js'

const SMA_KEYS = { s5fd: 'sma5', s5tw: 'sma20', s5fi: 'sma50', s5th: 'sma200' }

export function getMaBreath() {
  const structure = getStructure()
  if (!structure?.sectorHoldings) return null

  const symbols = new Set()
  for (const holdings of Object.values(structure.sectorHoldings)) {
    for (const h of holdings) if (h.symbol) symbols.add(h.symbol)
  }
  if (symbols.size === 0) return null

  const stocks = getStocksMap()
  const counts = { s5fd: 0, s5tw: 0, s5fi: 0, s5th: 0 }
  const totals = { s5fd: 0, s5tw: 0, s5fi: 0, s5th: 0 }

  for (const sym of symbols) {
    const st = stocks[sym]
    if (st?.price == null) continue
    for (const [key, smaKey] of Object.entries(SMA_KEYS)) {
      const sma = st[smaKey]
      if (sma == null) continue
      totals[key]++
      if (st.price > sma) counts[key]++
    }
  }

  const fetchedAt = getDataFetchedAt()
  const result = { updatedAt: fetchedAt ? new Date(fetchedAt).toISOString() : null }
  for (const key of Object.keys(SMA_KEYS)) {
    result[key] = totals[key] > 0 ? +(counts[key] / totals[key] * 100).toFixed(1) : null
  }
  return result
}
