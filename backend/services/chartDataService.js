/**
 * chartDataService.js
 * -------------------
 * Fetches OHLCV candlestick data for a given symbol and timeframe
 * by running fetch_chart_data.py via Python.
 *
 * Each symbol+interval combination has its own cache slot with a TTL
 * that scales with the interval (short for 1m, long for 1d/1w).
 * Concurrent requests for the same key share one Python process.
 */

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { runPython } from './pythonRunner.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SCRIPT    = join(__dirname, '../scripts/fetch_chart_data.py')

// How long to serve cached candles before re-fetching (in milliseconds)
const CACHE_TTL = {
  '1m':  2  * 60_000,
  '5m':  5  * 60_000,
  '15m': 5  * 60_000,
  '1h':  15 * 60_000,
  '4h':  30 * 60_000,
  '1d':  60 * 60_000,
  '1w':  60 * 60_000,
}

export const VALID_INTERVALS = new Set(Object.keys(CACHE_TTL))
export const VALID_SYMBOL    = /^[\w\^\-=.]+$/   // allow tickers like ^TNX, CL=F

const cache    = new Map()   // key → { data, fetchedAt }
const inflight = new Map()   // key → Promise  (deduplicates concurrent callers)

export const VALID_PERIODS = new Set([
  '1d','5d','1mo','3mo','6mo','1y','2y','5y','10y','ytd','max'
])

/**
 * Returns OHLCV candle data for the given symbol and interval.
 *
 * @param {string}      symbol    Ticker (e.g. "SPY", "BTC-USD", "^TNX")
 * @param {string}      interval  One of VALID_INTERVALS
 * @param {string|null} period    Optional yfinance period override (e.g. "3mo")
 * @returns {Promise<{ data, fetchedAt, cached, stale?, error? }>}
 */
export async function getChartData(symbol, interval, period = null) {
  const key  = period ? `${symbol}:${interval}:${period}` : `${symbol}:${interval}`
  const ttl  = CACHE_TTL[interval]
  const now  = Date.now()
  const hit  = cache.get(key)

  // ① Fresh cache → serve immediately
  if (hit && now - hit.fetchedAt < ttl)
    return { data: hit.data, fetchedAt: hit.fetchedAt, cached: true }

  // ② Start a fetch if none is in-flight for this key
  if (!inflight.has(key)) {
    const args = period ? [symbol, interval, period] : [symbol, interval]
    const p = runPython(SCRIPT, args)
      .then((data) => { cache.set(key, { data, fetchedAt: Date.now() }); return data })
      .finally(() => inflight.delete(key))
    inflight.set(key, p)
  }

  try {
    const data  = await inflight.get(key)
    const entry = cache.get(key)
    return { data, fetchedAt: entry?.fetchedAt ?? now, cached: false }
  } catch (err) {
    // ③ Return stale data on error rather than hard-failing
    if (hit)
      return { data: hit.data, fetchedAt: hit.fetchedAt, cached: true, stale: true, error: err.message }
    throw err
  }
}
