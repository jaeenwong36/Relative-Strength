import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Cell, ReferenceLine,
} from 'recharts'

const STORAGE_KEY = 'market-dashboard.trade-log.v1'
const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

// TRADE LOG SAVE LIMIT — the whole log is POSTed on every edit, and the backend rejects bodies over its limit.
// SAVE_LIMIT_MB must match express.json({ limit }) in backend/server.js: change BOTH (e.g. 10 and '10mb'),
// then restart the backend. A warning appears beside Add Trade from SAVE_WARN_AT of the limit.
const SAVE_LIMIT_MB = 5
const SAVE_WARN_AT = 0.9

const blankNewTrade = {
  symbol: '',
  direction: 'long',
  entryDate: '',
  entryPrice: '',
  shares: '',
  stopLoss: '',
}

const blankAction = {
  type: 'add',
  date: '',
  price: '',
  shares: '',
}

function normaliseTrades(raw) {
  if (!Array.isArray(raw)) return []
  return raw.map((trade) => ({
    ...trade,
    symbol: trade.symbol ?? 'Untitled',
    direction: trade.direction === 'short' ? 'short' : 'long',
    stopLoss: toNumber(trade.stopLoss),
    initialStopLoss: toNumber(trade.initialStopLoss ?? trade.stopLoss),  // fallback for older trades
    currentPrice: trade.currentPrice ?? '',
    notes: normaliseNotes(trade.notes),
    actions: Array.isArray(trade.actions) ? trade.actions.map((action) => ({
      ...action,
      id: action.id ?? crypto.randomUUID(),
      type: action.type ?? 'add',
      date: action.date ?? '',
      price: toNumber(action.price),
      shares: toNumber(action.shares),
    })) : [],
  }))
}

function normaliseNotes(notes) {
  if (!notes || typeof notes !== 'object') return { entry: '', exit: '', lessons: '' }
  return {
    entry:   typeof notes.entry   === 'string' ? notes.entry   : '',
    exit:    typeof notes.exit    === 'string' ? notes.exit    : '',
    lessons: typeof notes.lessons === 'string' ? notes.lessons : '',
  }
}

function readLocalStorage() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function toNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function hasNumber(value) {
  return value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value))
}

function fmtCurrency(value) {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function fmtNumber(value) {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  })
}

function fmtSignedPct(value, decimals = 1) {
  if (value == null) return '—'
  return `${value >= 0 ? '+' : ''}${value.toFixed(decimals)}%`
}

function fmtRatio(value, decimals = 2) {
  if (value == null) return '—'
  return value === Infinity ? '∞' : value.toFixed(decimals)
}

function fmtDays(value, decimals = 1) {
  return value == null ? '—' : value.toFixed(decimals)
}

function summarizeTrade(trade) {
  // dir flips P/L math for shorts: 'add' opens short shares, 'trim'/'close' cover.
  const dir = trade.direction === 'short' ? -1 : 1
  const totals = trade.actions.reduce(
    (acc, action) => {
      const shares = toNumber(action.shares)
      const price = toNumber(action.price)

      if (action.type === 'add') {
        acc.openShares += shares
        acc.openCost += shares * price
      }

      if (action.type === 'trim' || action.type === 'close') {
        const closedShares = Math.min(shares, acc.openShares)
        const averageCost = acc.openShares > 0 ? acc.openCost / acc.openShares : 0
        acc.openShares -= closedShares
        acc.openCost -= closedShares * averageCost
        acc.realized += closedShares * (price - averageCost) * dir
      }

      return acc
    },
    { openShares: 0, openCost: 0, realized: 0 },
  )

  if (Math.abs(totals.openShares) < 0.000001) totals.openShares = 0
  if (Math.abs(totals.openCost) < 0.005) totals.openCost = 0

  const status = totals.openShares > 0.000001 ? 'Open' : 'Closed'
  const currentPrice = hasNumber(trade.currentPrice) ? toNumber(trade.currentPrice) : null
  return {
    ...totals,
    status,
    calculatedRealized: totals.realized,
    positionValue: currentPrice !== null ? totals.openShares * currentPrice : null,
    unrealized: currentPrice !== null ? (totals.openShares * currentPrice - totals.openCost) * dir : null,
    averagePrice: totals.openShares > 0 ? totals.openCost / totals.openShares : 0,
    maxLoss: totals.openShares > 0 ? (toNumber(trade.stopLoss) - (totals.openCost / totals.openShares)) * totals.openShares * dir : 0,
  }
}

// â”€â”€ Period helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const MONTH_NAMES = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
]

function periodKeyFromDate(dateStr) {
  if (!dateStr) return 'unknown'
  const [year, month] = dateStr.split('-').map(Number)
  // April 2026 (month=4) and May 2026 (month=5) are combined into one historical group
  if (year === 2026 && (month === 4 || month === 5)) return '2026-04/05'
  return `${year}-${String(month).padStart(2, '0')}`
}

function getPrimaryPeriodKey(trade) {
  const firstAdd = trade.actions.find(a => a.type === 'add')
  const dateStr = firstAdd?.date || trade.createdAt?.slice(0, 10)
  return periodKeyFromDate(dateStr)
}

function getPeriodLabel(key) {
  if (key === '2026-04/05') return 'APRIL / MAY 2026'
  if (key === 'unknown') return 'Unknown Period'
  const [year, month] = key.split('-').map(Number)
  return `${MONTH_NAMES[month - 1]} ${year}`
}

function getPeriodEndDate(key) {
  if (key === '2026-04/05') return new Date(2026, 4, 31) // May 31 2026
  const [year, month] = key.split('-').map(Number)
  return new Date(year, month, 0) // last day of YYYY-MM
}

function getNextPeriodKey(key) {
  if (key === '2026-04/05') return '2026-06'
  const [year, month] = key.split('-').map(Number)
  if (month === 12) return `${year + 1}-01`
  return `${year}-${String(month + 1).padStart(2, '0')}`
}

// Returns the period key when the trade was closed, or null if still open.
function getClosePeriodKey(trade) {
  if (summarizeTrade(trade).status !== 'Closed') return null
  const lastDated = [...trade.actions].reverse().find(a => a.date)
  return lastDated?.date ? periodKeyFromDate(lastDated.date) : null
}

// Month-specific stats (Option C): based on trades that CLOSED during this period.
// Only realized P/L counts — open positions do not affect stats until they close.
function computePeriodStats(periodKey, periodTrades, rolledInTrades, allTrades) {
  const closedInPeriod = allTrades.filter(t => getClosePeriodKey(t) === periodKey)
  const plValues = closedInPeriod.map(t => summarizeTrade(t).calculatedRealized)

  const winners = plValues.filter(pl => pl > 0)
  const losers  = plValues.filter(pl => pl <= 0)
  const totalPl     = plValues.reduce((sum, pl) => sum + pl, 0)
  const winRate     = plValues.length > 0 ? (winners.length / plValues.length) * 100 : null
  const avgGain     = winners.length > 0 ? winners.reduce((a, b) => a + b, 0) / winners.length : null
  const avgLoss     = losers.length  > 0 ? losers.reduce((a,  b) => a + b, 0) / losers.length  : null
  const biggestWin  = winners.length > 0 ? Math.max(...winners) : null
  const biggestLoss = losers.length  > 0 ? Math.min(...losers)  : null

  const allDisplayed = [...periodTrades, ...rolledInTrades]
  const openCount = allDisplayed.filter(t => summarizeTrade(t).status === 'Open').length
  return { totalPl, winRate, avgGain, avgLoss, biggestWin, biggestLoss, openCount, closedCount: closedInPeriod.length, totalTrades: periodTrades.length }
}

// â”€â”€ Monthly Summary / R-multiple analytics â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function tradeEntryDate(trade) {
  return trade.actions.find(a => a.type === 'add' && a.date)?.date ?? null
}

function tradeCloseDate(trade) {
  const lastDated = [...trade.actions].reverse().find(a => (a.type === 'close' || a.type === 'trim') && a.date)
  return lastDated?.date ?? null
}

function tradeInitialR(trade) {
  const stopLoss = toNumber(trade.initialStopLoss)
  const firstAdd = trade.actions.find(a => a.type === 'add')
  if (!firstAdd) return 0
  return Math.abs((toNumber(firstAdd.price) - stopLoss) * toNumber(firstAdd.shares))
}

function tradeEntryCostBasis(trade) {
  return trade.actions
    .filter(a => a.type === 'add')
    .reduce((sum, a) => sum + toNumber(a.price) * toNumber(a.shares), 0)
}

// One row per CLOSED trade with everything the Monthly Summary / R charts need.
function buildClosedRecord(trade) {
  const summary = summarizeTrade(trade)
  if (summary.status !== 'Closed') return null
  const closeDate = tradeCloseDate(trade)
  if (!closeDate) return null

  const pl         = summary.calculatedRealized
  const costBasis  = tradeEntryCostBasis(trade)
  const pctReturn  = costBasis > 0 ? (pl / costBasis) * 100 : null
  const initialR   = tradeInitialR(trade)
  const r          = initialR > 0 ? pl / initialR : null
  const entryDate  = tradeEntryDate(trade)
  const holdDays   = (entryDate && closeDate)
    ? Math.round((new Date(closeDate + 'T00:00:00') - new Date(entryDate + 'T00:00:00')) / 86400000)
    : null

  return { trade, pl, pctReturn, r, closeDate, holdDays, periodKey: periodKeyFromDate(closeDate) }
}

function openTradeR(trade) {
  const summary = summarizeTrade(trade)
  if (summary.status !== 'Open' || summary.positionValue === null) return null
  const pl       = summary.calculatedRealized + summary.unrealized
  const initialR = tradeInitialR(trade)
  return initialR > 0 ? pl / initialR : null
}

const avgOf = (arr) => arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null

function buildMonthRow(key, label, records) {
  const withPct  = records.filter(r => r.pctReturn !== null)
  const winners  = withPct.filter(r => r.pctReturn > 0)
  const losers   = withPct.filter(r => r.pctReturn <= 0)
  const numTrades = records.length

  const avgGainPct = avgOf(winners.map(r => r.pctReturn))
  const avgLossPct = avgOf(losers.map(r => r.pctReturn))
  const biggestGainPct = winners.length > 0 ? Math.max(...winners.map(r => r.pctReturn)) : null
  const biggestLossPct = losers.length  > 0 ? Math.min(...losers.map(r => r.pctReturn))  : null

  const holdWinners = winners.map(r => r.holdDays).filter(d => d != null)
  const holdLosers  = losers.map(r => r.holdDays).filter(d => d != null)

  const dollarWinners = records.filter(r => r.pl > 0).map(r => r.pl)
  const dollarLosers  = records.filter(r => r.pl <= 0).map(r => r.pl)
  const avgDollarWin  = avgOf(dollarWinners)
  const avgDollarLoss = avgOf(dollarLosers)
  const grossProfit = dollarWinners.reduce((a, b) => a + b, 0)
  const grossLoss   = Math.abs(dollarLosers.reduce((a, b) => a + b, 0))

  return {
    key,
    label,
    avgGainPct,
    avgLossPct,
    glRatio:       (avgGainPct != null && avgLossPct) ? avgGainPct / Math.abs(avgLossPct) : null,
    winPct:        numTrades > 0 ? (winners.length / numTrades) * 100 : null,
    lossPct:       numTrades > 0 ? (losers.length  / numTrades) * 100 : null,
    wins:          winners.length,
    losses:        losers.length,
    numTrades,
    biggestGainPct,
    biggestLossPct,
    daysW:         avgOf(holdWinners),
    daysL:         avgOf(holdLosers),
    plRatio:       (avgDollarWin != null && avgDollarLoss) ? avgDollarWin / Math.abs(avgDollarLoss) : null,
    profitFactor:  grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : null),
  }
}

function computeMonthlyTable(closedRecords) {
  const groups = {}
  for (const rec of closedRecords) {
    if (!groups[rec.periodKey]) groups[rec.periodKey] = []
    groups[rec.periodKey].push(rec)
  }
  const rows = Object.keys(groups)
    .sort()
    .map(key => buildMonthRow(key, getPeriodLabel(key), groups[key]))
  const totalRow = buildMonthRow('total', 'Avg / Total', closedRecords)
  return { rows, totalRow }
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export function MySetups() {
  const [trades, setTradesState] = useState([])
  const [loading, setLoading] = useState(true)
  const [showNewTrade, setShowNewTrade] = useState(false)
  const [newTrade, setNewTrade] = useState(blankNewTrade)
  const [activeTradeId, setActiveTradeId] = useState(null)
  const [actionForm, setActionForm] = useState(blankAction)
  const [quoteRefresh, setQuoteRefresh] = useState({
    loading: false,
    message: null,
  })
  const [expandedPeriods, setExpandedPeriods] = useState(new Set())
  const [closedOnly, setClosedOnly] = useState(true)

  const saveRef = useRef(null)

  const persistTrades = useCallback(async (nextTrades) => {
    try {
      await fetch(`${API_BASE}/api/trade-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextTrades),
      })
    } catch (err) {
      console.error('[trade-log] Save failed:', err.message)
    }
  }, [])

  function setTrades(updater) {
    setTradesState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      clearTimeout(saveRef.current)
      saveRef.current = setTimeout(() => persistTrades(next), 300)
      return next
    })
  }

  // Load from backend on mount; migrate localStorage if backend is empty
  useEffect(() => {
    async function init() {
      try {
        const res = await fetch(`${API_BASE}/api/trade-log`)
        const data = await res.json()
        if (Array.isArray(data) && data.length > 0) {
          setTradesState(normaliseTrades(data))
          setLoading(false)
          return
        }
      } catch (err) {
        console.error('[trade-log] Load failed:', err.message)
      }

      const local = readLocalStorage()
      if (Array.isArray(local) && local.length > 0) {
        const migrated = normaliseTrades(local)
        setTradesState(migrated)
        await persistTrades(migrated)
        window.localStorage.removeItem(STORAGE_KEY)
        console.log(`[trade-log] Migrated ${migrated.length} trade(s) from localStorage to backend`)
      }
      setLoading(false)
    }
    init()
  }, [persistTrades])

  const activeTrade = useMemo(
    () => trades.find((trade) => trade.id === activeTradeId) ?? null,
    [trades, activeTradeId],
  )

  // Share of the save limit used, measured on the same bytes persistTrades sends
  const saveFill = useMemo(
    () => new TextEncoder().encode(JSON.stringify(trades)).length / (SAVE_LIMIT_MB * 1024 * 1024),
    [trades],
  )

  const totals = useMemo(() => {
    return trades.reduce(
      (acc, trade) => {
        const summary = summarizeTrade(trade)
        acc.openCost  += summary.openCost
        acc.openValue += summary.positionValue ?? 0
        acc.realized  += summary.calculatedRealized
        acc.openCount   += summary.status === 'Open'   ? 1 : 0
        acc.closedCount += summary.status === 'Closed' ? 1 : 0
        return acc
      },
      { openCost: 0, openValue: 0, realized: 0, openCount: 0, closedCount: 0 },
    )
  }, [trades])

  // `trades` is newest-first (new trades are unshifted on add), so this stays
  // sorted most-recently-opened first with no extra sort step.
  const openTrades = useMemo(
    () => trades.filter((trade) => summarizeTrade(trade).status === 'Open'),
    [trades],
  )

  const winStats = useMemo(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    const plValues    = []
    const holdWinners = []
    const holdLosers  = []
    const rWinners    = []
    const rLosers     = []

    for (const trade of trades) {
      const summary = summarizeTrade(trade)
      let pl = null
      if (summary.status === 'Closed') {
        pl = summary.calculatedRealized
      } else if (summary.positionValue !== null) {
        pl = summary.unrealized
      }
      if (pl === null) continue
      plValues.push(pl)

      const firstAdd = trade.actions.find(a => a.type === 'add' && a.date)
      if (firstAdd) {
        const entryDate = new Date(firstAdd.date + 'T00:00:00')
        let exitDate = today
        if (summary.status === 'Closed') {
          const lastExit = [...trade.actions].reverse().find(a => (a.type === 'close' || a.type === 'trim') && a.date)
          if (lastExit) exitDate = new Date(lastExit.date + 'T00:00:00')
        }
        const days = Math.round((exitDate - entryDate) / 86400000)
        if (days >= 0) {
          if (pl > 0) holdWinners.push(days)
          else holdLosers.push(days)
        }

        // R-multiple — closed trades only. Version 1: first add only for initialR
        // so that pyramid adds don't distort the risk denominator.
        if (summary.status === 'Closed') {
          const stopLoss  = toNumber(trade.initialStopLoss)
          const firstAdd  = trade.actions.find(a => a.type === 'add')
          const initialR  = firstAdd
            ? Math.abs((toNumber(firstAdd.price) - stopLoss) * toNumber(firstAdd.shares))
            : 0
          if (initialR > 0) {
            const r = pl / initialR
            if (pl > 0) rWinners.push(r)
            else rLosers.push(r)
          }
        }
      }
    }

    if (plValues.length === 0) return null
    const wins   = plValues.filter((p) => p > 0)
    const losses = plValues.filter((p) => p <= 0)
    const avgArr = arr => arr.length > 0 ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null
    const avgFn  = arr => arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null
    const grossProfit = wins.reduce((a, b) => a + b, 0)
    const grossLoss   = Math.abs(losses.reduce((a, b) => a + b, 0))
    const avgWin  = wins.length   > 0 ? grossProfit / wins.length   : 0
    const avgLoss = losses.length > 0 ? grossLoss   / losses.length : 0
    const winRate = wins.length / plValues.length
    return {
      winRate:        Math.round(winRate * 100),
      avgGain:        wins.length   > 0 ? grossProfit / wins.length   : null,
      avgLoss:        losses.length > 0 ? losses.reduce((a, b) => a + b, 0) / losses.length : null,
      avgHoldWinners: avgArr(holdWinners),
      avgHoldLosers:  avgArr(holdLosers),
      profitFactor:   grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : null),
      expectancy:     (winRate * avgWin) - ((1 - winRate) * avgLoss),
      avgRWin:        avgFn(rWinners),
      avgRLoss:       avgFn(rLosers),
    }
  }, [trades])

  // Closed trades only, oldest → newest by close date — feeds the Monthly
  // Summary table and both R charts.
  const closedRecords = useMemo(() => {
    return trades
      .map(buildClosedRecord)
      .filter(Boolean)
      .sort((a, b) => a.closeDate.localeCompare(b.closeDate))
  }, [trades])

  const monthlyTable = useMemo(() => computeMonthlyTable(closedRecords), [closedRecords])

  const rSeriesData = useMemo(() => {
    return closedRecords
      .filter(rec => rec.r != null)
      .map((rec, i) => ({ index: i + 1, r: rec.r, symbol: rec.trade.symbol, tradeId: rec.trade.id }))
  }, [closedRecords])

  const rCurveData = useMemo(() => {
    const points = []
    let cumulative = 0
    for (const rec of closedRecords) {
      if (rec.r == null) continue
      cumulative += rec.r
      points.push({ date: rec.closeDate, cumulative })
    }
    if (!closedOnly) {
      const openR = trades.reduce((sum, t) => {
        const r = openTradeR(t)
        return r != null ? sum + r : sum
      }, 0)
      if (openR !== 0) points.push({ date: 'Open', cumulative: cumulative + openR })
    }
    return points
  }, [closedRecords, closedOnly, trades])

  const periodGroups = useMemo(() => {
    const today = new Date()
    const map = {}

    for (const trade of trades) {
      const key = getPrimaryPeriodKey(trade)
      if (!map[key]) map[key] = { key, label: getPeriodLabel(key), trades: [], rolledIn: [] }
      map[key].trades.push(trade)

      // Rollover: open trades whose period has ended appear in the next period too
      const summary = summarizeTrade(trade)
      if (summary.status === 'Open' && today > getPeriodEndDate(key)) {
        const nextKey = getNextPeriodKey(key)
        if (!map[nextKey]) map[nextKey] = { key: nextKey, label: getPeriodLabel(nextKey), trades: [], rolledIn: [] }
        map[nextKey].rolledIn.push(trade)
      }
    }

    return Object.values(map).sort((a, b) => a.key.localeCompare(b.key))
  }, [trades])

  const togglePeriod = useCallback((key) => {
    setExpandedPeriods(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }, [])

  function updateNewTrade(field, value) {
    setNewTrade((prev) => ({ ...prev, [field]: value }))
  }

  function addTrade(event) {
    event.preventDefault()
    const entryPrice = toNumber(newTrade.entryPrice)
    const shares     = toNumber(newTrade.shares)
    const stopLoss   = toNumber(newTrade.stopLoss)

    if (!newTrade.entryDate || entryPrice <= 0 || shares <= 0 || stopLoss < 0) return

    const trade = {
      id: crypto.randomUUID(),
      symbol: newTrade.symbol.trim().toUpperCase() || 'Untitled',
      direction: newTrade.direction === 'short' ? 'short' : 'long',
      stopLoss,
      initialStopLoss: stopLoss,   // frozen at entry — used for R-multiple
      currentPrice: '',
      createdAt: new Date().toISOString(),
      actions: [
        {
          id: crypto.randomUUID(),
          type: 'add',
          date: newTrade.entryDate,
          price: entryPrice,
          shares,
        },
      ],
    }

    setTrades((prev) => [trade, ...prev])
    setNewTrade(blankNewTrade)
    setShowNewTrade(false)
  }

  function updateAction(field, value) {
    setActionForm((prev) => ({ ...prev, [field]: value }))
  }

  function submitAction(event) {
    event.preventDefault()
    if (!activeTrade) return

    const price = toNumber(actionForm.price)
    const summary = summarizeTrade(activeTrade)
    const requestedShares = actionForm.type === 'close'
      ? summary.openShares
      : toNumber(actionForm.shares)

    if (!actionForm.date || price <= 0 || requestedShares <= 0) return

    const shares = actionForm.type === 'add'
      ? requestedShares
      : Math.min(requestedShares, summary.openShares)

    const action = {
      id: crypto.randomUUID(),
      type: actionForm.type,
      date: actionForm.date,
      price,
      shares,
    }

    setTrades((prev) => prev.map((trade) => (
      trade.id === activeTrade.id ? { ...trade, actions: [...trade.actions, action] } : trade
    )))
    setActionForm(blankAction)
  }

  function updateTradeField(id, field, value) {
    setTrades((prev) => prev.map((trade) => {
      if (trade.id !== id) return trade
      if (field === 'symbol') return { ...trade, symbol: value.toUpperCase() }
      return { ...trade, [field]: value }
    }))
  }

  function updateTradeNotes(id, field, value) {
    setTrades((prev) => prev.map((trade) => {
      if (trade.id !== id) return trade
      const notes = { entry: '', exit: '', lessons: '', ...(trade.notes ?? {}) }
      return { ...trade, notes: { ...notes, [field]: value } }
    }))
  }

  function updateTradeAction(tradeId, actionId, field, value) {
    setTrades((prev) => prev.map((trade) => {
      if (trade.id !== tradeId) return trade
      return {
        ...trade,
        actions: trade.actions.map((action) => {
          if (action.id !== actionId) return action
          const nextValue = field === 'price' || field === 'shares' ? toNumber(value) : value
          return { ...action, [field]: nextValue }
        }),
      }
    }))
  }

  function deleteTradeAction(tradeId, actionId) {
    setTrades((prev) => prev.map((trade) => {
      if (trade.id !== tradeId) return trade
      return {
        ...trade,
        actions: trade.actions.filter((action) => action.id !== actionId),
      }
    }))
  }

  async function refreshCurrentPrices() {
    const symbols = [...new Set(trades.map((trade) => trade.symbol?.trim().toUpperCase()).filter(Boolean))]
    if (symbols.length === 0 || quoteRefresh.loading) return

    setQuoteRefresh({ loading: true, message: null })
    try {
      const res = await fetch(`${API_BASE}/api/trade-quotes/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols }),
      })

      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? `Server error ${res.status}`)

      const quotes = body.data ?? {}
      setTrades((prev) => prev.map((trade) => {
        const quote = quotes[trade.symbol?.trim().toUpperCase()]
        if (!quote || !hasNumber(quote.price)) return trade
        return { ...trade, currentPrice: quote.price }
      }))

      const time = new Date(body.fetchedAt ?? Date.now()).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
      })
      setQuoteRefresh({ loading: false, message: { type: 'ok', text: `Updated ${time}` } })
    } catch (err) {
      setQuoteRefresh({ loading: false, message: { type: 'error', text: err.message } })
    }
  }

  function deleteTrade(id) {
    setTrades((prev) => prev.filter((trade) => trade.id !== id))
    setActiveTradeId(null)
  }

  return (
    <>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-white">Trade Log</h1>
            <p className="text-xs text-gray-600 mt-0.5">
              Trading journal saved on the local server
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {saveFill >= SAVE_WARN_AT && (
              <p role="alert" className="text-xs text-amber-400">
                Trade log is at {Math.floor(saveFill * 100)}% of the {SAVE_LIMIT_MB} MB save limit. Double it in
                backend/server.js and MySetups.jsx.
              </p>
            )}
            <button
              onClick={() => setShowNewTrade(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-blue-700 hover:bg-blue-600 rounded-lg text-sm font-medium text-white border border-blue-600 transition-colors"
            >
              <PlusIcon />
              Add Trade
            </button>
          </div>
        </div>

        {/* Quote refresh controls */}
        <div className="flex items-center justify-end gap-2">
          {quoteRefresh.message && (
            <span className={`text-xs ${quoteRefresh.message.type === 'ok' ? 'text-emerald-400' : 'text-red-400'}`}>
              {quoteRefresh.message.type === 'ok' ? `✓ ${quoteRefresh.message.text}` : `⚠ ${quoteRefresh.message.text}`}
            </span>
          )}
          <button
            onClick={refreshCurrentPrices}
            disabled={quoteRefresh.loading || trades.length === 0}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded-lg text-gray-300 border border-gray-700 transition-colors"
          >
            <RefreshIcon spinning={quoteRefresh.loading} />
            Refresh
          </button>
        </div>

        {/* Global stats — all-time totals */}
        <div className="grid sm:grid-cols-4 gap-3">
          <Stat label="Open Trades"         value={totals.openCount} />
          <Stat label="Closed Trades"       value={totals.closedCount} />
          <Stat label="Open Position Value" value={fmtCurrency(totals.openValue)} />
          <WinStat stats={winStats} />
        </div>

        {/* Row 2 — holding period + gain/loss split into individual boxes */}
        <div className="grid sm:grid-cols-4 gap-3">
          <Stat
            label="Avg Hold (Winners)"
            value={winStats === null ? '—' : winStats.avgHoldWinners !== null ? `${winStats.avgHoldWinners}d` : '—'}
            tone="green"
          />
          <Stat
            label="Avg Hold (Losers)"
            value={winStats === null ? '—' : winStats.avgHoldLosers !== null ? `${winStats.avgHoldLosers}d` : '—'}
            tone="red"
          />
          <Stat
            label="Avg Gain"
            value={winStats?.avgGain != null ? fmtCurrency(winStats.avgGain) : '—'}
            tone="green"
          />
          <Stat
            label="Avg Loss"
            value={winStats?.avgLoss != null ? fmtCurrency(winStats.avgLoss) : '—'}
            tone="red"
          />
        </div>

        {/* Row 3 — raw analytics */}
        <div className="grid sm:grid-cols-4 gap-3">
          <ProfitFactorStat stats={winStats} />
          <ExpectancyStat   stats={winStats} />
          <AvgRStat label="Avg R (Win)"  value={winStats?.avgRWin}  tone="green" />
          <AvgRStat label="Avg R (Loss)" value={winStats?.avgRLoss} tone="red"   />
        </div>

        {/* Monthly Summary + R-multiple analytics */}
        {!loading && closedRecords.length > 0 && (
          <div className="space-y-4">
            <MonthlySummaryTable rows={monthlyTable.rows} totalRow={monthlyTable.totalRow} />
            <RGainLossChart data={rSeriesData} onSelect={setActiveTradeId} />
            <RCurveChart
              data={rCurveData}
              total={rCurveData.length > 0 ? rCurveData[rCurveData.length - 1].cumulative : 0}
              closedOnly={closedOnly}
              onToggle={() => setClosedOnly((v) => !v)}
            />
          </div>
        )}

        {/* Open Positions — always visible, no need to open a month accordion */}
        {!loading && openTrades.length > 0 && (
          <div className="bg-gray-800 rounded-xl border border-gray-700 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-700 flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Open Positions</h2>
              <span className="text-xs text-gray-500">{openTrades.length} open</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-900/60 text-xs uppercase tracking-wide text-gray-500">
                  <TradeTableHeaderRow />
                </thead>
                <tbody className="divide-y divide-gray-700/70">
                  {openTrades.map((trade) => (
                    <TradeTableRow key={trade.id} trade={trade} onSelect={setActiveTradeId} />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Monthly period accordions */}
        {loading ? (
          <div className="px-6 py-16 text-center">
            <p className="text-sm text-gray-500">Loading trades…</p>
          </div>
        ) : trades.length === 0 ? (
          <div className="bg-gray-800 rounded-xl border border-gray-700 px-6 py-16 text-center">
            <h2 className="text-base font-semibold text-gray-200">No trades logged</h2>
            <p className="text-sm text-gray-600 mt-1">Add your first trade to start the journal.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {periodGroups.map(group => {
              const isOpen = expandedPeriods.has(group.key)
              const stats  = computePeriodStats(group.key, group.trades, group.rolledIn, trades)
              const displayTrades = [
                ...group.trades.map(t => ({ ...t, _rolledIn: false })),
                ...group.rolledIn.map(t => ({ ...t, _rolledIn: true })),
              ]
              return (
                <div key={group.key} className="border border-cyan-500/60 rounded-xl overflow-hidden">
                  {/* Clickable header */}
                  <button
                    onClick={() => togglePeriod(group.key)}
                    className="w-full flex items-center justify-between px-6 py-4 bg-[#071626] hover:bg-[#0c1f36] text-cyan-400 font-semibold text-base tracking-wide transition-colors"
                  >
                    <span>{group.label}</span>
                    <ChevronIcon isOpen={isOpen} />
                  </button>

                  {/* Expanded content */}
                  {isOpen && (
                    <div className="border-t border-cyan-500/30 bg-gray-900/30">
                      {/* Period-specific stats */}
                      <div className="p-4 border-b border-gray-700/50">
                        <PeriodStatsRow stats={stats} />
                      </div>

                      {/* Trades table */}
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-gray-900/60 text-xs uppercase tracking-wide text-gray-500">
                            <TradeTableHeaderRow />
                          </thead>
                          <tbody className="divide-y divide-gray-700/70">
                            {displayTrades.map((trade) => (
                              <TradeTableRow
                                key={`${trade.id}${trade._rolledIn ? '-rolled' : ''}`}
                                trade={trade}
                                onSelect={setActiveTradeId}
                              />
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {showNewTrade && (
        <Modal title="Add Trade" onClose={() => setShowNewTrade(false)}>
          <form onSubmit={addTrade} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Symbol">
                <input value={newTrade.symbol} onChange={(e) => updateNewTrade('symbol', e.target.value)} placeholder="AAPL" className="input" />
              </Field>
              <Field label="Direction">
                <select value={newTrade.direction} onChange={(e) => updateNewTrade('direction', e.target.value)} className="input">
                  <option value="long">Long</option>
                  <option value="short">Short</option>
                </select>
              </Field>
              <Field label="Entry Date">
                <input required type="date" value={newTrade.entryDate} onChange={(e) => updateNewTrade('entryDate', e.target.value)} className="input" />
              </Field>
              <Field label="Entry Price">
                <input required type="number" min="0" step="0.01" value={newTrade.entryPrice} onChange={(e) => updateNewTrade('entryPrice', e.target.value)} className="input" />
              </Field>
              <Field label="Number of Positions">
                <input required type="number" min="0" step="0.0001" value={newTrade.shares} onChange={(e) => updateNewTrade('shares', e.target.value)} className="input" />
              </Field>
              <Field label="Stoploss">
                <input required type="number" min="0" step="0.01" value={newTrade.stopLoss} onChange={(e) => updateNewTrade('stopLoss', e.target.value)} className="input" />
              </Field>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNewTrade(false)} className="btn-secondary">Cancel</button>
              <button type="submit" className="btn-primary">Save Trade</button>
            </div>
          </form>
        </Modal>
      )}

      {activeTrade && (
        <TradeModal
          trade={activeTrade}
          actionForm={actionForm}
          onActionChange={updateAction}
          onActionSubmit={submitAction}
          onClose={() => setActiveTradeId(null)}
          onDelete={() => deleteTrade(activeTrade.id)}
          onTradeChange={updateTradeField}
          onActionRowChange={updateTradeAction}
          onActionRowDelete={deleteTradeAction}
          onNotesChange={updateTradeNotes}
        />
      )}
    </>
  )
}

function TradeModal({ trade, actionForm, onActionChange, onActionSubmit, onClose, onDelete, onTradeChange, onActionRowChange, onActionRowDelete, onNotesChange }) {
  const summary = summarizeTrade(trade)
  const closeSelected = actionForm.type === 'close'
  const [tab, setTab] = useState('details')
  const notes = trade.notes ?? { entry: '', exit: '', lessons: '' }
  const hasNotes = Boolean(notes.entry || notes.exit || notes.lessons)

  return (
    <Modal title={`${trade.symbol} ${trade.direction === 'short' ? 'Short ' : ''}Trade`} onClose={onClose}>
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row gap-4">
          {/* Side tab rail */}
          <div className="flex sm:flex-col gap-1.5 sm:w-32 shrink-0">
            <TabButton active={tab === 'details'} onClick={() => setTab('details')}>Details</TabButton>
            <TabButton active={tab === 'notes'} onClick={() => setTab('notes')} dot={hasNotes}>Notes</TabButton>
          </div>

          {/* Tab content */}
          <div className="flex-1 min-w-0">
            {tab === 'notes' ? (
              <NotesPanel tradeId={trade.id} notes={notes} onNotesChange={onNotesChange} />
            ) : (
              <div className="space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <Stat label="Status"         value={summary.status} />
          <Stat label="Open Positions" value={fmtNumber(summary.openShares)} />
          <Stat label="Open Cost"      value={fmtCurrency(summary.openCost)} />
          <Stat label="Position Value" value={summary.positionValue !== null ? fmtCurrency(summary.positionValue) : '-'} />
          <Stat label="Realised P/L"   value={fmtCurrency(summary.calculatedRealized)} tone={summary.calculatedRealized >= 0 ? 'green' : 'red'} />
          <Stat
            label="Unrealised P/L"
            value={summary.status === 'Open' && summary.unrealized !== null ? fmtCurrency(summary.unrealized) : '-'}
            tone={summary.status === 'Open' && summary.unrealized !== null ? (summary.unrealized >= 0 ? 'green' : 'red') : undefined}
          />
        </div>

        <div className="bg-gray-900/60 border border-gray-700 rounded-lg p-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Symbol">
              <input value={trade.symbol} onChange={(e) => onTradeChange(trade.id, 'symbol', e.target.value)} className="input" />
            </Field>
            <Field label="Initial SL">
              <input type="number" min="0" step="0.01" value={trade.initialStopLoss} onChange={(e) => onTradeChange(trade.id, 'initialStopLoss', e.target.value)} className="input" />
            </Field>
            <Field label="Trailing SL">
              <input type="number" min="0" step="0.01" value={trade.stopLoss} onChange={(e) => onTradeChange(trade.id, 'stopLoss', e.target.value)} className="input" />
            </Field>
          </div>
        </div>

        <form onSubmit={onActionSubmit} className="bg-gray-900/60 border border-gray-700 rounded-lg p-4 space-y-3">
          <div className="grid sm:grid-cols-4 gap-3">
            <Field label="Action">
              <select value={actionForm.type} onChange={(e) => onActionChange('type', e.target.value)} className="input">
                <option value="add">Add</option>
                <option value="trim">Trim</option>
                <option value="close">Close</option>
              </select>
            </Field>
            <Field label="Date">
              <input required type="date" value={actionForm.date} onChange={(e) => onActionChange('date', e.target.value)} className="input" />
            </Field>
            <Field label="Price">
              <input required type="number" min="0" step="0.01" value={actionForm.price} onChange={(e) => onActionChange('price', e.target.value)} className="input" />
            </Field>
            <Field label="Positions">
              <input
                required={!closeSelected}
                disabled={closeSelected}
                type="number"
                min="0"
                step="0.0001"
                value={closeSelected ? fmtNumber(summary.openShares) : actionForm.shares}
                onChange={(e) => onActionChange('shares', e.target.value)}
                className="input disabled:opacity-50"
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={summary.openShares <= 0 && actionForm.type !== 'add'} className="btn-primary disabled:opacity-40">
              Add Journal Action
            </button>
          </div>
        </form>

        <div className="border border-gray-700 rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-900/70 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="text-left px-3 py-2">Action</th>
                <th className="text-left px-3 py-2">Date</th>
                <th className="text-right px-3 py-2">Price</th>
                <th className="text-right px-3 py-2">Positions</th>
                <th className="w-12 px-3 py-2" aria-label="Actions"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-700">
              {trade.actions.map((action) => (
                <tr key={action.id}>
                  <td className="px-3 py-2">
                    <select value={action.type} onChange={(e) => onActionRowChange(trade.id, action.id, 'type', e.target.value)} className="input py-1.5 capitalize">
                      <option value="add">Add</option>
                      <option value="trim">Trim</option>
                      <option value="close">Close</option>
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <input type="date" value={action.date} onChange={(e) => onActionRowChange(trade.id, action.id, 'date', e.target.value)} className="input py-1.5" />
                  </td>
                  <td className="px-3 py-2">
                    <input type="number" min="0" step="0.01" value={action.price} onChange={(e) => onActionRowChange(trade.id, action.id, 'price', e.target.value)} className="input py-1.5 text-right" />
                  </td>
                  <td className="px-3 py-2">
                    <input type="number" min="0" step="0.0001" value={action.shares} onChange={(e) => onActionRowChange(trade.id, action.id, 'shares', e.target.value)} className="input py-1.5 text-right" />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => onActionRowDelete(trade.id, action.id)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-red-900/80 bg-red-950/70 text-red-300 transition-colors hover:bg-red-900"
                      aria-label="Delete entry"
                      title="Delete entry"
                    >
                      <TrashIcon />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

              </div>
            )}
          </div>
        </div>

        {/* Footer — always visible across tabs */}
        <div className="flex justify-between gap-2 border-t border-gray-700 pt-4">
          <button type="button" onClick={onDelete} className="px-3 py-1.5 bg-red-950 hover:bg-red-900 rounded text-xs text-red-300 border border-red-900 transition-colors">
            Delete Trade
          </button>
          <button type="button" onClick={onClose} className="btn-secondary">Done</button>
        </div>
      </div>
    </Modal>
  )
}

function TabButton({ active, onClick, children, dot }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative text-left px-3 py-2 rounded-lg text-sm font-medium border transition-colors ${
        active
          ? 'bg-blue-700/20 text-blue-300 border-blue-600'
          : 'bg-gray-800 text-gray-400 border-gray-700 hover:bg-gray-700 hover:text-gray-200'
      }`}
    >
      {children}
      {dot && <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-cyan-400 align-middle" />}
    </button>
  )
}

function NotesPanel({ tradeId, notes, onNotesChange }) {
  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-600">Free-form journal for this trade — saves automatically.</p>
      <NotesField
        label="Reason for Entry"
        placeholder="Setup (VCP / HTF / base breakout / U&R), trigger, theme, why now…"
        value={notes.entry}
        onChange={(v) => onNotesChange(tradeId, 'entry', v)}
      />
      <NotesField
        label="Reason for Exit"
        placeholder="Why you exited or trimmed — EMA loss, stop, target, invalidation… (leave blank if still open)"
        value={notes.exit}
        onChange={(v) => onNotesChange(tradeId, 'exit', v)}
      />
      <NotesField
        label="Lessons / Review"
        placeholder="What to repeat or avoid next time…"
        value={notes.lessons}
        onChange={(v) => onNotesChange(tradeId, 'lessons', v)}
      />
    </div>
  )
}

function NotesField({ label, placeholder, value, onChange }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-gray-500 mb-1.5">{label}</span>
      <textarea
        rows={4}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="input font-sans leading-relaxed resize-y min-h-[96px]"
      />
    </label>
  )
}

function PeriodStatsRow({ stats }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-3">
      <Stat label="Total Trades"   value={stats.totalTrades} />
      <Stat label="Open Trades"    value={stats.openCount} />
      <Stat label="Closed Trades"  value={stats.closedCount} />
      <Stat
        label="Monthly Net P/L"
        value={stats.closedCount > 0 ? fmtCurrency(stats.totalPl) : '—'}
        tone={stats.closedCount > 0 ? (stats.totalPl >= 0 ? 'green' : 'red') : undefined}
      />
      <Stat
        label="Win Rate"
        value={stats.winRate !== null ? `${Math.round(stats.winRate)}%` : '—'}
      />
      <Stat
        label="Avg Gain"
        value={stats.avgGain !== null ? fmtCurrency(stats.avgGain) : '—'}
        tone={stats.avgGain !== null ? 'green' : undefined}
      />
      <Stat
        label="Avg Loss"
        value={stats.avgLoss !== null ? fmtCurrency(stats.avgLoss) : '—'}
        tone={stats.avgLoss !== null ? 'red' : undefined}
      />
      <Stat
        label="Biggest Win"
        value={stats.biggestWin !== null ? fmtCurrency(stats.biggestWin) : '—'}
        tone={stats.biggestWin !== null ? 'green' : undefined}
      />
      <Stat
        label="Biggest Loss"
        value={stats.biggestLoss !== null ? fmtCurrency(stats.biggestLoss) : '—'}
        tone={stats.biggestLoss !== null ? 'red' : undefined}
      />
    </div>
  )
}

const MONTHLY_COLS = [
  { key: 'avgGainPct',     label: 'Avg Gain%',  align: 'right', cls: 'text-emerald-400', fmt: (r) => fmtSignedPct(r.avgGainPct) },
  { key: 'avgLossPct',     label: 'Avg Loss%',  align: 'right', cls: 'text-red-400',     fmt: (r) => fmtSignedPct(r.avgLossPct) },
  { key: 'glRatio',        label: 'G/L Ratio',  align: 'right', cls: null,               fmt: (r) => fmtRatio(r.glRatio), tone: (r) => r.glRatio == null ? '' : r.glRatio >= 1 ? 'text-emerald-400' : 'text-red-400' },
  { key: 'winPct',         label: 'Win%',       align: 'right', cls: 'text-emerald-400', fmt: (r) => r.winPct  != null ? `${r.winPct.toFixed(1)}%`  : '—' },
  { key: 'lossPct',        label: 'Loss%',      align: 'right', cls: 'text-red-400',     fmt: (r) => r.lossPct != null ? `${r.lossPct.toFixed(1)}%` : '—' },
  { key: 'wins',           label: 'Wins',       align: 'right', cls: 'text-emerald-400', fmt: (r) => fmtNumber(r.wins) },
  { key: 'losses',         label: 'Losses',     align: 'right', cls: 'text-red-400',     fmt: (r) => fmtNumber(r.losses) },
  { key: 'numTrades',      label: '# Trades',   align: 'right', cls: 'text-gray-100',    fmt: (r) => fmtNumber(r.numTrades) },
  { key: 'biggestGainPct', label: 'Lg Gain',    align: 'right', cls: 'text-emerald-400', fmt: (r) => fmtSignedPct(r.biggestGainPct) },
  { key: 'biggestLossPct', label: 'Lg Loss',    align: 'right', cls: 'text-red-400',     fmt: (r) => fmtSignedPct(r.biggestLossPct) },
  { key: 'daysW',          label: 'Days W',     align: 'right', cls: 'text-emerald-400', fmt: (r) => fmtDays(r.daysW) },
  { key: 'daysL',          label: 'Days L',     align: 'right', cls: 'text-red-400',     fmt: (r) => fmtDays(r.daysL) },
  { key: 'plRatio',        label: 'P/L Ratio',  align: 'right', cls: null,               fmt: (r) => fmtRatio(r.plRatio), tone: (r) => r.plRatio == null ? '' : r.plRatio >= 1 ? 'text-emerald-400' : 'text-red-400' },
  { key: 'profitFactor',   label: 'Profit Factor', align: 'right', cls: null,            fmt: (r) => fmtRatio(r.profitFactor), tone: (r) => r.profitFactor == null ? '' : r.profitFactor >= 1 ? 'text-emerald-400' : 'text-red-400' },
]

function MonthlySummaryRow({ row, highlight }) {
  return (
    <tr className={highlight ? 'bg-gray-900/50' : undefined}>
      <td className={`px-4 py-3 font-semibold whitespace-nowrap ${highlight ? 'text-cyan-400' : 'text-gray-200'}`}>
        {row.label}
      </td>
      {MONTHLY_COLS.map((col) => (
        <td
          key={col.key}
          className={`px-4 py-3 text-right font-mono whitespace-nowrap ${col.tone ? col.tone(row) : col.cls}`}
        >
          {col.fmt(row)}
        </td>
      ))}
    </tr>
  )
}

function MonthlySummaryTable({ rows, totalRow }) {
  return (
    <div className="bg-gray-800 rounded-xl border border-gray-700 overflow-hidden">
      <div className="px-5 py-4 border-b border-gray-700">
        <h2 className="text-base font-semibold text-white">Monthly Summary</h2>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-900/60 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="text-left font-semibold px-4 py-3 whitespace-nowrap">Month</th>
              {MONTHLY_COLS.map((col) => (
                <th key={col.key} className="text-right font-semibold px-4 py-3 whitespace-nowrap">{col.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-700/70">
            <MonthlySummaryRow row={totalRow} highlight />
            {rows.map((row) => <MonthlySummaryRow key={row.key} row={row} />)}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function RGainLossChart({ data, onSelect }) {
  if (data.length === 0) return null
  return (
    <div className="bg-gray-800 rounded-xl border border-gray-700 p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-base font-semibold text-white">R Gain / Loss</h2>
        <div className="flex items-center gap-4 text-xs text-gray-400">
          <span className="flex items-center gap-1.5"><span className="inline-block w-2 h-2 rounded-full bg-emerald-400" />Gain</span>
          <span className="flex items-center gap-1.5"><span className="inline-block w-2 h-2 rounded-full bg-red-400" />Loss</span>
        </div>
      </div>
      <ResponsiveContainer width="100%" height={220}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" vertical={false} />
          <XAxis dataKey="index" tick={{ fill: '#6b7280', fontSize: 11 }} axisLine={{ stroke: '#374151' }} tickLine={false} />
          <YAxis
            tick={{ fill: '#6b7280', fontSize: 11 }}
            axisLine={{ stroke: '#374151' }}
            tickLine={false}
            tickFormatter={(v) => `${v >= 0 ? '+' : ''}${v}R`}
            width={56}
          />
          <Tooltip
            contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: '#ffffff' }}
            itemStyle={{ color: '#ffffff' }}
            labelFormatter={(_, payload) => payload?.[0]?.payload?.symbol ?? ''}
            formatter={(value) => [`${value >= 0 ? '+' : ''}${value.toFixed(2)}R`, 'R']}
          />
          <ReferenceLine y={0} stroke="#374151" />
          <Bar dataKey="r">
            {data.map((d) => (
              <Cell
                key={d.index}
                fill={d.r >= 0 ? '#34d399' : '#f87171'}
                onClick={() => onSelect?.(d.tradeId)}
                style={{ cursor: 'pointer' }}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function RCurveChart({ data, total, closedOnly, onToggle }) {
  if (data.length === 0) return null
  return (
    <div className="bg-gray-800 rounded-xl border border-gray-700 p-5">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold text-white">R-Curve (Cumulative R-Multiples)</h2>
          <span className="text-xs text-gray-500">
            &middot; Total {total >= 0 ? '+' : ''}{total.toFixed(1)}R
          </span>
        </div>
        <button
          type="button"
          onClick={onToggle}
          className="flex items-center gap-2 text-xs text-gray-400"
        >
          <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${closedOnly ? 'bg-cyan-600' : 'bg-gray-600'}`}>
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${closedOnly ? 'translate-x-4' : 'translate-x-1'}`} />
          </span>
          Closed only
        </button>
      </div>
      <ResponsiveContainer width="100%" height={220}>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" vertical={false} />
          <XAxis dataKey="date" tick={{ fill: '#6b7280', fontSize: 11 }} axisLine={{ stroke: '#374151' }} tickLine={false} minTickGap={40} />
          <YAxis
            tick={{ fill: '#6b7280', fontSize: 11 }}
            axisLine={{ stroke: '#374151' }}
            tickLine={false}
            tickFormatter={(v) => `${v}R`}
            width={48}
          />
          <Tooltip
            contentStyle={{ background: '#111827', border: '1px solid #374151', borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: '#ffffff' }}
            itemStyle={{ color: '#ffffff' }}
            formatter={(value) => [`${value >= 0 ? '+' : ''}${value.toFixed(2)}R`, 'Cumulative']}
          />
          <ReferenceLine y={0} stroke="#374151" />
          <Line type="monotone" dataKey="cumulative" stroke="#38bdf8" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

function Modal({ title, children, onClose }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-gray-950/75 px-4 py-6">
      <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-800 border border-gray-700 rounded-xl shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between bg-gray-800 border-b border-gray-700 px-5 py-4">
          <h2 className="text-lg font-semibold text-white">{title}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-500 hover:text-gray-200 hover:bg-gray-700 transition-colors" aria-label="Close">
            <CloseIcon />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-gray-500 mb-1.5">{label}</span>
      {children}
    </label>
  )
}

function Stat({ label, value, tone }) {
  const color = tone === 'green' ? 'text-emerald-400' : tone === 'red' ? 'text-red-400' : 'text-gray-100'

  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 px-4 py-3">
      <div className="text-[10px] uppercase tracking-wide text-gray-600">{label}</div>
      <div className={`text-lg font-bold tabular-nums mt-1 ${color}`}>{value}</div>
    </div>
  )
}

function WinStat({ stats }) {
  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 px-4 py-3">
      <div className="text-[10px] uppercase tracking-wide text-gray-600 mb-1">Win Rate</div>
      <div className="text-lg font-bold tabular-nums text-gray-100">
        {stats === null ? '—' : `${stats.winRate}%`}
      </div>
    </div>
  )
}

function AvgRStat({ label, value, tone }) {
  const color = tone === 'green' ? 'text-emerald-400' : 'text-red-400'
  const display = value == null
    ? '—'
    : `${value >= 0 ? '+' : ''}${value.toFixed(2)}R`
  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 px-4 py-3">
      <div className="text-[10px] uppercase tracking-wide text-gray-600 mb-1">{label}</div>
      <div className={`text-lg font-bold tabular-nums mt-1 ${value == null ? 'text-gray-600' : color}`}>{display}</div>
    </div>
  )
}

function ProfitFactorStat({ stats }) {
  const value = stats === null || stats.profitFactor === null
    ? '—'
    : stats.profitFactor === Infinity
      ? '∞'
      : stats.profitFactor.toFixed(2)
  const tone = stats?.profitFactor > 1 ? 'text-emerald-400' : stats?.profitFactor !== null ? 'text-red-400' : 'text-gray-100'
  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 px-4 py-3">
      <div className="text-[10px] uppercase tracking-wide text-gray-600 mb-1">Profit Factor</div>
      <div className={`text-lg font-bold tabular-nums mt-1 ${tone}`}>{value}</div>
    </div>
  )
}

function ExpectancyStat({ stats }) {
  const value = stats === null || stats.expectancy === null ? '—' : fmtCurrency(stats.expectancy)
  const tone = stats?.expectancy > 0 ? 'text-emerald-400' : stats?.expectancy < 0 ? 'text-red-400' : 'text-gray-100'
  return (
    <div className="bg-gray-800 rounded-lg border border-gray-700 px-4 py-3">
      <div className="text-[10px] uppercase tracking-wide text-gray-600 mb-1">Expectancy</div>
      <div className={`text-lg font-bold tabular-nums mt-1 ${tone}`}>{value}</div>
    </div>
  )
}

function TradeTableHeaderRow() {
  return (
    <tr>
      <th className="text-left font-semibold px-4 py-3 whitespace-nowrap">Trade</th>
      <th className="text-left font-semibold px-4 py-3 whitespace-nowrap">Entry Date</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Entry Price</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Current Price</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Open Position</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Initial SL</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Trailing SL</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Dollar Cost</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Position Value</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Max Loss</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Realised P/L</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">Unrealised P/L</th>
      <th className="text-right font-semibold px-4 py-3 whitespace-nowrap">R</th>
      <th className="text-left font-semibold px-4 py-3 whitespace-nowrap">Status</th>
    </tr>
  )
}

function TradeTableRow({ trade, onSelect }) {
  const firstAction = trade.actions[0] ?? { date: '', price: 0 }
  const summary     = summarizeTrade(trade)
  return (
    <tr
      onClick={() => onSelect(trade.id)}
      className="cursor-pointer hover:bg-gray-700/40 transition-colors"
    >
      <td className="px-4 py-3 font-semibold text-gray-100 whitespace-nowrap">
        {trade.symbol}
        {trade.direction === 'short' && (
          <span className="ml-2 text-[10px] font-normal text-amber-400 border border-amber-800 rounded px-1 py-0.5 align-middle">
            Short
          </span>
        )}
        {(trade.notes?.entry || trade.notes?.exit || trade.notes?.lessons) && (
          <span title="Has notes" className="ml-1.5 text-gray-500 align-middle">✎</span>
        )}
        {trade._rolledIn && (
          <span className="ml-2 text-[10px] font-normal text-cyan-400 border border-cyan-800 rounded px-1 py-0.5 align-middle">
            ↗ Rolled
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-gray-400 whitespace-nowrap">{firstAction.date}</td>
      <td className="px-4 py-3 text-right font-mono text-gray-300">{fmtCurrency(toNumber(firstAction.price))}</td>
      <td className="px-4 py-3 text-right font-mono text-gray-300">
        {hasNumber(trade.currentPrice) ? fmtCurrency(toNumber(trade.currentPrice)) : '-'}
      </td>
      <td className="px-4 py-3 text-right font-mono text-gray-300">{fmtNumber(summary.openShares)}</td>
      <td className="px-4 py-3 text-right font-mono text-gray-300">{fmtCurrency(toNumber(trade.initialStopLoss))}</td>
      <td className="px-4 py-3 text-right font-mono text-gray-300">{fmtCurrency(toNumber(trade.stopLoss))}</td>
      <td className="px-4 py-3 text-right font-mono text-gray-100">{fmtCurrency(summary.openCost)}</td>
      <td className="px-4 py-3 text-right font-mono text-gray-100">
        {summary.positionValue !== null ? fmtCurrency(summary.positionValue) : '-'}
      </td>
      <td className={`px-4 py-3 text-right font-mono ${summary.maxLoss >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
        {fmtCurrency(summary.maxLoss)}
      </td>
      <td className={`px-4 py-3 text-right font-mono ${summary.calculatedRealized >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
        {fmtCurrency(summary.calculatedRealized)}
      </td>
      <td className={`px-4 py-3 text-right font-mono ${summary.status !== 'Open' || summary.unrealized === null ? 'text-gray-500' : summary.unrealized >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
        {summary.status === 'Open' && summary.unrealized !== null ? fmtCurrency(summary.unrealized) : '-'}
      </td>
      {(() => {
        if (summary.status !== 'Closed') {
          return <td className="px-4 py-3 text-right font-mono text-gray-700">—</td>
        }
        const stopLoss = toNumber(trade.initialStopLoss)
        const firstAdd = trade.actions.find(a => a.type === 'add')
        const initialR = firstAdd
          ? Math.abs((toNumber(firstAdd.price) - stopLoss) * toNumber(firstAdd.shares))
          : 0
        if (initialR <= 0) {
          return <td className="px-4 py-3 text-right font-mono text-gray-700">—</td>
        }
        const pl = summary.calculatedRealized
        const r  = pl / initialR
        return (
          <td className={`px-4 py-3 text-right font-mono font-semibold ${r >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {`${r >= 0 ? '+' : ''}${r.toFixed(2)}R`}
          </td>
        )
      })()}
      <td className="px-4 py-3">
        <StatusBadge status={summary.status} />
      </td>
    </tr>
  )
}

function StatusBadge({ status }) {
  const open = status === 'Open'
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold border ${
      open
        ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
        : 'bg-gray-900 text-gray-400 border-gray-700'
    }`}>
      {status}
    </span>
  )
}

function ChevronIcon({ isOpen }) {
  return (
    <svg
      className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v14m7-7H5" />
    </svg>
  )
}

function RefreshIcon({ spinning }) {
  return (
    <svg className={`w-3 h-3 ${spinning ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
      />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 7h12M10 11v6m4-6v6M9 7V5h6v2m-8 0l1 13h8l1-13" />
    </svg>
  )
}

