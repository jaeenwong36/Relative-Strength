/**
 * HoldingsModal.jsx
 * -----------------
 * Constituents of one sector / theme ETF (Sector Strength + Theme Tracker both
 * open it from their leaderboard). Weight-sorted by default; ticker is the
 * first, sticky column and metrics sit in the shared bands (see lib/metricColumns),
 * so a number can always be traced back to its ticker. Clicking a row opens
 * that holding's chart. Opens by expanding out of the clicked strip (`origin`)
 * — see lib/expandFrom.
 */
import { useState, useEffect } from 'react'
import { RsRatioChart } from './cells'
import { MetricHeader } from './MetricHeader'
import {
  renderMetric, gridTemplate, gridMinWidth, bandStarts, cellClass, nextSort, sortRows, rowBg,
} from '../lib/metricColumns'
import { useExpandFrom, rowReveal, fillReveal } from '../lib/expandFrom'

const KEYS = [
  'symbol', 'name', 'weight', 'price',
  'rsSts', 'rsRatio22', 'rs1m', 'rsThrust',
  'extension', 'adrPct',
  'perf1d', 'perf1w', 'perf1m', 'perfYtd',
]

export function HoldingsModal({ etf, holdings, sourceNote, origin, onClose, onOpenChart }) {
  const { panelRef, backdropRef, phase, close } = useExpandFrom(origin, onClose)

  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [close])

  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  const [sort, setSort] = useState({ by: 'weight', dir: 'desc' })
  const rows   = sortRows(holdings ?? [], sort)
  const starts = bandStarts(KEYS)
  const grid   = { display: 'grid', gridTemplateColumns: gridTemplate(KEYS) }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" onClick={close}>
      <div ref={backdropRef} className="absolute inset-0 bg-black/75" />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${etf?.symbol} holdings`}
        className="relative z-10 flex flex-col w-full max-w-[1400px] bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl overflow-hidden"
        style={{ maxHeight: '88vh' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header — the ETF's own identity + RS story */}
        <div className={`flex items-center justify-between gap-6 px-5 py-3 border-b border-gray-800 shrink-0 ${fillReveal(phase)}`}>
          <div className="flex items-center gap-4 min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold text-white text-lg">{etf?.symbol}</span>
                {etf?.theme && (
                  <span className="px-2 py-0.5 text-xs rounded bg-gray-700/60 text-gray-300 whitespace-nowrap">{etf.theme}</span>
                )}
              </div>
              <p className="text-sm text-gray-300 truncate">{etf?.name}</p>
            </div>
            <RsRatioChart points={etf?.rsRatio22} rank={etf?.rsSts} width={120} height={32} />
          </div>
          <div className="flex items-center gap-4 shrink-0">
            <span className="text-xs text-gray-400">
              {(holdings ?? []).length} holdings{sourceNote ? ` · ${sourceNote}` : ''}
            </span>
            <button
              onClick={close}
              className="p-1.5 text-gray-400 hover:text-white hover:bg-gray-700 rounded-lg active:scale-[0.97] transition-transform"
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
          {rows.length === 0 ? (
            <div className={`flex items-center justify-center h-32 text-gray-400 text-sm ${fillReveal(phase)}`}>
              No holdings file for this ETF
            </div>
          ) : (
            <div style={{ minWidth: gridMinWidth(KEYS) }}>
              <MetricHeader keys={KEYS} sort={sort} onSort={(k) => setSort(s => nextSort(s, k))} stickyFirst bg="bg-gray-900" className={fillReveal(phase)} />
              {rows.map((h, i) => {
                const reveal = rowReveal(phase, i)
                return (
                <div
                  key={h.symbol}
                  onClick={() => onOpenChart(h.symbol, h.name, h.price, h.perf1d)}
                  className={`h-10 cursor-pointer border-b border-gray-900/80 ${rowBg(i, false)} ${reveal.className}`}
                  style={{ ...grid, ...reveal.style }}
                >
                  {KEYS.map(k => (
                    <div key={k} className={`${cellClass(k, starts)} ${k === 'symbol' ? 'sticky left-0 z-[1] bg-inherit' : ''}`}>
                      {k === 'symbol'
                        ? <span className="font-mono text-sm font-semibold text-blue-300">{h.symbol}</span>
                        : renderMetric(k, h)}
                    </div>
                  ))}
                </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
