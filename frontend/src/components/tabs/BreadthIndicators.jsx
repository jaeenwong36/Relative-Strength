/**
 * BreadthIndicators.jsx  —  "Breadth Indicators" tab
 * ---------------------------------------------------
 * Layout (top → bottom):
 *   Row 1 (2-col lg): Fear & Greed bar  |  NAAIM Exposure bar
 *   Row 2 (full):     % Above Moving Averages (S5FD/S5TW/S5FI/S5TH) | Advance/Decline
 *
 * Data sources:
 *   /api/breadth        — CNN Fear & Greed  (Python, 15-min cache)
 *   GET /api/ma-breadth — S&P 500 % above 5/20/50/200-day SMA, derived from the
 *                         Universe Data store (union of sector-ETF holdings +
 *                         sma5/sma20/sma50/sma200); null until the first
 *                         Universe Data refresh.
 *   GET /api/adv-dec    — S&P 500 advance/decline, same Universe Data source
 *                         + perf1d; null until the first Universe Data refresh.
 */
import { useState, useEffect, useCallback, useMemo } from 'react'
import { useBreadthData } from '../../hooks/useBreadthData'
import { useUniverse } from '../../hooks/useUniverse'
import { useOnActivate } from '../../lib/tabActivity'
import { useExpandFrom, rowReveal, fillReveal, originOf } from '../../lib/expandFrom'
import { ChartModal } from '../ChartModal'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

// ── Color helpers ────────────────────────────────────────────────────────────

function fgColor(v) {
  if (v == null) return '#6b7280'
  if (v <= 25)   return '#dc2626'
  if (v <= 45)   return '#f97316'
  if (v <= 55)   return '#eab308'
  if (v <= 75)   return '#84cc16'
  return '#22c55e'
}

function fgLabel(v) {
  if (v == null) return 'No data'
  if (v <= 25)   return 'Extreme Fear'
  if (v <= 45)   return 'Fear'
  if (v <= 55)   return 'Neutral'
  if (v <= 75)   return 'Greed'
  return 'Extreme Greed'
}

function breadthColor(pct) {
  if (pct == null) return '#6b7280'
  if (pct < 20)    return '#a855f7'   // 0–20   extreme oversold  — purple
  if (pct < 30)    return '#ef4444'   // 20–30  oversold          — red
  if (pct < 40)    return '#eab308'   // 30–40  weak              — yellow
  if (pct <= 60)   return '#22c55e'   // 40–60  healthy           — green
  if (pct < 70)    return '#eab308'   // 60–70  slightly hot      — yellow
  if (pct < 80)    return '#ef4444'   // 70–80  overbought        — red
  return '#a855f7'                    // 80–100 extreme overbought — purple
}

function naaimColor(v) {
  if (v == null) return '#6b7280'
  if (v < 40)    return '#dc2626'   // 0–40:   Extreme Bear
  if (v < 60)    return '#f97316'   // 40–60:  Bearish
  if (v < 80)    return '#eab308'   // 60–80:  Neutral
  if (v < 100)   return '#22c55e'   // 80–100: Bullish
  if (v < 150)   return '#f97316'   // 100–150: Overexposed
  return '#dc2626'                   // 150–200: Danger: Leveraged
}

// tiers = [t1, t2, t3, t4] — boundaries between the 5 intensity levels for a column
function historyColor(count, dir, tiers) {
  if (count == null) return 'text-gray-700'
  const [t1, t2, t3, t4] = tiers
  const idx = count < t1 ? 0 : count < t2 ? 1 : count < t3 ? 2 : count < t4 ? 3 : 4
  const up   = ['bg-emerald-950', 'bg-emerald-900', 'bg-emerald-800', 'bg-emerald-700', 'bg-emerald-600']
  const down = ['bg-red-950',     'bg-red-900',     'bg-red-800',     'bg-red-700',     'bg-red-600']
  return `${dir === 'up' ? up[idx] : down[idx]} text-white`
}

function adColor(pctAdvancing) {
  if (pctAdvancing == null) return '#6b7280'
  if (pctAdvancing >= 60)   return '#22c55e'
  if (pctAdvancing >= 50)   return '#84cc16'
  if (pctAdvancing >= 40)   return '#eab308'
  return '#dc2626'
}

function fmtCooldown(secs) {
  if (secs <= 0) return ''
  const m = Math.floor(secs / 60)
  const s = secs % 60
  return m > 0 ? `${m}m ${s}s` : `${s}s`
}

function secondaryHistoryRows(history = []) {
  return [...history].sort((a, b) => b.date.localeCompare(a.date))
}

function fmtHistoryDate(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', {
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

// ── Shared card shell ────────────────────────────────────────────────────────

function MetricCard({ title, subtitle, children, className = '', onClick }) {
  return (
    <div
      onClick={onClick}
      onKeyDown={onClick ? e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick(e)
        }
      } : undefined}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      className={`bg-gray-800 rounded-xl border border-gray-700 p-5 ${onClick ? 'cursor-pointer hover:border-gray-500 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-600/60' : ''} ${className}`}
    >
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-gray-300 uppercase tracking-wide leading-tight">
          {title}
        </h3>
        {subtitle && <p className="text-xs text-gray-600 mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </div>
  )
}

// ── 1. Fear & Greed — horizontal gradient bar ────────────────────────────────

function FearGreedBar({ fg }) {
  const value = fg?.value
  const color = fgColor(value)
  const label = fgLabel(value)
  const pct   = value != null ? Math.min(100, Math.max(0, value)) : null

  return (
    <div>
      {/* Value + comparison stats */}
      <div className="flex items-start justify-between mb-4">
        <div>
          <span className="text-5xl font-bold tabular-nums leading-none" style={{ color }}>
            {value != null ? Math.round(value) : '—'}
          </span>
          <div className="text-sm font-semibold mt-1.5" style={{ color }}>{label}</div>
        </div>
        <div className="text-right space-y-1.5 mt-1">
          {[
            { l: 'Prev Close', v: fg?.prevClose   },
            { l: '1W Ago',     v: fg?.oneWeekAgo  },
            { l: '1M Ago',     v: fg?.oneMonthAgo },
          ].map(({ l, v }) => (
            <div key={l} className="flex items-center justify-end gap-2">
              <span className="text-[10px] text-gray-700">{l}</span>
              <span className="text-sm font-semibold tabular-nums w-7 text-right"
                    style={{ color: fgColor(v) }}>
                {v != null ? Math.round(v) : '—'}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Gradient bar + white cursor */}
      <div className="relative h-3 rounded-full"
           style={{ background: 'linear-gradient(to right, #dc2626 0%, #f97316 25%, #eab308 50%, #84cc16 75%, #22c55e 100%)' }}>
        {pct != null && (
          <div
            className="absolute top-1/2 -translate-y-1/2 w-1.5 h-5 rounded-full bg-white shadow ring-2 ring-white/20 transition-all duration-700"
            style={{ left: `clamp(3px, calc(${pct}% - 3px), calc(100% - 6px))` }}
          />
        )}
      </div>
      <div className="flex justify-between text-[9px] text-gray-700 mt-1.5">
        <span>Extreme Fear</span>
        <span>Fear</span>
        <span>Neutral</span>
        <span>Greed</span>
        <span>Extreme Greed</span>
      </div>

      {fg?.error && (
        <p className="text-[10px] text-red-500 mt-3">CNN API error: {fg.error}</p>
      )}
    </div>
  )
}

// ── 2. NAAIM Exposure — manual input ────────────────────────────────────────

const NAAIM_GRADIENT =
  'linear-gradient(to right,' +
  ' #dc2626 0%, #dc2626 20%,' +
  ' #f97316 20%, #f97316 30%,' +
  ' #eab308 30%, #eab308 40%,' +
  ' #22c55e 40%, #22c55e 50%,' +
  ' #f97316 50%, #f97316 75%,' +
  ' #dc2626 75%)'

function naaimLabel(v) {
  if (v == null) return 'No data'
  if (v < 40)    return 'Extreme Bear'
  if (v < 60)    return 'Bearish'
  if (v < 80)    return 'Neutral'
  if (v < 100)   return 'Bullish'
  if (v < 150)   return 'Overexposed'
  return 'Danger: Leveraged'
}

function NaaimMeter({ value, date }) {
  const color      = naaimColor(value)
  const cursorPct  = value != null ? (Math.min(200, Math.max(0, value)) / 200) * 100 : null

  return (
    <div>
      <div className="flex items-end justify-between mb-4">
        <div>
          <span className="text-5xl font-bold tabular-nums leading-none" style={{ color }}>
            {value != null ? value.toFixed(1) : '—'}
          </span>
          <div className="text-sm font-semibold mt-1.5" style={{ color }}>
            {naaimLabel(value)}
          </div>
        </div>
        {date && <span className="text-xs text-gray-600 mb-1">as of {date}</span>}
      </div>

      <div className="relative h-3 rounded-full" style={{ background: NAAIM_GRADIENT }}>
        {cursorPct != null && (
          <div
            className="absolute top-1/2 -translate-y-1/2 w-1.5 h-5 rounded-full bg-white shadow ring-2 ring-white/20 transition-all duration-700"
            style={{ left: `clamp(3px, calc(${cursorPct}% - 3px), calc(100% - 6px))` }}
          />
        )}
      </div>

      <div className="relative mt-1.5 h-4 text-[9px] text-gray-700">
        <span className="absolute left-0">0</span>
        <span className="absolute -translate-x-1/2" style={{ left: '20%' }}>40</span>
        <span className="absolute -translate-x-1/2" style={{ left: '40%' }}>80</span>
        <span className="absolute -translate-x-1/2" style={{ left: '50%' }}>100</span>
        <span className="absolute -translate-x-1/2" style={{ left: '75%' }}>150</span>
        <span className="absolute right-0">200</span>
      </div>
    </div>
  )
}

function NaaimCard() {
  const [stored,     setStored]     = useState(null)
  const [ncLoading,  setNcLoading]  = useState(true)
  const [valueInput, setValueInput] = useState('')
  const [dateInput,  setDateInput]  = useState('')
  const [editing,    setEditing]    = useState(false)
  const [submitErr,  setSubmitErr]  = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [clearing,   setClearing]   = useState(false)

  useEffect(() => {
    fetch(`${API_BASE}/api/naaim`)
      .then(r => r.json())
      .then(data => { setStored(data); setNcLoading(false) })
      .catch(() => setNcLoading(false))
  }, [])

  function resetInputs() {
    setValueInput('')
    setDateInput('')
    setSubmitErr(null)
  }

  async function handleSubmit() {
    const n = parseFloat(valueInput)
    if (isNaN(n) || n < 0 || n > 200) {
      setSubmitErr('Value must be a number between 0 and 200')
      return
    }
    setSubmitting(true)
    setSubmitErr(null)
    try {
      const res = await fetch(`${API_BASE}/api/naaim`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ value: n, date: dateInput.trim() || null }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Server error')
      setStored(await res.json())
      resetInputs()
      setEditing(false)
    } catch (err) {
      setSubmitErr(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleClear() {
    setClearing(true)
    setSubmitErr(null)
    try {
      const res = await fetch(`${API_BASE}/api/naaim/clear`, { method: 'POST' })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Server error')
      setStored(await res.json())
      resetInputs()
      setEditing(false)
    } catch (err) {
      setSubmitErr(err.message)
    } finally {
      setClearing(false)
    }
  }

  const showInput = ncLoading || !stored?.updatedAt || editing

  if (ncLoading) {
    return (
      <MetricCard title="NAAIM Exposure Index">
        <div className="h-32 bg-gray-700 rounded animate-pulse" />
      </MetricCard>
    )
  }

  if (showInput) {
    return (
      <MetricCard
        title="NAAIM Exposure Index — Manual Entry"
        subtitle="Weekly survey of active manager equity exposure · 0–200 scale"
      >
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-gray-300 w-16 shrink-0">Value</span>
            <input
              type="number" min="0" max="200" step="0.1" required
              value={valueInput}
              onChange={e => { setValueInput(e.target.value); setSubmitErr(null) }}
              onKeyDown={e => e.key === 'Enter' && handleSubmit()}
              placeholder="0–200"
              autoFocus
              className="w-28 bg-gray-900 border border-gray-600 rounded px-2 py-1.5 text-sm text-gray-200 placeholder-gray-600 focus:outline-none focus:border-gray-400 font-mono text-right"
            />
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-gray-300 w-16 shrink-0">As of</span>
            <input
              type="text"
              value={dateInput}
              onChange={e => setDateInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSubmit()}
              placeholder="e.g. May 14, 2025"
              className="w-40 bg-gray-900 border border-gray-600 rounded px-2 py-1.5 text-sm text-gray-200 placeholder-gray-600 focus:outline-none focus:border-gray-400"
            />
          </div>
        </div>
        {submitErr && <p className="text-xs text-red-400 mt-2">{submitErr}</p>}
        <div className="flex gap-2 mt-4">
          <button
            onClick={handleSubmit} disabled={submitting || valueInput.trim() === ''}
            className="px-4 py-1.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-40 rounded text-xs text-white transition-colors"
          >
            {submitting ? 'Saving…' : 'Save'}
          </button>
          {stored?.updatedAt && (
            <button
              onClick={() => { setEditing(false); resetInputs() }}
              className="px-4 py-1.5 bg-gray-700 hover:bg-gray-600 rounded text-xs text-gray-300 transition-colors"
            >
              Cancel
            </button>
          )}
          {stored?.updatedAt && (
            <button
              onClick={handleClear} disabled={clearing}
              className="px-4 py-1.5 bg-red-950 hover:bg-red-900 disabled:opacity-40 rounded text-xs text-red-300 border border-red-900 transition-colors"
            >
              {clearing ? 'Clearing…' : 'Clear'}
            </button>
          )}
        </div>
      </MetricCard>
    )
  }

  return (
    <MetricCard title="NAAIM Exposure Index" subtitle="Weekly survey · manually entered">
      <NaaimMeter value={stored.value} date={stored.date} />
      <div className="flex items-center justify-end gap-3 text-[10px] mt-3 pt-2 border-t border-gray-700">
        <span className="text-gray-700">
          {new Date(stored.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
        <button
          onClick={handleClear} disabled={clearing}
          className="text-red-700 hover:text-red-400 disabled:opacity-40 transition-colors"
        >
          Clear
        </button>
      </div>
    </MetricCard>
  )
}

// ── 3. Stockbee Market Monitor — breadth data ────────────────────────────────

// tiers: [t1,t2,t3,t4] — calibrated from observed sheet ranges
const PRIMARY_BADGES = [
  { label: 'Up 4%+ Day',     key: 'up4Today',      dir: 'up',   tiers: [120, 220, 380, 520], fmt: 'int' },
  { label: 'Down 4%+ Day',   key: 'down4Today',     dir: 'down', tiers: [80,  170, 300, 440], fmt: 'int' },
  { label: '5D Ratio',       key: 'ratio5Day',      dir: 'ratio',                              fmt: 'ratio' },
  { label: '10D Ratio',      key: 'ratio10Day',     dir: 'ratio',                              fmt: 'ratio' },
  { label: 'Up 25%+ Qtr',   key: 'up25Quarter',    dir: 'up',   tiers: [900, 1200, 1500, 1800], fmt: 'int' },
  { label: 'Down 25%+ Qtr', key: 'down25Quarter',  dir: 'down', tiers: [700,  950, 1200, 1500], fmt: 'int' },
]

const SECONDARY_BADGES = [
  { label: 'Up 25%+ Mo',    key: 'up25Month',      dir: 'up',   tiers: [100, 180, 290, 420], fmt: 'int' },
  { label: 'Down 25%+ Mo',  key: 'down25Month',    dir: 'down', tiers: [50,  120, 200, 310], fmt: 'int' },
  { label: 'Up 50%+ Mo',    key: 'up50Month',      dir: 'up',   tiers: [25,  55,  90,  130], fmt: 'int' },
  { label: 'Down 50%+ Mo',  key: 'down50Month',    dir: 'down', tiers: [10,  25,  45,  75],  fmt: 'int' },
  { label: 'Up 13%+ 34D',   key: 'up13In34Days',   dir: 'up',   tiers: [1000, 1400, 1900, 2400], fmt: 'int' },
  { label: 'Down 13%+ 34D', key: 'down13In34Days', dir: 'down', tiers: [700, 1100, 1600, 2100], fmt: 'int' },
]

const INFO_BADGES = [
  { label: 'T2108',    key: 't2108',          dir: 't2108',   fmt: 'pct' },
  { label: 'Worden',   key: 'wordenUniverse', dir: 'neutral', fmt: 'int' },
  { label: 'S&P 500',  key: 'spValue',        dir: 'neutral', fmt: 'price' },
]

const ALL_HISTORY_BADGES = [...PRIMARY_BADGES, ...SECONDARY_BADGES, ...INFO_BADGES]

function ratioColor(v) {
  if (v == null) return '#6b7280'
  if (v < 0.5)   return '#dc2626'
  if (v < 0.8)   return '#f97316'
  if (v < 1.0)   return '#eab308'
  if (v < 1.5)   return '#84cc16'
  return '#22c55e'
}

function t2108Color(v) {
  if (v == null) return '#6b7280'
  if (v < 20)    return '#dc2626'
  if (v < 40)    return '#f97316'
  if (v < 60)    return '#eab308'
  if (v < 75)    return '#84cc16'
  return '#22c55e'
}

function stockbeeBadgeColor(v, dir, tiers) {
  if (dir === 'ratio')   return ratioColor(v)
  if (dir === 't2108')   return t2108Color(v)
  if (dir === 'neutral') return '#9ca3af'
  if (!tiers || v == null) return dir === 'up' ? '#22c55e' : '#dc2626'
  return breadthColor(
    dir === 'up'
      ? (tiers[3] > 0 ? Math.min(100, (v / tiers[3]) * 100) : 0)
      : (100 - Math.min(100, (v / tiers[3]) * 100))
  )
}

function fmtBadgeValue(v, fmt) {
  if (v == null) return '—'
  if (fmt === 'ratio') return v.toFixed(2)
  if (fmt === 'pct')   return v.toFixed(1) + '%'
  if (fmt === 'price') return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return v.toLocaleString()
}

function historyColorStockbee(v, dir, tiers) {
  if (v == null) return 'text-gray-700'
  if (dir === 'ratio') {
    const c = ratioColor(v)
    const map = { '#dc2626': 'bg-red-900 text-white', '#f97316': 'bg-orange-900 text-white', '#eab308': 'bg-yellow-900 text-white', '#84cc16': 'bg-lime-900 text-white', '#22c55e': 'bg-emerald-900 text-white' }
    return map[c] ?? 'text-gray-300'
  }
  if (dir === 't2108') {
    const c = t2108Color(v)
    const map = { '#dc2626': 'bg-red-900 text-white', '#f97316': 'bg-orange-900 text-white', '#eab308': 'bg-yellow-900 text-white', '#84cc16': 'bg-lime-900 text-white', '#22c55e': 'bg-emerald-900 text-white' }
    return map[c] ?? 'text-gray-300'
  }
  if (dir === 'neutral') return 'text-gray-400'
  return historyColor(v, dir, tiers ?? [0, 0, 0, 0])
}

function BadgeGroup({ title, badges, perf }) {
  return (
    <div>
      <div className="text-[9px] font-bold uppercase tracking-widest text-gray-600 mb-2">{title}</div>
      <div className="flex flex-wrap gap-x-4 gap-y-3">
        {badges.map(({ label, key, dir, fmt, tiers }) => {
          const v     = perf[key]
          const color = stockbeeBadgeColor(v, dir, tiers)
          const isUp  = dir === 'up'
          const isDn  = dir === 'down'
          return (
            <div key={key} className="flex flex-col items-center gap-1 min-w-[60px]">
              <span className="text-[11px] text-gray-500 text-center leading-tight whitespace-nowrap">{label}</span>
              <span
                className={`px-2.5 py-0.5 rounded text-sm font-bold tabular-nums border text-white ${
                  isUp ? 'bg-emerald-950 border-emerald-800/60' :
                  isDn ? 'bg-red-950 border-red-900/60' :
                  'bg-gray-900 border-gray-700'
                }`}
                style={{ borderColor: color }}
              >
                {isUp ? '▲ ' : isDn ? '▼ ' : ''}{fmtBadgeValue(v, fmt)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function SecondaryBreadthRow({ data, loading, error, onRefresh, onOpenHistory, refreshing, refreshMsg, cooldownLeft }) {
  const btnDisabled = refreshing || cooldownLeft > 0
  const hasData = data?.perf != null

  if (loading) {
    return (
      <MetricCard title="Stockbee Market Monitor" onClick={onOpenHistory} subtitle="stockbee.blogspot.com · click to see history">
        <div className="h-24 bg-gray-700 rounded animate-pulse" />
      </MetricCard>
    )
  }

  if (error) {
    return (
      <MetricCard title="Stockbee Market Monitor" onClick={onOpenHistory} subtitle="stockbee.blogspot.com · click to see history">
        <p className="text-xs text-red-400">{error}</p>
      </MetricCard>
    )
  }

  const perf    = data?.perf ?? {}
  const asOfDate = data?.date
    ? new Date(data.date + 'T00:00:00Z').toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
      })
    : null

  return (
    <MetricCard
      title="Stockbee Market Monitor"
      onClick={onOpenHistory}
      subtitle={asOfDate ? `as of ${asOfDate} · stockbee.blogspot.com · click to see history` : 'stockbee.blogspot.com · click to see history'}
    >
      {!hasData ? (
        <p className="text-xs text-gray-600">No data — click Refresh to load</p>
      ) : (
        <div className="space-y-4">
          <BadgeGroup title="Primary Breadth" badges={PRIMARY_BADGES} perf={perf} />
          <BadgeGroup title="Secondary Breadth" badges={SECONDARY_BADGES} perf={perf} />
          <BadgeGroup title="Market Info" badges={INFO_BADGES} perf={perf} />
        </div>
      )}
      <div className="flex items-center justify-end mt-4 gap-2 shrink-0">
        {refreshMsg && (
          <span className={`text-[10px] ${
            refreshMsg.type === 'ok'       ? 'text-emerald-400' :
            refreshMsg.type === 'cooldown' ? 'text-amber-400'   :
            'text-red-400'
          }`}>
            {refreshMsg.type === 'ok'       ? `✓ ${refreshMsg.text}` :
             refreshMsg.type === 'cooldown' ? '⚠ Rate limited'       :
             `⚠ ${refreshMsg.text}`}
          </span>
        )}
        {cooldownLeft > 0 && (
          <span className="text-[10px] text-gray-600">{fmtCooldown(cooldownLeft)}</span>
        )}
        <button
          onClick={e => { e.stopPropagation(); onRefresh() }}
          disabled={btnDisabled}
          className="flex items-center gap-1 text-[10px] px-2.5 py-1 bg-gray-700 hover:bg-gray-600 disabled:opacity-40 rounded text-gray-400 border border-gray-600 transition-colors"
        >
          <svg className={`w-2.5 h-2.5 ${refreshing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          Refresh
        </button>
      </div>
    </MetricCard>
  )
}

// ── 4. MA Breadth — auto from Universe Data (S5FD / S5TW / S5FI / S5TH) ────

function SecondaryBreadthHistoryModal({ history, onClose }) {
  const rows = secondaryHistoryRows(history)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-gray-950/75 px-4 py-6">
      <div className="w-full max-w-[95vw] max-h-[90vh] overflow-hidden bg-gray-800 border border-gray-700 rounded-xl shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between bg-gray-800 border-b border-gray-700 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Stockbee Market Monitor — History</h2>
            <p className="text-xs text-gray-600 mt-0.5">{rows.length} trading days · source: stockbee.blogspot.com/p/mm.html</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-gray-500 hover:text-gray-200 hover:bg-gray-700 transition-colors" aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <div className="max-h-[calc(90vh-76px)] overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="bg-gray-950 text-gray-300">
                <th className="px-3 py-2 text-left font-semibold border border-gray-700 whitespace-nowrap">Date</th>
                {PRIMARY_BADGES.map(({ label, key, dir }) => (
                  <th key={key} className={`px-2 py-2 text-center font-semibold border border-gray-700 whitespace-nowrap ${dir === 'up' ? 'bg-emerald-950 text-emerald-300' : dir === 'down' ? 'bg-red-950 text-red-300' : 'bg-blue-950 text-blue-300'}`}>
                    {label}
                  </th>
                ))}
                {SECONDARY_BADGES.map(({ label, key, dir }) => (
                  <th key={key} className={`px-2 py-2 text-center font-semibold border border-gray-700 whitespace-nowrap ${dir === 'up' ? 'bg-emerald-950/70 text-emerald-400' : 'bg-red-950/70 text-red-400'}`}>
                    {label}
                  </th>
                ))}
                {INFO_BADGES.map(({ label, key }) => (
                  <th key={key} className="px-2 py-2 text-center font-semibold border border-gray-700 whitespace-nowrap bg-gray-900 text-gray-400">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ date, perf }) => (
                <tr key={date} className="odd:bg-gray-900/80 even:bg-gray-900/45">
                  <td className="px-3 py-1.5 font-semibold text-gray-200 border border-gray-800 whitespace-nowrap">
                    {fmtHistoryDate(date)}
                  </td>
                  {ALL_HISTORY_BADGES.map(({ key, dir, tiers, fmt }) => {
                    const v          = perf?.[key]
                    const colorClass = historyColorStockbee(v, dir, tiers)
                    return (
                      <td key={key} className={`px-2 py-1.5 text-center font-mono tabular-nums border border-gray-800 ${colorClass}`}>
                        {v != null ? fmtBadgeValue(v, fmt) : ''}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

const MA_METRICS = [
  { key: 's5fd', label: 'S5FD', desc: '% of S&P 500 above 5-day SMA'   },
  { key: 's5tw', label: 'S5TW', desc: '% of S&P 500 above 20-day SMA'  },
  { key: 's5fi', label: 'S5FI', desc: '% of S&P 500 above 50-day SMA'  },
  { key: 's5th', label: 'S5TH', desc: '% of S&P 500 above 200-day SMA' },
]

function MaBreathCard() {
  const [stored,    setStored]    = useState(null)
  const [mbLoading, setMbLoading] = useState(true)
  const [mbError,   setMbError]   = useState(null)

  const load = useCallback(() => {
    fetch(`${API_BASE}/api/ma-breadth`)
      .then(r => r.json())
      .then(data => { setStored(data); setMbLoading(false) })
      .catch(err => { setMbError(err.message); setMbLoading(false) })
  }, [])

  useEffect(() => { load() }, [load])
  useOnActivate(load)   // derived from the Universe store: re-read when the tab is switched back to

  if (mbLoading) {
    return (
      <MetricCard title="MA Breadth" subtitle="S5FD · S5TW · S5FI · S5TH · from Universe Data">
        <div className="h-32 bg-gray-700 rounded animate-pulse" />
      </MetricCard>
    )
  }

  if (mbError || !stored?.updatedAt) {
    return (
      <MetricCard title="MA Breadth" subtitle="S5FD · S5TW · S5FI · S5TH · from Universe Data">
        <p className="text-xs text-gray-600">
          {mbError ?? 'No data yet — run a Universe Data refresh on the Universe tab to populate.'}
        </p>
      </MetricCard>
    )
  }

  return (
    <MetricCard
      title="MA Breadth"
      subtitle="S5FD · S5TW · S5FI · S5TH — auto from Universe Data"
    >
      <div className="space-y-4">
        {MA_METRICS.map(({ key, label, desc }) => {
          const pct   = stored?.[key]
          const color = breadthColor(pct)
          return (
            <div key={key}>
              <div className="flex items-center justify-between mb-1.5">
                <div className="min-w-0">
                  <span className="text-sm font-semibold font-mono text-gray-200">{label}</span>
                  <span className="text-xs text-gray-600 ml-2">{desc}</span>
                </div>
                <span className="text-lg font-bold tabular-nums ml-4 shrink-0" style={{ color }}>
                  {pct != null ? `${pct.toFixed(1)}%` : '—'}
                </span>
              </div>
              <div className="h-2 bg-gray-900 rounded-full overflow-hidden">
                <div className="h-full rounded-full transition-all duration-700"
                     style={{ width: `${pct ?? 0}%`, backgroundColor: color }} />
              </div>
            </div>
          )
        })}

        <div className="flex items-center justify-between pt-2 border-t border-gray-700">
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {[
              ['#a855f7','< 20%','Extreme Oversold'],
              ['#ef4444','20–30%','Oversold'],
              ['#eab308','30–40%','Weak'],
              ['#22c55e','40–60%','Healthy'],
              ['#eab308','60–70%','Extended'],
              ['#ef4444','70–80%','Overbought'],
              ['#a855f7','> 80%','Extreme Overbought'],
            ].map(([c, range, lbl]) => (
              <div key={range} className="flex items-center gap-1">
                <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: c }} />
                <span className="text-[10px] text-gray-600">{range} {lbl}</span>
              </div>
            ))}
          </div>
          <span className="text-[10px] text-gray-700 shrink-0 ml-4">
            {new Date(stored.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        </div>
      </div>
    </MetricCard>
  )
}

// ── 5. Advance / Decline — auto from Universe Data ──────────────────────────

function AdvDecCard() {
  const [advDec,    setAdvDec]    = useState(null)
  const [adLoading, setAdLoading] = useState(true)
  const [adError,   setAdError]   = useState(null)

  const load = useCallback(async () => {
    setAdError(null)
    try {
      const res = await fetch(`${API_BASE}/api/adv-dec`)
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Server error')
      setAdvDec(await res.json())
    } catch (err) {
      setAdError(err.message)
    } finally {
      setAdLoading(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load() }, [load])
  useOnActivate(load)   // derived from the Universe store: re-read when the tab is switched back to

  if (adLoading) {
    return (
      <MetricCard title="Advance / Decline" subtitle="S&P 500 · from Universe Data" className="h-full">
        <div className="h-20 bg-gray-700 rounded animate-pulse" />
      </MetricCard>
    )
  }

  if (adError || !advDec) {
    return (
      <MetricCard title="Advance / Decline" subtitle="S&P 500 · from Universe Data" className="h-full">
        <p className="text-xs text-gray-600">
          {adError ?? 'No data yet — run a Universe Data refresh on the Universe tab to populate.'}
        </p>
      </MetricCard>
    )
  }

  const { advancing, declining, unchanged = 0, total, universeCount, ratio, pctAdvancing, updatedAt } = advDec
  const advPct  = total > 0 ? (advancing / total) * 100 : 0
  const decPct  = total > 0 ? (declining / total) * 100 : 0
  const unchPct = total > 0 ? (unchanged  / total) * 100 : 0
  const mainColor = adColor(pctAdvancing)

  return (
    <MetricCard
      title="Advance / Decline"
      subtitle={`S&P 500 (${universeCount} stocks, ${total} with data) · from Universe Data`}
      className="h-full"
    >
      {/* Counts row */}
      <div className="flex items-center gap-5 mb-4">
        <div>
          <div className="text-4xl font-bold tabular-nums leading-none" style={{ color: mainColor }}>
            {advancing.toLocaleString()}
          </div>
          <div className="text-[10px] text-gray-600 mt-1">advancing</div>
        </div>
        <div className="text-gray-700 text-2xl font-extralight">vs</div>
        <div>
          <div className="text-4xl font-bold tabular-nums leading-none text-red-500">
            {declining.toLocaleString()}
          </div>
          <div className="text-[10px] text-gray-600 mt-1">declining</div>
        </div>
        <div className="ml-auto text-right">
          <div className="text-2xl font-bold tabular-nums" style={{ color: mainColor }}>
            {pctAdvancing?.toFixed(1)}%
          </div>
          <div className="text-[10px] text-gray-600">
            ratio&nbsp;{ratio != null ? `${ratio.toFixed(2)}:1` : '—'}
          </div>
        </div>
      </div>

      {/* Stacked bar: advancing | unchanged | declining */}
      <div className="h-2.5 bg-gray-900 rounded-full overflow-hidden flex">
        <div className="h-full bg-emerald-500 transition-all duration-700" style={{ width: `${advPct}%` }} />
        <div className="h-full bg-gray-600 transition-all duration-700"   style={{ width: `${unchPct}%` }} />
        <div className="h-full bg-red-500 transition-all duration-700"    style={{ width: `${decPct}%` }} />
      </div>

      <div className="flex items-center mt-2">
        <div className="flex gap-3 text-[10px]">
          <span className="text-emerald-700">▲ {advancing.toLocaleString()}</span>
          {unchanged > 0 && <span className="text-gray-600">— {unchanged.toLocaleString()} unch</span>}
          <span className="text-red-700">▼ {declining.toLocaleString()}</span>
        </div>
        {updatedAt && (
          <span className="ml-auto text-[10px] text-gray-700">
            as of {new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>
    </MetricCard>
  )
}

// ── 6. Extension from 50 SMA — live from Universe Data ──────────────────────

// green <50, yellow 50–80, red >80
function extColor(count) {
  if (count > 80) return '#ef4444'
  if (count > 50) return '#eab308'
  return '#22c55e'
}

function ExtensionPanel() {
  const { data, loading } = useUniverse()
  const [modal,      setModal]      = useState(null)        // null | '10x' | '7x'
  const [chartState, setChartState] = useState(null)

  const { above10, above7 } = useMemo(() => {
    if (!data?.stocks) return { above10: [], above7: [] }
    const all = Object.values(data.stocks)
    const above10 = all
      .filter(s => s.extension != null && s.extension > 10)
      .sort((a, b) => b.extension - a.extension)
    const above7 = all
      .filter(s => s.extension != null && s.extension > 7)
      .sort((a, b) => b.extension - a.extension)
    return { above10, above7 }
  }, [data])

  const tiers = [
    { key: '10x', label: '> 10× ATR from 50 SMA', stocks: above10 },
    { key: '7x',  label: '> 7× ATR from 50 SMA',  stocks: above7  },
  ]
  const modalStocks = tiers.find(t => t.key === modal)?.stocks ?? []
  const modalLabel  = tiers.find(t => t.key === modal)?.label ?? ''

  return (
    <div className="bg-gray-800 rounded-xl border border-gray-700 p-5 flex flex-col h-full">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-gray-300 uppercase tracking-wide leading-tight">
          Extension from 50 SMA
        </h3>
        <p className="text-xs text-gray-600 mt-0.5">Universe stocks · click to view tickers</p>
      </div>

      {loading && !data ? (
        <div className="space-y-3 flex-1">
          <div className="h-14 bg-gray-700 rounded animate-pulse" />
          <div className="h-14 bg-gray-700 rounded animate-pulse" />
        </div>
      ) : !data?.stocks ? (
        <p className="text-xs text-gray-600">No universe data — run a Universe Data refresh first.</p>
      ) : (
        <div className="space-y-3 flex-1">
          {tiers.map(({ key, label, stocks }) => (
            <button
              key={key}
              onClick={() => setModal(key)}
              className="w-full flex items-center justify-between bg-gray-900 hover:bg-gray-700 border border-gray-700 hover:border-gray-500 rounded-lg px-4 py-3 transition-colors text-left"
            >
              <span className="text-xs text-gray-400 leading-snug">{label}</span>
              <span className="text-3xl font-bold tabular-nums ml-3 shrink-0" style={{ color: extColor(stocks.length) }}>
                {stocks.length}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Ticker list modal */}
      {modal && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-gray-950/75 px-4 py-6"
          onMouseDown={() => setModal(null)}
        >
          <div
            className="w-full max-w-lg max-h-[80vh] overflow-hidden bg-gray-800 border border-gray-700 rounded-xl shadow-2xl"
            onMouseDown={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-700">
              <div>
                <h2 className="text-base font-semibold text-white">{modalLabel}</h2>
                <p className="text-xs text-gray-600 mt-0.5">{modalStocks.length} stocks · click to open chart</p>
              </div>
              <button
                onClick={() => setModal(null)}
                className="p-1.5 rounded-lg text-gray-500 hover:text-gray-200 hover:bg-gray-700 transition-colors"
              >
                <CloseIcon />
              </button>
            </div>
            <div className="overflow-y-auto max-h-[calc(80vh-76px)] p-4">
              <div className="flex flex-wrap gap-2">
                {modalStocks.map(s => (
                  <button
                    key={s.symbol}
                    onClick={() => {
                      setChartState({ symbol: s.symbol, quote: { name: s.name, price: s.price, changePercent: s.perf1d } })
                      setModal(null)
                    }}
                    title={`${s.name} · Ext: ${s.extension?.toFixed(1)}×`}
                    className="inline-flex items-baseline gap-1.5 bg-gray-900 hover:bg-gray-700 border border-gray-700 hover:border-gray-500 rounded-md px-2.5 py-1 text-sm transition-colors"
                  >
                    <span className="font-bold font-mono text-white">{s.symbol}</span>
                    <span className="text-xs text-gray-500 tabular-nums">{s.extension?.toFixed(1)}×</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {chartState && (
        <ChartModal
          symbol={chartState.symbol}
          quote={chartState.quote}
          onClose={() => setChartState(null)}
        />
      )}
    </div>
  )
}

// ── Universe-style formatters (shared by industry popup) ─────────────────────

function _fmtPct(v)    { return v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%` }
function _fmtPrice(v)  {
  if (v == null) return '—'
  if (v >= 1000) return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${v.toFixed(2)}`
}
function _fmtSigned(v, d = 1) { return v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}` }
function _fmtVol(v) {
  if (v == null) return '—'
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(v)
}
function _fmtDollar(v) {
  if (v == null) return '—'
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`
  return `$${v}`
}
function _fmtRsSts(v)    { return v == null ? '—' : `${Math.round(v * 100)}%` }
function _fmtRs1m(v)     { return v == null ? '—' : `${Math.round(v)}%` }
function _fmtRsThrust(v) { return v == null ? '—' : `${Math.round(v)}%` }

function _perfColor(v)      { return v == null ? 'text-gray-600' : v >= 0 ? 'text-emerald-400' : 'text-red-400' }
function _extColor(v) {
  if (v == null) return 'text-gray-300'
  if (v >= 7)  return 'text-purple-400'
  if (v >= 0)  return 'text-emerald-400'
  return 'text-red-400'
}
function _rsStsColor(v) {
  if (v == null) return 'text-gray-600'
  if (v >= 0.85) return 'text-emerald-400'
  if (v >= 0.70) return 'text-yellow-400'
  if (v >= 0.50) return 'text-orange-400'
  return 'text-red-400'
}
function _rs1mColor(v) {
  if (v == null) return 'text-gray-600'
  if (v >= 85) return 'text-emerald-400'
  if (v >= 70) return 'text-yellow-400'
  if (v >= 50) return 'text-orange-400'
  return 'text-red-400'
}
function _rsThrustColor(v) {
  if (v == null) return 'text-gray-600'
  if (v >= 102) return 'text-emerald-400'
  if (v >= 100) return 'text-yellow-400'
  if (v >= 98)  return 'text-orange-400'
  return 'text-red-400'
}

// ── 7. Industry Strength — top 5 industries by rs1m > 80 count ───────────────

const POPUP_COLS = [
  { key: 'symbol',    label: 'Ticker',    align: 'left'  },
  { key: 'name',      label: 'Name',      align: 'left'  },
  { key: 'price',     label: 'Price',     align: 'right' },
  { key: 'extension', label: 'Ext',       align: 'right' },
  { key: 'rsSts',     label: 'RS',        align: 'right' },
  { key: 'rs1m',      label: '1M-RS',     align: 'right' },
  { key: 'rsThrust',  label: 'Thrust',    align: 'right' },
  { key: 'perf1d',    label: '1D',        align: 'right' },
  { key: 'perf1w',    label: '1W',        align: 'right' },
  { key: 'perf1m',    label: '1M',        align: 'right' },
  { key: 'avgVol',    label: 'Avg Vol',   align: 'right' },
  { key: 'dollarVol', label: '$ Vol',     align: 'right' },
]
const POPUP_GRID = '70px minmax(140px,1fr) 76px 58px 58px 68px 68px 72px 72px 72px 84px 90px'
const POPUP_GRID_MIN = 860

// Expands out of the clicked industry card, then rows fill top → bottom (lib/expandFrom).
function IndustryPopup({ industry, stocks, label, origin, onClose, onOpenChart }) {
  const { panelRef, backdropRef, phase, close } = useExpandFrom(origin, onClose)
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6"
      onMouseDown={close}
    >
      <div ref={backdropRef} className="absolute inset-0 bg-gray-950/80" />
      <div
        ref={panelRef}
        className="relative w-full max-w-6xl max-h-[85vh] overflow-hidden bg-gray-800 border border-gray-700 rounded-xl shadow-2xl flex flex-col"
        onMouseDown={e => e.stopPropagation()}
      >
        <div className={`flex items-center justify-between px-5 py-4 border-b border-gray-700 shrink-0 ${fillReveal(phase)}`}>
          <div>
            <h2 className="text-base font-semibold text-white">{industry}</h2>
            <p className="text-xs text-gray-600 mt-0.5">
              {stocks.length} stocks · {label} · click ticker to open chart
            </p>
          </div>
          <button
            onClick={close}
            className="p-1.5 rounded-lg text-gray-500 hover:text-gray-200 hover:bg-gray-700 transition-colors"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="flex-1 overflow-auto">
          <div style={{ minWidth: POPUP_GRID_MIN }}>
            <div
              className={`sticky top-0 z-10 bg-gray-800 border-b border-gray-700 ${fillReveal(phase)}`}
              style={{ display: 'grid', gridTemplateColumns: POPUP_GRID }}
            >
              {POPUP_COLS.map(col => (
                <div
                  key={col.key}
                  className={`px-3 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                >
                  {col.label}
                </div>
              ))}
            </div>
            {stocks.map((row, i) => {
              const reveal = rowReveal(phase, i)
              return (
              <div
                key={row.symbol}
                onClick={() => onOpenChart(row)}
                className={`cursor-pointer hover:bg-gray-700/40 border-b border-gray-800/60 ${i % 2 ? 'bg-gray-800/30' : ''} ${reveal.className}`}
                style={{ display: 'grid', gridTemplateColumns: POPUP_GRID, height: 40, ...reveal.style }}
              >
                <div className="flex items-center px-3">
                  <span className="font-mono text-xs text-blue-400">{row.symbol}</span>
                </div>
                <div className="flex items-center px-3 text-gray-300 text-sm truncate" title={row.name}>
                  <span className="truncate">{row.name}</span>
                </div>
                <div className="flex items-center justify-end px-3 tabular-nums text-gray-300 text-sm">{_fmtPrice(row.price)}</div>
                <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${_extColor(row.extension)}`}>{_fmtSigned(row.extension, 1)}</div>
                <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${_rsStsColor(row.rsSts)}`}>{_fmtRsSts(row.rsSts)}</div>
                <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${_rs1mColor(row.rs1m)}`}>{_fmtRs1m(row.rs1m)}</div>
                <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${_rsThrustColor(row.rsThrust)}`}>{_fmtRsThrust(row.rsThrust)}</div>
                <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${_perfColor(row.perf1d)}`}>{_fmtPct(row.perf1d)}</div>
                <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${_perfColor(row.perf1w)}`}>{_fmtPct(row.perf1w)}</div>
                <div className={`flex items-center justify-end px-3 tabular-nums text-sm ${_perfColor(row.perf1m)}`}>{_fmtPct(row.perf1m)}</div>
                <div className="flex items-center justify-end px-3 tabular-nums text-gray-400 text-sm">{_fmtVol(row.avgVol)}</div>
                <div className="flex items-center justify-end px-3 tabular-nums text-gray-400 text-sm">{_fmtDollar(row.dollarVol)}</div>
              </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

function IndustryStrengthRow() {
  const { data, loading } = useUniverse()
  const [selected,   setSelected]   = useState(null)
  const [chartState, setChartState] = useState(null)

  const { top10, weak10 } = useMemo(() => {
    if (!data?.stocks) return { top10: [], weak10: [] }
    const map = new Map()
    for (const s of Object.values(data.stocks)) {
      if (!s.industry) continue
      if (!map.has(s.industry)) map.set(s.industry, [])
      map.get(s.industry).push(s)
    }
    const groups = [...map.entries()].map(([industry, stocks]) => {
      const strong = stocks
        .filter(s => s.rs1m != null && s.rs1m > 80)
        .sort((a, b) => (b.rs1m ?? 0) - (a.rs1m ?? 0))
      const weak = stocks
        .filter(s => s.extension != null && s.extension < 0)
        .sort((a, b) => (a.extension ?? 0) - (b.extension ?? 0))
      return { industry, strong, weak }
    })
    const top10 = groups
      .filter(g => g.strong.length > 0)
      .sort((a, b) => b.strong.length - a.strong.length)
      .slice(0, 10)
    const weak10 = groups
      .filter(g => g.weak.length > 0)
      .sort((a, b) => b.weak.length - a.weak.length)
      .slice(0, 10)
    return { top10, weak10 }
  }, [data])

  if ((loading && !data) || (top10.length === 0 && weak10.length === 0)) return null

  return (
    <div className="space-y-4">
      {top10.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-emerald-500 uppercase tracking-wide">Strongest</span>
            <span className="text-xs text-gray-600">by # of stocks with 1M-RS &gt; 80</span>
          </div>
          <div className="grid grid-cols-5 gap-3">
            {top10.map((g, i) => (
              <button
                key={g.industry}
                onClick={(e) => setSelected({ industry: g.industry, stocks: g.strong, label: '1M-RS > 80', origin: originOf(e) })}
                className="bg-gray-800 border border-gray-700 hover:border-emerald-700/60 rounded-xl p-4 text-left transition-colors group"
              >
                <div className="flex items-start justify-between gap-1 mb-2">
                  <span className="text-[10px] font-bold text-gray-600">#{i + 1}</span>
                  <span className="text-2xl font-bold tabular-nums text-emerald-400">{g.strong.length}</span>
                </div>
                <div className="text-xs text-gray-400 leading-snug line-clamp-2 group-hover:text-gray-200 transition-colors">
                  {g.industry}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {weak10.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-red-500 uppercase tracking-wide">Weakness</span>
            <span className="text-xs text-gray-600">by # of stocks below 50 SMA (Ext &lt; 0)</span>
          </div>
          <div className="grid grid-cols-5 gap-3">
            {weak10.map((g, i) => (
              <button
                key={g.industry}
                onClick={(e) => setSelected({ industry: g.industry, stocks: g.weak, label: 'Extension < 0', origin: originOf(e) })}
                className="bg-gray-800 border border-gray-700 hover:border-red-700/60 rounded-xl p-4 text-left transition-colors group"
              >
                <div className="flex items-start justify-between gap-1 mb-2">
                  <span className="text-[10px] font-bold text-gray-600">#{i + 1}</span>
                  <span className="text-2xl font-bold tabular-nums text-red-400">{g.weak.length}</span>
                </div>
                <div className="text-xs text-gray-400 leading-snug line-clamp-2 group-hover:text-gray-200 transition-colors">
                  {g.industry}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {selected && (
        <IndustryPopup
          industry={selected.industry}
          stocks={selected.stocks}
          label={selected.label}
          origin={selected.origin}
          onClose={() => setSelected(null)}
          onOpenChart={(row) => {
            setChartState({ symbol: row.symbol, quote: { name: row.name, price: row.price, changePercent: row.perf1d } })
            setSelected(null)
          }}
        />
      )}
      {chartState && (
        <ChartModal
          symbol={chartState.symbol}
          quote={chartState.quote}
          onClose={() => setChartState(null)}
        />
      )}
    </div>
  )
}

// ── Skeleton ─────────────────────────────────────────────────────────────────

function SkeletonBlock({ className = '' }) {
  return <div className={`bg-gray-800 rounded-xl border border-gray-700 animate-pulse ${className}`} />
}

// ── Main export ──────────────────────────────────────────────────────────────

export function BreadthIndicators() {
  const { data, loading, error, refresh } = useBreadthData()

  const [secData,        setSecData]        = useState(null)
  const [secLoading,     setSecLoading]     = useState(true)
  const [secError,       setSecError]       = useState(null)
  const [secPartialFail, setSecPartialFail] = useState(false)
  const [secHistory,     setSecHistory]     = useState([])
  const [showSecHistory, setShowSecHistory] = useState(false)

  // Secondary breadth manual refresh state
  const [secRefreshing,   setSecRefreshing]   = useState(false)
  const [secRefreshMsg,   setSecRefreshMsg]   = useState(null)
  const [secCooldownEnd,  setSecCooldownEnd]  = useState(0)
  const [secCooldownLeft, setSecCooldownLeft] = useState(0)

  useEffect(() => {
    fetch(`${API_BASE}/api/secondary-breadth`)
      .then(r => { if (!r.ok) throw new Error(r.statusText); return r.json() })
      .then(json => {
        setSecData(json.data)
        setSecPartialFail(json.hasPartialFailure ?? false)
        setSecHistory(json.history ?? [])
        setSecLoading(false)
      })
      .catch(err => { setSecError(err.message); setSecLoading(false) })
  }, [])

  // Countdown timer for secondary breadth cooldown
  useEffect(() => {
    if (secCooldownEnd <= 0) return
    const tick = () => {
      const left = Math.max(0, Math.ceil((secCooldownEnd - Date.now()) / 1000))
      setSecCooldownLeft(left)
      if (left <= 0) setSecCooldownEnd(0)
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [secCooldownEnd])

  const handleSecRefresh = useCallback(async () => {
    if (secRefreshing || secCooldownLeft > 0) return
    setSecRefreshing(true)
    setSecRefreshMsg(null)
    try {
      const res  = await fetch(`${API_BASE}/api/secondary-breadth/refresh`, { method: 'POST' })
      const body = await res.json().catch(() => ({}))

      if (res.status === 429 && body.retryAfterSecs) {
        if (body.history) {
          setSecHistory(body.history)
        }
        setSecCooldownEnd(Date.now() + body.retryAfterSecs * 1000)
        setSecRefreshMsg({ type: 'cooldown' })
        return
      }

      if (body.data) {
        setSecData(body.data)
        setSecPartialFail(body.hasPartialFailure ?? false)
      }
      if (body.history) {
        setSecHistory(body.history)
      }

      if (body.error) {
        setSecRefreshMsg({ type: 'error', text: body.error })
      } else {
        const time = new Date(body.fetchedAt ?? Date.now()).toLocaleTimeString('en-US', {
          timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
        })
        setSecRefreshMsg({ type: 'ok', text: `Updated ${time}` })
        setSecCooldownEnd(Date.now() + 60 * 1000)
      }
    } catch (err) {
      setSecRefreshMsg({ type: 'error', text: err.message })
    } finally {
      setSecRefreshing(false)
    }
  }, [secRefreshing, secCooldownLeft])

  return (
    <div className="space-y-4">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold text-white">Breadth Indicators</h1>
        <p className="text-xs text-gray-600 mt-0.5">
          CNN Fear &amp; Greed · NAAIM · Secondary Breadth · MA Breadth · Advance/Decline
        </p>
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex items-center justify-between bg-red-950/50 border border-red-900 rounded-lg px-4 py-3">
          <span className="text-red-400 text-sm font-mono">{error}</span>
          <button onClick={refresh}
                  className="shrink-0 ml-4 text-xs px-3 py-1 bg-red-900 hover:bg-red-800 rounded text-red-200 transition-colors">
            Retry
          </button>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <>
          <div className="flex items-center gap-3 bg-gray-800/60 border border-gray-700 rounded-lg px-4 py-3">
            <div className="w-2 h-2 rounded-full bg-blue-400 animate-pulse shrink-0" />
            <span className="text-sm text-gray-400">
              Fetching CNN Fear &amp; Greed data…
            </span>
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <SkeletonBlock className="h-44" />
            <SkeletonBlock className="h-44" />
          </div>
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-56" />
          <SkeletonBlock className="h-32" />
        </>
      )}

      {/* Content */}
      {!loading && data && (
        <>
          {/* Row 1: F&G + NAAIM */}
          <div className="grid lg:grid-cols-2 gap-4">
            <MetricCard
              title="Fear & Greed Index"
              subtitle="CNN composite of 7 market indicators · 0 = Extreme Fear · 100 = Extreme Greed"
            >
              <FearGreedBar fg={data.fearGreed} />
            </MetricCard>

            <NaaimCard />
          </div>

          {/* Row 2: Secondary Breadth — Finviz screener */}
          <SecondaryBreadthRow
            data={secData}
            loading={secLoading}
            error={secError}
            partialFail={secPartialFail}
            onRefresh={handleSecRefresh}
            onOpenHistory={() => setShowSecHistory(true)}
            refreshing={secRefreshing}
            refreshMsg={secRefreshMsg}
            cooldownLeft={secCooldownLeft}
          />

          {showSecHistory && (
            <SecondaryBreadthHistoryModal
              history={secHistory}
              onClose={() => setShowSecHistory(false)}
            />
          )}

          {/* Row 3: MA Breadth — manual entry */}
          <MaBreathCard />

          {/* Row 4: Advance / Decline (60%) + Extension from 50 SMA (40%) */}
          <div className="grid grid-cols-5 gap-4 items-stretch">
            <div className="col-span-3 flex flex-col">
              <AdvDecCard />
            </div>
            <div className="col-span-2 flex flex-col">
              <ExtensionPanel />
            </div>
          </div>

          {/* Row 5: Industry Strength */}
          <IndustryStrengthRow />
        </>
      )}
    </div>
  )
}

function CloseIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}

