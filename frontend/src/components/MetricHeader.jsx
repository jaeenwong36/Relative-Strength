/**
 * MetricHeader.jsx
 * ----------------
 * Two-tier grouped header for the screener grids — column model in lib/metricColumns.
 */
import { COLS, GROUP_LABELS, gridTemplate, bandStarts, cellClass } from '../lib/metricColumns'

// ── Header ────────────────────────────────────────────────────────────────────

function SortMark({ state }) {
  // Drawn chevrons: a dim double-chevron when unsorted, one bright chevron when sorted.
  return (
    <svg className={`ml-1 h-3 w-3 shrink-0 ${state ? 'text-blue-400' : 'text-gray-600'}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {state !== 'desc' && <path d="M3.5 5 6 2.5 8.5 5" />}
      {state !== 'asc'  && <path d="M3.5 7 6 9.5 8.5 7" />}
    </svg>
  )
}

/**
 * Two-tier header: band labels on top, column labels (click to sort) below.
 * `stickyFirst` pins the first column on horizontal scroll; the header row
 * itself is sticky-top inside the table's scroll container.
 */
export function MetricHeader({ keys, sort, onSort, stickyFirst = false, bg = 'bg-gray-800', className = '' }) {
  const starts = bandStarts(keys)
  const grid   = { display: 'grid', gridTemplateColumns: gridTemplate(keys) }

  // Consecutive keys of the same band → one spanning label.
  const bands = []
  keys.forEach(k => {
    const g = COLS[k].group
    if (bands.length && bands[bands.length - 1].group === g) bands[bands.length - 1].span++
    else bands.push({ group: g, span: 1, first: k })
  })

  return (
    <div className={`sticky top-0 z-20 ${bg} border-b border-gray-700 ${className}`}>
      <div style={grid}>
        {bands.map(b => (
          <div
            key={b.first}
            style={{ gridColumn: `span ${b.span}` }}
            className={`px-2.5 pt-2 text-[11px] font-medium uppercase tracking-wider text-gray-400 truncate ${starts.has(b.first) ? 'border-l border-gray-700' : ''}`}
          >
            {GROUP_LABELS[b.group]}
          </div>
        ))}
      </div>
      <div style={grid}>
        {keys.map((k, i) => {
          const col      = COLS[k]
          const sortable = col.sort !== false && onSort
          const by       = typeof col.sort === 'string' ? col.sort : k
          const state    = sort?.by === by ? sort.dir : null
          return (
            <div
              key={k}
              role={sortable ? 'button' : undefined}
              tabIndex={sortable ? 0 : undefined}
              aria-sort={state ? (state === 'asc' ? 'ascending' : 'descending') : undefined}
              onClick={sortable ? () => onSort(k) : undefined}
              onKeyDown={sortable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSort(k) } } : undefined}
              className={`${cellClass(k, starts)} py-2 text-xs font-semibold whitespace-nowrap select-none ${state ? 'text-white' : 'text-gray-400'} ${sortable ? 'cursor-pointer hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-blue-500' : ''} ${i === 0 && stickyFirst ? `sticky left-0 z-10 ${bg}` : ''}`}
            >
              {col.label}{sortable && <SortMark state={state} />}
            </div>
          )
        })}
      </div>
    </div>
  )
}
