/**
 * tradeQuoteService.js
 * --------------------
 * Dynamic quote fetcher for trade-log symbols.
 * Manual refresh shares the Theme Tracker / Sector Strength cooldown.
 */

import { fileURLToPath }                from 'url'
import { dirname, join }                from 'path'
import { runPython }                    from './pythonRunner.js'
import { checkCooldown, markRefreshed } from './refreshRateLimiter.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SCRIPT    = join(__dirname, '../scripts/fetch_trade_quotes.py')
const TIMEOUT   = 120_000

let cache    = {}
let cacheAt  = 0
let inflight = null

function cleanSymbols(symbols) {
  return [...new Set((symbols ?? [])
    .map((symbol) => String(symbol ?? '').trim().toUpperCase())
    .filter(Boolean))]
}

async function runFetch(symbols) {
  const clean = cleanSymbols(symbols)
  if (clean.length === 0) return { success: true, data: {}, fetchedAt: cacheAt }

  if (inflight) return inflight

  inflight = runPython(SCRIPT, clean, TIMEOUT)
    .then((data) => {
      cache = { ...cache, ...data }
      cacheAt = Date.now()
      return { success: true, data, fetchedAt: cacheAt }
    })
    .catch((err) => ({ success: false, error: err.message, data: {}, fetchedAt: cacheAt }))
    .finally(() => { inflight = null })

  return inflight
}

export async function refreshTradeQuotes(symbols) {
  const clean = cleanSymbols(symbols)
  if (clean.length === 0) return { data: {}, fetchedAt: cacheAt }

  const { limited, retryAfterSecs } = checkCooldown()
  if (limited) {
    const cached = Object.fromEntries(clean.map((symbol) => [symbol, cache[symbol]]).filter(([, value]) => value))
    return { rateLimited: true, retryAfterSecs, data: cached, fetchedAt: cacheAt }
  }

  markRefreshed()
  const result = await runFetch(clean)

  return {
    data: result.data,
    fetchedAt: result.fetchedAt,
    error: result.success === false ? result.error : null,
  }
}
