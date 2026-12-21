// The three panels under the ticker cards. Each is a condensed view of another tab, with a link to it.

const signed = (v, digits = 1) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`)
const tone = (v) => (v == null ? 'text-gray-500' : v >= 0 ? 'text-emerald-400' : 'text-red-400')
const count = (v) => (v == null ? '—' : v.toLocaleString('en-US'))
const TD = 'px-4 py-2 text-right font-mono tabular-nums'

function Panel({ title, subtitle, onExplore, children }) {
  return (
    <section className="bg-gray-800 border border-gray-700 rounded-xl overflow-hidden flex flex-col">
      <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-gray-700">
        <div>
          <h2 className="text-base font-semibold text-white">{title}</h2>
          <p className="text-xs text-gray-500">{subtitle}</p>
        </div>
        <button onClick={onExplore} className="text-sm text-blue-400 hover:text-blue-300 shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400">
          Explore
        </button>
      </div>
      {children}
    </section>
  )
}

const Empty = ({ children }) => <p className="px-4 py-6 text-sm text-gray-500">— {children}</p>

const HeadRow = ({ first, cols }) => (
  <thead>
    <tr className="text-xs text-gray-500 border-b border-gray-700">
      <th className="px-4 py-2 text-left font-medium">{first}</th>
      {cols.map((c) => <th key={c} className="px-4 py-2 text-right font-medium">{c}</th>)}
    </tr>
  </thead>
)

// ── Breadth (Pradeep Bonde sheet) ────────────────────────────────────────────

const MEASURES = [
  ['Daily ±4%',     'up4Today',     'down4Today'],
  ['Quarter ±25%',  'up25Quarter',  'down25Quarter'],
  ['34 days ±13%',  'up13In34Days', 'down13In34Days'],
  ['Month ±25%',    'up25Month',    'down25Month'],
  ['Month ±50%',    'up50Month',    'down50Month'],
]

const diff = (a, b) => (a == null || b == null ? null : a - b)
const delta = (v, unit, digits = 2) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(digits)}${unit}`)

function Ratio({ label, value, change }) {
  return (
    <div className="flex-1 border border-gray-700 rounded-lg px-3 py-2">
      <div className="flex items-baseline justify-between">
        <span className="text-xs text-gray-400">{label}</span>
        <span className={`font-mono font-semibold tabular-nums ${value == null ? 'text-gray-500' : value >= 1 ? 'text-emerald-400' : 'text-red-400'}`}>
          {value == null ? '—' : `${value.toFixed(2)}×`}
        </span>
      </div>
      <p className={`text-xs tabular-nums ${tone(change)}`}>{delta(change, '×')} on the day</p>
    </div>
  )
}

function Breadth({ breadth, onExplore }) {
  const perf  = breadth?.data?.perf
  const prior = breadth?.history?.[1]?.perf
  const spxChange = perf?.spValue && prior?.spValue ? (perf.spValue / prior.spValue - 1) * 100 : null

  return (
    <Panel title="Breadth" subtitle={`Pradeep Bonde sheet · close ${breadth?.data?.date ?? '—'}`} onExplore={onExplore}>
      {!perf ? (
        <Empty>{breadth === undefined ? 'Loading…' : 'Refresh the Stockbee data in Breadth Indicators'}</Empty>
      ) : (
        <>
          <div className="flex items-baseline justify-between px-4 py-2 border-b border-gray-700 text-sm">
            <span className="text-gray-300">SPX</span>
            <span className="font-mono tabular-nums">
              <span className="text-white font-semibold">{perf.spValue?.toLocaleString('en-US', { minimumFractionDigits: 2 }) ?? '—'}</span>
              <span className={`ml-3 ${tone(spxChange)}`}>{signed(spxChange, 2)}</span>
            </span>
          </div>
          <table className="w-full text-sm">
            <HeadRow first="Measure" cols={['Up', 'Down', 'Balance']} />
            <tbody>
              {MEASURES.map(([label, upKey, downKey]) => {
                const up = perf[upKey], down = perf[downKey]
                const share = up + down > 0 ? (up / (up + down)) * 100 : null
                return (
                  <tr key={label} className="border-b border-gray-700/60">
                    <td className="px-4 py-2 text-gray-300">{label}</td>
                    <td className={`${TD} text-emerald-400`}>{count(up)}</td>
                    <td className={`${TD} text-red-400`}>{count(down)}</td>
                    <td className="px-4 py-2 w-1/3">
                      {share != null && (
                        <span className="flex h-1.5 rounded-full overflow-hidden bg-red-500" aria-hidden="true">
                          <span className="bg-emerald-500" style={{ width: `${share}%` }} />
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="flex gap-3 px-4 py-3">
            <Ratio label="5D ratio"  value={perf.ratio5Day}  change={diff(perf.ratio5Day, prior?.ratio5Day)} />
            <Ratio label="10D ratio" value={perf.ratio10Day} change={diff(perf.ratio10Day, prior?.ratio10Day)} />
          </div>
          <div className="px-4 pb-3">
            <div className="flex items-baseline justify-between text-sm">
              <span className="text-gray-400">Above 40-day average</span>
              <span className="font-mono tabular-nums">
                <span className="text-white font-semibold">{perf.t2108 == null ? '—' : `${perf.t2108.toFixed(1)}%`}</span>
                <span className={`ml-2 text-xs ${tone(diff(perf.t2108, prior?.t2108))}`}>{delta(diff(perf.t2108, prior?.t2108), ' pp')}</span>
              </span>
            </div>
            <span className="mt-1.5 relative block h-1.5 rounded-full bg-gray-700 overflow-hidden" aria-hidden="true">
              <span className="absolute inset-y-0 left-0 bg-gray-300" style={{ width: `${perf.t2108 ?? 0}%` }} />
              <span className="absolute inset-y-0 left-1/2 w-px bg-gray-500" />
            </span>
          </div>
        </>
      )}
    </Panel>
  )
}

// ── Sector leadership (Sector Strength) ──────────────────────────────────────

const Rel = ({ value }) => (
  <span className={`inline-block min-w-[4.5rem] rounded px-2 py-0.5 ${value >= 0 ? 'bg-emerald-500/10' : 'bg-red-500/10'} ${tone(value)}`}>
    {signed(value)}
  </span>
)
const thrust = (v) => (v == null ? '—' : `${Math.round(v)}%`)
const thrustTone = (v) => (v == null ? 'text-gray-500' : v >= 100 ? 'text-emerald-400' : 'text-red-400')

function SectorRow({ row, divider }) {
  return (
    <tr className={divider ? 'border-t-2 border-gray-600' : 'border-t border-gray-700/60'}>
      <td className="px-4 py-2.5 text-gray-200">{row.name}</td>
      <td className={`${TD} ${tone(row.perf1d)}`}>{signed(row.perf1d)}</td>
      <td className={TD}><Rel value={row.rel} /></td>
      <td className={`${TD} ${thrustTone(row.rsThrust)}`}>{thrust(row.rsThrust)}</td>
    </tr>
  )
}

function Sectors({ sector, onExplore }) {
  const { top, bottom } = sector.rank
  return (
    <Panel title="Sector leadership" subtitle={`1M vs RSP · Universe data ${sector.date ?? '—'}`} onExplore={onExplore}>
      {!top.length ? <Empty>{sector.reason}</Empty> : (
        <>
          <table className="w-full text-sm">
            <HeadRow first="Sector" cols={['Session', '1M / RSP', 'Thrust']} />
            <tbody>
              {top.map((r) => <SectorRow key={r.symbol} row={r} />)}
              {bottom.map((r, i) => <SectorRow key={r.symbol} row={r} divider={i === 0} />)}
            </tbody>
          </table>
          <p className="mt-auto px-4 py-3 text-xs text-gray-500">Top four and bottom two by 1M strength</p>
        </>
      )}
    </Panel>
  )
}

// ── Industry ETFs (Theme Tracker) ────────────────────────────────────────────

function SessionExtreme({ label, row }) {
  if (!row) return null
  return (
    <div className="flex items-baseline gap-3 text-sm">
      <span className="w-32 text-xs text-gray-500">{label}</span>
      <span className="text-gray-200 truncate"><span className="font-mono">{row.symbol}</span> · {row.theme}</span>
      <span className={`ml-auto font-mono tabular-nums ${tone(row.perf1d)}`}>{signed(row.perf1d)}</span>
    </div>
  )
}

function Industries({ theme, onExplore }) {
  const { top, strongest, weakest } = theme.rank
  return (
    <Panel title="Industry ETFs" subtitle={`Top five by 1M vs RSP · Universe data ${theme.date ?? '—'}`} onExplore={onExplore}>
      {!top.length ? <Empty>{theme.reason}</Empty> : (
        <>
          <table className="w-full text-sm">
            <HeadRow first="Industry ETF" cols={['Session', '1M / RSP', 'Thrust']} />
            <tbody>
              {top.map((r) => (
                <tr key={r.symbol} className="border-t border-gray-700/60">
                  <td className="px-4 py-1.5">
                    <div className="font-mono text-gray-100">{r.symbol}</div>
                    <div className="text-xs text-gray-500">{r.theme}</div>
                  </td>
                  <td className={`${TD} ${tone(r.perf1d)}`}>{signed(r.perf1d)}</td>
                  <td className={TD}><Rel value={r.rel} /></td>
                  <td className={`${TD} ${thrustTone(r.rsThrust)}`}>{thrust(r.rsThrust)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-auto border-t border-gray-700 px-4 py-3 space-y-1">
            <SessionExtreme label="Session strongest" row={strongest} />
            <SessionExtreme label="Session weakest" row={weakest} />
          </div>
        </>
      )}
    </Panel>
  )
}

export function Panels({ breadth, sector, theme, onOpenTab }) {
  return (
    <div className="grid xl:grid-cols-3 gap-4">
      <Breadth    breadth={breadth} onExplore={() => onOpenTab('breadth')} />
      <Sectors    sector={sector}   onExplore={() => onOpenTab('sector-rs')} />
      <Industries theme={theme}     onExplore={() => onOpenTab('theme-tracker')} />
    </div>
  )
}
