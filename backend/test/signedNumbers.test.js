import { test } from 'node:test'
import assert from 'node:assert/strict'
// Pure helper from the frontend (no JSX, no imports) — tested here with the existing `node --test` runner.
import { splitSigned } from '../../frontend/src/lib/signedNumbers.js'

const signed = (text) => splitSigned(text).filter((p) => p.sign).map((p) => `${p.sign}${p.text}`)

test('colours explicitly signed numbers and percentages', () => {
  assert.deepEqual(signed("SPY's weekly return was -0.22%, QQQ +0.8%."), ['--0.22%', '++0.8%'])
  assert.deepEqual(signed('last 10 closed positions netted -2033.74'), ['--2033.74'])
  assert.deepEqual(signed('P/L +1,234 on the day'), ['++1,234'])
  assert.deepEqual(signed('down (−1.2%) on volume'), ['-−1.2%'])   // input uses U+2212; sign '-' + text '−1.2%'
})

test('leaves unsigned numbers, ranges, dates and hyphenated words alone', () => {
  for (const text of [
    'QQQ gained 0.8% and finished the week up',
    'only 24.6% are above the 50-day average',
    'risk stays at 0.5-1%', 'risk stays at 0.5–1%',
    'prices as of 2026-10-02', 'mid-cycle consolidation', 'a 20-day and 50-day average',
  ]) assert.deepEqual(signed(text), [], text)
})

test('splitSigned round-trips the original text', () => {
  const text = 'SMH +3.96% weekly, MJ -9.21% weekly, 50-day intact.'
  assert.equal(splitSigned(text).map((p) => p.text).join(''), text)
})

test('tolerates empty and non-string input', () => {
  assert.deepEqual(splitSigned(''), [])
  assert.deepEqual(splitSigned(null), [])
})
