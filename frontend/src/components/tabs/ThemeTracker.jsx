/**
 * ThemeTracker.jsx  —  "Theme Tracker" tab
 * -----------------------------------------
 * Sortable thematic-ETF table with same metrics as Sector Strength, plus a
 * Theme column. Clicking the ticker opens a chart; clicking the row opens
 * a top-10-holdings modal whose tickers are also chart-clickable.
 */

import { useState, useEffect, useCallback } from 'react'
import { useThemeTracker } from '../../hooks/useThemeTracker'
import { ChartModal } from '../ChartModal'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtPct(v) {
  if (v == null) return '—'
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`
}

function fmtPrice(v) {
  if (v == null) return '—'
  if (v >= 1000) return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${v.toFixed(2)}`
}

function perfColor(v) {
  if (v == null) return 'text-gray-600'
  return v >= 0 ? 'text-emerald-400' : 'text-red-400'
}

function fmtSigned(v, digits = 2) {
  if (v == null) return '—'
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`
}

function fmtNumber(v, digits = 2) {
  if (v == null) return '—'
  return v.toFixed(digits)
}

function extensionColor(v) {
  if (v == null) return 'text-gray-300'
  if (v >= 7)  return 'text-purple-400'
  if (v >= 0)  return 'text-emerald-400'
  return 'text-red-400'
}

function fmtRsSts(v) {
  if (v == null) return '—'
  return `${Math.round(v * 100)}%`
}

function rsStsColor(v) {
  if (v == null) return 'text-gray-600'
  if (v >= 0.85) return 'text-emerald-400'
  if (v >= 0.70) return 'text-yellow-400'
  if (v >= 0.50) return 'text-orange-400'
  return 'text-red-400'
}

function fmtCooldown(secs) {
  if (secs <= 0) return ''
  const m = Math.floor(secs / 60)
  const s = secs % 60
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

const COLUMNS = [
  { key: 'symbol',    label: 'Ticker',    align: 'left'  },
  { key: 'name',      label: 'ETF',       align: 'left'  },
  { key: 'theme',     label: 'Theme',     align: 'left'  },
  { key: 'price',     label: 'Price',     align: 'right' },
  { key: 'extension', label: 'Extension', align: 'right' },
  { key: 'adrPct',    label: 'ADR%',      align: 'right' },
  { key: 'rsSts',     label: 'RS_STS',    align: 'right' },
  { key: 'perf1d',    label: '1D',        align: 'right' },
  { key: 'perf1w',    label: '1W',        align: 'right' },
  { key: 'perf1m',    label: '1M',        align: 'right' },
  { key: 'perfYtd',   label: 'YTD',       align: 'right' },
]

// ── Holdings Modal (top-10 by weight) ────────────────────────────────────────

function HoldingsModal({ etfSymbol, etfData, holdings, onClose, onOpenChart }) {
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  const [sort, setSort] = useState({ by: 'weight', dir: 'desc' })

  function toggleSort(col) {
    setSort(s => s.by === col
      ? { by: col, dir: s.dir === 'desc' ? 'asc' : 'desc' }
      : { by: col, dir: 'desc' }
    )
  }

  const sorted = [...(holdings ?? [])].sort((a, b) => {
    const av = a[sort.by] ?? (sort.dir === 'asc' ? Infinity : -Infinity)
    const bv = b[sort.by] ?? (sort.dir === 'asc' ? Infinity : -Infinity)
    if (typeof av === 'string') return sort.dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
    return sort.dir === 'asc' ? av - bv : bv - av
  })

  const HOLDING_COLS = [
    { key: 'name',      label: 'Company',   align: 'left'  },
    { key: 'symbol',    label: 'Ticker',    align: 'left'  },
    { key: 'weight',    label: 'Weight',    align: 'right' },
    { key: 'price',     label: 'Price',     align: 'right' },
    { key: 'extension', label: 'Extension', align: 'right' },
    { key: 'adrPct',    label: 'ADR%',      align: 'right' },
    { key: 'rsSts',     label: 'RS_STS',    align: 'right' },
    { key: 'perf1d',    label: '1D',        align: 'right' },
    { key: 'perf1w',    label: '1W',        align: 'right' },
    { key: 'perf1m',    label: '1M',        align: 'right' },
    { key: 'perfYtd',   label: 'YTD',       align: 'right' },
  ]

  const SortIcon = ({ col }) => {
    if (sort.by !== col) return <span className="text-gray-700 ml-1">↕</span>
    return <span className="text-blue-400 ml-1">{sort.dir === 'asc' ? '↑' : '↓'}</span>
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" onClick={onClose}>
      <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" />

      <div
        className="relative z-10 flex flex-col w-full max-w-6xl bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl overflow-hidden"
        style={{ maxHeight: '85vh' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-800 shrink-0">
          <div className="min-w-0">
            <span className="font-mono font-bold text-white text-base">{etfSymbol}</span>
            <span className="ml-2 text-gray-400 text-sm truncate">{etfData?.name}</span>
            {etfData?.theme && (
              <span className="ml-2 px-2 py-0.5 text-xs rounded bg-blue-900/40 text-blue-300 border border-blue-800/60">
                {etfData.theme}
              </span>
            )}
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <span className="text-xs text-gray-500">Top {(holdings ?? []).length} holdings · yfinance</span>
            <button
              onClick={onClose}
              className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-700 rounded-lg transition-colors"
              aria-label="Close"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-auto flex-1 min-h-0">
          {!holdings || holdings.length === 0 ? (
            <div className="flex items-center justify-center h-32 text-gray-600 text-sm">
              Holdings data not available
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-900 border-b border-gray-800 z-10">
                <tr>
                  {HOLDING_COLS.map(col => (
                    <th
                      key={col.key}
                      onClick={() => toggleSort(col.key)}
                      className={`px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-300 select-none whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                    >
                      {col.label}<SortIcon col={col.key} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((h, i) => (
                  <tr
                    key={h.symbol}
                    className={`border-b border-gray-800/60 hover:bg-gray-800/40 transition-colors ${i % 2 === 0 ? '' : 'bg-gray-800/20'}`}
                  >
                    <td className="px-3 py-2 text-gray-300 max-w-[180px] truncate">{h.name}</td>
                    <td className="px-3 py-2">
                      <button
                        onClick={(e) => { e.stopPropagation(); onOpenChart(h.symbol, h.name, h.price, h.perf1d) }}
                        className="font-mono text-xs text-blue-400 hover:text-blue-300 transition-colors"
                      >
                        {h.symbol}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right text-gray-400 tabular-nums text-xs">
                      {h.weight != null ? `${h.weight.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-300">{fmtPrice(h.price)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${extensionColor(h.extension)}`}>
                      {fmtSigned(h.extension, 1)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-300">{fmtNumber(h.adrPct, 2)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${rsStsColor(h.rsSts)}`}>{fmtRsSts(h.rsSts)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${perfColor(h.perf1d)}`}>{fmtPct(h.perf1d)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${perfColor(h.perf1w)}`}>{fmtPct(h.perf1w)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${perfColor(h.perf1m)}`}>{fmtPct(h.perf1m)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${perfColor(h.perfYtd)}`}>{fmtPct(h.perfYtd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Main tab ──────────────────────────────────────────────────────────────────

export function ThemeTracker() {
  const { data, setData, loading, error, setLastUpdated, refresh } = useThemeTracker()

  const [sort,       setSort]       = useState({ by: 'perf1d', dir: 'desc' })
  const [selected,   setSelected]   = useState(null)
  const [chartState, setChartState] = useState(null)

  const openChart = useCallback((symbol, name, price, changePercent) => {
    setChartState({ symbol, quote: { name, price, changePercent } })
  }, [])

  // Manual refresh state
  const [manRefreshing,   setManRefreshing]   = useState(false)
  const [manRefreshMsg,   setManRefreshMsg]   = useState(null)
  const [manCooldownEnd,  setManCooldownEnd]  = useState(0)
  const [manCooldownLeft, setManCooldownLeft] = useState(0)

  useEffect(() => {
    if (manCooldownEnd <= 0) return
    const tick = () => {
      const left = Math.max(0, Math.ceil((manCooldownEnd - Date.now()) / 1000))
      setManCooldownLeft(left)
      if (left <= 0) setManCooldownEnd(0)
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [manCooldownEnd])

  const handleManualRefresh = useCallback(async () => {
    if (manRefreshing || manCooldownLeft > 0) return
    setManRefreshing(true)
    setManRefreshMsg(null)
    try {
      const res = await fetch(`${API_BASE}/api/theme-tracker/refresh`, { method: 'POST' })
      const body = await res.json().catch(() => ({}))

      if (res.status === 429 && body.retryAfterSecs) {
        setManCooldownEnd(Date.now() + body.retryAfterSecs * 1000)
        setManRefreshMsg({ type: 'cooldown' })
        return
      }

      if (body.data) {
        setData(body.data)
        if (body.fetchedAt) setLastUpdated(new Date(body.fetchedAt))
      }

      if (body.error) {
        setManRefreshMsg({ type: 'error', text: body.error })
      } else {
        const time = new Date(body.fetchedAt ?? Date.now()).toLocaleTimeString('en-US', {
          timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
        })
        setManRefreshMsg({ type: 'ok', text: `Updated ${time}` })
        setManCooldownEnd(Date.now() + 2 * 60 * 1000)
      }
    } catch (err) {
      setManRefreshMsg({ type: 'error', text: err.message })
    } finally {
      setManRefreshing(false)
    }
  }, [manRefreshing, manCooldownLeft, setData, setLastUpdated])

  function toggleSort(col) {
    setSort(s => s.by === col
      ? { by: col, dir: s.dir === 'desc' ? 'asc' : 'desc' }
      : { by: col, dir: (col === 'name' || col === 'theme' || col === 'symbol') ? 'asc' : 'desc' }
    )
  }

  const SortIcon = ({ col }) => {
    if (sort.by !== col) return <span className="text-gray-700 ml-1">↕</span>
    return <span className="text-blue-400 ml-1">{sort.dir === 'asc' ? '↑' : '↓'}</span>
  }

  const rows = data?.themes ? Object.values(data.themes) : []

  const sorted = [...rows].sort((a, b) => {
    const av = a[sort.by] ?? (sort.dir === 'asc' ? Infinity : -Infinity)
    const bv = b[sort.by] ?? (sort.dir === 'asc' ? Infinity : -Infinity)
    if (typeof av === 'string') return sort.dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
    return sort.dir === 'asc' ? av - bv : bv - av
  })

  const updatedStr = data?.fetchedAt
    ? new Date(data.fetchedAt).toLocaleString('en-US', {
        timeZone: 'America/New_York', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
      })
    : null

  const btnDisabled = manRefreshing || manCooldownLeft > 0 || loading

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">Thematic ETF Tracker</h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Thematic ETFs (AUM ≥ $100M) vs SPY · Extension = ATR-units from 50SMA · RS_STS = 22-day RS percent rank · click a row for top-10 holdings
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          {updatedStr && (
            <span className="text-xs text-gray-600 hidden sm:inline">{updatedStr}</span>
          )}
          <div className="flex items-center gap-2">
            {manRefreshMsg && (
              <span className={`text-xs ${
                manRefreshMsg.type === 'ok'      ? 'text-emerald-400' :
                manRefreshMsg.type === 'cooldown' ? 'text-amber-400'   :
                'text-red-400'
              }`}>
                {manRefreshMsg.type === 'ok'       ? `âœ“ ${manRefreshMsg.text}` :
                 manRefreshMsg.type === 'cooldown'  ? 'âš  Rate limited'          :
                 `âš  ${manRefreshMsg.text}`}
              </span>
            )}
            {manCooldownLeft > 0 && (
              <span className="text-xs text-gray-600">
                {fmtCooldown(manCooldownLeft)}
              </span>
            )}
            <button
              onClick={handleManualRefresh}
              disabled={btnDisabled}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded-lg text-gray-300 border border-gray-700 transition-colors"
            >
              <svg
                className={`w-3 h-3 ${manRefreshing ? 'animate-spin' : ''}`}
                fill="none" stroke="currentColor" viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Fetch error */}
      {error && (
        <div className="flex items-center justify-between bg-red-950/50 border border-red-900 rounded-lg px-4 py-3">
          <span className="text-red-400 text-sm font-mono">{error}</span>
          <button onClick={refresh} className="shrink-0 ml-4 text-xs px-3 py-1 bg-red-900 hover:bg-red-800 rounded text-red-200 transition-colors">Retry</button>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && !data && (
        <div className="bg-gray-800 rounded-xl border border-gray-700 overflow-hidden">
          <div className="h-10 bg-gray-800 border-b border-gray-700" />
          {[...Array(15)].map((_, i) => (
            <div key={i} className="h-12 border-b border-gray-800/60 bg-gray-800 animate-pulse" style={{ opacity: 1 - i * 0.05 }} />
          ))}
        </div>
      )}

      {/* No data yet */}
      {!loading && !error && !data && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-500 text-sm">No data yet — use the Refresh button to fetch theme data</p>
        </div>
      )}

      {/* Table */}
      {data && rows.length > 0 && (
        <div className="bg-gray-800 rounded-xl border border-gray-700 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-gray-700">
                <tr className="bg-gray-800">
                  {COLUMNS.map(col => (
                    <th
                      key={col.key}
                      onClick={() => toggleSort(col.key)}
                      className={`px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-300 select-none whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                    >
                      {col.label}<SortIcon col={col.key} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((row, i) => (
                  <tr
                    key={row.symbol}
                    onClick={() => setSelected(row.symbol)}
                    className={`border-b border-gray-800/60 cursor-pointer hover:bg-gray-700/50 transition-colors ${i % 2 === 0 ? '' : 'bg-gray-800/30'}`}
                  >
                    <td className="px-4 py-3">
                      <button
                        onClick={(e) => { e.stopPropagation(); openChart(row.symbol, row.name, row.price, row.perf1d) }}
                        className="font-mono text-xs text-blue-400 hover:text-blue-300 shrink-0 text-left transition-colors"
                      >
                        {row.symbol}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-gray-200 text-sm max-w-[260px] truncate">{row.name}</td>
                    <td className="px-4 py-3">
                      <span className="text-xs px-2 py-0.5 rounded bg-gray-700/60 text-gray-300 whitespace-nowrap">
                        {row.theme}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-300 font-medium">
                      {fmtPrice(row.price)}
                    </td>
                    <td className={`px-4 py-3 text-right tabular-nums ${extensionColor(row.extension)}`}>
                      {fmtSigned(row.extension, 1)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-300">
                      {fmtNumber(row.adrPct, 2)}
                    </td>
                    <td className={`px-4 py-3 text-right tabular-nums ${rsStsColor(row.rsSts)}`}>
                      {fmtRsSts(row.rsSts)}
                    </td>
                    <td className={`px-4 py-3 text-right tabular-nums ${perfColor(row.perf1d)}`}>{fmtPct(row.perf1d)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${perfColor(row.perf1w)}`}>{fmtPct(row.perf1w)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${perfColor(row.perf1m)}`}>{fmtPct(row.perf1m)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${perfColor(row.perfYtd)}`}>{fmtPct(row.perfYtd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Holdings Modal */}
      {selected && (
        <HoldingsModal
          etfSymbol={selected}
          etfData={data?.themes?.[selected]}
          holdings={data?.holdings?.[selected]}
          onClose={() => setSelected(null)}
          onOpenChart={openChart}
        />
      )}

      {/* Chart Modal — rendered after HoldingsModal so it stacks on top */}
      {chartState && (
        <ChartModal
          symbol={chartState.symbol}
          quote={chartState.quote}
          onClose={() => setChartState(null)}
        />
      )}
    </div>
  )
}

