import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toBars, viewBars, BAR_SIZES } from '../src/lib/breadthBars.js'

const row = (date, up4Today, ratio5Day) => ({ date, perf: { up4Today, down4Today: 1, ratio5Day } })
// Thu, Fri, then Mon and Tue of the next week, then a new quarter and year.
const rows = [
  row('2025-12-18', 10, 1.0), row('2025-12-19', 20, 1.1),
  row('2025-12-22', 30, 1.2), row('2025-12-23', 40, null),
  row('2026-01-02', 50, 2.0),
]
const pick = (size) => toBars(rows, size).map(b => [b.date, b.up4Today, b.ratio5Day])

test('1D keeps every day', () => {
  assert.equal(toBars(rows, '1D').length, 5)
})

test('1W: daily 4% moves are added up, other values are the last one known, dated by the last day', () => {
  assert.deepEqual(pick('1W'), [['2025-12-19', 30, 1.1], ['2025-12-23', 70, 1.2], ['2026-01-02', 50, 2.0]])
})

test('1M groups by calendar month', () => {
  assert.deepEqual(pick('1M'), [['2025-12-23', 100, 1.2], ['2026-01-02', 50, 2.0]])
})

test('each view shows its own span: 1 year of days, 2 of weeks, 5 of months, newest kept', () => {
  assert.deepEqual(BAR_SIZES, ['1D', '1W', '1M'])
  // every day of 2019-2026
  const long = Array.from({ length: 2922 }, (_, i) =>
    row(new Date(Date.UTC(2019, 0, 1 + i)).toISOString().slice(0, 10), 1, 1))
  assert.deepEqual(BAR_SIZES.map((s) => viewBars(long, s).length), [252, 104, 60])
  assert.equal(viewBars(long, '1M').at(-1).date, long.at(-1).date)
  assert.equal(viewBars(long, '1M')[0].up4Today, 31)   // the oldest bar is a whole month
})

test('a count nobody reported stays empty, not zero', () => {
  assert.equal(toBars([row('2026-01-02', null, 1)], '1W')[0].up4Today, null)
})
