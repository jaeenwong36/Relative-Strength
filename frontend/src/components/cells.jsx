/**
 * cells.jsx
 * ---------
 * Shared table-cell content for the screener tabs (ThemeTracker, SectorRS,
 * Universe). Same thresholds the tabs used as text colors, upgraded to pill
 * badges (colored text on a ~10% wash) so columns scan as blocks rather than
 * a wall of colored digits. Perf cells stay quiet on small moves and gain a
 * wash once |move| ≥ 3% (stronger ≥ 6%) so big days pop. All numeric values
 * render in JetBrains Mono — the app-wide rule is numbers = mono, words = sans.
 *
 * Every cell accepts an optional `id` (e.g. the row's symbol) to flash its
 * background on the next value change for that same id — see useFlash for
 * why this is opt-in rather than automatic.
 *
 * All class strings are literal so Tailwind's JIT picks them up.
 */
import { useFlash } from '../hooks/useFlash'

const PILL = 'relative inline-block rounded px-1.5 py-0.5 text-xs font-mono font-medium tabular-nums whitespace-nowrap'

const TONES = {
  strong: 'text-emerald-400 bg-emerald-500/10',
  ok:     'text-yellow-400 bg-yellow-500/10',
  weak:   'text-orange-400 bg-orange-500/10',
  poor:   'text-red-400 bg-red-500/10',
  ext:    'text-purple-400 bg-purple-500/10',
}

const FLASH_WASH = { up: 'bg-emerald-400/40', down: 'bg-red-400/40' }

function NullCell() {
  return <span className="text-gray-600">—</span>
}

/** Absolute-positioned wash that fades out over ~600ms, layered on top of a cell's own background. */
export function FlashOverlay({ flash }) {
  if (!flash) return null
  return <span className={`absolute inset-0 rounded pointer-events-none animate-flash ${FLASH_WASH[flash]}`} />
}

function Pill({ tone, flash, children }) {
  return (
    <span className={`${PILL} ${TONES[tone]}`}>
      <FlashOverlay flash={flash} />
      <span className="relative">{children}</span>
    </span>
  )
}

const rsStsTone = (v) => (v >= 0.85 ? 'strong' : v >= 0.70 ? 'ok' : v >= 0.50 ? 'weak' : 'poor')

/** RS_STS — 22-day RS percent rank, 0–1 → shown as 0–100% */
export function RsStsCell({ value, id }) {
  const flash = useFlash(value, id)
  if (value == null) return <NullCell />
  return <Pill tone={rsStsTone(value)} flash={flash}>{Math.round(value * 100)}%</Pill>
}

const DOT_FILL = { strong: '#34d399', ok: '#facc15', weak: '#fb923c', poor: '#f87171' }

/**
 * The 22 daily stock/SPY ratios RS_STS ranks today against (`rsRatio22`, 0–100
 * scaled, oldest → newest). Today is the colored dot; the dashed line is today's
 * level, so the dots under it are the sessions today beats — that count over
 * the prior sessions IS the RS_STS value. `large` adds the axis + explanation.
 */
export function RsRatioChart({ points, rank, width = 96, height = 24, large = false }) {
  if (!points || points.length < 2) return <NullCell />
  const pad   = large ? 6 : 3
  const n     = points.length
  const x     = (i) => pad + (i / (n - 1)) * (width - 2 * pad)
  const y     = (v) => pad + (1 - v / 100) * (height - 2 * pad)
  const today = points[n - 1]
  const below = points.slice(0, -1).filter(v => v < today).length
  const fill  = rank == null ? '#9ca3af' : DOT_FILL[rsStsTone(rank)]
  const label = `RS vs SPY over the last ${n} sessions; today is above ${below} of ${n - 1}`

  const svg = (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block shrink-0">
      <line x1={pad} x2={width - pad} y1={y(today)} y2={y(today)} stroke="#4b5563" strokeWidth="1" strokeDasharray="2 2" />
      <polyline points={points.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke="#6b7280" strokeOpacity="0.5" strokeWidth="1" />
      {points.slice(0, -1).map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r={large ? 2.25 : 1.25} fill={v < today ? '#6b7280' : '#d1d5db'} />
      ))}
      <circle cx={x(n - 1)} cy={y(today)} r={large ? 4 : 2.5} fill={fill} />
    </svg>
  )
  if (!large) return svg
  return (
    <figure className="space-y-1.5">
      {svg}
      <figcaption className="flex justify-between text-[11px] text-gray-400">
        <span>{n} sessions ago</span><span>today</span>
      </figcaption>
      <p className="text-xs text-gray-300">
        Today's RS is above <span className="font-mono tabular-nums text-white">{below}</span> of the prior {n - 1} sessions
        {rank != null && <> → RS_STS <span className="font-mono tabular-nums text-white">{Math.round(rank * 100)}%</span></>}
      </p>
    </figure>
  )
}

/** 1M-RS — cross-sectional percentile, already 0–100 */
export function Rs1mCell({ value, id }) {
  const flash = useFlash(value, id)
  if (value == null) return <NullCell />
  const tone = value >= 85 ? 'strong' : value >= 70 ? 'ok' : value >= 50 ? 'weak' : 'poor'
  return <Pill tone={tone} flash={flash}>{Math.round(value)}%</Pill>
}

/** RS Thrust — uncapped ratio, 100 = neutral */
export function RsThrustCell({ value, id }) {
  const flash = useFlash(value, id)
  if (value == null) return <NullCell />
  const tone = value >= 102 ? 'strong' : value >= 100 ? 'ok' : value >= 98 ? 'weak' : 'poor'
  return <Pill tone={tone} flash={flash}>{Math.round(value)}%</Pill>
}

/** Extension — ATR-units from the 50SMA; ≥ 7 is "extended" (purple) */
export function ExtensionCell({ value, digits = 1, id }) {
  const flash = useFlash(value, id)
  if (value == null) return <NullCell />
  const tone = value >= 7 ? 'ext' : value >= 0 ? 'strong' : 'poor'
  return <Pill tone={tone} flash={flash}>{`${value >= 0 ? '+' : ''}${value.toFixed(digits)}`}</Pill>
}

// Wash steps: quiet under 3%, washed 3–6%, strong ≥ 6% — literal for the JIT.
const PERF_POS = ['text-emerald-400', 'text-emerald-400 bg-emerald-500/10', 'text-emerald-300 bg-emerald-500/20']
const PERF_NEG = ['text-red-400',     'text-red-400 bg-red-500/10',         'text-red-300 bg-red-500/20']

/** 1D / 1W / 1M / YTD — signed %, background intensity scales with magnitude */
export function PerfCell({ value, id }) {
  const flash = useFlash(value, id)
  if (value == null) return <NullCell />
  const mag = Math.abs(value)
  const step = mag >= 6 ? 2 : mag >= 3 ? 1 : 0
  const cls = value >= 0 ? PERF_POS[step] : PERF_NEG[step]
  return (
    <span className={`relative inline-block rounded px-1.5 py-0.5 font-mono tabular-nums whitespace-nowrap ${cls}`}>
      <FlashOverlay flash={flash} />
      <span className="relative">{`${value >= 0 ? '+' : ''}${value.toFixed(2)}%`}</span>
    </span>
  )
}
