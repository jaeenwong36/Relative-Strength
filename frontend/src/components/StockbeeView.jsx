/**
 * StockbeeView.jsx — full-screen Stockbee Market Monitor, opened from the Breadth Indicators card.
 * Today's numbers, six graphs that scroll together, then the daily table (passed in as `children`).
 * 1D / 1W / 1M pick the bar size; each shows its own fixed span (lib/breadthBars.js).
 */
import { useState, useEffect, useRef, useMemo } from 'react'
import { createChart, HistogramSeries, LineSeries } from 'lightweight-charts'
import { BAR_SIZES, viewBars } from '../lib/breadthBars'

const API_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

const GREEN = '#10b981'
const RED = '#ef4444'
const SIZE_TEXT = {
  '1D': 'One bar = a day, over the last year.',
  '1W': 'One bar = a week, over the last 2 years.',
  '1M': 'One bar = a month, over the last 5 years.',
}
const TABLE_SESSIONS = 5 * 252

const PANELS = [
  { title: 'Daily 4% moves', note: 'Stocks up or down at least 4% in a session. Longer bars add up their sessions.',
    pairs: [{ up: 'up4Today', down: 'down4Today' }] },
  { title: 'Quarterly 25%', note: 'At least 25% above their lowest close, or below their highest, over 65 sessions.',
    pairs: [{ up: 'up25Quarter', down: 'down25Quarter' }] },
  { title: '5D and 10D ratio', note: '4% up moves ÷ 4% down moves. Above 1 means more up than down.', marks: [1],
    lines: [
      { key: 'ratio5Day', label: '5D', color: '#e5e7eb', high: 2, highColor: GREEN, low: 0.5, lowColor: RED },
      { key: 'ratio10Day', label: '10D', color: '#60a5fa' },
    ] },
  { title: 'Above 40-day average', note: 'Share of stocks above their 40-day moving average (T2108).', marks: [20, 80],
    lines: [{ key: 't2108', label: 'Now', unit: '%', color: '#e5e7eb', high: 80, highColor: RED, low: 20, lowColor: GREEN }] },
  { title: '34-session 13%', note: 'Stocks up or down at least 13% over 34 sessions.',
    pairs: [{ up: 'up13In34Days', down: 'down13In34Days' }] },
  { title: 'Monthly 25% and 50%', note: 'Stocks up or down at least 25% (dim) and 50% (bright) in a month.',
    pairs: [
      { up: 'up25Month', down: 'down25Month', colors: ['#065f46', '#7f1d1d'], label: '25%' },
      { up: 'up50Month', down: 'down50Month', colors: ['#34d399', '#f87171'], label: '50%' },
    ] },
]

const count = (v) => (v == null ? '—' : Math.abs(v).toLocaleString('en-US'))
const fixed = (v, unit = '×') => (v == null ? '—' : `${v.toFixed(unit === '%' ? 1 : 2)}${unit}`)
const signed = (v, digits = 0) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: digits })}`

const CHART_OPTIONS = {
  autoSize: true,
  layout: { background: { color: 'transparent' }, textColor: '#6b7280', fontSize: 11 },
  grid: { vertLines: { visible: false }, horzLines: { color: '#374151' } },
  rightPriceScale: { borderVisible: false, minimumWidth: 56, entireTextOnly: true },   // same width keeps the six graphs aligned
  timeScale: { borderColor: '#374151', fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true },
  // Each graph already shows its whole span, so nothing to drag or zoom; the wheel scrolls the page.
  handleScroll: false,
  handleScale: false,
}

function Panel({ panel, bars, size }) {
  const box = useRef(null)
  const [at, setAt] = useState(null)   // index of the hovered bar

  useEffect(() => {
    const chart = createChart(box.current, CHART_OPTIONS)
    const quiet = { priceLineVisible: false, lastValueVisible: false }
    const points = (map) => bars.map((bar) => ({ time: bar.date, ...map(bar) }))

    for (const { up, down, colors = [GREEN, RED] } of panel.pairs ?? []) {
      for (const [key, sign, color] of [[up, 1, colors[0]], [down, -1, colors[1]]]) {
        chart.addSeries(HistogramSeries, {
          ...quiet, color,
          priceFormat: { type: 'custom', minMove: 1, formatter: (v) => count(Math.round(v)) },
        }).setData(points((bar) => (bar[key] == null ? {} : { value: sign * bar[key] })))
      }
    }

    for (const [i, line] of (panel.lines ?? []).entries()) {
      const series = chart.addSeries(LineSeries, { ...quiet, color: line.color, lineWidth: 2 })
      series.setData(points((bar) => {
        const v = bar[line.key]
        if (v == null) return {}
        const color = v >= line.high ? line.highColor : v <= line.low ? line.lowColor : line.color
        return { value: v, color }
      }))
      if (i === 0) for (const price of panel.marks) {
        series.createPriceLine({ price, color: '#6b7280', lineWidth: 1, lineStyle: 2, axisLabelVisible: false })
      }
    }

    chart.timeScale().fitContent()
    chart.subscribeCrosshairMove((p) => setAt(p.logical ?? null))
    return () => chart.remove()
  }, [panel, bars])

  const bar = bars[at] ?? bars[bars.length - 1]

  return (
    <section className="min-w-0 bg-gray-800 border border-gray-700 rounded-xl p-4">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h3 className="text-sm font-semibold text-gray-200">{panel.title}</h3>
        {panel.pairs?.map(({ up, down, label }) => (
          <span key={up} className="text-sm font-mono tabular-nums">
            {label && <span className="text-gray-500 mr-1.5">{label}</span>}
            <span className="text-emerald-400">▲ {count(bar[up])}</span>
            <span className="text-red-400 ml-2">▼ {count(bar[down])}</span>
          </span>
        ))}
        {panel.lines?.map((line) => (
          <span key={line.key} className="text-sm font-mono tabular-nums" style={{ color: line.color }}>
            <span className="text-gray-500 mr-1.5">{line.label}</span>{fixed(bar[line.key], line.unit)}
          </span>
        ))}
        <span className="ml-auto text-[11px] font-mono text-gray-500">{size === '1D' ? bar.date : `to ${bar.date}`}</span>
      </div>
      <p className="text-xs text-gray-500 mt-1">{panel.note}</p>
      <div ref={box} className="h-56 mt-2" />
    </section>
  )
}

const TILE = 'bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5'

function PairTile({ label, up, down, prevUp, prevDown }) {
  const share = up + down > 0 ? (up / (up + down)) * 100 : 50
  return (
    <div className={TILE}>
      <div className="text-[11px] text-gray-500 whitespace-nowrap">{label}</div>
      <div className="flex items-baseline justify-between font-mono tabular-nums text-lg font-bold mt-0.5">
        <span className="text-emerald-400">{count(up)}</span>
        <span className="text-red-400">{count(down)}</span>
      </div>
      <div className="h-1.5 rounded-full overflow-hidden flex mt-1 bg-red-500">
        <div className="bg-emerald-500" style={{ width: `${share}%` }} />
      </div>
      <div className="flex justify-between text-[10px] font-mono text-gray-500 mt-1">
        <span>{up != null && prevUp != null ? signed(up - prevUp) : ''}</span>
        <span>{down != null && prevDown != null ? signed(down - prevDown) : ''}</span>
      </div>
    </div>
  )
}

function ValueTile({ label, value, change, tone = 'text-gray-100' }) {
  return (
    <div className={TILE}>
      <div className="text-[11px] text-gray-500 whitespace-nowrap">{label}</div>
      <div className={`font-mono tabular-nums text-lg font-bold mt-0.5 ${tone}`}>{value}</div>
      <div className="text-[10px] font-mono text-gray-500 mt-2.5">{change}</div>
    </div>
  )
}

function Today({ rows }) {
  const now = rows[rows.length - 1].perf
  const prev = rows[rows.length - 2]?.perf ?? {}
  const diff = (key, digits, unit = '') =>
    now[key] != null && prev[key] != null ? `${signed(now[key] - prev[key], digits)}${unit}` : ''
  const spPct = now.spValue != null && prev.spValue ? (now.spValue / prev.spValue - 1) * 100 : null

  return (
    <div>
      <p className="text-xs text-gray-500 mb-2">
        {rows[rows.length - 1].date} · small figures are the change from the session before
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-9 gap-2">
        {[
          ['Daily 4%', 'up4Today', 'down4Today'],
          ['Quarter 25%', 'up25Quarter', 'down25Quarter'],
          ['34 sessions 13%', 'up13In34Days', 'down13In34Days'],
          ['Month 25%', 'up25Month', 'down25Month'],
          ['Month 50%', 'up50Month', 'down50Month'],
        ].map(([label, up, down]) => (
          <PairTile key={label} label={label} up={now[up]} down={now[down]} prevUp={prev[up]} prevDown={prev[down]} />
        ))}
        <ValueTile label="5D ratio" value={fixed(now.ratio5Day)} change={diff('ratio5Day', 2, '×')} />
        <ValueTile label="10D ratio" value={fixed(now.ratio10Day)} change={diff('ratio10Day', 2, '×')} />
        <ValueTile label="Above 40-day" value={fixed(now.t2108, '%')} change={diff('t2108', 1, '%')} />
        <ValueTile
          label="S&P 500"
          value={now.spValue != null ? now.spValue.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'}
          change={spPct != null ? `${signed(spPct, 2)}%` : ''}
          tone={spPct == null ? 'text-gray-100' : spPct >= 0 ? 'text-emerald-400' : 'text-red-400'}
        />
      </div>
    </div>
  )
}

export function StockbeeView({ onClose, onRefresh, refreshing, refreshMsg, cooldownLeft, version, children }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [size, setSize] = useState('1D')

  useEffect(() => {
    fetch(`${API_BASE}/api/secondary-breadth/history`)
      .then((r) => {
        if (!r.ok) throw new Error('No history from the server. Restart it to pick up the new code.')
        return r.json()
      })
      .then((json) => { setRows(json.rows); setError(null) })
      .catch((err) => setError(err.message))
  }, [version])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const bars = useMemo(() => (rows ? viewBars(rows, size) : []), [rows, size])
  const recent = useMemo(() => rows?.slice(-TABLE_SESSIONS), [rows])
  // Only this year downloaded so far: the longer views would be nearly empty.
  const short = rows?.length > 0 && rows.length < 2 * 252

  return (
    <div role="dialog" aria-modal="true" aria-label="Stockbee Market Monitor"
         className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-gray-900 animate-fill-in">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-3 bg-gray-900 border-b border-gray-700 px-4 sm:px-6 py-3">
        <div className="mr-auto">
          <h2 className="text-lg font-semibold text-white">Stockbee Market Monitor</h2>
          <p className="text-xs text-gray-500">
            {recent?.length ? `${recent.length.toLocaleString('en-US')} sessions since ${recent[0].date} · ` : ''}stockbee.blogspot.com
          </p>
        </div>
        <div className="flex rounded-lg border border-gray-700 overflow-hidden" role="group" aria-label="Time covered by each bar">
          {BAR_SIZES.map((s) => (
            <button key={s} onClick={() => setSize(s)} aria-pressed={size === s}
                    className={`px-3 py-1.5 text-xs font-mono transition-colors ${size === s ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-400 hover:bg-gray-700'}`}>
              {s}
            </button>
          ))}
        </div>
        {refreshMsg && (
          <span className={`text-xs ${refreshMsg.type === 'ok' ? 'text-emerald-400' : 'text-amber-400'}`}>
            {refreshMsg.type === 'cooldown' ? 'Wait a minute' : refreshMsg.text}
          </span>
        )}
        <button onClick={onRefresh} disabled={refreshing || cooldownLeft > 0}
                className="text-xs px-3 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 rounded-lg text-gray-300 border border-gray-700 transition-colors">
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
        <button onClick={onClose} autoFocus
                className="text-xs px-3 py-1.5 bg-gray-800 hover:bg-gray-700 rounded-lg text-gray-300 border border-gray-700 transition-colors">
          Close
        </button>
      </header>

      <div className="p-4 sm:p-6 space-y-4">
        {error && <p className="text-sm text-red-400">{error}</p>}
        {!error && !rows && <div className="h-40 bg-gray-800 rounded-xl animate-pulse" />}
        {rows && rows.length === 0 && <p className="text-sm text-gray-500">No data yet. Click Refresh.</p>}
        {rows?.length > 0 && (
          <>
            {short && (
              <p className="text-sm text-amber-400">Only {rows.length} sessions so far. Click Refresh to download the past 5 years (once, about 10 seconds).</p>
            )}
            <Today rows={rows} />
            <p className="text-xs text-gray-500">{SIZE_TEXT[size]}</p>
            <div className="grid lg:grid-cols-2 gap-3">
              {PANELS.map((panel) => <Panel key={panel.title} panel={panel} bars={bars} size={size} />)}
            </div>
            {children(recent)}
          </>
        )}
      </div>
    </div>
  )
}
