/**
 * server.js  —  Market Dashboard API Backend
 * -------------------------------------------
 * Express HTTP server that exposes two JSON endpoints:
 *
 *   GET /api/market-data          live quotes + sparklines for all symbols
 *   GET /api/chart-data?symbol=&interval=   OHLCV candles for one symbol
 *
 * All heavy lifting (yfinance calls, caching) lives in services/.
 * Python scripts that do the actual data fetching live in scripts/.
 *
 * Reads PORT and PYTHON_CMD from .env via dotenv.
 */

import 'dotenv/config'
import express from 'express'
import { getMarketData } from './services/marketDataService.js'
import { getChartData, VALID_INTERVALS, VALID_PERIODS, VALID_SYMBOL } from './services/chartDataService.js'
import { getBreadthData } from './services/breadthDataService.js'
import { getAdvDec } from './services/advDecService.js'
import { getNaaim, setNaaim, clearNaaim }     from './services/naaimService.js'
import { getMaBreath } from './services/maBreathService.js'
import { getMarketChecks } from './services/marketChecksService.js'
import { getSecondaryBreadth, refreshSecondaryBreadth } from './services/secondaryBreadthService.js'
import { getSectorRS, refreshSectorRS }               from './services/sectorRSService.js'
import { getThemeTracker, refreshThemeTracker }       from './services/themeTrackerService.js'
import { getUniverse, refreshUniverseList, refreshUniverseData, quickRefreshUniverseData } from './services/universeService.js'
import { refreshTradeQuotes }                         from './services/tradeQuoteService.js'
import { getTrades, setTrades }                       from './services/tradeLogService.js'
import { getCommentary, generateCommentary }          from './services/commentaryService.js'

const app  = express()
const PORT = process.env.PORT || 3000

// ── CORS ─────────────────────────────────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin',  '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

// TRADE LOG SAVE LIMIT — the trade log is POSTed whole, and saves over this are rejected (Express's 100kb
// default once did that silently). If you change it, change SAVE_LIMIT_MB in
// frontend/src/components/tabs/MySetups.jsx too (it drives the 90% warning), then restart the backend.
app.use(express.json({ limit: '5mb' }))

// ── Routes ───────────────────────────────────────────────────────────────────

// Live quotes + 5-day sparklines for SPY, QQQ, DIA, IWM, CL=F, GC=F, BTC-USD, ^TNX
app.get('/api/market-data', async (req, res) => {
  try {
    res.json(await getMarketData())
  } catch (err) {
    console.error('[market-data]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// OHLCV candles — ?symbol=SPY&interval=1d[&period=3mo]
app.get('/api/chart-data', async (req, res) => {
  const { symbol, interval = '1d', period } = req.query

  if (!symbol || !VALID_SYMBOL.test(symbol))
    return res.status(400).json({ error: 'Invalid or missing symbol' })

  if (!VALID_INTERVALS.has(interval))
    return res.status(400).json({
      error: `Invalid interval. Supported: ${[...VALID_INTERVALS].join(', ')}`,
    })

  if (period && !VALID_PERIODS.has(period))
    return res.status(400).json({
      error: `Invalid period. Supported: ${[...VALID_PERIODS].join(', ')}`,
    })

  try {
    res.json(await getChartData(symbol, interval, period ?? null))
  } catch (err) {
    console.error(`[chart-data ${symbol}:${interval}]`, err.message)
    res.status(500).json({ error: err.message })
  }
})

// Breadth indicators: Fear & Greed, NAAIM, % above MAs
app.get('/api/breadth', async (req, res) => {
  try {
    res.json(await getBreadthData())
  } catch (err) {
    console.error('[breadth]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// S&P 500 Advance/Decline — auto-computed from the Universe Data store
// (null until the first Universe Data refresh populates sector holdings)
app.get('/api/adv-dec', (req, res) => {
  res.json(getAdvDec())
})

// MA breadth — auto-computed from the Universe Data store (same S&P 500
// proxy as /api/adv-dec; null until the first Universe Data refresh)
app.get('/api/ma-breadth', (req, res) => {
  res.json(getMaBreath())
})

// Macro Overview checklist — index EMAs + the last 20 meaningful trades
app.get('/api/market-checks', async (req, res) => {
  try {
    res.json(await getMarketChecks())
  } catch (err) {
    console.error('[market-checks]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// Secondary breadth — Finviz NYSE performance counts + ATR extension
app.get('/api/secondary-breadth', async (req, res) => {
  try {
    res.json(await getSecondaryBreadth())
  } catch (err) {
    console.error('[secondary-breadth]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// NAAIM Exposure Index — manually entered
app.get('/api/naaim', (req, res) => {
  res.json(getNaaim())
})

app.post('/api/naaim', (req, res) => {
  const { value, date } = req.body ?? {}
  const n = parseFloat(value)
  if (isNaN(n) || n < 0 || n > 200) {
    return res.status(400).json({ error: 'value must be a number between 0 and 200' })
  }
  res.json(setNaaim({ value: n, date: date ?? null }))
})

app.post('/api/naaim/clear', (req, res) => {
  res.json(clearNaaim())
})

// Sector RS — price + performance + RS scores for 11 SPDR sector ETFs
app.get('/api/sector-rs', async (req, res) => {
  try {
    res.json(await getSectorRS())
  } catch (err) {
    console.error('[sector-rs]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// Manual refresh — POST triggers a new Python fetch (rate limited to 1 per 10 min)
app.post('/api/secondary-breadth/refresh', async (req, res) => {
  try {
    const result = await refreshSecondaryBreadth()
    if (result.rateLimited) {
      return res.status(429).json(result)
    }
    res.json(result)
  } catch (err) {
    console.error('[secondary-breadth refresh]', err.message)
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/sector-rs/refresh', async (req, res) => {
  try {
    res.json(await refreshSectorRS())
  } catch (err) {
    console.error('[sector-rs refresh]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// Theme Tracker — thematic ETFs filtered by AUM ≥ $100M, with top-10 holdings each
app.get('/api/theme-tracker', async (req, res) => {
  try {
    res.json(await getThemeTracker())
  } catch (err) {
    console.error('[theme-tracker]', err.message)
    res.status(500).json({ error: err.message })
  }
})

app.post('/api/theme-tracker/refresh', async (req, res) => {
  try {
    res.json(await refreshThemeTracker())
  } catch (err) {
    console.error('[theme-tracker refresh]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// Universe — all US common stocks (~5-6k), OHLCV metrics + volume.
// Background job: GET returns cache + job status/progress; POST kicks off a
// non-blocking refresh (isolated from the shared refresh cooldown).
app.get('/api/universe', (req, res) => {
  try {
    res.json(getUniverse())
  } catch (err) {
    console.error('[universe]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// LIST refresh — rebuild the ticker universe from NASDAQ Trader files (fast, Yahoo-free)
app.post('/api/universe/list/refresh', async (req, res) => {
  try {
    res.json(await refreshUniverseList())
  } catch (err) {
    console.error('[universe list refresh]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// DATA refresh — kick off the background price/metric pull for the cached list
app.post('/api/universe/data/refresh', (req, res) => {
  try {
    res.json(refreshUniverseData())
  } catch (err) {
    console.error('[universe data refresh]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// QUICK data refresh — live-quote overlay on the cached data (~30 s, awaited)
app.post('/api/universe/data/quick-refresh', async (req, res) => {
  try {
    res.json(await quickRefreshUniverseData())
  } catch (err) {
    console.error('[universe quick refresh]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// ── Start ─────────────────────────────────────────────────────────────────────
// Trade Log — persistent backend storage (replaces localStorage)
app.get('/api/trade-log', (req, res) => {
  res.json(getTrades())
})

app.post('/api/trade-log', (req, res) => {
  try {
    const saved = setTrades(req.body)
    res.json(saved)
  } catch (err) {
    res.status(400).json({ error: err.message })
  }
})

app.post('/api/trade-quotes/refresh', async (req, res) => {
  try {
    const symbols = Array.isArray(req.body?.symbols) ? req.body.symbols : []
    res.json(await refreshTradeQuotes(symbols))
  } catch (err) {
    console.error('[trade-quotes refresh]', err.message)
    res.status(500).json({ error: err.message })
  }
})

// Commentary — on-demand AI market read (OpenAI); journal in cache/commentary.json
app.get('/api/commentary', (req, res) => {
  res.json(getCommentary())
})

app.post('/api/commentary/generate', async (req, res) => {
  try {
    res.json(await generateCommentary({ staleOverride: req.body?.staleOverride === true }))
  } catch (err) {
    console.error('[commentary generate]', err.message)
    res.status(err.status ?? 500).json({ error: err.message, ...(err.extra ?? {}) })
  }
})

app.listen(PORT, () => {
  console.log(`[backend] API server  →  http://localhost:${PORT}`)
  console.log(`[backend] Endpoints:`)
  console.log(`           GET /api/market-data`)
  console.log(`           GET /api/chart-data?symbol=SPY&interval=1d`)
})
