/**
 * BreadthIndicators.jsx  —  "Breadth Indicators" tab
 * ---------------------------------------------------
 * Layout (top → bottom):
 *   Row 1 (2-col lg): Fear & Greed bar  |  NAAIM Exposure bar
 *   Row 2 (full):     % Above Moving Averages (4 bars, 50-stock sample)
 *   Row 3 (full):     Advance / Decline (manual input — resets 4 PM ET)
 *
 * Data sources:
 *   /api/breadth       — CNN Fear & Greed + NAAIM + MA breadth  (Python, 15-min cache)
 *   GET /api/adv-dec   — manually entered A/D data (null until user posts)
 *   POST /api/adv-dec  — { advancing, declining, unchanged? }
 */
import { useState, useEffect, useCallback } from 'react'
import { useBreadthData } from '../../hooks/useBreadthData'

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
  if (pct < 30)    return '#dc2626'
  if (pct < 45)    return '#f97316'
  if (pct < 55)    return '#eab308'
  if (pct < 70)    return '#84cc16'
  return '#22c55e'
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

function nyDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = type => parts.find(part => part.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

function addDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function secondaryHistoryRows(history = []) {
  const byDate = new Map(history.map(row => [row.date, row]))
  const rows = []
  let dateKey = nyDateKey()

  for (let i = 0; i < 31; i += 1) {
    rows.push({ date: dateKey, record: byDate.get(dateKey) ?? null })
    dateKey = addDays(dateKey, -1)
  }

  return rows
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
          onClick={() => setEditing(true)}
          className="text-blue-700 hover:text-blue-400 transition-colors"
        >
          Edit
        </button>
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

// ── 3. Secondary Breadth — Finviz screener counts ────────────────────────────

// tiers: [t1,t2,t3,t4] — calibrated per column so each column's full range maps to all 5 shades
const SEC_BADGES = [
  { label: 'Up 20%+ Quarter',   key: 'quarterUp20',  dir: 'up',   tiers: [280, 340, 400, 460] },
  { label: 'Down 20%+ Quarter', key: 'quarterDown20', dir: 'down', tiers: [260, 320, 375, 430] },
  { label: 'Up 20%+ Month',     key: 'monthUp20',    dir: 'up',   tiers: [80,  130, 175, 220] },
  { label: 'Down 20%+ Month',   key: 'monthDown20',  dir: 'down', tiers: [70,  115, 160, 210] },
  { label: 'Up 50%+ Month',     key: 'monthUp50',    dir: 'up',   tiers: [10,  22,  38,  55]  },
  { label: 'Down 50%+ Month',   key: 'monthDown50',  dir: 'down', tiers: [2,   5,   10,  18]  },
  { label: 'Up 10%+ Month',     key: 'monthUp10',    dir: 'up',   tiers: [320, 420, 510, 590] },
  { label: 'Down 10%+ Month',   key: 'monthDown10',  dir: 'down', tiers: [350, 460, 570, 660] },
]

function SecondaryBreadthRow({ data, loading, error, partialFail, onRefresh, onOpenHistory, refreshing, refreshMsg, cooldownLeft }) {
  const btnDisabled = refreshing || cooldownLeft > 0

  if (loading) {
    return (
      <MetricCard
        title="Secondary Breadth"
        onClick={onOpenHistory}
        subtitle="Finviz NYSE screener · manual refresh"
      >
        <div className="h-16 bg-gray-700 rounded animate-pulse" />
      </MetricCard>
    )
  }

  if (error) {
    return (
      <MetricCard
        title="Secondary Breadth"
        onClick={onOpenHistory}
        subtitle="Finviz NYSE screener · manual refresh"
      >
        <p className="text-xs text-red-400">{error}</p>
      </MetricCard>
    )
  }

  const perf      = data?.perf ?? {}
  const updatedAt = data?.fetchedAt
    ? new Date(data.fetchedAt).toLocaleString('en-US', {
        timeZone:     'America/New_York',
        month:        'short',
        day:          'numeric',
        hour:         '2-digit',
        minute:       '2-digit',
        timeZoneName: 'short',
      })
    : null

  return (
    <MetricCard
      title="Secondary Breadth"
      onClick={onOpenHistory}
      subtitle="NYSE stocks meeting performance thresholds · manual refresh"
    >
      <div className="flex flex-wrap gap-x-5 gap-y-3">
        {SEC_BADGES.map(({ label, key, dir }) => {
          const count = perf[key]
          const isUp  = dir === 'up'
          return (
            <div key={key} className="flex flex-col items-center gap-1.5 min-w-[72px]">
              <span className="text-[14px] text-gray-500 text-center leading-tight whitespace-nowrap">
                {label}
              </span>
              <span className={`px-3 py-1 rounded text-base font-bold tabular-nums ${
                isUp
                  ? 'bg-emerald-950 border border-emerald-800/60 text-emerald-400'
                  : 'bg-red-950 border border-red-900/60 text-red-400'
              }`}>
                {isUp ? '▲' : '▼'} {count ?? '—'}
              </span>
            </div>
          )
        })}
      </div>
      <div className="flex items-center justify-between mt-4 flex-wrap gap-2">
        <div className="flex items-center gap-3 flex-wrap">
          {updatedAt && (
            <p className="text-[10px] text-gray-700">Last updated: {updatedAt}</p>
          )}
          {partialFail && (
            <p className="text-[10px] text-amber-700">⚠ Some metrics unavailable — showing last known values</p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {refreshMsg && (
            <span className={`text-[10px] ${
              refreshMsg.type === 'ok'       ? 'text-emerald-400' :
              refreshMsg.type === 'cooldown' ? 'text-amber-400'   :
              'text-red-400'
            }`}>
              {refreshMsg.type === 'ok'       ? `✓ ${refreshMsg.text}` :
               refreshMsg.type === 'cooldown' ? '⚠ Rate limited'        :
               `⚠ ${refreshMsg.text}`}
            </span>
          )}
          {cooldownLeft > 0 && (
            <span className="text-[10px] text-gray-600">{fmtCooldown(cooldownLeft)}</span>
          )}
          <button
            onClick={e => {
              e.stopPropagation()
              onRefresh()
            }}
            disabled={btnDisabled}
            className="flex items-center gap-1 text-[10px] px-2.5 py-1 bg-gray-700 hover:bg-gray-600 disabled:opacity-40 rounded text-gray-400 border border-gray-600 transition-colors"
          >
            <svg
              className={`w-2.5 h-2.5 ${refreshing ? 'animate-spin' : ''}`}
              fill="none" stroke="currentColor" viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Refresh
          </button>
        </div>
      </div>
    </MetricCard>
  )
}

// ── 4. MA Breadth — manual input (S5FD / S5TW / S5FI / S5TH) ────────────────

function SecondaryBreadthHistoryModal({ history, onClose }) {
  const rows = secondaryHistoryRows(history)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-gray-950/75 px-4 py-6">
      <div className="w-full max-w-6xl max-h-[90vh] overflow-hidden bg-gray-800 border border-gray-700 rounded-xl shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between bg-gray-800 border-b border-gray-700 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Secondary Breadth History</h2>
            <p className="text-xs text-gray-600 mt-0.5">Last 31 NY market dates. Blank cells mean no cached refresh for that date.</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-500 hover:text-gray-200 hover:bg-gray-700 transition-colors"
            aria-label="Close"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="max-h-[calc(90vh-76px)] overflow-auto">
          <table className="w-full min-w-[920px] border-collapse text-sm">
            <thead className="sticky top-0 z-10">
              <tr className="bg-gray-950 text-gray-300">
                <th className="px-3 py-2 text-left font-semibold border border-gray-700">Date</th>
                {SEC_BADGES.map(({ label, key, dir }) => (
                  <th
                    key={key}
                    className={`px-3 py-2 text-center font-semibold border border-gray-700 ${dir === 'up' ? 'bg-emerald-700 text-gray-950' : 'bg-red-800 text-gray-100'}`}
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ date, record }) => (
                <tr key={date} className="odd:bg-gray-900/80 even:bg-gray-900/45">
                  <td className="px-3 py-2 font-semibold text-gray-200 border border-gray-800 whitespace-nowrap">
                    {fmtHistoryDate(date)}
                  </td>
                  {SEC_BADGES.map(({ key, dir, tiers }) => {
                    const value = record?.perf?.[key]
                    const colorClass = historyColor(value, dir, tiers)
                    return (
                      <td
                        key={key}
                        className={`px-3 py-2 text-center font-mono tabular-nums border border-gray-800 ${colorClass}`}
                      >
                        {value ?? ''}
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
  const [stored,     setStored]     = useState(null)
  const [mbLoading,  setMbLoading]  = useState(true)
  const [inputs,     setInputs]     = useState({ s5fd: '', s5tw: '', s5fi: '', s5th: '' })
  const [editing,    setEditing]    = useState(false)
  const [submitErr,  setSubmitErr]  = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [clearing,   setClearing]   = useState(false)

  useEffect(() => {
    fetch(`${API_BASE}/api/ma-breadth`)
      .then(r => r.json())
      .then(data => { setStored(data); setMbLoading(false) })
      .catch(() => setMbLoading(false))
  }, [])

  function handleChange(key, val) {
    setInputs(prev => ({ ...prev, [key]: val }))
    setSubmitErr(null)
  }

  async function handleSubmit() {
    const body = {}
    for (const { key } of MA_METRICS) {
      const raw = inputs[key].trim()
      if (raw === '') {
        setSubmitErr(`${key.toUpperCase()} is required`)
        return
      }
      const n = parseFloat(raw)
      if (isNaN(n) || n < 0 || n > 100) {
        setSubmitErr(`${key.toUpperCase()} must be a number between 0 and 100`)
        return
      }
      body[key] = n
    }
    setSubmitting(true)
    setSubmitErr(null)
    try {
      const res = await fetch(`${API_BASE}/api/ma-breadth`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Server error')
      setStored(await res.json())
      setInputs({ s5fd: '', s5tw: '', s5fi: '', s5th: '' })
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
      const res = await fetch(`${API_BASE}/api/ma-breadth/clear`, { method: 'POST' })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Server error')
      setStored(await res.json())
      setInputs({ s5fd: '', s5tw: '', s5fi: '', s5th: '' })
      setEditing(false)
    } catch (err) {
      setSubmitErr(err.message)
    } finally {
      setClearing(false)
    }
  }

  const maInputComplete = MA_METRICS.every(({ key }) => inputs[key].trim() !== '')
  const showInput = mbLoading || !stored?.updatedAt || editing

  if (mbLoading) {
    return (
      <MetricCard title="MA Breadth" subtitle="S5FD · S5TW · S5FI · S5TH">
        <div className="h-32 bg-gray-700 rounded animate-pulse" />
      </MetricCard>
    )
  }

  if (showInput) {
    return (
      <MetricCard
        title="MA Breadth — Manual Entry"
        subtitle="S5FD · S5TW · S5FI · S5TH · paste daily values at market close"
      >
        <div className="space-y-3">
          {MA_METRICS.map(({ key, label, desc }) => (
            <div key={key} className="flex items-center gap-3">
              <span className="text-xs font-mono font-semibold text-gray-300 w-12 shrink-0">{label}</span>
              <input
                type="number" min="0" max="100" step="0.1" required
                value={inputs[key]}
                onChange={e => handleChange(key, e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleSubmit()}
                placeholder="0–100"
                className="w-24 bg-gray-900 border border-gray-600 rounded px-2 py-1.5 text-sm text-gray-200 placeholder-gray-600 focus:outline-none focus:border-gray-400 font-mono text-right"
              />
              <span className="text-[10px] text-gray-600">{desc}</span>
            </div>
          ))}
        </div>
        {submitErr && <p className="text-xs text-red-400 mt-2">{submitErr}</p>}
        <div className="flex gap-2 mt-4">
          <button
            onClick={handleSubmit} disabled={submitting || !maInputComplete}
            className="px-4 py-1.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-40 rounded text-xs text-white transition-colors"
          >
            {submitting ? 'Saving…' : 'Save'}
          </button>
          {stored?.updatedAt && (
            <button
              onClick={() => { setEditing(false); setSubmitErr(null) }}
              className="px-4 py-1.5 bg-gray-700 hover:bg-gray-600 rounded text-xs text-gray-300 transition-colors"
            >
              Cancel
            </button>
          )}
          {stored?.updatedAt && (
            <button
              onClick={handleClear}
              disabled={clearing}
              className="px-4 py-1.5 bg-red-950 hover:bg-red-900 disabled:opacity-40 rounded text-xs text-red-300 border border-red-900 transition-colors"
            >
              {clearing ? 'Clearingâ€¦' : 'Clear'}
            </button>
          )}
        </div>
      </MetricCard>
    )
  }

  // Display mode
  return (
    <MetricCard
      title="MA Breadth"
      subtitle="S5FD · S5TW · S5FI · S5TH — manually entered"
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
              ['#dc2626','< 30%','Oversold'],['#f97316','30–45%','Weak'],
              ['#eab308','45–55%','Neutral'],['#84cc16','55–70%','Healthy'],
              ['#22c55e','> 70%','Overbought'],
            ].map(([c, range, lbl]) => (
              <div key={range} className="flex items-center gap-1">
                <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: c }} />
                <span className="text-[10px] text-gray-600">{range} {lbl}</span>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3 text-[10px] shrink-0 ml-4">
            <span className="text-gray-700">
              {new Date(stored.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
            <button
              onClick={handleClear}
              disabled={clearing}
              className="text-red-700 hover:text-red-400 disabled:opacity-40 transition-colors"
            >
              Clear
            </button>
          </div>
        </div>
      </div>
    </MetricCard>
  )
}

// ── 5. Advance / Decline — manual input ──────────────────────────────────────

function AdvDecCard() {
  const [advDec,         setAdvDec]         = useState(null)
  const [adLoading,      setAdLoading]      = useState(true)
  const [advancingInput, setAdvancingInput] = useState('')
  const [decliningInput, setDecliningInput] = useState('')
  const [editing,        setEditing]        = useState(false)
  const [submitError,    setSubmitError]    = useState(null)
  const [submitting,     setSubmitting]     = useState(false)
  const [clearing,       setClearing]       = useState(false)

  useEffect(() => {
    fetch(`${API_BASE}/api/adv-dec`)
      .then(r => r.json())
      .then(data => { setAdvDec(data); setAdLoading(false) })
      .catch(() => setAdLoading(false))
  }, [])

  function resetInputs() {
    setAdvancingInput('')
    setDecliningInput('')
    setSubmitError(null)
  }

  async function handleSubmit() {
    const adv = parseInt(advancingInput.replace(/,/g, ''), 10)
    const dec = parseInt(decliningInput.replace(/,/g, ''), 10)
    if (isNaN(adv) || adv < 0) { setSubmitError('Advancing must be a positive number'); return }
    if (isNaN(dec) || dec < 0) { setSubmitError('Declining must be a positive number'); return }
    setSubmitting(true)
    setSubmitError(null)
    try {
      const res = await fetch(`${API_BASE}/api/adv-dec`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ advancing: adv, declining: dec, unchanged: 0 }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Server error')
      setAdvDec(await res.json())
      resetInputs()
      setEditing(false)
    } catch (err) {
      setSubmitError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleClear() {
    setClearing(true)
    setSubmitError(null)
    try {
      const res = await fetch(`${API_BASE}/api/adv-dec/clear`, { method: 'POST' })
      if (!res.ok) throw new Error((await res.json()).error ?? 'Server error')
      setAdvDec(await res.json())
      resetInputs()
      setEditing(false)
    } catch (err) {
      setSubmitError(err.message)
    } finally {
      setClearing(false)
    }
  }

  const showInput = !advDec || editing
  const inputComplete = advancingInput.trim() !== '' && decliningInput.trim() !== ''

  if (adLoading) {
    return (
      <MetricCard title="Advance / Decline" subtitle="Manual entry · resets 4 PM ET">
        <div className="h-20 bg-gray-700 rounded animate-pulse" />
      </MetricCard>
    )
  }

  if (showInput) {
    return (
      <MetricCard
        title="Advance / Decline"
        subtitle="Enter today's NYSE or S&P 500 advancing/declining counts · resets 4 PM ET"
      >
        <div className="flex items-center gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-emerald-600 font-semibold uppercase tracking-wide">Advancing</label>
            <input
              type="number" min="0" step="1"
              value={advancingInput}
              onChange={e => { setAdvancingInput(e.target.value); setSubmitError(null) }}
              onKeyDown={e => e.key === 'Enter' && handleSubmit()}
              placeholder="e.g. 2350"
              autoFocus={editing || !advDec}
              className="w-32 bg-gray-900 border border-emerald-900 rounded-lg px-3 py-2.5 text-sm text-emerald-300 placeholder-gray-600 focus:outline-none focus:border-emerald-600 font-mono text-right"
            />
          </div>
          <span className="text-gray-700 text-xl font-extralight mt-5">vs</span>
          <div className="flex flex-col gap-1">
            <label className="text-[10px] text-red-600 font-semibold uppercase tracking-wide">Declining</label>
            <input
              type="number" min="0" step="1"
              value={decliningInput}
              onChange={e => { setDecliningInput(e.target.value); setSubmitError(null) }}
              onKeyDown={e => e.key === 'Enter' && handleSubmit()}
              placeholder="e.g. 1150"
              className="w-32 bg-gray-900 border border-red-900 rounded-lg px-3 py-2.5 text-sm text-red-300 placeholder-gray-600 focus:outline-none focus:border-red-700 font-mono text-right"
            />
          </div>
        </div>
        {submitError && <p className="text-xs text-red-400 mt-1.5">{submitError}</p>}
        <div className="flex gap-2 mt-3">
          <button
            onClick={handleSubmit}
            disabled={submitting || !inputComplete}
            className="px-4 py-1.5 bg-blue-700 hover:bg-blue-600 disabled:opacity-40 rounded text-xs text-white transition-colors"
          >
            {submitting ? 'Saving…' : 'Save'}
          </button>
          {advDec && (
            <button
              onClick={() => { setEditing(false); resetInputs() }}
              className="px-4 py-1.5 bg-gray-700 hover:bg-gray-600 rounded text-xs text-gray-300 transition-colors"
            >
              Cancel
            </button>
          )}
          {advDec && (
            <button
              onClick={handleClear}
              disabled={clearing}
              className="px-4 py-1.5 bg-red-950 hover:bg-red-900 disabled:opacity-40 rounded text-xs text-red-300 border border-red-900 transition-colors"
            >
              {clearing ? 'Clearing…' : 'Clear'}
            </button>
          )}
        </div>
      </MetricCard>
    )
  }

  // ── Display stored A/D data ──────────────────────────────────────────────
  const { advancing, declining, unchanged = 0, total, ratio, pctAdvancing, updatedAt } = advDec
  const advPct  = total > 0 ? (advancing / total) * 100 : 0
  const decPct  = total > 0 ? (declining / total) * 100 : 0
  const unchPct = total > 0 ? (unchanged  / total) * 100 : 0
  const mainColor = adColor(pctAdvancing)

  return (
    <MetricCard
      title="Advance / Decline"
      subtitle="NYSE or S&P 500 · manually entered · resets 4 PM ET"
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
        <div className="ml-auto flex items-center gap-3 text-[10px]">
          <span className="text-gray-700">
            {updatedAt
              ? new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : '-'}
          </span>
          <button
            onClick={handleClear}
            disabled={clearing}
            className="text-red-700 hover:text-red-400 disabled:opacity-40 transition-colors"
          >
            Clear
          </button>
        </div>
      </div>
    </MetricCard>
  )
}

// ── Skeleton ─────────────────────────────────────────────────────────────────

function SkeletonBlock({ className = '' }) {
  return <div className={`bg-gray-800 rounded-xl border border-gray-700 animate-pulse ${className}`} />
}

// ── Main export ──────────────────────────────────────────────────────────────

export function BreadthIndicators() {
  const { data, loading, error, lastUpdated, refresh } = useBreadthData()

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
        setSecCooldownEnd(Date.now() + 10 * 60 * 1000)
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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-white">Breadth Indicators</h1>
          <p className="text-xs text-gray-600 mt-0.5">
            CNN Fear &amp; Greed · NAAIM · Secondary Breadth · MA Breadth · Advance/Decline
          </p>
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && !loading && (
            <span className="text-xs text-gray-600">
              {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
          )}
          <button
            onClick={refresh} disabled={loading}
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

          {/* Row 4: Advance / Decline — self-contained fetch/post */}
          <AdvDecCard />
        </>
      )}
    </div>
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

function CloseIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
        d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}
