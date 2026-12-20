// The three summary boxes at the top of Macro Overview: checklist, leadership, MA breadth.
import { asOfDate } from '../../lib/macroStats'

const BOX = 'bg-gray-800 border border-gray-700 rounded-xl p-4 flex flex-col'
const signed = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`)
const tone = (v) => (v == null ? 'text-gray-500' : v >= 0 ? 'text-emerald-400' : 'text-red-400')

const MARKS = {
  true:  { label: 'pass',    color: 'text-emerald-400', path: 'M3.5 8.5l3 3 6-7' },
  false: { label: 'fail',    color: 'text-red-400',     path: 'M4.5 4.5l7 7M11.5 4.5l-7 7' },
  null:  { label: 'unknown', color: 'text-gray-500',    path: 'M4 8h8' },
}

function Mark({ pass }) {
  const mark = MARKS[pass]
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={mark.label} className={`shrink-0 ${mark.color}`}>
      <path d={mark.path} />
    </svg>
  )
}

function Checklist({ checks }) {
  return (
    <section className={BOX}>
      <h2 className="text-sm font-semibold text-gray-300">
        Checklist {checks?.items && <span className="tabular-nums text-white">{checks.score}/{checks.items.length}</span>}
      </h2>
      {!checks?.items ? (
        <p className="mt-3 text-sm text-gray-500">{checks === undefined ? 'Loading…' : '— Checklist unavailable. Restart the backend if it is out of date.'}</p>
      ) : (
        <>
          <ul className="mt-3 space-y-1.5">
            {checks.items.map((item) => (
              <li key={item.id} className="flex items-center gap-2 text-sm">
                <Mark pass={item.pass} />
                <span className="text-gray-200">{item.label}</span>
                {item.detail && <span className="ml-auto text-xs text-gray-500 tabular-nums text-right">{item.detail}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-auto pt-3 text-xs text-gray-500">
            Index bars to {checks.asOf ?? '—'} · trade prices from {asOfDate(checks.pricesAsOf) ?? '—'}
          </p>
        </>
      )}
    </section>
  )
}

function Leadership({ leader, date, reason }) {
  return (
    <section className={BOX}>
      <h2 className="text-sm font-semibold text-gray-300">Leadership</h2>
      {!leader ? (
        <p className="mt-3 text-sm text-gray-500">— {reason}</p>
      ) : (
        <>
          <p className="mt-3 text-2xl font-bold text-white">
            <span className="font-mono">{leader.symbol}</span> · {leader.theme}
          </p>
          <p className={`mt-2 text-sm font-medium tabular-nums ${tone(leader.rel)}`}>{signed(leader.rel)} vs RSP over 1M</p>
          <p className="mt-1 text-sm text-gray-400 tabular-nums">Today <span className={tone(leader.perf1d)}>{signed(leader.perf1d)}</span></p>
          <p className="mt-auto pt-3 text-xs text-gray-500">Universe data {date ?? '—'}</p>
        </>
      )}
    </section>
  )
}

const AVERAGES = [['5-day', 's5fd'], ['20-day', 's5tw'], ['50-day', 's5fi'], ['200-day', 's5th']]

function MaBreadth({ maBreadth }) {
  return (
    <section className={BOX}>
      <h2 className="text-sm font-semibold text-gray-300">MA Breadth</h2>
      {!maBreadth ? (
        <p className="mt-3 text-sm text-gray-500">— {maBreadth === undefined ? 'Loading…' : 'Run a Universe refresh'}</p>
      ) : (
        <>
          <ul className="mt-3 space-y-2">
            {AVERAGES.map(([label, key]) => (
              <li key={key} className="flex items-center gap-3 text-sm">
                <span className="w-32 shrink-0 whitespace-nowrap text-gray-400">% above {label}</span>
                <span className="relative flex-1 h-1.5 rounded-full bg-gray-700 overflow-hidden" aria-hidden="true">
                  <span className="absolute inset-y-0 left-0 bg-gray-400" style={{ width: `${maBreadth[key] ?? 0}%` }} />
                </span>
                <span className="w-14 text-right font-mono font-semibold text-white tabular-nums">
                  {maBreadth[key] == null ? '—' : `${maBreadth[key].toFixed(1)}%`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-auto pt-3 text-xs text-gray-500">S&amp;P 500 · Universe data {asOfDate(maBreadth.updatedAt) ?? '—'}</p>
        </>
      )}
    </section>
  )
}

export function TopBoxes({ checks, leader, leaderDate, leaderReason, maBreadth }) {
  return (
    <div className="grid lg:grid-cols-3 gap-4">
      <Checklist checks={checks} />
      <Leadership leader={leader} date={leaderDate} reason={leaderReason} />
      <MaBreadth maBreadth={maBreadth} />
    </div>
  )
}
