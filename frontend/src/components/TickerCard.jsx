import { useEffect, useRef, useState } from 'react' // useState used for visible
import { createChart, CandlestickSeries } from 'lightweight-charts'
import { useFlash } from '../hooks/useFlash'
import { FlashOverlay } from './cells'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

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

function CandleMiniChart({ symbol }) {
  const containerRef = useRef(null)
  const chartRef     = useRef(null)
  const loadedRef    = useRef(false)   // ref avoids re-render that destroys the chart
  const [visible, setVisible] = useState(false)

  // Only initialise once the card enters the viewport
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setVisible(true) },
      { threshold: 0.1 }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || loadedRef.current || !containerRef.current) return
    loadedRef.current = true

    const container = containerRef.current

    const chart = createChart(container, {
      width:  container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { color: 'transparent' },
        textColor:  '#475569',
        fontSize:   10,
      },
      grid: {
        vertLines: { color: 'rgba(30,41,59,0.6)' },
        horzLines: { color: 'rgba(30,41,59,0.6)' },
      },
      crosshair:       { mode: 0 },
      rightPriceScale: { visible: false },
      leftPriceScale:  { visible: false },
      timeScale: {
        borderColor:    'transparent',
        timeVisible:    false,
        rightOffset:    2,
        barSpacing:     6,
        fixLeftEdge:    true,
        fixRightEdge:   true,
      },
      handleScroll: false,
      handleScale:  false,
    })

    const candle = chart.addSeries(CandlestickSeries, {
      upColor:         '#10b981',
      downColor:       '#ef4444',
      borderUpColor:   '#10b981',
      borderDownColor: '#ef4444',
      wickUpColor:     '#10b981',
      wickDownColor:   '#ef4444',
    })

    chartRef.current = chart

    fetch(`${API_BASE}/api/chart-data?symbol=${encodeURIComponent(symbol)}&interval=1d&period=3mo`)
      .then(r => r.json())
      .then(({ data }) => {
        if (!Array.isArray(data) || data.length === 0) return
        candle.setData(data.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })))
        chart.timeScale().fitContent()
      })
      .catch(() => {})

    const ro = new ResizeObserver(() => {
      if (containerRef.current && chartRef.current)
        chartRef.current.resize(containerRef.current.clientWidth, containerRef.current.clientHeight)
    })
    ro.observe(container)

    return () => {
      ro.disconnect()
      chart.remove()
      chartRef.current = null
      loadedRef.current = false
    }
  }, [visible, symbol])

  return <div ref={containerRef} className="w-full h-44 mt-3" />
}

export function TickerCard({ symbol, quote, onClick, chartsReady = true }) {
  const isPositive = (quote?.changePercent ?? 0) >= 0

  const priceFlash   = useFlash(quote?.price, symbol)
  const chgFlash     = useFlash(quote?.changePercent, symbol)
  const perf1dFlash  = useFlash(quote?.perf1d, symbol)
  const perf1wFlash  = useFlash(quote?.perf1w, symbol)
  const perfYtdFlash = useFlash(quote?.perfYtd, symbol)

  return (
    <div
      className="bg-gray-800 rounded-xl border border-gray-700 hover:border-blue-500/50 hover:shadow-lg hover:shadow-black/30 hover:-translate-y-0.5 transition-all duration-150 p-4 flex flex-col cursor-pointer group select-none"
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
          <div className="relative rounded">
            <FlashOverlay flash={priceFlash} />
            <span className="relative text-lg font-mono font-semibold text-white tabular-nums">
              {formatPrice(symbol, quote?.price)}
            </span>
          </div>
          <div className="relative rounded mt-0.5">
            <FlashOverlay flash={chgFlash} />
            <span className={`relative text-sm font-mono font-medium tabular-nums ${isPositive ? 'text-emerald-400' : 'text-red-400'}`}>
              {formatChange(quote?.changePercent)}
            </span>
          </div>
        </div>
      </div>

      {chartsReady ? <CandleMiniChart symbol={symbol} /> : <div className="w-full h-44 mt-3 bg-gray-700/40 rounded animate-pulse" />}

      <div className="flex gap-1 mt-2">
        {[
          { label: '1D',  value: quote?.perf1d,  flash: perf1dFlash  },
          { label: '1W',  value: quote?.perf1w,  flash: perf1wFlash  },
          { label: 'YTD', value: quote?.perfYtd, flash: perfYtdFlash },
        ].map(({ label, value, flash }) => (
          <div
            key={label}
            className={`relative overflow-hidden flex-1 rounded px-1 py-1 text-center ${
              value == null ? 'bg-gray-900' :
              value >= 0   ? 'bg-emerald-500/10' : 'bg-red-500/10'
            }`}
          >
            <FlashOverlay flash={flash} />
            <div className="relative text-[9px] text-gray-500 leading-tight">{label}</div>
            <div className={`relative text-[11px] font-mono font-medium tabular-nums leading-tight ${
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

