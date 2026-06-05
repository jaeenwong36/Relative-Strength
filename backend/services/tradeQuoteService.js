/**
 * tradeQuoteService.js
 * --------------------
 * Trade-log quotes now come from the shared Universe store — NO yfinance, NO rate
 * limiter. Trade symbols are part of the Universe Data job's fetch union, so after
 * a Universe refresh every open-position symbol has a price here. Prices are as
 * fresh as the last Universe Data refresh (not real-time).
 */

import { getStocksMap, getDataFetchedAt } from './universeService.js'

function cleanSymbols(symbols) {
  return [...new Set((symbols ?? [])
    .map((symbol) => String(symbol ?? '').trim().toUpperCase())
    .filter(Boolean))]
}

export async function refreshTradeQuotes(symbols) {
  const clean     = cleanSymbols(symbols)
  const stocks    = getStocksMap()
  const fetchedAt = getDataFetchedAt()

  const data = {}
  for (const sym of clean) {
    const s = stocks[sym]
    data[sym] = {
      symbol: sym,
      price:  s?.price ?? null,
      error:  (s && s.price != null) ? null : 'not in Universe store — run a Universe Data refresh',
    }
  }

  return { data, fetchedAt, error: null }
}
