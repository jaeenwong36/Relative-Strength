/**
 * Landing.jsx
 * -----------
 * Splash screen shown before the dashboard — one hero, one job: get into
 * Macro Overview. The background is a random slice of the actual Universe
 * screener (real symbols, real 1D signs) drifting at low opacity instead of
 * stock art; the bottom-right readout is a real SPY quote, not a decorative
 * stat. GET /api/universe just serves the already-cached ~5-6k stock list —
 * no yfinance call — so sampling it here for atmosphere costs nothing extra.
 * Everything fetches once on mount, no polling, so there's nothing here that
 * would ever need a flash-on-tick.
 *
 * It is a fixed overlay: on Get started App.jsx mounts the dashboard underneath and
 * passes leaving, which fades this out (see .landing in index.css) before unmounting it.
 */
import { useEffect, useState } from 'react'
import {
  useMarketData,
  US_INDICES, INTERNATIONAL, COMMODITIES, CRYPTO, VOL_DOLLAR, RATES, BONDS,
} from '../hooks/useMarketData'
import { useMarketSession, SESSION_LABELS } from '../hooks/useMarketSession'
import { SessionDot } from './SessionDot'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'
const MACRO_SYMBOLS = [...US_INDICES, ...INTERNATIONAL, ...COMMODITIES, ...CRYPTO, ...VOL_DOLLAR, ...RATES, ...BONDS]

const AMBIENT_ROWS = 5
const AMBIENT_SAMPLE_SIZE = 220
const ROW_DURATIONS = [80, 130, 95, 115, 105] // seconds — varied so rows don't visually sync

function shuffled(arr) {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

function chunk(arr, n) {
  const size = Math.ceil(arr.length / n) || 1
  return Array.from({ length: n }, (_, i) => arr.slice(i * size, (i + 1) * size))
}

/** Fetch the cached Universe list once and pick a random slice for ambient texture. */
function useAmbientTickers(fallbackQuotes) {
  const [sample, setSample] = useState([])

  useEffect(() => {
    let cancelled = false
    fetch(`${API_BASE}/api/universe`)
      .then((r) => r.json())
      .then(({ data }) => {
        if (cancelled || !data?.stocks) return
        const rows = Object.values(data.stocks).filter((r) => r.price != null)
        const picked = shuffled(rows).slice(0, AMBIENT_SAMPLE_SIZE)
          .map((r) => ({ symbol: r.symbol, changePercent: r.perf1d }))
        setSample(picked)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  if (sample.length > 0) return sample
  // Universe cache not ready yet (or empty) — fall back to the macro tape so the
  // background is never blank while it loads.
  return MACRO_SYMBOLS.map((sym) => ({ symbol: sym, changePercent: fallbackQuotes?.[sym]?.changePercent }))
}

function AmbientRow({ items, reverse, duration }) {
  const chips = [...items, ...items] // doubled so the marquee loops seamlessly
  return (
    <div
      className={`flex gap-12 w-max ${reverse ? 'animate-marquee-reverse' : 'animate-marquee'}`}
      style={{ animationDuration: `${duration}s` }}
    >
      {chips.map((item, i) => (
        <span key={`${item.symbol}-${i}`} className="font-mono text-xl md:text-2xl shrink-0 whitespace-nowrap">
          <span className="text-gray-500">{item.symbol}</span>
          {item.changePercent != null && (
            <span className={`ml-3 ${item.changePercent >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>
              {item.changePercent >= 0 ? '+' : ''}{item.changePercent.toFixed(2)}%
            </span>
          )}
        </span>
      ))}
    </div>
  )
}

export function Landing({ onGetStarted, leaving = false }) {
  const { quotes } = useMarketData()
  const session = useMarketSession()
  const ambientItems = useAmbientTickers(quotes)
  const rows = chunk(ambientItems, AMBIENT_ROWS)

  const spy = quotes?.SPY

  return (
    <div
      className="landing fixed inset-0 z-50 bg-gray-900 text-white overflow-hidden flex flex-col"
      data-leaving={leaving || undefined}
    >
      {/* Ambient background — a random slice of the real Universe screener, dimmed and
          feathered top/bottom so rows dissolve instead of cutting off */}
      <div
        className="animate-ambient-in absolute inset-0 flex flex-col justify-around opacity-[0.17] pointer-events-none select-none"
        style={{ maskImage: 'linear-gradient(to bottom, transparent, black 22%, black 78%, transparent)' }}
        aria-hidden="true"
      >
        {rows.map((items, i) => (
          <AmbientRow key={i} items={items} reverse={i % 2 === 1} duration={ROW_DURATIONS[i % ROW_DURATIONS.length]} />
        ))}
      </div>

      {/* One restrained light source, top-right — the only color on the page besides data */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: 'radial-gradient(55% 50% at 80% 12%, rgba(59,130,246,0.11) 0%, rgba(59,130,246,0) 70%)' }}
        aria-hidden="true"
      />

      {/* Legibility scrim — anchored where the text block always sits (bottom-left),
          sheer toward the opposite corner. Radial rather than left-to-right so it
          still covers the headline when a viewport is short enough that an ambient
          row's height lines up with it (e.g. mobile). */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background: 'radial-gradient(140% 140% at 0% 100%, rgba(17,24,39,1) 0%, rgba(17,24,39,0.94) 40%, rgba(17,24,39,0.55) 68%, rgba(17,24,39,0.05) 100%)',
        }}
      />

      <div className="landing-stage relative z-10 flex-1 min-h-0 flex flex-col">
        {/* Nav */}
        <header
          className="animate-reveal border-b border-white/[0.06]"
          style={{ animationDelay: '0ms' }}
        >
          <div className="max-w-[1800px] w-full mx-auto px-6 sm:px-10 py-5 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <SessionDot session={session} />
              <span className="text-lg font-bold tracking-tight">Market Dashboard</span>
            </div>
            <button
              onClick={onGetStarted}
              className="px-4 py-2 rounded-lg text-sm font-medium text-gray-300 ring-1 ring-inset ring-white/10 transition-[transform,background-color,color] duration-200 ease-out hover:bg-white/5 hover:text-white active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
            >
              Get started
            </button>
          </div>
        </header>

        {/* Hero */}
        <main className="flex-1 min-h-0 max-w-[1800px] w-full mx-auto px-6 sm:px-10 flex flex-col justify-end pb-12 sm:pb-16">
          <h1 className="text-[clamp(3rem,7.2vw,6rem)] font-semibold tracking-[-0.04em] leading-[0.98] max-w-3xl">
            <span className="animate-reveal block" style={{ animationDelay: '120ms' }}>The rotation,</span>
            <span className="animate-reveal block text-gray-500" style={{ animationDelay: '210ms' }}>mapped.</span>
          </h1>

          <p
            className="animate-reveal mt-7 text-lg sm:text-xl leading-relaxed text-gray-400 max-w-xl"
            style={{ animationDelay: '340ms' }}
          >
            Theme tracker, sector strength, and a full US-equity screener — live via
            Yahoo Finance, refreshed only when you hit Refresh.
          </p>

          <div
            className="animate-reveal mt-12 pt-8 border-t border-white/[0.06] flex items-center justify-between gap-6 flex-wrap"
            style={{ animationDelay: '460ms' }}
          >
            <button
              onClick={onGetStarted}
              className="group inline-flex items-center gap-2.5 pl-6 pr-5 py-3.5 rounded-xl bg-blue-600 text-base font-semibold ring-1 ring-inset ring-white/15 shadow-[0_10px_30px_-10px_rgba(37,99,235,0.65),inset_0_1px_0_rgba(255,255,255,0.18)] transition-[transform,background-color] duration-200 ease-out hover:bg-blue-500 active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
            >
              Get started
              <svg
                viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.75"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                className="transition-transform duration-200 ease-out group-hover:translate-x-0.5"
              >
                <path d="M3 8h10M9 4l4 4-4 4" />
              </svg>
            </button>

            {spy?.price != null && (
              <div className="text-right">
                <div className="font-mono text-lg tabular-nums">
                  <span className="text-gray-500 mr-2">SPY</span>
                  <span className="text-white">${spy.price.toFixed(2)}</span>
                  {spy.changePercent != null && (
                    <span className={`ml-2 ${spy.changePercent >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {spy.changePercent >= 0 ? '+' : ''}{spy.changePercent.toFixed(2)}%
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray-500 mt-1">live · {SESSION_LABELS[session].toLowerCase()}</div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
