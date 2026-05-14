/**
 * marketDataService.js
 * --------------------
 * Fetches live quotes and 5-day sparkline data for all tracked symbols
 * by running fetch_market_data.py via Python.
 *
 * Results are cached for 55 seconds so the browser auto-refresh (60 s)
 * never triggers two back-to-back Python invocations.  If Python fails,
 * the last good cache is returned with stale:true rather than crashing.
 */

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { runPython } from './pythonRunner.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SCRIPT    = join(__dirname, '../scripts/fetch_market_data.py')
const TTL       = 55_000  // milliseconds

let cache      = null   // last successful fetch result
let cacheAt    = 0      // epoch ms of last successful fetch
let inflight   = null   // in-flight Promise (deduplicates concurrent callers)

/**
 * Returns market quote + sparkline data.
 * Serves from cache if fresh; otherwise kicks off a Python fetch.
 *
 * @returns {Promise<{ data, fetchedAt, cached, stale?, error? }>}
 */
export async function getMarketData() {
  const now = Date.now()

  // ① Fresh cache → return immediately, no Python needed
  if (cache && now - cacheAt < TTL)
    return { data: cache, fetchedAt: cacheAt, cached: true }

  // ② No in-flight fetch → start one.  Subsequent callers share the same Promise.
  if (!inflight) {
    inflight = runPython(SCRIPT)
      .then((data) => { cache = data; cacheAt = Date.now(); return data })
      .finally(() => { inflight = null })
  }

  try {
    const data = await inflight
    return { data, fetchedAt: cacheAt, cached: false }
  } catch (err) {
    // ③ Python failed — return stale data rather than a hard error
    if (cache)
      return { data: cache, fetchedAt: cacheAt, cached: true, stale: true, error: err.message }
    throw err   // nothing cached yet → propagate to route handler
  }
}
