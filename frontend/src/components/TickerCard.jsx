/**
 * TickerCard.jsx
 * --------------
 * Displays a single ticker: symbol, human name, current price,
 * % change (green/red), and a 5-day hourly sparkline area chart.
 * Clicking the card opens ChartModal (handled by the parent via onClick prop).
 */
const YIELD_SYMBOLS = new Set(['^TNX', '^IRX', '^TYX'])

function formatPrice(symbol, price) {
  if (price == null) return '—'
  if (YIELD_SYMBOLS.has(symbol)) return `${price.toFixed(3)}%`
  if (symbol === '^VIX')    return price.toFixed(2)
  if (symbol === 'DXY')     return price.toFixed(3)
  if (symbol === '^HSI')    return price.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (symbol === 'BTC-USD' || symbol === 'ETH-USD')
    return `$${price.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  if (price >= 1000)        return `$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${price.toFixed(2)}`
}

function Sparkline({ data, color, symbol }) {
  if (!data || data.length < 2) return null
  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1
  const W = 200
  const H = 56
  const pad = 2
  const pts = data.map((v, i) => {
    const x = (i / (data.length - 1)) * W
    const y = H - pad - ((v - min) / range) * (H - pad * 2)
    return [x, y]
  })
  const linePts = pts.map(([x, y]) => `${x},${y}`).join(' ')
  const areaPts = `0,${H} ${linePts} ${W},${H}`
  const gradId  = `spk_${symbol.replace(/[^a-zA-Z0-9]/g, '_')}`
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-14 mt-3" preserveAspectRatio="none">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0"    />
        </linearGradient>
      </defs>
      <polygon points={areaPts} fill={`url(#${gradId})`} />
      <polyline points={linePts} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

function formatChange(changePercent) {
  if (changePercent == null) return '—'
  const sign = changePercent >= 0 ? '+' : ''
  return `${sign}${changePercent.toFixed(2)}%`
}


export function TickerCard({ symbol, quote, sparkline, onClick }) {
  const isPositive = (quote?.changePercent ?? 0) >= 0
  const color      = isPositive ? '#10b981' : '#ef4444'

  return (
    <div
      className="bg-gray-800 rounded-xl border border-gray-700 hover:border-gray-500 transition-all duration-150 p-4 flex flex-col cursor-pointer group select-none"
      onClick={() => onClick?.(symbol)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onClick?.(symbol) }}
    >
      <div className="flex justify-between items-start">
        <div className="min-w-0 flex-1 pr-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-mono text-gray-500 uppercase tracking-wider truncate">
              {symbol}
            </span>
            {/* Expand icon — appears on hover to hint the card is clickable */}
            <svg
              className="w-3 h-3 text-gray-700 group-hover:text-gray-500 transition-colors shrink-0"
              fill="none" stroke="currentColor" viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />
            </svg>
          </div>
          <div className="text-sm text-gray-300 truncate mt-0.5 leading-tight">
            {quote?.name ?? symbol}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-lg font-semibold text-white tabular-nums">
            {formatPrice(symbol, quote?.price)}
          </div>
          <div className={`text-sm font-medium mt-0.5 tabular-nums ${isPositive ? 'text-emerald-400' : 'text-red-400'}`}>
            {formatChange(quote?.changePercent)}
          </div>
        </div>
      </div>

      <Sparkline data={sparkline} color={color} symbol={symbol} />

      {/* 1D / 1W / YTD performance boxes */}
      <div className="flex gap-1 mt-2">
        {[
          { label: '1D',  value: quote?.perf1d  },
          { label: '1W',  value: quote?.perf1w  },
          { label: 'YTD', value: quote?.perfYtd },
        ].map(({ label, value }) => (
          <div key={label} className="flex-1 rounded bg-gray-900 px-1 py-1 text-center">
            <div className="text-[9px] text-gray-600 leading-tight">{label}</div>
            <div className={`text-[11px] font-medium tabular-nums leading-tight ${
              value == null ? 'text-gray-600' :
              value >= 0   ? 'text-emerald-400' : 'text-red-400'
            }`}>
              {value == null
                ? '—'
                : `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
