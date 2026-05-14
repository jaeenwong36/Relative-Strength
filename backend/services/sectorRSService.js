/**
 * sectorRSService.js
 * ------------------
 * File-based cache for sector RS data.
 * Refreshed manually via POST /api/sector-rs/refresh.
 * Rate limit: one refresh per 10 minutes.
 */

import { fileURLToPath }                          from 'url'
import { dirname, join }                          from 'path'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { runPython }                              from './pythonRunner.js'
import { checkCooldown, markRefreshed }           from './refreshRateLimiter.js'

const __dirname  = dirname(fileURLToPath(import.meta.url))
const SCRIPT     = join(__dirname, '../scripts/fetch_sector_data.py')
const CACHE_DIR  = join(__dirname, '../cache')
const CACHE_FILE = join(CACHE_DIR, 'sector_rs.json')
const TIMEOUT    = 300_000  // 5 min

let cache    = null
let cacheAt  = 0
let inflight = null

// ── Load cache from disk on startup ──────────────────────────────────────────
mkdirSync(CACHE_DIR, { recursive: true })

try {
  const saved = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
  cache       = saved.data
  cacheAt     = saved.cacheAt ?? 0
  console.log('[sector-rs] Loaded cache from disk:', new Date(cacheAt).toLocaleString())
} catch {
  console.log('[sector-rs] No disk cache — use the Refresh button to fetch data')
}

// ── Fetch / cache write ───────────────────────────────────────────────────────

async function _doFetch() {
  let raw
  try {
    raw = await runPython(SCRIPT, [], TIMEOUT)
  } catch (err) {
    console.error('[sector-rs] Python run failed:', err.message)
    return { success: false, error: err.message }
  }

  try {
    cache   = { sectors: raw.sectors, holdings: raw.holdings, fetchedAt: raw.fetchedAt }
    cacheAt = Date.now()
    writeFileSync(CACHE_FILE, JSON.stringify({ data: cache, cacheAt }, null, 2))
    console.log(`[sector-rs] Cache updated at ${new Date(cacheAt).toLocaleString()}`)
    return { success: true }
  } catch (err) {
    console.error('[sector-rs] Cache write failed:', err.message)
    return { success: false, error: err.message }
  }
}

function runFetch() {
  if (inflight) return inflight
  inflight = _doFetch().finally(() => { inflight = null })
  return inflight
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function getSectorRS() {
  if (cache) return { data: cache, fetchedAt: cacheAt, cached: true }
  return { data: null, fetchedAt: null, cached: false }
}

export async function refreshSectorRS() {
  const { limited, retryAfterSecs } = checkCooldown()
  if (limited) {
    console.log(`[sector-rs] Rate limited — ${retryAfterSecs}s remaining`)
    return { rateLimited: true, retryAfterSecs, data: cache, fetchedAt: cacheAt }
  }

  markRefreshed()
  console.log('[sector-rs] Manual refresh triggered')
  const result = await runFetch()

  return {
    data:      cache,
    fetchedAt: cacheAt,
    error:     result?.success === false ? result.error : null,
  }
}