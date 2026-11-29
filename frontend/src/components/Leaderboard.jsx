/**
 * Leaderboard.jsx
 * ---------------
 * Ranked ETF list shared by Sector Strength and Theme Tracker. Each ETF is its
 * own separated strip (gap between strips, not just a hairline), with rank,
 * ticker and name stacked on the left so identity sits right next to the data.
 * Metrics use the shared bands from lib/metricColumns; the header sorts and the rank
 * follows the current sort. Clicking a strip opens holdings; clicking the
 * ticker opens the chart.
 */
import { MetricHeader } from './MetricHeader'
import {
  renderMetric, gridTemplate, gridMinWidth, bandStarts, cellClass, nextSort, sortRows,
} from '../lib/metricColumns'
import { originOf } from '../lib/expandFrom'

const KEYS = [
  'rank', 'etf', 'price',
  'rsSts', 'rsRatio22', 'rs1m', 'rsThrust',
  'extension', 'adrPct',
  'perf1d', 'perf1w', 'perf1m', 'perfYtd',
]

export function Leaderboard({ rows, sort, onSort, onSelect, onOpenChart, maxHeight }) {
  const sorted = sortRows(rows, sort)
  const starts = bandStarts(KEYS)
  const grid   = { display: 'grid', gridTemplateColumns: gridTemplate(KEYS) }

  return (
    <div className="bg-gray-900 rounded-xl border border-gray-700 overflow-auto" style={{ maxHeight }}>
      <div style={{ minWidth: gridMinWidth(KEYS) }}>
        <MetricHeader keys={KEYS} sort={sort} onSort={(k) => onSort(s => nextSort(s, k))} bg="bg-gray-900" className="px-1.5" />
        <ol className="flex flex-col gap-1 p-1.5">
          {sorted.map((row, i) => (
            <li
              key={row.symbol}
              tabIndex={0}
              aria-label={`${row.symbol} ${row.name}, rank ${i + 1}. Open holdings`}
              onClick={(e) => onSelect(row.symbol, originOf(e))}
              onKeyDown={(e) => { if (e.key === 'Enter') onSelect(row.symbol, null) }}
              className="h-14 rounded-lg bg-gray-800 hover:bg-[#2c3a4f] cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-blue-500"
              style={grid}
            >
              {KEYS.map(k => (
                <div key={k} className={cellClass(k, starts)}>
                  {k === 'rank' ? (
                    <span className="font-mono tabular-nums text-sm text-gray-400">{i + 1}</span>
                  ) : k === 'etf' ? (
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={(e) => { e.stopPropagation(); onOpenChart(row.symbol, row.name, row.price, row.perf1d) }}
                          className="font-mono text-sm font-semibold text-blue-300 hover:text-blue-200"
                          title={`Open ${row.symbol} chart`}
                        >
                          {row.symbol}
                        </button>
                        {row.theme && (
                          <span className="px-1.5 py-px text-[11px] rounded bg-gray-700/70 text-gray-300 whitespace-nowrap truncate">{row.theme}</span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400 truncate" title={row.name}>{row.name}</p>
                    </div>
                  ) : renderMetric(k, row)}
                </div>
              ))}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
