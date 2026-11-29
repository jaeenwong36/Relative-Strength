/**
 * metricColumns.jsx
 * -----------------
 * Shared column model for the screener tables (Universe, the Sector / Theme
 * leaderboards, the holdings modal). The point of the shared model is one fix
 * applied everywhere: misreading a row as a different ticker. So every table
 *   - keeps the ticker as the first column (sticky on horizontal scroll),
 *   - groups metrics into labelled bands with a divider between bands, and
 *   - uses solid row backgrounds (zebra / hover / selected) so the sticky
 *     ticker cell can inherit them without the scrolled cells showing through.
 *
 * Tables are CSS grids built from a list of column keys: gridTemplate(keys)
 * for the columns, <MetricHeader keys> for the two-tier header, and
 * renderMetric(key, row) for any metric cell. Identity cells (ticker, ETF
 * name) are rendered by each table since their click behavior differs.
 */
import { RsStsCell, Rs1mCell, RsThrustCell, ExtensionCell, PerfCell, RsRatioChart } from '../components/cells'

// ── Formatters ────────────────────────────────────────────────────────────────

export function fmtPrice(v) {
  if (v == null) return '—'
  if (v >= 1000) return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `$${v.toFixed(2)}`
}
export function fmtNumber(v, d = 2) { return v == null ? '—' : v.toFixed(d) }
export function fmtVol(v) {
  if (v == null) return '—'
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return String(v)
}
export function fmtDollar(v) {
  if (v == null) return '—'
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`
  return `$${v}`
}
export function fmtMktCap(v) {
  if (v == null) return '—'
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`
  if (v >= 1e9)  return `$${(v / 1e9).toFixed(1)}B`
  if (v >= 1e6)  return `$${(v / 1e6).toFixed(0)}M`
  return `$${v.toLocaleString()}`
}

// ── Columns ───────────────────────────────────────────────────────────────────

export const GROUP_LABELS = {
  id: '', rs: 'Relative strength vs SPY', trend: 'Trend', perf: 'Performance',
  size: 'Liquidity', cls: 'Classification',
}

// sort: false = not sortable; a string = sorts by that field instead.
export const COLS = {
  rank:      { label: '#',          group: 'id',    width: '40px',                align: 'right', sort: false },
  symbol:    { label: 'Ticker',     group: 'id',    width: '84px',                align: 'left'  },
  etf:       { label: 'ETF',        group: 'id',    width: 'minmax(240px,3fr)',   align: 'left',  sort: 'symbol' },
  name:      { label: 'Name',       group: 'id',    width: 'minmax(160px,2fr)',   align: 'left'  },
  weight:    { label: 'Weight',     group: 'id',    width: 'minmax(72px,1fr)',    align: 'right' },
  price:     { label: 'Price',      group: 'id',    width: 'minmax(88px,1fr)',    align: 'right' },
  rsSts:     { label: 'RS_STS',     group: 'rs',    width: 'minmax(72px,1fr)',    align: 'right' },
  rsRatio22: { label: '22-day RS',  group: 'rs',    width: '112px',               align: 'left',  sort: false },
  rs1m:      { label: '1M-RS',      group: 'rs',    width: 'minmax(64px,1fr)',    align: 'right' },
  rsThrust:  { label: 'Thrust',     group: 'rs',    width: 'minmax(68px,1fr)',    align: 'right' },
  extension: { label: 'Ext',        group: 'trend', width: 'minmax(64px,1fr)',    align: 'right' },
  adrPct:    { label: 'ADR%',       group: 'trend', width: 'minmax(64px,1fr)',    align: 'right' },
  perf1d:    { label: '1D',         group: 'perf',  width: 'minmax(78px,1fr)',    align: 'right' },
  perf1w:    { label: '1W',         group: 'perf',  width: 'minmax(78px,1fr)',    align: 'right' },
  perf1m:    { label: '1M',         group: 'perf',  width: 'minmax(78px,1fr)',    align: 'right' },
  perfYtd:   { label: 'YTD',        group: 'perf',  width: 'minmax(84px,1fr)',    align: 'right' },
  marketCap: { label: 'Mkt cap',    group: 'size',  width: 'minmax(88px,1fr)',    align: 'right' },
  avgVol:    { label: 'Avg vol',    group: 'size',  width: 'minmax(84px,1fr)',    align: 'right' },
  dollarVol: { label: '$ vol',      group: 'size',  width: 'minmax(92px,1fr)',    align: 'right' },
  sector:    { label: 'Sector',     group: 'cls',   width: 'minmax(132px,1fr)',   align: 'left'  },
  industry:  { label: 'Industry',   group: 'cls',   width: 'minmax(160px,2fr)',   align: 'left'  },
}

export const gridTemplate = (keys) => keys.map(k => COLS[k].width).join(' ')

/** Smallest width the grid can shrink to (px widths + minmax minimums). */
export const gridMinWidth = (keys) =>
  keys.reduce((sum, k) => sum + parseInt(COLS[k].width.match(/\d+/)[0], 10), 0)

/** Keys that open a new band — they get the divider on their left edge. */
export function bandStarts(keys) {
  const starts = new Set()
  keys.forEach((k, i) => { if (i > 0 && COLS[k].group !== COLS[keys[i - 1]].group) starts.add(k) })
  return starts
}

/** Cell class for column `k` — alignment, padding and the band divider. */
export function cellClass(k, starts) {
  const align = COLS[k].align === 'right' ? 'justify-end text-right' : 'justify-start text-left'
  return `flex items-center min-w-0 px-2.5 ${align} ${starts.has(k) ? 'border-l border-gray-700' : ''}`
}

const NUM = 'font-mono tabular-nums text-sm'

/** Content for a metric column. Identity columns are drawn by each table. */
export function renderMetric(k, row) {
  switch (k) {
    case 'price':     return <span className={`${NUM} text-gray-200 font-medium`}>{fmtPrice(row.price)}</span>
    case 'weight':    return <span className={`${NUM} text-gray-300`}>{row.weight != null ? `${row.weight.toFixed(2)}%` : '—'}</span>
    case 'rsSts':     return <RsStsCell value={row.rsSts} />
    case 'rsRatio22': return <RsRatioChart points={row.rsRatio22} rank={row.rsSts} />
    case 'rs1m':      return <Rs1mCell value={row.rs1m} />
    case 'rsThrust':  return <RsThrustCell value={row.rsThrust} />
    case 'extension': return <ExtensionCell value={row.extension} />
    case 'adrPct':    return <span className={`${NUM} text-gray-200`}>{fmtNumber(row.adrPct, 2)}</span>
    case 'perf1d':
    case 'perf1w':
    case 'perf1m':
    case 'perfYtd':   return <span className="text-sm"><PerfCell value={row[k]} /></span>
    case 'marketCap': return <span className={`${NUM} text-gray-300`}>{fmtMktCap(row.marketCap)}</span>
    case 'avgVol':    return <span className={`${NUM} text-gray-300`}>{fmtVol(row.avgVol)}</span>
    case 'dollarVol': return <span className={`${NUM} text-gray-300`}>{fmtDollar(row.dollarVol)}</span>
    case 'sector':
    case 'industry':  return <span className="truncate text-sm text-gray-300" title={row[k]}>{row[k] || '—'}</span>
    case 'name':      return <span className="truncate text-sm text-gray-200" title={row.name}>{row.name}</span>
    default:          return null
  }
}

// ── Sorting ───────────────────────────────────────────────────────────────────

const ASC_FIRST = new Set(['symbol', 'name', 'sector', 'industry', 'theme'])

/** Next sort state after clicking column `k` (text columns start ascending). */
export function nextSort(sort, k) {
  const by = typeof COLS[k]?.sort === 'string' ? COLS[k].sort : k
  return sort.by === by
    ? { by, dir: sort.dir === 'desc' ? 'asc' : 'desc' }
    : { by, dir: ASC_FIRST.has(by) ? 'asc' : 'desc' }
}

/** Sorted copy; nulls always sink to the bottom. */
export function sortRows(rows, { by, dir }) {
  return [...rows].sort((a, b) => {
    const av = a[by], bv = b[by]
    if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1
    if (typeof av === 'string') return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
    return dir === 'asc' ? av - bv : bv - av
  })
}

/** Solid row backgrounds so a sticky first cell (bg-inherit) never shows scrolled content through it. */
export function rowBg(index, selected) {
  if (selected) return 'bg-[#1d3150] shadow-[inset_0_0_0_1px_rgba(96,165,250,0.55)]'
  return `${index % 2 ? 'bg-[#232d3c]' : 'bg-gray-800'} hover:bg-[#2c3a4f]`
}
