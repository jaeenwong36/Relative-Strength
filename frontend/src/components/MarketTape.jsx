/**
 * MarketTape.jsx
 * --------------
 * Slim always-visible quote strip at the top of the header: key index /
 * vol / rate / crypto tickers with price and 1D change. Hits the same
 * cached /api/market-data endpoint as the Macro tab, once on mount.
 */

import { useState, useEffect } from 'react'
import { useFlash } from '../hooks/useFlash'
import { FlashOverlay } from './cells'
import {
  US_INDICES, INTERNATIONAL, COMMODITIES, CRYPTO, VOL_DOLLAR, RATES, BONDS,
} from '../hooks/useMarketData'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

const YIELD_SYMBOLS = new Set(['^TNX', '^IRX', '^TYX'])

// Display labels for symbols whose ticker isn't already the readable label
const LABELS = {
  '^GSPC': 'SPX', '^HSI': 'HSI', 'CL=F': 'WTI', 'GC=F': 'GOLD', 'SI=F': 'SILVER',
  'PL=F': 'PLAT', 'HG=F': 'COPPER', 'NG=F': 'NATGAS', 'BTC-USD': 'BTC', 'ETH-USD': 'ETH',
  'SOL-USD': 'SOL', '^VIX': 'VIX', '^IRX': '3M', '^TNX': '10Y', '^TYX': '30Y',
}

// Same symbol set as the Macro Overview tab, in section order
const TAPE = [...US_INDICES, ...INTERNATIONAL, ...COMMODITIES, ...CRYPTO, ...VOL_DOLLAR, ...RATES, ...BONDS]
  .map((sym) => ({ sym, label: LABELS[sym] ?? sym }))

function fmtTapePrice(sym, price) {
  if (price == null) return '—'
  if (YIELD_SYMBOLS.has(sym)) return `${price.toFixed(2)}%`
  if (sym === '^VIX')  return price.toFixed(2)
  if (sym === 'DXY')   return price.toFixed(3)
  if (sym === '^HSI')  return price.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (sym === 'BTC-USD' || sym === 'ETH-USD') return `$${price.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
  return `$${price.toFixed(2)}`
}

function fmtTapeChange(v) {
  if (v == null) return ''
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`
}

function TapeItem({ sym, label, quote }) {
  const up = (quote?.changePercent ?? 0) >= 0
  const priceFlash = useFlash(quote?.price, sym)
  const chgFlash   = useFlash(quote?.changePercent, sym)

  return (
    <span className="flex items-baseline gap-2 shrink-0 text-sm" title={quote?.name ?? sym}>
      <span className="font-mono font-medium text-gray-500 tracking-wide">{label}</span>
      <span className="relative rounded">
        <FlashOverlay flash={priceFlash} />
        <span className="relative font-mono text-gray-300 tabular-nums">{fmtTapePrice(sym, quote?.price)}</span>
      </span>
      {quote?.changePercent != null && (
        <span className="relative rounded">
          <FlashOverlay flash={chgFlash} />
          <span className={`relative font-mono tabular-nums ${up ? 'text-emerald-400' : 'text-red-400'}`}>
            {fmtTapeChange(quote.changePercent)}
          </span>
        </span>
      )}
    </span>
  )
}

export function MarketTape({ shellWidth }) {
  const [quotes, setQuotes] = useState(null)

  useEffect(() => {
    let cancelled = false
    fetch(`${API_BASE}/api/market-data`)
      .then((r) => r.json())
      .then(({ data }) => {
        if (cancelled || !data) return
        const byId = {}
        Object.values(data).forEach((q) => { byId[q.symbol] = q })
        setQuotes(byId)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  const loop = [...TAPE, ...TAPE] // doubled so the marquee loops seamlessly

  return (
    <div className="border-b border-gray-800/70 overflow-hidden">
      <div className={`${shellWidth} mx-auto px-4 sm:px-6 overflow-hidden`}>
        <div className="flex items-center gap-x-8 w-max py-1.5 animate-marquee" style={{ animationDuration: '55s' }}>
          {loop.map(({ sym, label }, i) => (
            <TapeItem key={`${sym}-${i}`} sym={sym} label={label} quote={quotes?.[sym]} />
          ))}
        </div>
      </div>
    </div>
  )
}
