/**
 * MacroOverview.jsx  —  "Macro Overview" tab
 * --------------------------------------------
 * Six sections of TickerCards driven by the SECTIONS config below.
 * Clicking any card opens ChartModal for that ticker.
 * Data (quotes + sparklines + 1D/1W/YTD perf) comes from useMarketData.
 */
import { useState } from 'react'
import { useMarketData } from '../../hooks/useMarketData'
import { TickerCard }    from '../TickerCard'
import { ChartModal }    from '../ChartModal'

function SectionLabel({ children, tickers, quotes }) {
  // Breadth chip: how many of the section's tickers are up vs down on the day
  let up = 0, down = 0
  for (const sym of tickers ?? []) {
    const chg = quotes?.[sym]?.changePercent
    if (chg == null) continue
    if (chg >= 0) up++; else down++
  }
  const hasData = up + down > 0

  return (
    <div className="flex items-center gap-3">
      <span className="text-sm font-semibold text-gray-400 uppercase tracking-wider">{children}</span>
      <div className="flex-1 h-px bg-gray-800" />
      {hasData && (
        <span className="flex items-center gap-2 text-[11px] font-medium tabular-nums shrink-0">
          <span className={up > 0 ? 'text-emerald-400' : 'text-gray-700'}>{up}▲</span>
          <span className={down > 0 ? 'text-red-400' : 'text-gray-700'}>{down}▼</span>
        </span>
      )}
    </div>
  )
}

function SkeletonCard() {
  return (
    <div className="bg-gray-800 rounded-xl border border-gray-700 p-4 animate-pulse">
      <div className="flex justify-between items-start">
        <div className="space-y-2">
          <div className="h-3 w-10 bg-gray-700 rounded" />
          <div className="h-3 w-24 bg-gray-700 rounded" />
        </div>
        <div className="space-y-2">
          <div className="h-5 w-20 bg-gray-700 rounded ml-auto" />
          <div className="h-3 w-14 bg-gray-700 rounded ml-auto" />
        </div>
      </div>
      <div className="h-44 mt-3 bg-gray-700 rounded" />
      <div className="h-8 mt-2 bg-gray-700 rounded" />
    </div>
  )
}

const CARD_COLS = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'

const SECTIONS = [
  { label: 'US Indices',          key: 'US_INDICES'    },
  { label: 'International',       key: 'INTERNATIONAL' },
  { label: 'Commodities',         key: 'COMMODITIES'   },
  { label: 'Crypto',              key: 'CRYPTO'        },
  { label: 'Volatility & Dollar', key: 'VOL_DOLLAR'    },
  { label: 'Rates',               key: 'RATES'         },
  { label: 'Bonds',               key: 'BONDS'         },
]

export function MacroOverview() {
  const {
    quotes, sparklines, loading, error, refresh, lastUpdated,
    US_INDICES, INTERNATIONAL, COMMODITIES, CRYPTO, VOL_DOLLAR, RATES, BONDS,
  } = useMarketData()

  const groupMap = { US_INDICES, INTERNATIONAL, COMMODITIES, CRYPTO, VOL_DOLLAR, RATES, BONDS }
  const [activeSymbol, setActiveSymbol] = useState(null)

  return (
    <>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-white">Macro Overview</h1>
            <p className="text-xs text-gray-600 mt-0.5">
              Live via yfinance · click Refresh to update prices · click any card for chart
            </p>
          </div>
          <div className="flex items-center gap-3">
            {lastUpdated && !loading && (
              <span className="text-xs text-gray-600">
                {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            )}
            <button
              onClick={refresh}
              disabled={loading}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded-lg text-gray-300 border border-gray-700 transition-colors"
            >
              <RefreshIcon spinning={loading} />
              Refresh
            </button>
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="flex items-center justify-between bg-red-950/50 border border-red-900 rounded-lg px-4 py-3">
            <span className="text-red-400 text-sm font-mono">{error}</span>
            <button
              onClick={refresh}
              className="shrink-0 ml-4 text-xs px-3 py-1 bg-red-900 hover:bg-red-800 rounded text-red-200 transition-colors"
            >
              Retry
            </button>
          </div>
        )}

        {/* Sections — driven by SECTIONS config */}
        {SECTIONS.map(({ label, key }) => {
          const tickers = groupMap[key]
          return (
            <div key={key} className="space-y-3">
              <SectionLabel tickers={tickers} quotes={quotes}>{label}</SectionLabel>
              <div className={`grid ${CARD_COLS} gap-4`}>
                {loading
                  ? Array(tickers.length).fill(0).map((_, i) => <SkeletonCard key={i} />)
                  : tickers.map((sym) => (
                      <TickerCard
                        key={sym} symbol={sym}
                        quote={quotes[sym]} sparkline={sparklines[sym]}
                        onClick={setActiveSymbol}
                        chartsReady={!!lastUpdated}
                      />
                    ))}
              </div>
            </div>
          )
        })}
      </div>

      {/* Chart modal — outside the grid so z-index stacking works correctly */}
      {activeSymbol && (
        <ChartModal
          symbol={activeSymbol}
          quote={quotes[activeSymbol]}
          onClose={() => setActiveSymbol(null)}
        />
      )}
    </>
  )
}

function RefreshIcon({ spinning }) {
  return (
    <svg className={`w-3 h-3 ${spinning ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  )
}
