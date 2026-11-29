/**
 * Commentary.jsx  —  "Commentary" tab
 * ------------------------------------
 * On-demand AI market read (OpenAI) framed by the user's playbook. Shows one
 * journal entry at a time (latest by default). Risk tier, traction, the
 * mean-reversion check and stop checks are computed in code (entry.computed);
 * the prose comes from the model (entry.result).
 *
 * Layout: a verdict hero (environment, playbook, risk tier, regime strip), then
 * flat prose on the left (narrative, evidence) beside data panels on the right
 * (mean-reversion check, what would change the call), themes, and open trades.
 * Ticker groups ("SMH  Semiconductors") come from entry.computed.labels.
 *
 * Data: useCommentary → GET /api/commentary, POST /api/commentary/generate.
 * Generating spends OpenAI credit, so it only runs on a click.
 */

import { useState } from 'react'
import { useCommentary } from '../../hooks/useCommentary'
import { splitSigned } from '../../lib/signedNumbers'

const fmtTime = (iso) => (iso
  ? new Date(iso).toLocaleString('en-US', {
      timeZone: 'America/New_York', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
    })
  : '—')
const fmtPct = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`)

// Tailwind needs literal class names, so every variant is spelled out.
const ENV = {
  weak:      { text: 'text-red-400',     fill: 'bg-red-500',     bar: 'border-red-500' },
  selective: { text: 'text-amber-400',   fill: 'bg-amber-400',   bar: 'border-amber-400' },
  strong:    { text: 'text-emerald-400', fill: 'bg-emerald-500', bar: 'border-emerald-500' },
}
const ENV_ORDER = ['weak', 'selective', 'strong']
const CYCLE_LABEL = { early: 'early cycle', mid: 'mid-cycle', late: 'late cycle' }
const PLAYBOOK_LABEL = {
  breakouts:         'Breakouts',
  ema_6_20_cross_5m: '6/20 EMA cross on the 5 minute chart',
  shorts:            'Shorts against the 50/200 SMA or 21 EMA',
  mean_reversion:    'Mean reversion',
}
const STATUS_CLS = {
  ok:      'bg-gray-700/60 text-gray-200 border-gray-600',
  watch:   'bg-amber-950/60 text-amber-300 border-amber-800/60',
  act:     'bg-red-950/60 text-red-300 border-red-900/60',
  unknown: 'bg-gray-800 text-gray-400 border-gray-700',
}
// The backend names the rule it applied (longs/shorts, under $10, cushioned). Entries saved before that fall back to the old wording.
const ruleLabel = (s) => s.ruleText ?? (s.mode === 'new' ? 'Low of day × 0.95' : 'Close under the 10/21 EMA')
const FOCUS ='focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400'

/**
 * Model prose with signed numbers coloured like the Breadth tab: +3.96% emerald, -0.22% red.
 * Only explicit signs are coloured (the prompt asks the model to sign every change); levels stay plain.
 */
function Rich({ text }) {
  return splitSigned(text).map((p, i) => (p.sign
    ? <span key={i} className={`font-mono tabular-nums ${p.sign === '+' ? 'text-emerald-400' : 'text-red-400'}`}>{p.text}</span>
    : p.text))
}

/** Mono symbol plus its minimal group name: "SMH - Semiconductors". */
function Tk({ symbol, labels, cls = 'text-gray-100' }) {
  const group = labels?.[symbol]
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span className={`font-mono font-bold ${cls}`}>{symbol}</span>
      {group && <span className="text-gray-400 font-normal"><span aria-hidden="true">- </span>{group}</span>}
    </span>
  )
}

function Section({ title, children }) {
  return (
    <section>
      <h2 className="text-xl font-semibold text-white mb-3">{title}</h2>
      {children}
    </section>
  )
}

function Panel({ title, children }) {
  return (
    <section className="bg-gray-800 rounded-xl border border-gray-700 p-6">
      <h2 className="text-xl font-semibold text-white mb-4">{title}</h2>
      {children}
    </section>
  )
}

/** Where today sits on the weak → strong scale. */
function RegimeStrip({ environment }) {
  return (
    <div role="img" aria-label={`Environment: ${environment}`} className="flex gap-1.5">
      {ENV_ORDER.map((k) => (
        <div
          key={k}
          className={`flex-1 rounded-md px-3 py-2 text-center text-[15px] ${
            k === environment ? `${ENV[k].fill} text-gray-900 font-semibold` : 'bg-gray-900/70 text-gray-500'
          }`}
        >
          {k}
        </div>
      ))}
    </div>
  )
}

const adrText = (u) => (u == null ? '—' : u >= 0 ? `${u} ADR below` : `${Math.abs(u)} ADR above`)

function Check({ met, label, value }) {
  return (
    <li className="flex items-baseline gap-3">
      <span className={`w-4 shrink-0 text-center font-mono ${met ? 'text-blue-300' : 'text-gray-500'}`} aria-hidden="true">
        {met ? '✓' : '○'}
      </span>
      <span className={met ? 'text-gray-100' : 'text-gray-400'}>
        {label}<span className="ml-2 font-mono text-gray-300">{value}</span>
        <span className="sr-only">{met ? ' (met)' : ' (not met)'}</span>
      </span>
    </li>
  )
}

function Themes({ items, labels, side }) {
  const up = side === 'leading'
  return (
    <div className={`border-t-2 pt-4 ${up ? 'border-emerald-500' : 'border-red-500'}`}>
      <h2 className="text-xl font-semibold text-white mb-3">{up ? 'Leading themes' : 'Fading themes'}</h2>
      <ul className="space-y-4">
        {items.map((t) => (
          <li key={t.symbol}>
            <div className="text-lg"><Tk symbol={t.symbol} labels={labels} cls={up ? 'text-emerald-400' : 'text-red-400'} /></div>
            <p className="mt-1 text-base leading-7 text-gray-300"><Rich text={t.reason} /></p>
          </li>
        ))}
      </ul>
    </div>
  )
}

function EntryView({ entry, liveLabels }) {
  const { result: r, computed: c } = entry
  const labels = { ...(c.labels ?? {}), ...liveLabels }
  const env = ENV[r.environment] ?? ENV.selective
  const notes = Object.fromEntries((r.openTrades ?? []).map((t) => [t.symbol, t]))

  return (
    <div className="space-y-8">
      {/* Verdict */}
      <section className={`bg-gray-800 rounded-xl border border-gray-700 border-l-4 ${env.bar} p-6 sm:p-8`}>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div>
            <p className={`text-4xl sm:text-5xl font-bold tracking-tight capitalize ${env.text}`}>
              {r.environment}<span className="text-gray-300 font-semibold normal-case whitespace-nowrap">, {CYCLE_LABEL[r.cyclePhase] ?? r.cyclePhase}</span>
            </p>
            <p className="mt-3 text-2xl sm:text-3xl font-semibold text-white leading-snug">
              {PLAYBOOK_LABEL[r.playbook.primary] ?? r.playbook.primary}
            </p>
            <p className="mt-4 text-[17px] leading-8 text-gray-200 max-w-[68ch]"><Rich text={r.playbook.why} /></p>
            <div className="mt-6 max-w-md"><RegimeStrip environment={r.environment} /></div>
            {r.changeSincePrevious && <p className="mt-5 text-base text-gray-400 italic"><Rich text={r.changeSincePrevious} /></p>}
          </div>

          <div className="lg:border-l lg:border-gray-700 lg:pl-8">
            <p className="text-base text-gray-400">Risk per trade</p>
            <p className="mt-1 text-4xl font-bold font-mono text-white">{c.riskTier}</p>
            <p className="mt-1 text-base text-gray-300">Stage 2 is {c.stage2Relevance === 'on' ? 'in play' : 'de-emphasised'}.</p>
            <p className="mt-6 text-lg font-semibold text-white">Traction is {c.traction.on ? 'on' : 'off'}</p>
            <p className="mt-1 text-base leading-7 text-gray-300"><Rich text={r.tractionSummary} /></p>
            <ul className="mt-4 space-y-2">
              {c.traction.signals.map((s) => (
                <li key={s.name} className="flex items-baseline gap-3 text-[15px] text-gray-400">
                  <span className={`w-4 shrink-0 text-center font-mono ${s.value === true ? 'text-blue-300' : 'text-gray-500'}`} aria-hidden="true">
                    {s.value === true ? '✓' : s.value === false ? '✗' : '–'}
                  </span>
                  {s.name}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {c.warnings.length > 0 && (
        <div className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-5 py-3">
          {c.warnings.map((w) => <p key={w} className="text-base text-amber-300">{w}</p>)}
        </div>
      )}

      {/* Prose beside data panels */}
      <div className="grid gap-10 xl:grid-cols-12">
        <div className="space-y-10 xl:col-span-7">
          <Section title="Narrative">
            <p className="text-[17px] leading-8 text-gray-200 max-w-[68ch] whitespace-pre-line"><Rich text={r.narrative} /></p>
          </Section>
          <Section title="Evidence">
            <ul className="space-y-3 list-disc pl-6 marker:text-gray-500 max-w-[68ch]">
              {r.evidence.map((e, i) => <li key={`${i}-${e}`} className="text-[17px] leading-8 text-gray-200"><Rich text={e} /></li>)}
            </ul>
          </Section>
        </div>

        <div className="space-y-6 xl:col-span-5">
          <Panel title="Mean-reversion check">
            <div className="space-y-6">
              {c.meanReversion.map((m) => (
                <div key={m.symbol}>
                  <div className="flex items-baseline justify-between mb-2">
                    <span className="text-lg font-mono font-bold text-gray-100">{m.symbol}</span>
                    <span className={`text-base font-semibold ${m.met ? 'text-blue-300' : 'text-gray-400'}`}>
                      {m.met ? 'Set up' : 'Not set up'}
                    </span>
                  </div>
                  <ul className="space-y-2 text-base">
                    <Check met={m.breadth.met} label="Breadth washed out"
                      value={`20d ${m.breadth.pctAbove20d ?? '—'}%, 50d ${m.breadth.pctAbove50d ?? '—'}%`} />
                    <Check met={m.downDays.met} label="Down on volume"
                      value={`${m.downDays.streak ?? '—'} sessions`} />
                    <Check met={m.belowEma8.met} label="Distance from the 8 EMA"
                      value={adrText(m.belowEma8.adrUnits)} />
                  </ul>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="What would change the call">
            <ul className="space-y-3 list-disc pl-6 marker:text-gray-500">
              {r.flipTriggers.map((f, i) => <li key={`${i}-${f}`} className="text-base leading-7 text-gray-200"><Rich text={f} /></li>)}
            </ul>
          </Panel>
        </div>
      </div>

      {/* Themes */}
      <div className="grid gap-10 md:grid-cols-2">
        <Themes items={r.themes.leading} labels={labels} side="leading" />
        <Themes items={r.themes.fading}  labels={labels} side="fading" />
      </div>

      {/* Open trades */}
      <Panel title="Open trades against the playbook">
        {c.stops.length === 0 ? (
          <p className="text-base text-gray-400">No open positions in the Trade Log.</p>
        ) : (
          <>
          <ul className="md:hidden space-y-5">
            {c.stops.map((s) => {
              const note = notes[s.symbol]
              const status = s.status === 'act' ? 'act' : (note?.status ?? s.status)
              return (
                <li key={s.symbol} className="border-t border-gray-700 pt-4 first:border-t-0 first:pt-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <div>
                      <div className="text-lg font-mono font-bold text-gray-100">{s.symbol}</div>
                      {labels[s.symbol] && <div className="text-[15px] text-gray-400">{labels[s.symbol]}</div>}
                    </div>
                    <div className="text-right">
                      <div className={`font-mono tabular-nums ${s.unrealizedPct == null ? 'text-gray-400' : s.unrealizedPct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{fmtPct(s.unrealizedPct)}</div>
                      <div className="text-[15px] text-gray-400">{s.daysHeld ?? '—'} days held</div>
                    </div>
                  </div>
                  <p className="mt-2 text-[15px] text-gray-300">
                    {ruleLabel(s)}{s.mode === 'new' && s.ruleStop != null ? ` = ${s.ruleStop}` : ''}
                  </p>
                  <div className="mt-2">
                    <span className={`inline-block rounded-md border px-2.5 py-0.5 text-[15px] font-medium ${STATUS_CLS[status] ?? STATUS_CLS.unknown}`}>{status}</span>
                    <span className="ml-2 text-[15px] text-gray-400">{s.note}</span>
                  </div>
                  {note?.note && <p className="mt-2 text-[15px] leading-6 text-gray-300"><Rich text={note.note} /></p>}
                </li>
              )
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto -mx-2">
            <table className="w-full text-base">
              <thead>
                <tr className="text-left text-[15px] text-gray-400">
                  <th scope="col" className="px-2 pb-3 font-medium">Ticker</th>
                  <th scope="col" className="px-2 pb-3 font-medium">P/L</th>
                  <th scope="col" className="px-2 pb-3 font-medium">Days held</th>
                  <th scope="col" className="px-2 pb-3 font-medium">Stop rule</th>
                  <th scope="col" className="px-2 pb-3 font-medium">Check</th>
                  <th scope="col" className="px-2 pb-3 font-medium">Model note</th>
                </tr>
              </thead>
              <tbody>
                {c.stops.map((s) => {
                  const note = notes[s.symbol]
                  const status = s.status === 'act' ? 'act' : (note?.status ?? s.status)
                  return (
                    <tr key={s.symbol} className="border-t border-gray-700 align-top">
                      <td className="px-2 py-4 min-w-[9rem]">
                        <div className="text-lg font-mono font-bold text-gray-100">{s.symbol}</div>
                        {labels[s.symbol] && <div className="text-[15px] text-gray-400">{labels[s.symbol]}</div>}
                      </td>
                      <td className={`px-2 py-4 font-mono tabular-nums ${
                        s.unrealizedPct == null ? 'text-gray-400' : s.unrealizedPct >= 0 ? 'text-emerald-400' : 'text-red-400'
                      }`}>{fmtPct(s.unrealizedPct)}</td>
                      <td className="px-2 py-4 font-mono tabular-nums text-gray-300">{s.daysHeld ?? '—'}</td>
                      <td className="px-2 py-4 text-gray-300 min-w-[11rem]">
                        {ruleLabel(s)}
                        {s.mode === 'new' && s.ruleStop != null && <span className="font-mono text-gray-100"> = {s.ruleStop}</span>}
                      </td>
                      <td className="px-2 py-4 min-w-[14rem]">
                        <span className={`inline-block rounded-md border px-2.5 py-0.5 text-[15px] font-medium ${STATUS_CLS[status] ?? STATUS_CLS.unknown}`}>
                          {status}
                        </span>
                        <div className="mt-1.5 text-[15px] leading-6 text-gray-400">{s.note}</div>
                      </td>
                      <td className="px-2 py-4 text-[15px] leading-6 text-gray-300 min-w-[12rem]">{note?.note ? <Rich text={note.note} /> : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Panel>
    </div>
  )
}

export function Commentary() {
  const { journal, freshness, labels, journalError, loading, generating, error, generate } = useCommentary()
  const [selectedId, setSelectedId] = useState(null)
  const entry = journal.find((e) => e.id === selectedId) ?? journal[0] ?? null
  const stale = !!freshness?.pricesStale

  const onGenerate = async () => {
    const created = await generate({ staleOverride: stale })
    if (created) setSelectedId(created.id)
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Commentary</h1>
          <p className="mt-1 text-base text-gray-400">
            A market read framed by your playbook.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {journal.length > 0 && (
            <select
              value={entry?.id ?? ''}
              onChange={(e) => setSelectedId(e.target.value)}
              aria-label="Past commentary"
              className={`px-3 py-2.5 text-base bg-gray-800 border border-gray-700 rounded-lg text-gray-100 ${FOCUS}`}
            >
              {journal.map((e) => (
                <option key={e.id} value={e.id}>
                  {fmtTime(e.generatedAt)}{e.staleOverride ? ' (stale data)' : ''}
                </option>
              ))}
            </select>
          )}
          <button
            onClick={onGenerate}
            disabled={generating || loading || !!journalError}
            className={`px-5 py-2.5 rounded-lg text-base font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS} ${
              stale
                ? 'bg-gray-800 border border-amber-700 text-amber-300 hover:bg-gray-700'
                : 'bg-blue-600 hover:bg-blue-500 text-white'
            }`}
          >
            {generating ? 'Generating… (10–30 s)' : stale ? 'Generate anyway' : 'Generate'}
          </button>
        </div>
      </div>

      {/* Freshness gate */}
      {stale && (
        <div className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-5 py-4">
          <p className="text-base text-amber-300">
            Prices were last updated {fmtTime(freshness.pricesAsOf)}, before the {freshness.lastSession} close. Refresh before generating.
          </p>
          <p className="text-[15px] text-amber-400/80 mt-1">
            On the Universe tab, Quick Refresh updates prices in about 30 s. SMAs, ATR% and RS only update on the full Universe Data pull (15–20 min).
          </p>
        </div>
      )}

      {journalError && (
        <div className="bg-red-950/50 border border-red-900 rounded-lg px-5 py-4">
          <span className="text-red-400 text-base font-mono">
            backend/cache/commentary.json could not be read ({journalError}). Generation is disabled so the file isn't overwritten.
          </span>
        </div>
      )}

      {error && (
        <div className="bg-red-950/50 border border-red-900 rounded-lg px-5 py-4">
          <span className="text-red-400 text-base font-mono">{error}</span>
        </div>
      )}

      {loading && journal.length === 0 && (
        <div className="space-y-4">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="h-28 rounded-xl border border-gray-800 bg-gray-800 animate-pulse" style={{ opacity: 1 - i * 0.15 }} />
          ))}
        </div>
      )}

      {!loading && !error && !entry && (
        <div className="flex flex-col items-center justify-center py-20 text-center bg-gray-800 rounded-xl border border-gray-700">
          <p className="text-xl font-semibold text-gray-100">No commentary yet</p>
          <p className="text-base text-gray-400 mt-2">Click Generate for your first market read. It uses OpenAI credit.</p>
        </div>
      )}

      {entry && (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-[15px] text-gray-400 -mt-3">
            <span>Generated {fmtTime(entry.generatedAt)}</span>
            <span>Based on prices from {fmtTime(entry.dataAsOf)}</span>
            <span className="font-mono">{entry.model}</span>
            {entry.staleOverride && <span className="text-amber-400">Generated on stale data</span>}
          </div>
          <EntryView entry={entry} liveLabels={labels} />
        </>
      )}
    </div>
  )
}
