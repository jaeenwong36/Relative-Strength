import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createQueue } from '../src/lib/fetchQueue.js'

test('never more than max in flight; a rejection frees its slot', async () => {
  const run = createQueue(4)
  let live = 0, peak = 0
  const job = (i) => run(async () => {
    peak = Math.max(peak, ++live)
    await new Promise((r) => setTimeout(r, 5))
    live--
    if (i % 3 === 0) throw new Error('x')
    return i
  })
  const out = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => job(i)))
  assert.equal(peak, 4)
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 8)
})
