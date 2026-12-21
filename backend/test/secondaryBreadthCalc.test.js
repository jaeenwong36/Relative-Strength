import { test } from 'node:test'
import assert from 'node:assert/strict'
import { missingYears, mergeHistory } from '../services/secondaryBreadthCalc.js'

const row = (date, up = 1) => ({ date, perf: { up4Today: up } })

test('missingYears: the five years before the latest one, minus the ones held', () => {
  assert.deepEqual(missingYears([], '2026-12-18'), ['2021', '2022', '2023', '2024', '2025'])
  assert.deepEqual(missingYears(['2021', '2023', '2024'], '2026-12-18'), ['2022', '2025'])
  assert.deepEqual(missingYears([], undefined), [])
})

test('mergeHistory: oldest first, a year tab only supplies its own year, current data wins', () => {
  const archive = {
    2015: [row('2015-01-02'), row('2014-12-31', 9)],   // tail of the year before: ignored
    2014: [row('2014-12-31', 2)],
  }
  const current = [row('2015-01-02', 7), row('not a date')]
  assert.deepEqual(mergeHistory(archive, current), [row('2014-12-31', 2), row('2015-01-02', 7)])
})
