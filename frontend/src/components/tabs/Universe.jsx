/**
 * Universe.jsx  —  "Universe" tab
 * --------------------------------
 * Screener over US common stocks with a market cap of $1B or more (~2.5k). Virtualized grid
 * (only visible rows are in the DOM) with search, min-price / min-$-volume /
 * sector filters, column sorting and two column views (Key / All).
 *
 * Reading safety (see lib/metricColumns): ticker is the first, sticky column; metrics
 * sit in labelled bands; clicking a row LOCKS it (highlight + detail panel with
 * every metric for that one stock), and ↑/↓ moves the lock, Enter opens the
 * chart, Esc clears it. Clicking a ticker opens its chart directly.
 *
 * Data comes from a long-running BACKGROUND job (see useUniverse): the Refresh
 * button kicks it off and the hook polls for live progress.
 */

import { useState, useMemo, useRef, useCallback, useEffect } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useUniverse } from '../../hooks/useUniverse'
import { useTabActive } from '../../lib/tabActivity'
import { ChartModal } from '../ChartModal'
import { RsRatioChart, PerfCell } from '../cells'
import { MetricHeader } from '../MetricHeader'
import {
  COLS, renderMetric, gridTemplate, gridMinWidth, bandStarts, cellClass, nextSort, sortRows, rowBg, fmtPrice,
} from '../../lib/metricColumns'

// ── Column views ──────────────────────────────────────────────────────────────

const VIEWS = {
  key: {
    label: 'Key columns',
    keys: ['symbol', 'name', 'price', 'rsSts', 'rsRatio22', 'rs1m', 'rsThrust', 'extension', 'adrPct', 'perf1d', 'perf1m', 'dollarVol'],
  },
  all: {
    label: 'All columns',
    keys: ['symbol', 'name', 'price', 'rsSts', 'rsRatio22', 'rs1m', 'rsThrust', 'extension', 'adrPct',
           'perf1d', 'perf1w', 'perf1m', 'perfYtd', 'marketCap', 'avgVol', 'dollarVol', 'sector', 'industry'],
  },
}
const ROW_H = 40

// ── Detail panel (the locked row, every metric, labelled) ─────────────────────

const PANEL_SECTIONS = [
  { title: 'Relative strength vs SPY', keys: ['rsSts', 'rs1m', 'rsThrust'] },
  { title: 'Trend',                    keys: ['extension', 'adrPct'] },
  { title: 'Performance',              keys: ['perf1d', 'perf1w', 'perf1m', 'perfYtd'] },
  { title: 'Liquidity',                keys: ['marketCap', 'avgVol', 'dollarVol'] },
]

function StockDetail({ row, onClose, onOpenChart }) {
  return (
    <aside
      aria-label={`${row.symbol} details`}
      className="w-[340px] shrink-0 bg-gray-800 rounded-xl border border-gray-700 overflow-auto animate-panel-in"
      style={{ height: '72vh' }}
    >
      <div className="p-4 space-y-5">
        {/* Identity */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-2xl font-bold text-white leading-none">{row.symbol}</p>
            <p className="mt-1.5 text-sm text-gray-200 truncate" title={row.name}>{row.name}</p>
            <p className="text-xs text-gray-400 truncate">{[row.sector, row.industry].filter(Boolean).join(' · ') || '—'}</p>
          </div>
          <button
            onClick={onClose}
            className="p-1 text-gray-400 hover:text-white hover:bg-gray-700 rounded-lg active:scale-[0.97] transition-transform"
            aria-label="Close details (Esc)"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-2">
            <span className="font-mono tabular-nums text-xl text-white">{fmtPrice(row.price)}</span>
            <PerfCell value={row.perf1d} />
          </div>
          <button
            onClick={() => onOpenChart(row)}
            className="text-xs px-3 py-1.5 bg-blue-900/40 hover:bg-blue-900/60 rounded-lg text-blue-200 border border-blue-800/60 active:scale-[0.97] transition-transform"
          >
            Open chart
          </button>
        </div>

        {/* 22-day RS — the sessions RS_STS ranks today against */}
        <section className="space-y-2">
          <h3 className="text-[11px] font-medium uppercase tracking-wider text-gray-400">22-day RS vs SPY</h3>
          <RsRatioChart points={row.rsRatio22} rank={row.rsSts} width={306} height={84} large />
        </section>

        {PANEL_SECTIONS.map(sec => (
          <section key={sec.title} className="space-y-2">
            <h3 className="text-[11px] font-medium uppercase tracking-wider text-gray-400">{sec.title}</h3>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
              {sec.keys.map(k => (
                <div key={k} className="flex items-center justify-between gap-2 border-b border-gray-700/60 pb-1.5">
                  <dt className="text-xs text-gray-400">{COLS[k].label}</dt>
                  <dd>{renderMetric(k, row)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </aside>
  )
}

// ── Main tab ──────────────────────────────────────────────────────────────────

export function Universe() {
  const {
    data, loading, error, status, progress, dataUpdated,
    listCount, listUpdated, listRefreshing, listChanges, quickRefreshing,
    refreshList, refreshData, quickRefresh,
  } = useUniverse()
  const active = useTabActive()

  const [sort,       setSort]       = useState({ by: 'rs1m', dir: 'desc' })
  const [view,       setView]       = useState('key')
  const [query,      setQuery]      = useState('')
  const [minPrice,   setMinPrice]   = useState('')
  const [minDolM,    setMinDolM]    = useState('')   // in $ millions
  const [sector,     setSector]     = useState('')
  const [showChanges, setShowChanges] = useState(false)   // names the last list refresh added / removed
  const [selected,   setSelected]   = useState(null) // locked row's symbol
  const [chartState, setChartState] = useState(null)

  const parentRef = useRef(null)

  const openChart = useCallback((row) => {
    setChartState({ symbol: row.symbol, quote: { name: row.name, price: row.price, changePercent: row.perf1d } })
  }, [])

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
    return sortRows(out, sort)
  }, [allRows, query, minPrice, minDolM, sector, sort])

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_H,
    overscan: 12,
  })

  // ↑/↓ move the locked row, Enter opens its chart, Esc unlocks. Only while this
  // tab is on screen, no chart is open, and the user isn't typing in a filter.
  useEffect(() => {
    if (!active || chartState) return
    const onKey = (e) => {
      if (e.target.closest?.('input, select, textarea')) return
      if (e.key === 'Escape') { setSelected(null); return }
      if (e.key === 'Enter') {
        if (e.target.closest?.('button, a, [role="button"]')) return
        const row = selected && data?.stocks?.[selected]
        if (row) openChart(row)
        return
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      const i    = rows.findIndex(r => r.symbol === selected)
      const next = i < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))
      if (rows[next]) {
        setSelected(rows[next].symbol)
        virtualizer.scrollToIndex(next, { align: 'auto' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, chartState, rows, selected, data, virtualizer, openChart])

  const keys      = VIEWS[view].keys
  const starts    = bandStarts(keys)
  const grid      = { display: 'grid', gridTemplateColumns: gridTemplate(keys) }
  const detailRow = selected ? data?.stocks?.[selected] : null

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

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">Universe Screener</h1>
          <p className="text-xs text-gray-400 mt-0.5 max-w-[110ch]">
            US common stocks ≥ $1B market cap · RS_STS = where today's RS sits in its last 22 sessions (22-day RS chart; today is the colored dot) · 1M-RS = 1-month RS percentile vs universe · RS Thrust = 5-day RS rate of change · Ext = ATR-units from 50SMA · click a row to lock it (↑/↓ to move, Enter for chart, Esc to clear) · click a ticker for its chart
          </p>
          <p className="text-xs text-gray-400 mt-1">
            <span className="text-gray-300">List:</span> {listCount.toLocaleString()} tickers{listStr ? ` · ${listStr}` : ''}
            {listChanges && (
              <button
                onClick={() => setShowChanges(v => !v)}
                aria-expanded={showChanges}
                title="Names the last list refresh added and removed"
                className="ml-2 font-mono text-blue-300 hover:text-blue-200 underline decoration-dotted underline-offset-2"
              >
                +{listChanges.added.length} / −{listChanges.removed.length}
              </button>
            )}
            <span className="mx-2 text-gray-600">|</span>
            <span className="text-gray-300">Data:</span> {data?.count?.toLocaleString() ?? 0} stocks{dataStr ? ` · ${dataStr}` : ''}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5 shrink-0">
          {running && (
            <span className="text-xs text-amber-400">Fetching {progress.done}/{progress.total || '…'}</span>
          )}
          <div className="flex items-center gap-2">
            {/* List refresh — about 20 s, one screener pass. Safe to run anytime. */}
            <button
              onClick={refreshList}
              disabled={listRefreshing}
              title="Rebuild the ticker list from Yahoo's stock screener (about 20 s). New names show in the table after Refresh Data."
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded-lg text-gray-300 border border-gray-700 transition-colors"
            >
              <RefreshIcon spinning={listRefreshing} />
              {listRefreshing ? 'Listing…' : 'Refresh List'}
            </button>
            {/* Quick refresh — live-quote overlay on cached data (~30 s, light on Yahoo) */}
            <button
              onClick={quickRefresh}
              disabled={running || quickRefreshing}
              title="Update price / 1D% (and price-relative metrics) from live quotes — ~30 s, light on Yahoo"
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded-lg text-gray-300 border border-gray-700 transition-colors"
            >
              <RefreshIcon spinning={quickRefreshing} />
              {quickRefreshing ? 'Updating…' : 'Quick Refresh'}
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

      {/* Names the last list refresh added / removed: one scrolling row each, same format */}
      {listChanges && showChanges && (
        <div className="space-y-1.5 text-xs">
          {[['Added', listChanges.added, 'text-blue-300'], ['Removed', listChanges.removed, 'text-gray-500 line-through']].map(([label, names, tone]) => (
            <div key={label} className="flex items-baseline gap-3">
              <span className="shrink-0 whitespace-nowrap text-gray-300">{label} ({names.length})</span>
              <div className="flex gap-3 overflow-x-auto whitespace-nowrap pb-1">
                {names.length === 0
                  ? <span className="text-gray-500">none</span>
                  : names.map(n => <span key={n} className={`shrink-0 font-mono ${tone}`}>{n}</span>)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search ticker or name…"
          aria-label="Search stocks"
          className="px-3 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 placeholder-gray-500 focus:outline-none focus:border-blue-600 w-56"
        />
        <label className="flex items-center gap-1.5 text-xs text-gray-400">
          Min Price
          <input
            type="number" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} placeholder="0"
            className="w-20 px-2 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-gray-400">
          Min $Vol (M)
          <input
            type="number" value={minDolM} onChange={(e) => setMinDolM(e.target.value)} placeholder="0"
            className="w-24 px-2 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
          />
        </label>
        <select
          value={sector}
          onChange={(e) => setSector(e.target.value)}
          aria-label="Filter by sector"
          className="px-2 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
        >
          <option value="">All sectors</option>
          {sectors.map(s => <option key={s} value={s}>{s}</option>)}
        </select>

        {/* Column view */}
        <div role="radiogroup" aria-label="Columns" className="flex rounded-lg border border-gray-700 bg-gray-800 p-0.5">
          {Object.entries(VIEWS).map(([id, v]) => (
            <button
              key={id}
              role="radio"
              aria-checked={view === id}
              onClick={() => setView(id)}
              className={`px-2.5 py-1 text-xs rounded-md transition-colors ${view === id ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-gray-200'}`}
            >
              {v.label}
            </button>
          ))}
        </div>

        <span className="text-xs text-gray-400 ml-auto">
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
          <div className="h-14 bg-gray-800 border-b border-gray-700" />
          {[...Array(15)].map((_, i) => (
            <div key={i} className="h-10 border-b border-gray-900/60 bg-gray-800 animate-pulse" style={{ opacity: 1 - i * 0.05 }} />
          ))}
        </div>
      )}

      {/* No data yet */}
      {!loading && !error && allRows.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-400 text-sm">
            {running
              ? `Fetching the universe… ${progress.done}/${progress.total || '…'} (this takes a while)`
              : listCount === 0
                ? 'No ticker list yet — click "Refresh List" first, then "Refresh Data"'
                : `${listCount.toLocaleString()} tickers ready — click "Refresh Data" to pull prices (~15–20 min, run last)`}
          </p>
        </div>
      )}

      {/* Nothing matches the filters */}
      {allRows.length > 0 && rows.length === 0 && (
        <div className="flex items-center justify-center py-12 bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-400 text-sm">No stocks match — loosen the filters</p>
        </div>
      )}

      {/* Virtualized grid + detail panel */}
      {rows.length > 0 && (
        <div className="flex gap-3 items-start">
          <div className="flex-1 min-w-0 bg-gray-800 rounded-xl border border-gray-700 overflow-hidden">
            <div ref={parentRef} className="overflow-auto" style={{ height: '72vh' }}>
              <div style={{ minWidth: gridMinWidth(keys) }}>
                <MetricHeader keys={keys} sort={sort} onSort={(k) => setSort(s => nextSort(s, k))} stickyFirst />

                <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                  {virtualizer.getVirtualItems().map(vi => {
                    const row    = rows[vi.index]
                    const isSel  = row.symbol === selected
                    return (
                      <div
                        key={row.symbol}
                        onClick={() => setSelected(isSel ? null : row.symbol)}
                        aria-selected={isSel}
                        className={`absolute left-0 w-full cursor-pointer border-b border-gray-900/60 ${rowBg(vi.index, isSel)}`}
                        style={{ top: 0, transform: `translateY(${vi.start}px)`, height: ROW_H, ...grid }}
                      >
                        {keys.map(k => (
                          <div key={k} className={`${cellClass(k, starts)} ${k === 'symbol' ? 'sticky left-0 z-[1] bg-inherit' : ''}`}>
                            {k === 'symbol' ? (
                              <button
                                onClick={(e) => { e.stopPropagation(); openChart(row) }}
                                className="font-mono text-sm font-semibold text-blue-300 hover:text-blue-200"
                                title={`Open ${row.symbol} chart`}
                              >
                                {row.symbol}
                              </button>
                            ) : renderMetric(k, row)}
                          </div>
                        ))}
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>

          {detailRow && (
            <StockDetail row={detailRow} onClose={() => setSelected(null)} onOpenChart={openChart} />
          )}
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
