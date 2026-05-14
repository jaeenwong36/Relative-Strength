/**
 * breadthDataService.js
 * ---------------------
 * Fetches market breadth data (Fear & Greed, NAAIM, MA breadth, A/D)
 * by running fetch_breadth_data.py via Python.
 *
 * Cached for 15 minutes — breadth data is low-frequency.
 * Concurrent callers share one Python process (in-flight deduplication).
 */

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { runPython } from './pythonRunner.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SCRIPT    = join(__dirname, '../scripts/fetch_breadth_data.py')
const TTL       = 15 * 60_000   // 15 minutes

let cache    = null
let cacheAt  = 0
let inflight = null

export async function getBreadthData() {
  const now = Date.now()

  if (cache && now - cacheAt < TTL)
    return { data: cache, fetchedAt: cacheAt, cached: true }

  if (!inflight) {
    inflight = runPython(SCRIPT)
      .then((data) => { cache = data; cacheAt = Date.now(); return data })
      .finally(() => { inflight = null })
  }

  try {
    const data = await inflight
    return { data, fetchedAt: cacheAt, cached: false }
  } catch (err) {
    if (cache)
      return { data: cache, fetchedAt: cacheAt, cached: true, stale: true, error: err.message }
    throw err
  }
}
