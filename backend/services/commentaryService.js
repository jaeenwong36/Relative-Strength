/**
 * commentaryService.js
 * --------------------
 * Commentary tab backend. On Generate it builds a compact digest from data the
 * app already holds (Universe store, MA breadth, adv/dec, Stockbee, NAAIM,
 * sector/theme views, market tape, trade log) plus daily bars for SPY/QQQ and
 * each open position (chartDataService, cached), asks OpenAI for a structured
 * read framed by the user's playbook (prompts/commentary.md + STRATEGY.md), and
 * appends the result to an append-only journal (cache/commentary.json).
 *
 * Fear & Greed is deliberately not used: getBreadthData() pulls an S&P sample
 * through yfinance on a cold cache.
 *
 * Reads OPENAI_API_KEY and OPENAI_MODEL from .env (never logged).
 */

import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'fs'
import { randomUUID } from 'crypto'
import { getStocksMap, getStructure, getDataFetchedAt } from './universeService.js'
import { getMaBreath }         from './maBreathService.js'
import { getAdvDec }           from './advDecService.js'
import { getSecondaryBreadth } from './secondaryBreadthService.js'
import { getNaaim }            from './naaimService.js'
import { getSectorRS }         from './sectorRSService.js'
import { getThemeTracker }     from './themeTrackerService.js'
import { getMarketData }       from './marketDataService.js'
import { getChartData }        from './chartDataService.js'
import { getTrades }           from './tradeLogService.js'
import {
  ADR_FLOOR_PCT, nyParts, daysBetween, freshness, ema, barOnDate, settledBars,
  indexSnapshot, meanReversionCheck, summarizeTrade, unrealizedPct,
  isCushioned, traction, stopCheck, symbolLabels, isRateLimitError,
} from './commentaryCalc.js'
import { COMMENTARY_SCHEMA, buildMessages, parseResponseOutput } from './commentaryPrompt.js'

const __dirname      = dirname(fileURLToPath(import.meta.url))
const CACHE_DIR      = join(__dirname, '../cache')
const JOURNAL_FILE   = process.env.COMMENTARY_JOURNAL_FILE ?? join(CACHE_DIR, 'commentary.json')   // env override is a test seam
const PLAYBOOK_FILE  = join(__dirname, '../prompts/commentary.md')
const STRATEGY_FILE  = join(__dirname, '../../STRATEGY.md')
const OPENAI_URL     = 'https://api.openai.com/v1/responses'
const OPENAI_TIMEOUT = 120_000
const INDEX_SYMBOLS  = ['SPY', 'QQQ']

mkdirSync(CACHE_DIR, { recursive: true })

// ── Journal (chronological on disk; newest last) ─────────────────────────────

let journal       = []
let journalBroken = null   // set when an existing file can't be parsed → never overwrite it
let inflight      = null

function loadJournal() {
  try {
    const parsed = JSON.parse(readFileSync(JOURNAL_FILE, 'utf8'))
    if (!Array.isArray(parsed)) throw new Error('not an array')
    journal       = parsed
    journalBroken = null
    console.log(`[commentary] Loaded ${journal.length} journal entries from disk`)
  } catch (err) {
    if (err.code === 'ENOENT') {
      journal       = []
      journalBroken = null
      console.log('[commentary] No journal yet')
    } else {
      journalBroken = err.message
      console.error('[commentary] commentary.json unreadable — generation disabled:', err.message)
    }
  }
}

loadJournal()

function persistJournal() {
  // Write-then-rename so a crash mid-write never leaves a half-written journal.
  const tmp = `${JOURNAL_FILE}.tmp`
  writeFileSync(tmp, JSON.stringify(journal, null, 2))
  renameSync(tmp, JOURNAL_FILE)
}

function httpError(status, message, extra) {
  const err = new Error(message)
  err.status = status
  if (extra) err.extra = extra
  return err
}

const r2 = (v) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2))

function readText(path) {
  try { return readFileSync(path, 'utf8') } catch { return '' }
}

let barsFetcher = null   // test seam: replaces the real chart fetch
export function __setBarsFetcher(fn) { barsFetcher = fn }

async function dailyBars(symbol, period) {
  try {
    if (barsFetcher) return await barsFetcher(symbol, period)
    const { data } = await getChartData(symbol, '1d', period)
    return Array.isArray(data) ? data : []
  } catch (err) {
    // Rate limited: stop everything now. No more Yahoo calls, and no OpenAI call on a degraded digest.
    if (isRateLimitError(err))
      throw httpError(429, 'Yahoo Finance is rate limiting price requests, so Generate stopped before calling OpenAI (no tokens spent). Wait a few minutes, then try again.')
    console.warn(`[commentary] daily bars ${symbol}:`, err.message)
    return []
  }
}

// ── Digest ───────────────────────────────────────────────────────────────────

async function buildDigest(now) {
  const today    = nyParts(now).date
  const stocks   = getStocksMap()
  const warnings = []

  // Indices. Sequential on purpose: each cache miss is one yfinance call.
  const indices = []
  for (const sym of INDEX_SYMBOLS) {
    const bars = await dailyBars(sym, '1y')
    if (!bars.length) warnings.push(`no daily bars for ${sym}`)
    indices.push(indexSnapshot(sym, bars, settledBars(bars, now)))   // streak uses settled sessions only
  }
  const maBreath      = getMaBreath()
  const meanReversion = indices.map((s) => meanReversionCheck(maBreath, s))

  // Trades → positions. Open positions get bars first so price can fall back
  // to the last daily close (2× single-stock ETFs aren't in the Universe store).
  const positions = getTrades().map((t) => summarizeTrade(t, today))
  for (const p of positions) {
    if (p.skipped.length) warnings.push(`${p.symbol}: ignored future-dated action(s) ${p.skipped.join(', ')}`)
  }

  const openPositions = []
  for (const p of positions.filter((x) => x.open)) {
    const s      = stocks[p.symbol]
    const bars   = await dailyBars(p.symbol, '6mo')
    const closes = bars.map((b) => b.close)
    // Stop rules are judged on the CLOSE: drop today's in-progress candle before the 16:00 ET close.
    const settledCloses = settledBars(bars, now).map((b) => b.close)
    const price  = s?.price ?? closes.at(-1) ?? p.manualPrice
    if (price == null) warnings.push(`${p.symbol}: no price available`)
    p.unrealizedPct = unrealizedPct(p, price)

    const adrPct    = s?.adrPct ?? null
    const cushioned = isCushioned(p.unrealizedPct, adrPct)
    const entryBar  = barOnDate(bars, p.firstEntryDate)
    openPositions.push({
      symbol: p.symbol, direction: p.direction,
      firstEntryDate: p.firstEntryDate, daysHeld: daysBetween(p.firstEntryDate, today),
      avgEntry: r2(p.avgEntry), price: r2(price), unrealizedPct: r2(p.unrealizedPct),
      loggedStop: p.loggedStop,
      adrPct: r2(adrPct), belowAdrFloor: adrPct != null ? adrPct < ADR_FLOOR_PCT : null,
      extension: r2(s?.extension ?? null), rsSts: r2(s?.rsSts ?? null),
      sector: s?.sector ?? null, industry: s?.industry ?? null,
      cushioned,
      stop: stopCheck({
        direction: p.direction, cushioned, loggedStop: p.loggedStop,
        entryDayLow: entryBar?.low ?? null, entryDayHigh: entryBar?.high ?? null, entryPrice: p.avgEntry,
        lastClose: settledCloses.at(-1) ?? null,
        ema10: settledCloses.length ? ema(settledCloses, 10).at(-1) : null,
        ema21: settledCloses.length ? ema(settledCloses, 21).at(-1) : null,
      }),
    })
  }
  const tr = traction(positions, today)

  // Sectors and themes, ranked by RS.
  const byRs = (a, b) => (b.rsSts ?? -Infinity) - (a.rsSts ?? -Infinity)
  const sectors = Object.values((await getSectorRS()).data?.sectors ?? {})
    .map((x) => ({ symbol: x.symbol, name: x.name, perf1d: r2(x.perf1d), perf1w: r2(x.perf1w),
      perf1m: r2(x.perf1m), rsSts: r2(x.rsSts), extension: r2(x.extension) }))
    .sort(byRs)
  const themesRanked = Object.values((await getThemeTracker()).data?.themes ?? {})
    .filter((x) => x.rsSts != null)
    .map((x) => ({ symbol: x.symbol, theme: x.theme, name: x.name, perf1w: r2(x.perf1w),
      perf1m: r2(x.perf1m), rsSts: r2(x.rsSts), extension: r2(x.extension) }))
    .sort(byRs)

  let tape = null
  try {
    const { data } = await getMarketData()
    tape = Object.values(data ?? {}).filter((q) => q.price != null)
      .map((q) => ({ symbol: q.symbol, name: q.name, perf1d: r2(q.perf1d), perf1w: r2(q.perf1w), perfYtd: r2(q.perfYtd) }))
  } catch (err) {
    warnings.push(`market tape unavailable: ${err.message}`)
  }

  const sb = (await getSecondaryBreadth()).data
  return {
    asOf: { today, ...freshness(getDataFetchedAt(), now) },
    indices,
    meanReversion,
    breadth: {
      pctAboveMa: maBreath,
      advDec:     getAdvDec(),
      stockbee:   sb ? { date: sb.date, ...sb.perf } : null,
      naaim:      getNaaim(),
    },
    sectors,
    themes: { top: themesRanked.slice(0, 10), bottom: themesRanked.slice(-6).reverse() },
    tape,
    traction: tr,
    riskTier: tr.on ? '1-1.5%' : '0.5-1%',
    openPositions,
    dataWarnings: warnings,
  }
}

// ── OpenAI ───────────────────────────────────────────────────────────────────

async function callOpenAI(messages) {
  const key   = process.env.OPENAI_API_KEY
  const model = process.env.OPENAI_MODEL
  if (!key)   throw httpError(500, 'OPENAI_API_KEY is not set in backend/.env')
  if (!model) throw httpError(500, 'OPENAI_MODEL is not set in backend/.env')

  let res
  try {
    res = await fetch(OPENAI_URL, {
      method:  'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input: messages,
        text: { format: { type: 'json_schema', name: 'market_commentary', schema: COMMENTARY_SCHEMA, strict: true } },
      }),
      signal: AbortSignal.timeout(OPENAI_TIMEOUT),
    })
  } catch (err) {
    throw httpError(502, `OpenAI request failed: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`)
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw httpError(502, `OpenAI ${res.status}: ${body?.error?.message ?? 'request failed'}`)
  try {
    return { result: parseResponseOutput(body), model: body.model ?? model, usage: body.usage ?? null }
  } catch (err) {
    throw httpError(502, err.message)
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

/** Live symbol → group name for every theme ETF, sector ETF and Trade Log symbol the store knows. */
function currentLabels() {
  const structure = getStructure()
  const stocks    = getStocksMap()
  const traded    = [...new Set(getTrades().map((t) => t.symbol).filter(Boolean))]
  return symbolLabels({
    themes:  { top: Object.entries(structure?.themes ?? {}).map(([symbol, t]) => ({ symbol, theme: t.theme })), bottom: [] },
    sectors: Object.entries(structure?.sectors ?? {}).map(([symbol, s]) => ({ symbol, name: s.name })),
    openPositions: traded.map((symbol) => ({ symbol, sector: stocks[symbol]?.sector, industry: stocks[symbol]?.industry })),
  })
}

export function getCommentary(now = new Date()) {
  const newestFirst = [...journal].reverse()
  return {
    latest:       newestFirst[0] ?? null,
    journal:      newestFirst,
    labels:       currentLabels(),
    freshness:    freshness(getDataFetchedAt(), now),
    journalError: journalBroken,
  }
}

export async function generateCommentary({ staleOverride = false } = {}) {
  if (inflight) throw httpError(409, 'A commentary is already being generated')
  loadJournal()   // disk is the truth: the file may have been hand-edited or broken since boot
  if (journalBroken)
    throw httpError(500, `commentary.json could not be read (${journalBroken}) — fix or move it before generating`)
  if (!getDataFetchedAt()) throw httpError(400, 'No Universe data yet — run a Universe Data refresh first')

  const now   = new Date()
  const fresh = freshness(getDataFetchedAt(), now)
  if (fresh.pricesStale && !staleOverride)
    throw httpError(409, 'Prices are stale — refresh first, or generate anyway', { freshness: fresh })

  inflight = (async () => {
    const digest   = await buildDigest(now)
    const prev     = journal.at(-1)
    const previous = prev
      ? { generatedAt: prev.generatedAt, environment: prev.result.environment,
          cyclePhase: prev.result.cyclePhase, playbook: prev.result.playbook.primary }
      : null
    const messages = buildMessages({
      playbookMd: readFileSync(PLAYBOOK_FILE, 'utf8'),
      strategyMd: readText(STRATEGY_FILE),
      digest, previous,
    })
    const { result, model, usage } = await callOpenAI(messages)

    const warnings = [...digest.dataWarnings]
    if (result.playbook.primary === 'mean_reversion' && !digest.meanReversion.some((m) => m.met))
      warnings.push('Model chose mean reversion, but the computed mean-reversion check is not met for SPY or QQQ.')

    const entry = {
      id:            randomUUID(),
      generatedAt:   now.toISOString(),
      dataAsOf:      digest.asOf.pricesAsOf,
      staleOverride: fresh.pricesStale,
      model, usage,
      computed: {
        riskTier:        digest.riskTier,
        traction:        digest.traction,
        stage2Relevance: result.cyclePhase === 'early' ? 'on' : 'deemphasised',
        meanReversion:   digest.meanReversion,
        labels:          symbolLabels(digest),
        stops: digest.openPositions.map((p) => ({
          symbol: p.symbol, cushioned: p.cushioned, unrealizedPct: p.unrealizedPct, daysHeld: p.daysHeld, ...p.stop,
        })),
        warnings,
      },
      result,
    }
    journal.push(entry)
    persistJournal()
    return entry
  })().finally(() => { inflight = null })

  return inflight
}
