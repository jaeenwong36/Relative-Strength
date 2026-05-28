/**
 * ChartModal.jsx
 * --------------
 * Full-screen modal that renders a TradingView Lightweight Chart for a
 * single ticker.  Supports 7 timeframes (1m â†’ 1w) with OHLCV candles
 * fetched from the backend on demand.
 *
 * Features:
 *  â€¢ CandlestickSeries + HistogramSeries (volume) via Lightweight Charts v5
 *  â€¢ OHLC info bar that updates on crosshair hover
 *  â€¢ ResizeObserver keeps the chart pixel-perfect on window resize
 *  â€¢ Per-interval server-side caching means timeframe switches are fast
 *  â€¢ Escape key / click-outside closes the modal
 *
 * Calls:  GET {API_BASE}/api/chart-data?symbol=&interval=
 */

import { useEffect, useRef, useState, useCallback } from 'react'
import { createChart, CandlestickSeries, HistogramSeries, LineSeries, CrosshairMode } from 'lightweight-charts'

// Backend base URL â€” mirrors the value used in useMarketData.js
const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

const TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d', '1w']

function formatPrice(symbol, price) {
  if (price == null) return '—'
  if (symbol === '^TNX')    return `${price.toFixed(3)}%`
  if (symbol === 'BTC-USD') return `$${price.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  if (price >= 1000)        return `$${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${price.toFixed(2)}`
}

function priceFormat(symbol) {
  if (symbol === '^TNX')    return { type: 'price', precision: 3, minMove: 0.001 }
  if (symbol === 'BTC-USD') return { type: 'price', precision: 0, minMove: 1 }
  return { type: 'price', precision: 2, minMove: 0.01 }
}

function calcEMA(data, period) {
  if (data.length < period) return []
  const k = 2 / (period + 1)
  const out = []
  let ema = 0
  for (let i = 0; i < period; i++) ema += data[i].close
  ema /= period
  out.push({ time: data[period - 1].time, value: ema })
  for (let i = period; i < data.length; i++) {
    ema = data[i].close * k + ema * (1 - k)
    out.push({ time: data[i].time, value: ema })
  }
  return out
}

function calcSMA(data, period) {
  const out = []
  for (let i = period - 1; i < data.length; i++) {
    let sum = 0
    for (let j = i - period + 1; j <= i; j++) sum += data[j].close
    out.push({ time: data[i].time, value: sum / period })
  }
  return out
}

export function ChartModal({ symbol, quote, onClose }) {
  const containerRef = useRef(null)
  const chartRef     = useRef(null)
  const candleRef    = useRef(null)
  const volRef       = useRef(null)
  const ema8Ref      = useRef(null)
  const ema21Ref     = useRef(null)
  const sma50Ref     = useRef(null)

  const [timeframe,  setTimeframe]  = useState('1d')
  const [loading,    setLoading]    = useState(false)
  const [error,      setError]      = useState(null)
  const [chartReady, setChartReady] = useState(false)
  const [ohlcInfo,   setOhlcInfo]   = useState(null)   // value under crosshair

  const isPositive = (quote?.changePercent ?? 0) >= 0

  // Lock body scroll while modal is open
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  // Escape key closes the modal
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // â”€â”€ Chart initialisation (runs once when modal mounts) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const chart = createChart(container, {
      layout: {
        background: { color: '#0f172a' },
        textColor:  '#94a3b8',
        fontSize:   12,
      },
      grid: {
        vertLines: { color: '#1e293b' },
        horzLines: { color: '#1e293b' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#475569', labelBackgroundColor: '#334155' },
        horzLine: { color: '#475569', labelBackgroundColor: '#334155' },
      },
      rightPriceScale: {
        borderColor:  '#334155',
        scaleMargins: { top: 0.06, bottom: 0.26 },
      },
      timeScale: {
        borderColor:     '#334155',
        timeVisible:     true,
        secondsVisible:  false,
        rightOffset:     8,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale:  { mouseWheel: true, pinch: true, axisDoubleClickReset: true },
    })

    // Candlestick series â€” main price action
    const candle = chart.addSeries(CandlestickSeries, {
      upColor:         '#10b981',
      downColor:       '#ef4444',
      borderUpColor:   '#10b981',
      borderDownColor: '#ef4444',
      wickUpColor:     '#10b981',
      wickDownColor:   '#ef4444',
      priceFormat: priceFormat(symbol),
    })

    // Volume histogram â€” rides the bottom 20% on its own hidden scale
    const vol = chart.addSeries(HistogramSeries, {
      priceFormat:  { type: 'volume' },
      priceScaleId: 'vol',
    })
    chart.priceScale('vol').applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
      visible: false,
    })

    // Update OHLC info bar on crosshair move
    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) { setOhlcInfo(null); return }
      const bar = param.seriesData.get(candle)
      if (bar) setOhlcInfo(bar)
    })

    const ema8 = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    })
    const ema21 = chart.addSeries(LineSeries, {
      color: '#a855f7',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    })
    const sma50 = chart.addSeries(LineSeries, {
      color: '#3b82f6',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    })

    chartRef.current  = chart
    candleRef.current = candle
    volRef.current    = vol
    ema8Ref.current   = ema8
    ema21Ref.current  = ema21
    sma50Ref.current  = sma50

    // Keep chart sized to its container as the modal / window resizes
    const ro = new ResizeObserver(() => {
      if (containerRef.current && chartRef.current)
        chartRef.current.resize(containerRef.current.clientWidth, containerRef.current.clientHeight)
    })
    ro.observe(container)

    setChartReady(true)

    return () => {
      ro.disconnect()
      chart.remove()
      chartRef.current = candleRef.current = volRef.current = null
      ema8Ref.current = ema21Ref.current = sma50Ref.current = null
    }
  }, [symbol])

  // â”€â”€ Fetch OHLCV candles whenever timeframe changes (after chart is ready) â”€
  const fetchCandles = useCallback(async () => {
    if (!candleRef.current || !volRef.current) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(
        `${API_BASE}/api/chart-data?symbol=${encodeURIComponent(symbol)}&interval=${timeframe}`
      )
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error ?? `Server error ${res.status}`)
      }
      const { data } = await res.json()
      if (!Array.isArray(data) || data.length === 0)
        throw new Error('No candle data returned')

      // Feed candle data
      candleRef.current.setData(
        data.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }))
      )
      // Feed volume data (colour-coded green/red to match the candle)
      volRef.current.setData(
        data.map(({ time, open, close, volume }) => ({
          time,
          value: volume ?? 0,
          color: close >= open ? 'rgba(16,185,129,0.45)' : 'rgba(239,68,68,0.45)',
        }))
      )
      // Moving averages
      ema8Ref.current.setData(calcEMA(data, 8))
      ema21Ref.current.setData(calcEMA(data, 21))
      sma50Ref.current.setData(calcSMA(data, 50))
      chartRef.current.timeScale().fitContent()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [symbol, timeframe])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (chartReady) fetchCandles()
  }, [chartReady, fetchCandles])

  const decimalPlaces = symbol === '^TNX' ? 3 : 2

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" onClick={onClose}>
      <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" />

      <div
        className="relative z-10 flex flex-col w-full max-w-5xl bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl overflow-hidden"
        style={{ height: 'min(88vh, 700px)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* â”€â”€ Header: symbol + price + timeframe selector + close â”€â”€ */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-800 shrink-0">
          <div className="flex items-center gap-4 min-w-0">
            <div className="min-w-0">
              <span className="font-mono font-bold text-white text-base">{symbol}</span>
              <span className="ml-2 text-gray-400 text-sm truncate hidden sm:inline">{quote?.name}</span>
            </div>
            {quote?.price != null && (
              <div className="flex items-baseline gap-2 shrink-0">
                <span className="text-lg font-semibold text-white tabular-nums">
                  {formatPrice(symbol, quote.price)}
                </span>
                <span className={`text-sm font-medium tabular-nums ${isPositive ? 'text-emerald-400' : 'text-red-400'}`}>
                  {quote.changePercent != null
                    ? `${isPositive ? '+' : ''}${quote.changePercent.toFixed(2)}%`
                    : '—'}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-3">
            {/* Timeframe buttons */}
            <div className="flex items-center bg-gray-800 rounded-lg p-0.5">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  onClick={() => setTimeframe(tf)}
                  className={`px-2 sm:px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    timeframe === tf
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
            <button
              onClick={onClose}
              className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-700 rounded-lg transition-colors"
              aria-label="Close"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* â”€â”€ OHLC info bar (shows values for the bar under the crosshair) â”€â”€ */}
        <div className="px-5 py-1.5 bg-gray-900 border-b border-gray-800/60 shrink-0 h-8 flex items-center">
          {ohlcInfo ? (
            <div className="flex gap-4 text-xs font-mono tabular-nums">
              <span className="text-gray-500">O <span className="text-gray-200">{ohlcInfo.open?.toFixed(decimalPlaces)}</span></span>
              <span className="text-gray-500">H <span className="text-emerald-400">{ohlcInfo.high?.toFixed(decimalPlaces)}</span></span>
              <span className="text-gray-500">L <span className="text-red-400">{ohlcInfo.low?.toFixed(decimalPlaces)}</span></span>
              <span className="text-gray-500">C <span className={ohlcInfo.close >= ohlcInfo.open ? 'text-emerald-400' : 'text-red-400'}>{ohlcInfo.close?.toFixed(decimalPlaces)}</span></span>
            </div>
          ) : (
            <span className="text-xs text-gray-700">Hover chart for OHLC values</span>
          )}
        </div>

        {/* â”€â”€ Chart area â”€â”€ */}
        <div className="relative flex-1 min-h-0">
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-gray-900/80">
              <div className="flex items-center gap-2 text-gray-400 text-sm">
                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
                </svg>
                Loading {timeframe} data…
              </div>
            </div>
          )}
          {error && !loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3">
              <p className="text-red-400 text-sm text-center px-6">{error}</p>
              <button
                onClick={fetchCandles}
                className="text-xs px-4 py-1.5 bg-gray-800 hover:bg-gray-700 border border-gray-600 rounded-lg text-gray-300 transition-colors"
              >
                Retry
              </button>
            </div>
          )}
          {/* LW Charts fills this div via ResizeObserver */}
          <div ref={containerRef} className="absolute inset-0" />
        </div>
      </div>
    </div>
  )
}

