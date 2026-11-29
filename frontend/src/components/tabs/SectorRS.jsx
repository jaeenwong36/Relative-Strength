/**
 * SectorRS.jsx  —  "Sector RS" tab
 * ---------------------------------
 * The 11 SPDR sectors as a ranked leaderboard (see Leaderboard) + holdings modal.
 */

import { useState, useCallback } from 'react'
import { useSectorRS } from '../../hooks/useSectorRS'
import { ChartModal } from '../ChartModal'
import { Leaderboard } from '../Leaderboard'
import { HoldingsModal } from '../HoldingsModal'

const SECTOR_ORDER = ['XLK','XLV','XLY','XLF','XLI','XLE','XLC','XLP','XLRE','XLU','XLB']

export function SectorRS() {
  const { data, loading, error, refresh } = useSectorRS()

  const [sort,       setSort]       = useState({ by: 'rs1m', dir: 'desc' })
  const [selected,   setSelected]   = useState(null)   // { symbol, origin }
  const [chartState, setChartState] = useState(null)

  const openChart = useCallback((symbol, name, price, changePercent) => {
    setChartState({ symbol, quote: { name, price, changePercent } })
  }, [])
  const closeHoldings = useCallback(() => setSelected(null), [])

  const rows = data
    ? SECTOR_ORDER.filter(sym => data.sectors?.[sym]).map(sym => data.sectors[sym])
    : []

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
          <h1 className="text-xl font-bold text-white">Performance by Sector</h1>
          <p className="text-xs text-gray-400 mt-0.5 max-w-[110ch]">
            SPDR sector ETFs vs SPY · RS_STS = where today's RS sits in its last 22 sessions (the 22-day RS chart shows those sessions; today is the colored dot) · 1M-RS = 1-month RS percentile vs peers · RS Thrust = 5-day RS rate of change · Ext = ATR-units from 50SMA · click a row for holdings, a ticker for its chart
          </p>
        </div>
        {updatedStr && <span className="text-xs text-gray-400 shrink-0 hidden sm:inline">{updatedStr}</span>}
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
        <div className="bg-gray-900 rounded-xl border border-gray-700 p-1.5 space-y-1">
          {[...Array(11)].map((_, i) => (
            <div key={i} className="h-14 rounded-lg bg-gray-800 animate-pulse" style={{ opacity: 1 - i * 0.07 }} />
          ))}
        </div>
      )}

      {/* No data yet */}
      {!loading && !error && !data && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-400 text-sm">No data yet — run a Universe Data refresh on the Universe tab to populate this view</p>
        </div>
      )}

      {data && rows.length > 0 && (
        <Leaderboard rows={rows} sort={sort} onSort={setSort} onSelect={(symbol, origin) => setSelected({ symbol, origin })} onOpenChart={openChart} />
      )}

      {selected && (
        <HoldingsModal
          etf={data?.sectors?.[selected.symbol]}
          holdings={data?.holdings?.[selected.symbol]}
          origin={selected.origin}
          sourceNote="State Street daily file"
          onClose={closeHoldings}
          onOpenChart={openChart}
        />
      )}

      {/* Chart Modal — rendered after HoldingsModal so it stacks on top at same z-level */}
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
