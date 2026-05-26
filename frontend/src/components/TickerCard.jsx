import { useEffect, useRef, useState } from 'react'

// Symbols confirmed free in TradingView embedded mini-chart widget.
// TVC: and CBOE: symbols require a paid subscription for external embeds —
// any symbol omitted here falls back to the yfinance SVG sparkline.
const TV_SYMBOL_MAP = {
  'SPY':     'AMEX:SPY',
  'QQQ':     'NASDAQ:QQQ',
  'DIA':     'AMEX:DIA',
  'IWM':     'AMEX:IWM',
  'RSP':     'AMEX:RSP',
  '^GSPC':   'SP:SPX',
  '^HSI':    'HKEX:HSI',
  'EWJ':     'AMEX:EWJ',
  'EWG':     'AMEX:EWG',
  'EWU':     'AMEX:EWU',
  'EEM':     'AMEX:EEM',
  'FXI':     'AMEX:FXI',
  'CL=F':    'AMEX:USO',   // NYMEX:CL1! requires CME subscription → proxy ETF
  'GC=F':    'AMEX:GLD',   // COMEX:GC1! requires CME subscription → proxy ETF
  'SI=F':    'AMEX:SLV',   // COMEX:SI1! requires CME subscription → proxy ETF
  'PL=F':    'AMEX:PPLT',  // NYMEX:PL1! requires CME subscription → proxy ETF
  'HG=F':    'AMEX:CPER',  // COMEX:HG1! requires CME subscription → proxy ETF
  'NG=F':    'AMEX:UNG',   // NYMEX:NG1! requires CME subscription → proxy ETF
  'BTC-USD': 'BITSTAMP:BTCUSD',
  'ETH-USD': 'BITSTAMP:ETHUSD',
  'SOL-USD': 'COINBASE:SOLUSD',
  'TLT':     'NASDAQ:TLT',
  'HYG':     'AMEX:HYG',
  // ^VIX  → CBOE:VIX  requires subscription in embeds → SVG fallback
  // DXY   → TVC:DXY   requires subscription in embeds → SVG fallback
  // ^IRX  → TVC:IRX   requires subscription in embeds → SVG fallback
  // ^TNX  → TVC:TNX   requires subscription in embeds → SVG fallback
  // ^TYX  → TVC:TYX   requires subscription in embeds → SVG fallback
}

const YIELD_SYMBOLS = new Set(['^TNX', '^IRX', '^TYX'])

function formatPrice(symbol, price) {
  if (price == null) return '—'
  if (YIELD_SYMBOLS.has(symbol)) return `${price.toFixed(3)}%`
  if (symbol === '^VIX')    return price.toFixed(2)
  if (symbol === 'DXY')     return price.toFixed(3)
  if (symbol === '^HSI')    return price.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (symbol === 'BTC-USD' || symbol === 'ETH-USD')
    return `$${price.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  if (price >= 1000) return `$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${price.toFixed(2)}`
}

function formatChange(changePercent) {
  if (changePercent == null) return '—'
  const sign = changePercent >= 0 ? '+' : ''
  return `${sign}${changePercent.toFixed(2)}%`
}

// ── SVG sparkline fallback (Catmull-Rom smooth curve) ──────────────────────
function catmullRomPath(pts) {
  if (pts.length < 2) return ''
  let d = `M ${pts[0][0]},${pts[0][1]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[Math.min(pts.length - 1, i + 2)]
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6
    d += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2[0]},${p2[1]}`
  }
  return d
}

function SvgSparkline({ data, color, symbol }) {
  if (!data || data.length < 2) return <div className="w-full h-44 mt-3 bg-gray-900/40 rounded" />
  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1
  const W = 200, H = 160, pad = 4
  const pts = data.map((v, i) => [
    (i / (data.length - 1)) * W,
    H - pad - ((v - min) / range) * (H - pad * 2),
  ])
  const linePath = catmullRomPath(pts)
  const areaPath = `${linePath} L ${W},${H} L 0,${H} Z`
  const gradId   = `spk_${symbol.replace(/[^a-zA-Z0-9]/g, '_')}`
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-44 mt-3" preserveAspectRatio="none">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%"   stopColor={color} stopOpacity="0.4" />
          <stop offset="100%" stopColor={color} stopOpacity="0"   />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path d={linePath} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

// ── TradingView mini chart (lazy-loaded via IntersectionObserver) ───────────
function TradingViewChart({ symbol, sparkline, color }) {
  const tvSym = TV_SYMBOL_MAP[symbol]

  // Symbol not in free map → use SVG fallback immediately
  if (!tvSym) return <SvgSparkline data={sparkline} color={color} symbol={symbol} />

  return <TvWidget tvSym={tvSym} />
}

function TvWidget({ tvSym }) {
  const wrapperRef = useRef(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setVisible(true) },
      { threshold: 0.1 }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || !wrapperRef.current) return
    wrapperRef.current.innerHTML = ''

    const container = document.createElement('div')
    container.className = 'tradingview-widget-container'
    container.style.cssText = 'height:100%;width:100%;'

    const widgetDiv = document.createElement('div')
    widgetDiv.className = 'tradingview-widget-container__widget'
    widgetDiv.style.cssText = 'height:calc(100% - 32px);width:100%;'

    const script = document.createElement('script')
    script.type = 'text/javascript'
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-mini-symbol-overview.js'
    script.async = true
    script.textContent = JSON.stringify({
      symbol:        tvSym,
      width:         '100%',
      height:        '100%',
      locale:        'en',
      dateRange:     '1M',
      colorTheme:    'dark',
      isTransparent: true,
      autosize:      true,
      chartOnly:     true,
      noTimeScale:   false,
    })

    container.appendChild(widgetDiv)
    container.appendChild(script)
    wrapperRef.current.appendChild(container)

    return () => { if (wrapperRef.current) wrapperRef.current.innerHTML = '' }
  }, [visible, tvSym])

  return (
    <div ref={wrapperRef} className="w-full h-44 mt-3" style={{ pointerEvents: 'none' }} />
  )
}

// ── Card ────────────────────────────────────────────────────────────────────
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
            <svg className="w-3 h-3 text-gray-700 group-hover:text-gray-500 transition-colors shrink-0"
              fill="none" stroke="currentColor" viewBox="0 0 24 24">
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

      <TradingViewChart symbol={symbol} sparkline={sparkline} color={color} />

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
              {value == null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
