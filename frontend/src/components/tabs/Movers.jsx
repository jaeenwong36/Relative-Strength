/**
 * Movers.jsx  —  "Movers" tab
 * ----------------------------
 * Day's movers grouped by industry (or sector), Positive and Negative side by side
 * (strength and weakness on one screen), in a "hits" layout: each ticker is a chip showing its hits, and each
 * industry shows the SUM of its hits. Industries are ranked by total hits, so the
 * groups with the biggest aggregate move on the day bubble to the top.
 *
 *   hits = round(|perf1d %| * 10)      (e.g. +19.3% → 193 hits)
 *
 * Reuses the Universe store (useUniverse → GET /api/universe): no extra fetch.
 * As fresh as the last Universe Data refresh.
 */

import { useState, useMemo, useCallback } from 'react'
import { useUniverse } from '../../hooks/useUniverse'
import { ChartModal } from '../ChartModal'

const HITS_SCALE = 10   // hits per 1% of daily move

const fmtPct = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`)

// Small segmented toggle (declared at module scope so it isn't recreated per render).
function Seg({ value, set, options }) {
  return (
    <div className="inline-flex rounded-lg border border-gray-700 overflow-hidden">
      {options.map((o) => (
        <button
          key={o.v}
          onClick={() => set(o.v)}
          className={`px-3 py-1.5 text-xs font-medium transition-colors ${
            value === o.v ? 'bg-gray-700 text-white' : 'bg-gray-800 text-gray-400 hover:text-gray-200'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const STYLE = {
  up: {
    card: 'border-emerald-900/50', head: 'text-emerald-400', hit: 'text-emerald-400/70',
    chip: 'bg-emerald-950/60 border-emerald-800/50 text-emerald-200 hover:bg-emerald-900/60',
    title: 'Positive', noun: 'gainers',
  },
  down: {
    card: 'border-red-900/50', head: 'text-red-400', hit: 'text-red-400/70',
    chip: 'bg-red-950/60 border-red-900/50 text-red-200 hover:bg-red-900/60',
    title: 'Negative', noun: 'decliners',
  },
}

// One side of the page: its industry/sector cards, ranked by total hits.
function MoverColumn({ side, groups, minMove, onChart }) {
  const c = STYLE[side]
  return (
    <div className="min-w-0 space-y-3">
      <h2 className={`text-sm font-semibold ${c.head}`}>{c.title}</h2>
      {groups.length === 0 && (
        <div className="flex items-center justify-center py-12 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-500 text-sm">No {c.noun} above {minMove || 0}% — lower the threshold.</p>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.name} className={`rounded-xl border ${c.card} bg-gray-900/40 overflow-hidden`}>
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-800/70">
            <span className={`font-semibold text-sm ${c.head}`}>{g.name}</span>
            <span className="text-xs font-mono text-gray-500">{g.total.toLocaleString()} hits</span>
          </div>
          <div className="flex flex-wrap gap-2 p-3">
            {g.stocks.map((s) => (
              <button
                key={s.symbol}
                onClick={() => onChart(s)}
                title={`${s.name} · ${fmtPct(s.perf1d)}`}
                className={`inline-flex items-baseline gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors ${c.chip}`}
              >
                <span className="font-bold font-mono">{s.symbol}</span>
                <span className={`text-xs tabular-nums ${c.hit}`}>{s.hits}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export function Movers() {
  const { data, loading, error, dataUpdated } = useUniverse()

  const [groupBy,    setGroupBy]    = useState('industry')  // 'industry' | 'sector'
  const [minMove,    setMinMove]    = useState('3')         // % floor for a mover
  const [chartState, setChartState] = useState(null)

  const openChart = useCallback((s) => {
    setChartState({ symbol: s.symbol, quote: { name: s.name, price: s.price, changePercent: s.perf1d } })
  }, [])

  const allRows = useMemo(() => (data?.stocks ? Object.values(data.stocks) : []), [data])

  const { upGroups, downGroups, upCount, downCount } = useMemo(() => {
    const min = parseFloat(minMove) || 0
    let up = 0, down = 0
    const maps = { up: new Map(), down: new Map() }

    for (const r of allRows) {
      const p = r.perf1d
      if (p == null) continue
      if (p > 0) up++; else if (p < 0) down++
      if (p === 0 || Math.abs(p) < min) continue

      const map = p > 0 ? maps.up : maps.down
      const g = (groupBy === 'sector' ? r.sector : r.industry) || 'Uncategorized'
      if (!map.has(g)) map.set(g, [])
      map.get(g).push({
        symbol: r.symbol, name: r.name, price: r.price, perf1d: p,
        hits: Math.round(Math.abs(p) * HITS_SCALE),
      })
    }

    const rank = (map) => [...map.entries()]
      .map(([name, stocks]) => {
        stocks.sort((a, b) => b.hits - a.hits)
        return { name, stocks, total: stocks.reduce((s, x) => s + x.hits, 0) }
      })
      .sort((a, b) => b.total - a.total)

    return { upGroups: rank(maps.up), downGroups: rank(maps.down), upCount: up, downCount: down }
  }, [allRows, groupBy, minMove])

  const updatedStr = dataUpdated
    ? dataUpdated.toLocaleString('en-US', {
        timeZone: 'America/New_York', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
      })
    : null

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">Movers</h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Day's movers by {groupBy} · hits = |1D %| × 10 · groups ranked by total hits
            {updatedStr ? ` · ${updatedStr}` : ''}
          </p>
          <p className="text-xs text-gray-600 mt-1">
            <span className="text-emerald-400">▲ {upCount.toLocaleString()} up</span>
            <span className="mx-2 text-gray-700">·</span>
            <span className="text-red-400">▼ {downCount.toLocaleString()} down</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Seg value={groupBy} set={setGroupBy} options={[{ v: 'industry', label: 'Industry' }, { v: 'sector', label: 'Sector' }]} />
          <label className="flex items-center gap-1.5 text-xs text-gray-500">
            Min move %
            <input
              type="number" value={minMove} onChange={(e) => setMinMove(e.target.value)} placeholder="0"
              className="w-16 px-2 py-1.5 text-sm bg-gray-800 border border-gray-700 rounded-lg text-gray-200 focus:outline-none focus:border-blue-600"
            />
          </label>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="bg-red-950/50 border border-red-900 rounded-lg px-4 py-3">
          <span className="text-red-400 text-sm font-mono">{error}</span>
        </div>
      )}

      {/* Loading */}
      {loading && !data && (
        <div className="space-y-3">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-20 rounded-xl border border-gray-800 bg-gray-800 animate-pulse" style={{ opacity: 1 - i * 0.12 }} />
          ))}
        </div>
      )}

      {/* No data */}
      {!loading && !error && allRows.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-gray-500 text-sm">No universe data yet — run a Universe Data refresh first.</p>
        </div>
      )}

      {/* Positive | Negative, side by side */}
      {allRows.length > 0 && (
        <div className="grid grid-cols-2 gap-4 items-start">
          <MoverColumn side="up"   groups={upGroups}   minMove={minMove} onChart={openChart} />
          <MoverColumn side="down" groups={downGroups} minMove={minMove} onChart={openChart} />
        </div>
      )}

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
