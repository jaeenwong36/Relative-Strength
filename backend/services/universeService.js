/**
 * universeService.js
 * ------------------
 * Backs the Universe tab with TWO independent, separately-triggered refreshes:
 *
 *   1. LIST  — the ticker universe (US common stocks >= $1B, ~2.5k). Built from
 *              Yahoo's stock screener (fetch_universe_list.py), about 20 s. It also
 *              records which names the refresh added and removed. Cache:
 *              universe_list.json.
 *
 *   2. DATA  — prices/metrics for the cached list (fetch_universe_data.py).
 *              Slow (~15-20 min), Yahoo-bound, run as a BACKGROUND job so the
 *              HTTP request returns immediately and the client polls for
 *              progress. Cache: universe.json.
 *
 * Plus a QUICK data refresh (--quick): live bulk-quote overlay on the cached
 * universe.json — updates price/1D% and recomputes the price-relative metrics
 * in ~30 s with ~40 Yahoo requests. Awaited, not a background job.
 *
 * The data job's only gate is its `status === 'running'` single-flight guard —
 * there is no cross-tab cooldown. Theme Tracker / Sector Strength / Trade Log no
 * longer fetch at all; they assemble their views from this store via
 * getStocksMap() / getStructure(). The data fetch reads whatever list is
 * currently cached (passed via --list) plus the trade symbols (--trades).
 */

import { fileURLToPath }                          from 'url'
import { dirname, join }                          from 'path'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { runPython, runPythonBackground }         from './pythonRunner.js'
import { diffLists }                              from './universeListCalc.js'

const __dirname    = dirname(fileURLToPath(import.meta.url))
const LIST_SCRIPT  = join(__dirname, '../scripts/fetch_universe_list.py')
const DATA_SCRIPT  = join(__dirname, '../scripts/fetch_universe_data.py')
const CACHE_DIR    = join(__dirname, '../cache')
const LIST_FILE    = join(CACHE_DIR, 'universe_list.json')
const DATA_FILE    = join(CACHE_DIR, 'universe.json')
const TRADE_FILE   = join(CACHE_DIR, 'trade_log.json')
const LIST_TIMEOUT  = 300_000     // 5 min — about 20 s normally; up to 150 per-name sector lookups on top
const DATA_TIMEOUT  = 2_700_000   // 45 min — full-universe pull is slow by design
const QUICK_TIMEOUT = 300_000     // 5 min — ~40 bulk-quote requests, no history

// ── List state ───────────────────────────────────────────────────────────────
let list       = null            // { symbols:[...], count, fetchedAt, changes:{added,removed} }
let listAt     = 0
let listStatus = 'idle'          // 'idle' | 'running' | 'error'
let listError  = null
let listInflight = null

// ── Data state ───────────────────────────────────────────────────────────────
let cache     = null             // { stocks, count, fetchedAt }
let cacheAt   = 0
let status    = 'idle'           // 'idle' | 'running' | 'error'
let progress  = { done: 0, total: 0 }
let lastError = null

mkdirSync(CACHE_DIR, { recursive: true })

// ── Load caches from disk on startup ─────────────────────────────────────────
try {
  const saved = JSON.parse(readFileSync(LIST_FILE, 'utf8'))
  list   = saved.data
  listAt = saved.cacheAt ?? 0
  console.log(`[universe] Loaded ticker list from disk (${list?.count ?? 0} tickers)`)
} catch {
  console.log('[universe] No ticker-list cache — use "Refresh List"')
}

try {
  const saved = JSON.parse(readFileSync(DATA_FILE, 'utf8'))
  cache   = saved.data
  cacheAt = saved.cacheAt ?? 0
  console.log(`[universe] Loaded data cache from disk (${cache?.count ?? 0} stocks)`)
} catch {
  console.log('[universe] No data cache — use "Refresh Data"')
}

// ── List refresh (fast, awaited) ─────────────────────────────────────────────

async function _doListFetch() {
  // The previous list is read for its sector/industry labels and to re-check names the screens missed.
  const raw = await runPython(LIST_SCRIPT, ['--previous', LIST_FILE], LIST_TIMEOUT)
  const changes = diffLists(list?.symbols, raw.symbols)
  list   = { symbols: raw.symbols, count: raw.count, fetchedAt: raw.fetchedAt, changes }
  listAt = Date.now()
  writeFileSync(LIST_FILE, JSON.stringify({ data: list, cacheAt: listAt }))
  console.log(`[universe] Ticker list updated — ${list.count} tickers (+${changes.added.length} / -${changes.removed.length})`)
}

export async function refreshUniverseList() {
  if (listStatus === 'running') {
    return listInflight ? listInflight.then(() => listSummary()) : listSummary()
  }

  listStatus = 'running'
  listError  = null
  listInflight = _doListFetch()
    .then(() => { listStatus = 'idle' })
    .catch((err) => { listStatus = 'error'; listError = err.message; console.error('[universe] List refresh failed:', err.message) })
    .finally(() => { listInflight = null })

  await listInflight
  return listSummary()
}

// ── Data refresh (slow, background) ──────────────────────────────────────────

function _startDataFetch() {
  status    = 'running'
  progress  = { done: 0, total: list?.count ?? 0 }
  lastError = null
  console.log('[universe] Background data refresh started')

  runPythonBackground(DATA_SCRIPT, ['--list', LIST_FILE, '--trades', TRADE_FILE], {
    timeout: DATA_TIMEOUT,
    onProgress: (p) => { progress = p },
  })
    .then((raw) => {
      cache   = { stocks: raw.stocks, structure: raw.structure ?? null, count: raw.count, fetchedAt: raw.fetchedAt }
      cacheAt = Date.now()
      writeFileSync(DATA_FILE, JSON.stringify({ data: cache, cacheAt }))
      status  = 'idle'
      console.log(`[universe] Data refresh complete — ${cache.count} symbols`)
    })
    .catch((err) => {
      status    = 'error'
      lastError = err.message
      console.error('[universe] Data refresh failed:', err.message)
    })
}

export function refreshUniverseData() {
  if (status === 'running') {
    return { ...fullState(), alreadyRunning: true }
  }
  _startDataFetch()
  return fullState()
}

// ── Quick data refresh (live-quote overlay, awaited) ─────────────────────────

let quickInflight = null

export async function quickRefreshUniverseData() {
  if (status === 'running') {
    return { ...fullState(), alreadyRunning: true }
  }
  if (!cache?.stocks) {
    throw new Error('No data cache yet — run a full Data refresh first')
  }
  if (!quickInflight) {
    quickInflight = runPython(DATA_SCRIPT, ['--quick', '--cache', DATA_FILE], QUICK_TIMEOUT)
      .then((raw) => {
        cache   = { stocks: raw.stocks, structure: raw.structure ?? null, count: raw.count, fetchedAt: raw.fetchedAt }
        cacheAt = Date.now()
        writeFileSync(DATA_FILE, JSON.stringify({ data: cache, cacheAt }))
        console.log(`[universe] Quick refresh complete — live quotes over ${cache.count} symbols`)
      })
      .finally(() => { quickInflight = null })
  }
  await quickInflight
  return fullState()
}

// ── State shaping ─────────────────────────────────────────────────────────────

function listSummary() {
  return { count: list?.count ?? 0, fetchedAt: listAt || null, status: listStatus, error: listError, changes: list?.changes ?? null }
}

// Join the current ticker list onto the cached price data: the list is the
// source of truth for membership (so its ≥$1B cap filter and its market
// cap / sector / industry apply the instant the LIST is refreshed, without
// waiting for a full Data re-pull). Only stocks present in BOTH the list and
// the price cache are shown. Memoised on (listAt, cacheAt) since GET is polled.
let enrichedMemo = null
let enrichedKey  = null

function enrichedData() {
  if (!cache?.stocks)   return cache          // no price data yet
  if (!list?.symbols)   return cache          // no list to filter/enrich by

  const key = `${listAt}:${cacheAt}`
  if (key === enrichedKey) return enrichedMemo

  const meta   = new Map(list.symbols.map(s => [s.symbol, s]))
  const stocks = {}
  for (const [sym, st] of Object.entries(cache.stocks)) {
    const m = meta.get(sym)
    if (!m) continue                          // not in the current (filtered) universe (ETFs, holdings, trades)
    if (st.price == null) continue            // drop delisted / no-data names from the screener
    stocks[sym] = {
      ...st,
      name:      m.name     ?? st.name,
      exchange:  m.exchange ?? st.exchange,
      marketCap: m.marketCap ?? st.marketCap ?? null,
      sector:    m.sector    ?? st.sector    ?? '',
      industry:  m.industry  ?? st.industry  ?? '',
    }
  }

  enrichedMemo = { stocks, count: Object.keys(stocks).length, fetchedAt: cache.fetchedAt }
  enrichedKey  = key
  return enrichedMemo
}

function fullState() {
  const data = enrichedData()
  return {
    data,
    fetchedAt: cacheAt || null,
    status,
    progress,
    error:     lastError,
    list:      listSummary(),
  }
}

export function getUniverse() {
  return fullState()
}

// Raw, unfiltered metrics store + ETF structure. Consumed by the Theme Tracker /
// Sector Strength / Trade Log services to assemble their views with no yfinance
// calls (the Universe Data refresh is the single heavy pull that fills this).
export function getStocksMap()    { return cache?.stocks ?? {} }
export function getStructure()    { return cache?.structure ?? null }
export function getDataFetchedAt() { return cacheAt || null }
