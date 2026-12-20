import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emaCross, weeklySlope, isStale, tradeR, recentTradeCheck } from '../services/marketChecksCalc.js'

const DAY = 86400
const bars = (closes, start = '2026-01-05', step = 1) => closes.map((c, i) => ({
  time: Date.parse(`${start}T05:00:00Z`) / 1000 + i * step * DAY, open: c, high: c + 1, low: c - 1, close: c,
}))
const up = (n) => Array.from({ length: n }, (_, i) => 100 + i)
const trade = (exit, { date = '2026-03-02', stop = 90, initial = stop, symbol = 'AAA', direction = 'long' } = {}) => ({
  symbol, direction, stopLoss: stop, initialStopLoss: initial,
  actions: [
    { type: 'add', date, price: 100, shares: 10 },
    ...(exit == null ? [] : [{ type: 'close', date, price: exit, shares: 10 }]),
  ],
})

test('emaCross: rising true, falling false, short history null', () => {
  assert.equal(emaCross(bars(up(60))), true)
  assert.equal(emaCross(bars(up(60).reverse())), false)
  assert.equal(emaCross(bars(up(20))), null)
})

test('weeklySlope: rising, falling, short history', () => {
  assert.equal(weeklySlope(bars(up(30), '2026-01-05', 7)), true)
  assert.equal(weeklySlope(bars(up(30).reverse(), '2026-01-05', 7)), false)
  assert.equal(weeklySlope(bars(up(21), '2026-01-05', 7)), null)
})

test('weeklySlope: an extra row in the current week replaces that week', () => {
  const weekly = bars(up(30), '2026-01-05', 7)
  const extra = { ...weekly.at(-1), time: weekly.at(-1).time + DAY, close: 1 }
  assert.equal(weeklySlope([...weekly, extra]), false)
})

test('isStale: 3 days old is fresh, 10 days old is stale, empty is stale', () => {
  assert.equal(isStale(bars([1], '2026-12-18'), new Date('2026-12-21T15:00:00Z')), false)
  assert.equal(isStale(bars([1], '2026-12-11'), new Date('2026-12-21T15:00:00Z')), true)
  assert.equal(isStale([], new Date()), true)
})

test('tradeR: closed long, open trade, short', () => {
  assert.equal(tradeR(trade(106), null, '2026-04-01').r, 0.6)
  assert.equal(tradeR(trade(null), 95, '2026-04-01').r, -0.5)
  assert.equal(tradeR(trade(94, { stop: 110, direction: 'short' }), null, '2026-04-01').r, 0.6)
})

test('tradeR: blank or zero initial SL, or an open trade without a price, has no R', () => {
  assert.equal(tradeR(trade(106, { initial: '' }), null, '2026-04-01'), null)
  assert.equal(tradeR(trade(106, { initial: 0 }), null, '2026-04-01'), null)
  assert.equal(tradeR(trade(null), null, '2026-04-01'), null)
})

test('tradeR: falls back to stopLoss only when initialStopLoss is absent', () => {
  const t = trade(106); delete t.initialStopLoss
  assert.equal(tradeR(t, null, '2026-04-01').r, 0.6)
})

const many = (n, exit, date) => Array.from({ length: n }, () => trade(exit, { date }))

test('recentTradeCheck: 9 winners of 20 passes, 8 fails', () => {
  assert.deepEqual(recentTradeCheck([...many(9, 110), ...many(11, 90)], {}, '2026-04-01'), { pass: true, winners: 9, sample: 20 })
  assert.equal(recentTradeCheck([...many(8, 110), ...many(12, 90)], {}, '2026-04-01').pass, false)
})

test('recentTradeCheck: scratches are skipped and it reaches further back, newest entry first', () => {
  const list = [
    ...many(10, 110, '2026-01-05'),        // oldest, listed first on purpose
    ...many(5, 102, '2026-03-20'),         // +0.2R scratches
    ...many(20, 90, '2026-03-10'),         // the 20 newest meaningful trades, all losers
  ]
  assert.deepEqual(recentTradeCheck(list, {}, '2026-04-01'), { pass: false, winners: 0, sample: 20 })
})

test('recentTradeCheck: fewer than 20 meaningful trades is unknown', () => {
  assert.deepEqual(recentTradeCheck(many(19, 110), {}, '2026-04-01'), { pass: null, winners: 19, sample: 19 })
})
