/**
 * ThemeTracker.jsx  —  "Theme Tracker" tab
 * -----------------------------------------
 * Thematic ETFs as a ranked leaderboard (see Leaderboard) with search + a theme
 * filter. Clicking the ticker opens a chart; clicking the row opens a holdings
 * modal (full constituent list where the issuer publishes one, top-10
 * otherwise) whose rows are also chart-clickable.
 */

import { useState, useMemo, useCallback } from 'react'
import { useThemeTracker } from '../../hooks/useThemeTracker'
import { ChartModal } from '../ChartModal'
import { Leaderboard } from '../Leaderboard'
import { HoldingsModal } from '../HoldingsModal'

export function ThemeTracker() {
  const { data, loading, error, refresh } = useThemeTracker()

  const [sort,       setSort]       = useState({ by: 'rs1m', dir: 'desc' })
  const [query,      setQuery]      = useState('')
  const [theme,      setTheme]      = useState('')
  const [selected,   setSelected]   = useState(null)   // { symbol, origin }
  const [chartState, setChartState] = useState(null)

  const openChart = useCallback((symbol, name, price, changePercent) => {
    setChartState({ symbol, quote: { name, price, changePercent } })
  }, [])
  const closeHoldings = useCallback(() => setSelected(null), [])

  const allRows = useMemo(() => (data?.themes ? Object.values(data.themes) : []), [data])
  const themes  = useMemo(() => [...new Set(allRows.map(r => r.theme).filter(Boolean))].sort(), [allRows])

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase()
    return allRows.filter(r =>
      (!theme || r.theme === theme) &&
      (!q || r.symbol.includes(q) || (r.name ?? '').toUpperCase().includes(q) || (r.theme ?? '').toUpperCase().includes(q))
    )
  }, [allRows, query, theme])

  const updatedStr = data?.fetchedAt
    ? new Date(data.fetchedAt).toLocaleString('en-US', {
        timeZone: 'America/New_York', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
      })
    : null

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">Thematic ETF Tracker</h1>
          <p className="text-xs text-gray-400 mt-0.5 max-w-[110ch]">
            Thematic ETFs (AUM ≥ $100M) vs SPY · RS_STS = where today's RS sits in its last 22 sessions (the 22-day RS chart shows those sessions; today is the colored dot) · 1M-RS = 1-month RS percentile vs peers · RS Thrust = 5-day RS rate of change · Ext = ATR-units from 50SMA · click a row for holdings, a ticker for its chart
          </p>
        </div>
        {updatedStr && <span className="text-xs text-gray-400 shrink-0 hidden sm:inline">{updatedStr}</span>}
      </div>

      {/* Filters */}
      {allRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search ticker, name or theme…"
            aria-label="Search themes"
            className="px-3 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 placeholder-gray-500 focus:outline-none focus:border-blue-600 w-64"
          />
          <select
            value={theme}
            onChange={(e) => setTheme(e.target.value)}
            aria-label="Filter by theme"
            className="px-2 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
          >
            <option value="">All themes</option>
            {themes.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <span className="text-xs text-gray-400 ml-auto">
            Showing {rows.length.toLocaleString()} of {allRows.length.toLocaleString()}
          </span>
        </div>
      )}

      {/* Fetch error */}
      {error && (
        <div className="flex items-center justify-between bg-red-950/50 border border-red-900 rounded-lg px-4 py-3">
          <span className="text-red-400 text-sm font-mono">{error}</span>
          <button onClick={refresh} className="shrink-0 ml-4 text-xs px-3 py-1 bg-red-900 hover:bg-red-800 rounded text-red-200 transition-colors">Retry</button>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && !data && (
        <div className="bg-gray-900 rounded-xl border border-gray-700 p-1.5 space-y-1">
          {[...Array(12)].map((_, i) => (
            <div key={i} className="h-14 rounded-lg bg-gray-800 animate-pulse" style={{ opacity: 1 - i * 0.06 }} />
          ))}
        </div>
      )}

      {/* No data yet */}
      {!loading && !error && !data && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-400 text-sm">No data yet — run a Universe Data refresh on the Universe tab to populate this view</p>
        </div>
      )}

      {/* Nothing matches the filters */}
      {allRows.length > 0 && rows.length === 0 && (
        <div className="flex items-center justify-center py-12 bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-400 text-sm">No ETFs match — clear the search or pick another theme</p>
        </div>
      )}

      {rows.length > 0 && (
        <Leaderboard
          rows={rows} sort={sort} onSort={setSort}
          onSelect={(symbol, origin) => setSelected({ symbol, origin })} onOpenChart={openChart}
          maxHeight="74vh"
        />
      )}

      {selected && (
        <HoldingsModal
          etf={data?.themes?.[selected.symbol]}
          holdings={data?.holdings?.[selected.symbol]}
          origin={selected.origin}
          onClose={closeHoldings}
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
