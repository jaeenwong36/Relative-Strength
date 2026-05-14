/**
 * secondaryBreadthService.js
 * --------------------------
 * File-based cache for Finviz secondary breadth data.
 * No automatic scheduling — data is refreshed manually via
 * POST /api/secondary-breadth/refresh.
 *
 * Rate limit: one refresh per 10 minutes (server-enforced).
 * Per-metric fallback: if a metric returns null, the previous cached value
 * for that metric is kept and hasPartialFailure is set.
 */

import { fileURLToPath }                          from 'url'
import { dirname, join }                          from 'path'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { runPython }                              from './pythonRunner.js'

const __dirname  = dirname(fileURLToPath(import.meta.url))
const SCRIPT     = join(__dirname, '../scripts/fetch_secondary_breadth.py')
const CACHE_DIR  = join(__dirname, '../cache')
const CACHE_FILE = join(CACHE_DIR, 'secondary_breadth.json')

const TIMEOUT  = 120_000          // 8 sequential queries × 5 s max each
const COOLDOWN = 10 * 60_000     // 10 minutes between manual refreshes

const PERF_KEYS = [
  'quarterUp20', 'quarterDown20',
  'monthUp20',   'monthDown20',
  'monthUp50',   'monthDown50',
  'monthUp10',   'monthDown10',
]

let cache             = null
let cacheAt           = 0
let hasPartialFailure = false
let history           = []
let inflight          = null
let lastRefreshAt     = 0

// ── Load persisted cache on startup ──────────────────────────────────────────

mkdirSync(CACHE_DIR, { recursive: true })

try {
  const saved       = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
  cache             = saved.data
  cacheAt           = saved.cacheAt ?? 0
  hasPartialFailure = saved.hasPartialFailure ?? false
  history           = Array.isArray(saved.history) ? saved.history : []
  console.log('[secondary-breadth] Loaded cache from disk:', new Date(cacheAt).toLocaleString())
} catch {
  console.log('[secondary-breadth] No disk cache — use the Refresh button to fetch data')
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function writeCacheFile() {
  try {
    writeFileSync(CACHE_FILE, JSON.stringify({ data: cache, cacheAt, hasPartialFailure, history }, null, 2))
  } catch (err) {
    console.error('[secondary-breadth] Cache write failed:', err.message)
  }
}

function nyDateKey(ts = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ts))
  const get = type => parts.find(part => part.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

function pruneHistory(now = Date.now()) {
  const keepFrom = new Date(nyDateKey(now))
  keepFrom.setUTCDate(keepFrom.getUTCDate() - 30)
  const keepFromKey = keepFrom.toISOString().slice(0, 10)

  history = history
    .filter(row => row?.date >= keepFromKey)
    .sort((a, b) => b.date.localeCompare(a.date))
}

function upsertHistoryRow() {
  if (!cache?.perf) return

  const row = {
    date: nyDateKey(cache.fetchedAt ?? cacheAt),
    perf: cache.perf,
    fetchedAt: cache.fetchedAt,
    cacheAt,
    hasPartialFailure,
  }

  history = [
    row,
    ...history.filter(existing => existing?.date !== row.date),
  ]
  pruneHistory()
}

function ensureCacheInHistory() {
  if (!cache?.perf) return false

  const cacheDate = nyDateKey(cache.fetchedAt ?? cacheAt)
  if (history.some(row => row?.date === cacheDate)) return false

  upsertHistoryRow()
  return true
}

async function _doFetch() {
  let fresh
  try {
    fresh = await runPython(SCRIPT, [], TIMEOUT)
  } catch (err) {
    console.error('[secondary-breadth] Fetch failed:', err.message)
    return { success: false, error: err.message }
  }

  const prevPerf  = cache?.perf ?? {}
  const newPerf   = {}
  let   anyFailed = false

  for (const key of PERF_KEYS) {
    const val = fresh.perf?.[key]
    if (val != null) {
      newPerf[key] = val
    } else {
      newPerf[key] = prevPerf[key] ?? null
      anyFailed    = true
      console.warn(`[secondary-breadth] "${key}" returned null — keeping cached: ${prevPerf[key] ?? 'none'}`)
    }
  }

  cache             = { perf: newPerf, fetchedAt: fresh.fetchedAt }
  cacheAt           = Date.now()
  hasPartialFailure = anyFailed
  upsertHistoryRow()
  writeCacheFile()
  console.log(`[secondary-breadth] Cache updated at ${new Date(cacheAt).toLocaleString()} (partialFail=${anyFailed})`)
  return { success: true }
}

function runFetch() {
  if (inflight) return inflight
  inflight = _doFetch().finally(() => { inflight = null })
  return inflight
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function getSecondaryBreadth() {
  const backfilled = ensureCacheInHistory()
  pruneHistory()
  if (backfilled) writeCacheFile()
  if (cache) return { data: cache, fetchedAt: cacheAt, cached: true, hasPartialFailure, history }
  return { data: null, fetchedAt: null, cached: false, hasPartialFailure: false, history }
}

export async function refreshSecondaryBreadth() {
  const now  = Date.now()
  const wait = COOLDOWN - (now - lastRefreshAt)

  if (wait > 0) {
    const secs = Math.ceil(wait / 1000)
    console.log(`[secondary-breadth] Rate limited — ${secs}s remaining on cooldown`)
    return { rateLimited: true, retryAfterSecs: secs, data: cache, fetchedAt: cacheAt, hasPartialFailure, history }
  }

  lastRefreshAt = now
  console.log('[secondary-breadth] Manual refresh triggered')

  const result = await runFetch()

  return {
    data:              cache,
    fetchedAt:         cacheAt,
    hasPartialFailure,
    history,
    error:             result?.success === false ? result.error : null,
  }
}
