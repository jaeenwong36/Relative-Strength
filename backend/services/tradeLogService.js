/**
 * tradeLogService.js
 * ------------------
 * Persists the trade log as a JSON file in the cache directory.
 * Replaces the previous localStorage-only approach so data survives
 * browser clears, port changes, and profile resets.
 */

import { fileURLToPath } from 'url'
import { dirname, join }  from 'path'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'

const __dirname  = dirname(fileURLToPath(import.meta.url))
const CACHE_DIR  = join(__dirname, '../cache')
const CACHE_FILE = join(CACHE_DIR, 'trade_log.json')

mkdirSync(CACHE_DIR, { recursive: true })

let trades = []

try {
  const raw = readFileSync(CACHE_FILE, 'utf8')
  const parsed = JSON.parse(raw)
  if (Array.isArray(parsed)) {
    trades = parsed
    console.log(`[trade-log] Loaded ${trades.length} trade(s) from disk`)
  }
} catch {
  console.log('[trade-log] No existing trade log — starting fresh')
}

function persist() {
  try {
    writeFileSync(CACHE_FILE, JSON.stringify(trades, null, 2))
  } catch (err) {
    console.error('[trade-log] Write failed:', err.message)
  }
}

export function getTrades() {
  return trades
}

export function setTrades(incoming) {
  if (!Array.isArray(incoming)) throw new Error('trades must be an array')
  trades = incoming
  persist()
  return trades
}
