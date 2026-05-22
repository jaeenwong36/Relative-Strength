/**
 * naaimService.js
 * ---------------
 * File-backed store for manually-entered NAAIM Exposure Index data.
 *
 * Users POST { value, date? } to /api/naaim.
 * Value persists until overwritten or cleared manually.
 *
 *   value — NAAIM exposure number (0–200)
 *   date  — "as of" date string (e.g. "May 14, 2025"), optional
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname  = dirname(fileURLToPath(import.meta.url))
const CACHE_DIR  = join(__dirname, '../cache')
const CACHE_FILE = join(CACHE_DIR, 'naaim.json')

const EMPTY_STORE = {
  value:     null,
  date:      null,
  updatedAt: null,
}

let stored = { ...EMPTY_STORE }

try {
  if (existsSync(CACHE_FILE)) {
    const saved = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
    stored = { ...EMPTY_STORE, ...saved }
    console.log('[naaim] Loaded cache from disk:', stored.updatedAt ?? 'empty')
  }
} catch (err) {
  console.error('[naaim] Cache load failed:', err.message)
}

function persist() {
  try {
    mkdirSync(CACHE_DIR, { recursive: true })
    writeFileSync(CACHE_FILE, JSON.stringify(stored, null, 2))
  } catch (err) {
    console.error('[naaim] Cache write failed:', err.message)
  }
}

export function getNaaim() {
  return stored
}

export function setNaaim({ value, date }) {
  stored = {
    value:     +parseFloat(value).toFixed(2),
    date:      date ?? null,
    updatedAt: new Date().toISOString(),
  }
  persist()
  return stored
}

export function clearNaaim() {
  stored = { ...EMPTY_STORE }
  persist()
  return stored
}
