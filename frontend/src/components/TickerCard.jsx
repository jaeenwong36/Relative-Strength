import { useEffect, useRef, useState } from 'react'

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
  'CL=F':    'NYMEX:CL1!',
  'GC=F':    'COMEX:GC1!',
  'SI=F':    'COMEX:SI1!',
  'PL=F':    'NYMEX:PL1!',
  'HG=F':    'COMEX:HG1!',
  'NG=F':    'NYMEX:NG1!',
  'BTC-USD': 'BITSTAMP:BTCUSD',
  'ETH-USD': 'BITSTAMP:ETHUSD',
  'SOL-USD': 'COINBASE:SOLUSD',
  '^VIX':    'CBOE:VIX',
  'DXY':     'TVC:DXY',
  '^IRX':    'TVC:IRX',
  '^TNX':    'TVC:TNX',
  '^TYX':    'TVC:TYX',
  'TLT':     'NASDAQ:TLT',
  'HYG':     'AMEX:HYG',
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

function TradingViewChart({ symbol }) {
  const wrapperRef  = useRef(null)
  const [visible, setVisible] = useState(false)
  const tvSym = TV_SYMBOL_MAP[symbol] ?? symbol

  // Only load the widget once the card scrolls into view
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
      symbol:          tvSym,
      width:           '100%',
      height:          '100%',
      locale:          'en',
      dateRange:       '1W',
      colorTheme:      'dark',
      isTransparent:   true,
      autosize:        true,
      chartOnly:       true,
      noTimeScale:     false,
    })

    container.appendChild(widgetDiv)
    container.appendChild(script)
    wrapperRef.current.appendChild(container)

    return () => {
      if (wrapperRef.current) wrapperRef.current.innerHTML = ''
    }
  }, [visible, tvSym])

  return (
    // pointer-events none keeps the card click handler working
    <div ref={wrapperRef} className="w-full h-44 mt-3" style={{ pointerEvents: 'none' }} />
  )
}

export function TickerCard({ symbol, quote, onClick }) {
  const isPositive = (quote?.changePercent ?? 0) >= 0

  return (
    <div
      className="bg-gray-800 rounded-xl border border-gray-700 hover:border-gray-500 transition-all duration-150 p-4 flex flex-col cursor-pointer group select-none"
      onClick={() => onClick?.(symbol)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onClick?.(symbol) }}
    >
      {/* Header: symbol / name / price / change */}
      <div className="flex justify-between items-start">
        <div className="min-w-0 flex-1 pr-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-mono text-gray-500 uppercase tracking-wider truncate">
              {symbol}
            </span>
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

      {/* TradingView live chart */}
      <TradingViewChart symbol={symbol} />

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
              {value == null ? '—' : `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
