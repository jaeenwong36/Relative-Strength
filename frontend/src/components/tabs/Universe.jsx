/**
 * Universe.jsx  —  "Universe" tab
 * --------------------------------
 * Full-market screener over all US common stocks (~5-6k). Virtualized table
 * (only visible rows are in the DOM) with search, min-price / min-$-volume
 * filters, and column sorting. Clicking a ticker opens the chart.
 *
 * Data comes from a long-running BACKGROUND job (see useUniverse): the Refresh
 * button kicks it off and the hook polls for live progress.
 */

import { useState, useMemo, useRef, useCallback } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useUniverse } from '../../hooks/useUniverse'
import { ChartModal } from '../ChartModal'

// ── Formatters (mirror ThemeTracker) ─────────────────────────────────────────

function fmtPct(v)   { return v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%` }
function fmtPrice(v) {
  if (v == null) return '—'
  if (v >= 1000) return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${v.toFixed(2)}`
}
function fmtSigned(v, d = 1) { return v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}` }
function fmtNumber(v, d = 2) { return v == null ? '—' : v.toFixed(d) }
function fmtRsSts(v)         { return v == null ? '—' : `${Math.round(v * 100)}%` }

function fmtVol(v) {
  if (v == null) return '—'
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(v)
}
function fmtDollar(v) {
  if (v == null) return '—'
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`
  return `$${v}`
}
function fmtMktCap(v) {
  if (v == null) return '—'
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`
  if (v >= 1e9)  return `$${(v / 1e9).toFixed(1)}B`
  if (v >= 1e6)  return `$${(v / 1e6).toFixed(0)}M`
  return `$${v.toLocaleString()}`
}

function perfColor(v)      { return v == null ? 'text-gray-600' : v >= 0 ? 'text-emerald-400' : 'text-red-400' }
function extensionColor(v) {
  if (v == null) return 'text-gray-300'
  if (v >= 7)  return 'text-purple-400'
  if (v >= 0)  return 'text-emerald-400'
  return 'text-red-400'
}
function rsStsColor(v) {
  if (v == null) return 'text-gray-600'
  if (v >= 0.85) return 'text-emerald-400'
  if (v >= 0.70) return 'text-yellow-400'
  if (v >= 0.50) return 'text-orange-400'
  return 'text-red-400'
}

// ── Table layout ──────────────────────────────────────────────────────────────

const COLUMNS = [
  { key: 'symbol',    label: 'Ticker',   align: 'left'  },
  { key: 'name',      label: 'Name',     align: 'left'  },
  { key: 'marketCap', label: 'Mkt Cap',  align: 'right' },
  { key: 'sector',    label: 'Sector',   align: 'left'  },
  { key: 'industry',  label: 'Industry', align: 'left'  },
  { key: 'price',     label: 'Price',    align: 'right' },
  { key: 'extension', label: 'Ext',      align: 'right' },
  { key: 'adrPct',    label: 'ADR%',     align: 'right' },
  { key: 'rsSts',     label: 'RS',       align: 'right' },
  { key: 'perf1d',    label: '1D',       align: 'right' },
  { key: 'perf1w',    label: '1W',       align: 'right' },
  { key: 'perf1m',    label: '1M',       align: 'right' },
  { key: 'perfYtd',   label: 'YTD',      align: 'right' },
  { key: 'avgVol',    label: 'Avg Vol',  align: 'right' },
  { key: 'dollarVol', label: '$ Vol',    align: 'right' },
]
const GRID =
  '78px minmax(150px,1.3fr) 92px 104px minmax(150px,1fr) ' +
  '82px 66px 66px 58px 74px 74px 74px 78px 88px 96px'
const GRID_MIN = 1420
const ROW_H = 40

// ── Main tab ──────────────────────────────────────────────────────────────────

export function Universe() {
  const {
    data, loading, error, status, progress, dataUpdated,
    listCount, listUpdated, listRefreshing, refreshList, refreshData,
  } = useUniverse()

  const [sort,       setSort]       = useState({ by: 'marketCap', dir: 'desc' })
  const [query,      setQuery]      = useState('')
  const [minPrice,   setMinPrice]   = useState('')
  const [minDolM,    setMinDolM]    = useState('')   // in $ millions
  const [sector,     setSector]     = useState('')
  const [chartState, setChartState] = useState(null)

  const parentRef = useRef(null)

  const openChart = useCallback((row) => {
    setChartState({ symbol: row.symbol, quote: { name: row.name, price: row.price, changePercent: row.perf1d } })
  }, [])

  const ASC_FIRST = new Set(['name', 'symbol', 'sector', 'industry'])
  function toggleSort(col) {
    setSort(s => s.by === col
      ? { by: col, dir: s.dir === 'desc' ? 'asc' : 'desc' }
      : { by: col, dir: ASC_FIRST.has(col) ? 'asc' : 'desc' }
    )
  }

  const allRows = useMemo(() => (data?.stocks ? Object.values(data.stocks) : []), [data])

  const sectors = useMemo(() => {
    const set = new Set()
    for (const r of allRows) if (r.sector) set.add(r.sector)
    return [...set].sort()
  }, [allRows])

  const rows = useMemo(() => {
    const q       = query.trim().toUpperCase()
    const minP    = parseFloat(minPrice)
    const minD    = parseFloat(minDolM)
    const minDol  = isNaN(minD) ? null : minD * 1e6

    let out = allRows
    if (q) out = out.filter(r =>
      r.symbol.includes(q) ||
      (r.name ?? '').toUpperCase().includes(q) ||
      (r.sector ?? '').toUpperCase().includes(q) ||
      (r.industry ?? '').toUpperCase().includes(q)
    )
    if (sector)         out = out.filter(r => r.sector === sector)
    if (!isNaN(minP))   out = out.filter(r => r.price != null && r.price >= minP)
    if (minDol != null) out = out.filter(r => r.dollarVol != null && r.dollarVol >= minDol)

    const { by, dir } = sort
    return [...out].sort((a, b) => {
      const av = a[by] ?? (dir === 'asc' ? Infinity : -Infinity)
      const bv = b[by] ?? (dir === 'asc' ? Infinity : -Infinity)
      if (typeof av === 'string') return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
      return dir === 'asc' ? av - bv : bv - av
    })
  }, [allRows, query, minPrice, minDolM, sector, sort])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_H,
    overscan: 12,
  })

  const SortIcon = ({ col }) => {
    if (sort.by !== col) return <span className="text-gray-700 ml-1">↕</span>
    return <span className="text-blue-400 ml-1">{sort.dir === 'asc' ? '↑' : '↓'}</span>
  }

  const running = status === 'running'
  const fmtTime = (d) => d
    ? d.toLocaleString('en-US', {
        timeZone: 'America/New_York', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
      })
    : null
  const dataStr = fmtTime(dataUpdated)
  const listStr = fmtTime(listUpdated)

  const RefreshIcon = ({ spinning }) => (
    <svg className={`w-3 h-3 ${spinning ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  )

  const cellAlign = (a) => (a === 'right' ? 'text-right justify-end' : 'text-left justify-start')

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">Universe Screener</h1>
          <p className="text-xs text-gray-600 mt-0.5">
            US common stocks ≥ $800M market cap · Extension = ATR-units from 50SMA · RS = 22-day RS percent rank vs SPY · click a ticker for its chart
          </p>
          <p className="text-xs text-gray-600 mt-1">
            <span className="text-gray-500">List:</span> {listCount.toLocaleString()} tickers{listStr ? ` · ${listStr}` : ''}
            <span className="mx-2 text-gray-700">|</span>
            <span className="text-gray-500">Data:</span> {data?.count?.toLocaleString() ?? 0} stocks{dataStr ? ` · ${dataStr}` : ''}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {running && (
            <span className="text-xs text-amber-400">Fetching {progress.done}/{progress.total || '…'}</span>
          )}
          <div className="flex items-center gap-2">
            {/* List refresh — fast, Yahoo-free. Safe to run anytime. */}
            <button
              onClick={refreshList}
              disabled={listRefreshing}
              title="Rebuild the ticker universe from NASDAQ/NYSE listings (fast, no Yahoo)"
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded-lg text-gray-300 border border-gray-700 transition-colors"
            >
              <RefreshIcon spinning={listRefreshing} />
              {listRefreshing ? 'Listing…' : 'Refresh List'}
            </button>
            {/* Data refresh — slow Yahoo pull. Run this LAST. */}
            <button
              onClick={refreshData}
              disabled={running}
              title="Pull prices/metrics for the cached list from Yahoo (~15–20 min) — run last"
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-blue-900/40 hover:bg-blue-900/60 disabled:opacity-40 rounded-lg text-blue-200 border border-blue-800/60 transition-colors"
            >
              <RefreshIcon spinning={running} />
              {running ? 'Fetching…' : 'Refresh Data'}
            </button>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search ticker or name…"
          className="px-3 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 placeholder-gray-600 focus:outline-none focus:border-blue-600 w-56"
        />
        <label className="flex items-center gap-1.5 text-xs text-gray-500">
          Min Price
          <input
            type="number" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} placeholder="0"
            className="w-20 px-2 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-gray-500">
          Min $Vol (M)
          <input
            type="number" value={minDolM} onChange={(e) => setMinDolM(e.target.value)} placeholder="0"
            className="w-24 px-2 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
          />
        </label>
        <select
          value={sector}
          onChange={(e) => setSector(e.target.value)}
          className="px-2 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
        >
          <option value="">All sectors</option>
          {sectors.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <span className="text-xs text-gray-600 ml-auto">
          {allRows.length > 0 && `Showing ${rows.length.toLocaleString()} of ${allRows.length.toLocaleString()}`}
        </span>
      </div>

      {/* Fetch error */}
      {error && (
        <div className="bg-red-950/50 border border-red-900 rounded-lg px-4 py-3">
          <span className="text-red-400 text-sm font-mono">{error}</span>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && !data && (
        <div className="bg-gray-800 rounded-xl border border-gray-700 overflow-hidden">
          <div className="h-10 bg-gray-800 border-b border-gray-700" />
          {[...Array(15)].map((_, i) => (
            <div key={i} className="h-10 border-b border-gray-800/60 bg-gray-800 animate-pulse" style={{ opacity: 1 - i * 0.05 }} />
          ))}
        </div>
      )}

      {/* No data yet */}
      {!loading && !error && allRows.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-500 text-sm">
            {running
              ? `Fetching the universe… ${progress.done}/${progress.total || '…'} (this takes a while)`
              : listCount === 0
                ? 'No ticker list yet — click "Refresh List" first, then "Refresh Data"'
                : `${listCount.toLocaleString()} tickers ready — click "Refresh Data" to pull prices (~15–20 min, run last)`}
          </p>
        </div>
      )}

      {/* Virtualized table */}
      {allRows.length > 0 && (
        <div className="bg-gray-800 rounded-xl border border-gray-700 overflow-hidden">
          <div ref={parentRef} className="overflow-auto" style={{ height: '72vh' }}>
            <div style={{ minWidth: GRID_MIN }}>
              {/* Header */}
              <div
                className="sticky top-0 z-10 bg-gray-800 border-b border-gray-700"
                style={{ display: 'grid', gridTemplateColumns: GRID }}
              >
                {COLUMNS.map(col => (
                  <div
                    key={col.key}
                    onClick={() => toggleSort(col.key)}
                    className={`flex items-center px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-300 select-none whitespace-nowrap ${cellAlign(col.align)}`}
                  >
                    {col.label}<SortIcon col={col.key} />
                  </div>
                ))}
              </div>

              {/* Rows */}
              <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                {virtualizer.getVirtualItems().map(vi => {
                  const row = rows[vi.index]
                  return (
                    <div
                      key={row.symbol}
                      onClick={() => openChart(row)}
                      className={`absolute left-0 w-full items-center border-b border-gray-800/60 cursor-pointer hover:bg-gray-700/40 ${vi.index % 2 ? 'bg-gray-800/30' : ''}`}
                      style={{ top: 0, transform: `translateY(${vi.start}px)`, height: ROW_H, display: 'grid', gridTemplateColumns: GRID }}
                    >
                      <div className="flex items-center px-3">
                        <button
                          onClick={(e) => { e.stopPropagation(); openChart(row) }}
                          className="font-mono text-xs text-blue-400 hover:text-blue-300 transition-colors"
                        >
                          {row.symbol}
                        </button>
                      </div>
                      <div className="flex items-center px-3 text-gray-300 text-sm truncate" title={row.name}>
                        <span className="truncate">{row.name}</span>
                      </div>
                      <div className="flex items-center justify-end px-3 tabular-nums text-gray-300 text-sm">{fmtMktCap(row.marketCap)}</div>
                      <div className="flex items-center px-3 text-gray-400 text-sm truncate" title={row.sector}>
                        <span className="truncate">{row.sector || '—'}</span>
                      </div>
                      <div className="flex items-center px-3 text-gray-500 text-sm truncate" title={row.industry}>
                        <span className="truncate">{row.industry || '—'}</span>
                      </div>
                      <div className="flex items-center justify-end px-3 tabular-nums text-gray-300 font-medium text-sm">{fmtPrice(row.price)}</div>
                      <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${extensionColor(row.extension)}`}>{fmtSigned(row.extension, 1)}</div>
                      <div className="flex items-center justify-end px-3 tabular-nums text-gray-300 text-sm">{fmtNumber(row.adrPct, 2)}</div>
                      <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${rsStsColor(row.rsSts)}`}>{fmtRsSts(row.rsSts)}</div>
                      <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${perfColor(row.perf1d)}`}>{fmtPct(row.perf1d)}</div>
                      <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${perfColor(row.perf1w)}`}>{fmtPct(row.perf1w)}</div>
                      <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${perfColor(row.perf1m)}`}>{fmtPct(row.perf1m)}</div>
                      <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${perfColor(row.perfYtd)}`}>{fmtPct(row.perfYtd)}</div>
                      <div className="flex items-center justify-end px-3 tabular-nums text-gray-400 text-sm">{fmtVol(row.avgVol)}</div>
                      <div className="flex items-center justify-end px-3 tabular-nums text-gray-400 text-sm">{fmtDollar(row.dollarVol)}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Chart Modal */}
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
