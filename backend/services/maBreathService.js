/**
 * maBreathService.js
 * ------------------
 * File-backed store for manually-entered MA breadth data.
 *
 * Users POST { s5fd, s5tw, s5fi, s5th } to /api/ma-breadth at market close.
 * Values persist until overwritten or cleared manually.
 *
 * Keys map to S&P 500 breadth indicators:
 *   s5fd — % of S&P 500 above 5-day SMA
 *   s5tw — % of S&P 500 above 20-day SMA
 *   s5fi — % of S&P 500 above 50-day SMA
 *   s5th — % of S&P 500 above 200-day SMA
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname  = dirname(fileURLToPath(import.meta.url))
const CACHE_DIR  = join(__dirname, '../cache')
const CACHE_FILE = join(CACHE_DIR, 'ma_breadth.json')

const EMPTY_STORE = {
  s5fd:      null,
  s5tw:      null,
  s5fi:      null,
  s5th:      null,
  updatedAt: null,
}

let stored = { ...EMPTY_STORE }

try {
  if (existsSync(CACHE_FILE)) {
    const saved = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
    stored = { ...EMPTY_STORE, ...saved }
    console.log('[ma-breadth] Loaded cache from disk:', stored.updatedAt ?? 'empty')
  }
} catch (err) {
  console.error('[ma-breadth] Cache load failed:', err.message)
}

function persist() {
  try {
    mkdirSync(CACHE_DIR, { recursive: true })
    writeFileSync(CACHE_FILE, JSON.stringify(stored, null, 2))
  } catch (err) {
    console.error('[ma-breadth] Cache write failed:', err.message)
  }
}

export function getMaBreath() {
  return stored
}

/**
 * @param {{ s5fd: number, s5tw: number, s5fi: number, s5th: number }}
 * @returns the stored record
 */
export function setMaBreath({ s5fd, s5tw, s5fi, s5th }) {
  stored = {
    s5fd:      +s5fd.toFixed(2),
    s5tw:      +s5tw.toFixed(2),
    s5fi:      +s5fi.toFixed(2),
    s5th:      +s5th.toFixed(2),
    updatedAt: new Date().toISOString(),
  }
  persist()
  return stored
}

export function clearMaBreath() {
  stored = { ...EMPTY_STORE }
  persist()
  return stored
}
