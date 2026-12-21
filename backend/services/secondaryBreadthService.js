/**
 * secondaryBreadthService.js
 * --------------------------
 * File-based cache for Stockbee Market Monitor breadth data
 * (source: Pradeep Bonde's Google Sheet via stockbee.blogspot.com/p/mm.html).
 *
 * A refresh fetches this year's tab and replaces `history` wholesale. Past years never
 * change, so each is downloaded once into the archive file (on the first refresh that
 * finds it missing) and never fetched again.
 *
 * Rate limit: one refresh per minute (no Finviz scraping — just a CSV download).
 */

import { fileURLToPath }                          from 'url'
import { dirname, join }                          from 'path'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { runPython }                              from './pythonRunner.js'
import { missingYears, mergeHistory }              from './secondaryBreadthCalc.js'

const __dirname  = dirname(fileURLToPath(import.meta.url))
const SCRIPT     = join(__dirname, '../scripts/fetch_secondary_breadth.py')
const CACHE_DIR  = join(__dirname, '../cache')
const CACHE_FILE = join(CACHE_DIR, 'secondary_breadth.json')

const ARCHIVE_FILE = join(CACHE_DIR, 'secondary_breadth_archive.json')

const TIMEOUT       = 75_000        // up to 3 retries with backoff if Google rate-limits
const ARCHIVE_TIMEOUT = 300_000     // first run: one request per past year
const COOLDOWN      = 60_000        // 1 minute between manual refreshes
const SCHEMA_VER    = 3             // bump when cache shape changes

const PERF_KEYS = [
  'up4Today',     'down4Today',
  'ratio5Day',    'ratio10Day',
  'up25Quarter',  'down25Quarter',
  'up25Month',    'down25Month',
  'up50Month',    'down50Month',
  'up13In34Days', 'down13In34Days',
  'wordenUniverse', 't2108', 'spValue',
]

let cache         = null
let cacheAt       = 0
let history       = []
let archive       = {}              // { '2014': rows, ... }
let inflight      = null
let lastRefreshAt = 0

// ── Load persisted cache on startup ──────────────────────────────────────────

mkdirSync(CACHE_DIR, { recursive: true })

try {
  const saved = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
  if (saved.schemaVersion === SCHEMA_VER) {
    cache   = saved.data
    cacheAt = saved.cacheAt ?? 0
    history = Array.isArray(saved.history) ? saved.history : []
    console.log('[secondary-breadth] Loaded cache from disk:', new Date(cacheAt).toLocaleString())
  } else {
    console.log('[secondary-breadth] Schema version mismatch — cache cleared, click Refresh')
  }
} catch {
  console.log('[secondary-breadth] No disk cache — click Refresh to load Stockbee data')
}

try {
  archive = JSON.parse(readFileSync(ARCHIVE_FILE, 'utf8')).years ?? {}
} catch {
  // none yet: the next refresh downloads it
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function writeCacheFile() {
  try {
    writeFileSync(CACHE_FILE, JSON.stringify(
      { schemaVersion: SCHEMA_VER, data: cache, cacheAt, history },
      null, 2
    ))
  } catch (err) {
    console.error('[secondary-breadth] Cache write failed:', err.message)
  }
}

function pruneHistory(rows) {
  // Keep up to 365 rows (trading days); sheet provides ~100+ anyway
  return [...rows]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 365)
}

async function _doFetch() {
  let fresh
  try {
    fresh = await runPython(SCRIPT, [], TIMEOUT)
  } catch (err) {
    console.error('[secondary-breadth] Fetch failed:', err.message)
    return { success: false, error: err.message }
  }

  if (!Array.isArray(fresh.history) || fresh.history.length === 0) {
    return { success: false, error: 'No data returned from sheet' }
  }

  const latestRow = fresh.history[0]

  // Validate expected keys are present
  const missingKeys = PERF_KEYS.filter(k => !(k in (latestRow.perf ?? {})))
  if (missingKeys.length > 0) {
    console.warn('[secondary-breadth] Missing keys in latest row:', missingKeys)
  }

  cache   = { perf: latestRow.perf, fetchedAt: fresh.fetchedAt, date: latestRow.date }
  cacheAt = Date.now()
  history = pruneHistory(fresh.history)

  writeCacheFile()
  console.log(`[secondary-breadth] Cache updated — ${history.length} rows, latest: ${latestRow.date}`)
  return { success: true }
}

/** Downloads any past year not held yet. Returns a warning to show, or null. */
async function fillArchive(latestDate) {
  const need = missingYears(Object.keys(archive), latestDate)
  if (need.length === 0) return null
  try {
    const got = await runPython(SCRIPT, ['--years', need.join(',')], ARCHIVE_TIMEOUT)
    Object.assign(archive, got.years)
    writeFileSync(ARCHIVE_FILE, JSON.stringify({ years: archive }))
    console.log(`[secondary-breadth] Archive now holds ${Object.keys(archive).length} past years`)
    return got.failed.length ? `Could not download ${got.failed.join(', ')}` : null
  } catch (err) {
    console.error('[secondary-breadth] Archive fetch failed:', err.message)
    return 'Older years not downloaded, refresh again'
  }
}

function runFetch() {
  if (inflight) return inflight
  inflight = _doFetch().finally(() => { inflight = null })
  return inflight
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function getSecondaryBreadth() {
  if (cache) return { data: cache, fetchedAt: cacheAt, cached: true, hasPartialFailure: false, history }
  return { data: null, fetchedAt: null, cached: false, hasPartialFailure: false, history }
}

/** Every day held, oldest first: the archive plus this year. */
export function getBreadthHistory() {
  return { rows: mergeHistory(archive, history) }
}

export async function refreshSecondaryBreadth() {
  const now  = Date.now()
  const wait = COOLDOWN - (now - lastRefreshAt)

  if (wait > 0) {
    const secs = Math.ceil(wait / 1000)
    console.log(`[secondary-breadth] Rate limited — ${secs}s remaining on cooldown`)
    return { rateLimited: true, retryAfterSecs: secs, data: cache, fetchedAt: cacheAt, hasPartialFailure: false, history }
  }

  lastRefreshAt = now
  console.log('[secondary-breadth] Refresh triggered — fetching Stockbee sheet')

  const result = await runFetch()
  const archiveWarning = result?.success ? await fillArchive(cache.date) : null

  return {
    data:              cache,
    fetchedAt:         cacheAt,
    hasPartialFailure: false,
    history,
    error:             result?.success === false ? result.error : archiveWarning,
  }
}
