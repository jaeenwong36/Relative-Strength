/**
 * advDecService.js
 * ----------------
 * Automated S&P 500 Advance/Decline — derived entirely from the Universe Data
 * store, no separate fetch or manual entry.
 *
 * The S&P 500 "universe" is the union of holdings across the 11 SPDR sector
 * ETFs (structure.sectorHoldings, built by the Universe Data refresh — see
 * sectorRSService.js for the same source). Each member's perf1d (1-day %
 * change, from getStocksMap()) buckets it as advancing / declining /
 * unchanged.
 *
 * Returns null until the first Universe Data refresh has populated
 * structure.sectorHoldings.
 */

import { getStocksMap, getStructure, getDataFetchedAt } from './universeService.js'

/**
 * Returns the current S&P 500 advance/decline breakdown, or null if the
 * Universe Data store doesn't have sector holdings yet.
 */
export function getAdvDec() {
  const structure = getStructure()
  if (!structure?.sectorHoldings) return null

  const symbols = new Set()
  for (const holdings of Object.values(structure.sectorHoldings)) {
    for (const h of holdings) if (h.symbol) symbols.add(h.symbol)
  }
  if (symbols.size === 0) return null

  const stocks = getStocksMap()
  let advancing = 0, declining = 0, unchanged = 0, total = 0
  for (const sym of symbols) {
    const perf1d = stocks[sym]?.perf1d
    if (perf1d == null) continue
    total++
    if (perf1d > 0)      advancing++
    else if (perf1d < 0) declining++
    else                 unchanged++
  }
  if (total === 0) return null

  const fetchedAt = getDataFetchedAt()
  return {
    advancing,
    declining,
    unchanged,
    total,
    universeCount: symbols.size,
    ratio:        declining > 0 ? +(advancing / declining).toFixed(2) : null,
    pctAdvancing: +(advancing / total * 100).toFixed(1),
    pctDeclining: +(declining / total * 100).toFixed(1),
    pctUnchanged: +(unchanged / total * 100).toFixed(1),
    updatedAt:    fetchedAt ? new Date(fetchedAt).toISOString() : null,
  }
}
