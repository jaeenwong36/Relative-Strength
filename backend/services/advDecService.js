/**
 * advDecService.js
 * ----------------
 * File-backed store for manually-entered Advance/Decline data.
 *
 * Users POST { advancing, declining, unchanged? } to /api/adv-dec.
 * The service calculates ratio + percentages and stores the result.
 *
 * A node-cron job resets the store at 4:00 PM ET, Monday-Friday
 * (NYSE market close), so the UI prompts for fresh data each day.
 */

import cron from 'node-cron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname  = dirname(fileURLToPath(import.meta.url))
const CACHE_DIR  = join(__dirname, '../cache')
const CACHE_FILE = join(CACHE_DIR, 'adv_dec.json')

let stored = null

try {
  if (existsSync(CACHE_FILE)) {
    stored = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
    console.log('[adv-dec] Loaded cache from disk:', stored?.updatedAt ?? 'empty')
  }
} catch (err) {
  console.error('[adv-dec] Cache load failed:', err.message)
}

function persist() {
  try {
    mkdirSync(CACHE_DIR, { recursive: true })
    writeFileSync(CACHE_FILE, JSON.stringify(stored, null, 2))
  } catch (err) {
    console.error('[adv-dec] Cache write failed:', err.message)
  }
}

// Daily reset at 4 PM ET, Mon-Fri.
cron.schedule('0 16 * * 1-5', () => {
  stored = null
  persist()
  console.log('[adv-dec] Daily reset at 4:00 PM ET')
}, { timezone: 'America/New_York' })

/**
 * Returns the current stored A/D data, or null if not set today.
 */
export function getAdvDec() {
  return stored
}

/**
 * Stores new A/D counts and calculates derived stats.
 *
 * @param {{ advancing: number, declining: number, unchanged?: number }}
 * @returns the stored record
 */
export function setAdvDec({ advancing, declining, unchanged = 0 }) {
  const total = advancing + declining + unchanged
  stored = {
    advancing,
    declining,
    unchanged,
    total,
    ratio:        declining > 0 ? +(advancing / declining).toFixed(2) : null,
    pctAdvancing: total > 0 ? +(advancing / total * 100).toFixed(1) : null,
    pctDeclining: total > 0 ? +(declining / total * 100).toFixed(1) : null,
    pctUnchanged: total > 0 ? +(unchanged  / total * 100).toFixed(1) : null,
    updatedAt:    new Date().toISOString(),
  }
  persist()
  return stored
}

export function clearAdvDec() {
  stored = null
  persist()
  return stored
}
