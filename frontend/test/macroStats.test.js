import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asOfDate, perf1mPct, relPerf1m, atrIndex, rankSectors, rankThemes, panelReason } from '../src/lib/macroStats.js'

const bars = (closes, start = '2026-01-05') => closes.map((c, i) => ({
  time: Date.parse(`${start}T05:00:00Z`) / 1000 + i * 86400, high: c + 1, low: c - 1, close: c,
}))
const month = (a, b) => bars([a, ...Array(20).fill(a), b])   // 22 bars

test('asOfDate: after the open is that day, pre-market is the day before', () => {
  assert.equal(asOfDate('2026-12-18T21:30:00Z'), '2026-12-18')
  assert.equal(asOfDate('2026-12-20T13:44:00Z'), '2026-12-19')   // 08:44 ET
})

test('perf1mPct: 21 sessions back, null when short, honours asOf', () => {
  assert.equal(Math.round(perf1mPct(month(100, 110))), 10)
  assert.equal(perf1mPct(bars(Array(21).fill(1))), null)
  assert.equal(Math.round(perf1mPct([...month(100, 110), ...bars([500], '2026-03-01')], '2026-01-26')), 10)
})

test('relPerf1m: difference in points, aligned by date', () => {
  assert.equal(Math.round(relPerf1m(month(100, 110), month(100, 104))), 6)
  assert.equal(relPerf1m(month(100, 104), month(100, 104)), 0)
  // the asset trades one day longer than RSP (crypto weekend): the extra bar is ignored
  assert.equal(Math.round(relPerf1m([...month(100, 110), ...bars([999], '2026-01-27')], month(100, 104))), 6)
})

test('atrIndex: flat is 0, a jump matches the Ext formula, short history null', () => {
  assert.equal(atrIndex(bars(Array(60).fill(100))), 0)
  assert.ok(Math.abs(atrIndex(bars([...Array(59).fill(100), 110])) - 4.0708) < 0.001)
  assert.equal(atrIndex(bars(Array(49).fill(100))), null)
})

const row = (symbol, perf1m, perf1d = 0) => ({ symbol, perf1m, perf1d })

test('rankSectors: top 4, bottom 2, SPY and missing values left out', () => {
  const s = Object.fromEntries([row('SPY', 99), row('A', 8), row('B', 6), row('C', 4), row('D', 2),
    row('E', 0), row('F', -2), row('G', -4), row('H', null)].map((r) => [r.symbol, r]))
  const { top, bottom } = rankSectors(s, 1)
  assert.deepEqual(top.map((r) => r.symbol), ['A', 'B', 'C', 'D'])
  assert.deepEqual(bottom.map((r) => r.symbol), ['F', 'G'])
  assert.equal(top[0].rel, 7)
})

test('rankThemes: top 5, leader, today strongest and weakest', () => {
  const t = Object.fromEntries([row('A', 8, -3), row('B', 6, 5), row('C', 4), row('D', 2), row('E', 1), row('F', 0)]
    .map((r) => [r.symbol, r]))
  const res = rankThemes(t, 0)
  assert.equal(res.top.length, 5)
  assert.equal(res.best.symbol, 'A')
  assert.equal(res.strongest.symbol, 'B')
  assert.equal(res.weakest.symbol, 'A')
  assert.equal(rankThemes({}, 0).best, null)
})

test('rankings are empty when RSP is unknown', () => {
  const t = { A: row('A', 8) }
  assert.deepEqual(rankSectors(t, null), { top: [], bottom: [] })
  assert.equal(rankThemes(t, null).best, null)
})

test('relPerf1m: a card one session behind RSP is compared over its own dates', () => {
  const rsp = bars(Array.from({ length: 30 }, (_, i) => 100 + i))
  assert.equal(relPerf1m(rsp.slice(0, -1), rsp), 0)
})

test('relPerf1m: bars stamped at UTC or Hong Kong midnight keep their own trading date', () => {
  const closes = [100, ...Array(20).fill(150), 110]
  const stamped = (offset) => bars(closes).map((b, i) => ({
    ...b, time: Date.parse(`${new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10)}T00:00:00${offset}`) / 1000,
  }))
  for (const offset of ['Z', '+08:00']) {
    assert.equal(Math.round(relPerf1m(stamped(offset), month(100, 104))), 6, offset)
  }
})

test('panelReason: loading, missing data and missing RSP read differently', () => {
  assert.equal(panelReason(undefined, [], 1), 'Loading…')
  assert.equal(panelReason(null, [], 1), 'Run a Universe refresh')
  assert.equal(panelReason({}, undefined, null), 'Loading…')
  assert.equal(panelReason({}, null, null), 'No RSP prices from Yahoo')
  assert.equal(panelReason({}, [], null), 'No RSP prices for that date')
  assert.equal(panelReason({}, [], 1), 'Nothing to rank')
})
