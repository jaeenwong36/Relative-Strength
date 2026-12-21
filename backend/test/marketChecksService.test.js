import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getMarketChecks } from '../services/marketChecksService.js'

const DAY = 86400
const bars = (closes, start = '2026-01-05', step = 1) => closes.map((c, i) => ({
  time: Date.parse(`${start}T05:00:00Z`) / 1000 + i * step * DAY, open: c, high: c + 1, low: c - 1, close: c,
}))
const up = (n) => Array.from({ length: n }, (_, i) => 100 + i)
const trade = (exit, { date = '2026-03-02', stop = 90, symbol = 'AAA' } = {}) => ({
  symbol, direction: 'long', stopLoss: stop, initialStopLoss: stop,
  actions: [
    { type: 'add', date, price: 100, shares: 10 },
    ...(exit == null ? [] : [{ type: 'close', date, price: exit, shares: 10 }]),
  ],
})

const NOW = new Date('2026-12-21T15:00:00Z')
const fresh = (interval) => interval === '1w'
  ? { data: bars(up(30), '2026-06-01', 7) }
  : { data: bars(up(60), '2026-10-22') }          // last bar 2026-12-20
const run = (over = {}) => getMarketChecks({
  now: NOW, fetchBars: async (_s, i) => fresh(i), trades: [], stocks: {}, pricesAt: null, ...over,
})
const byId = (res) => Object.fromEntries(res.items.map((i) => [i.id, i]))

test('rising market with no trades: 4 passes, trades unknown', async () => {
  const res = await run()
  assert.equal(res.score, 4)
  assert.equal(res.asOf, '2026-12-20')
  assert.deepEqual(res.items.map((i) => i.id), ['spy-daily', 'qqq-daily', 'spy-weekly', 'qqq-weekly', 'trades'])
  assert.equal(byId(res).trades.pass, null)
  assert.equal(byId(res).trades.detail, 'only 0 meaningful trades')
})

test('a failed or stale fetch greys that symbol only', async () => {
  const failed = byId(await run({ fetchBars: async (s, i) => { if (s === 'QQQ') throw new Error('x'); return fresh(i) } }))
  assert.equal(failed['qqq-daily'].pass, null)
  assert.equal(failed['qqq-weekly'].detail, 'Yahoo unavailable')
  assert.equal(failed['spy-daily'].pass, true)
  const stale = await run({ fetchBars: async (_s, i) => ({ ...fresh(i), stale: true }) })
  assert.equal(stale.score, 0)
})

test('old daily bars are never a tick', async () => {
  const res = await run({ fetchBars: async (_s, i) => i === '1w' ? fresh(i) : { data: bars(up(60), '2026-10-01') } })
  assert.equal(res.score, 0)
  assert.equal(byId(res)['spy-weekly'].detail, 'price data is old')
})

test('open trade priced from the Universe store without a fetch', async () => {
  const asked = []
  await run({ trades: [trade(null)], stocks: { AAA: { price: 120 } },
    fetchBars: async (s, i) => { asked.push(s); return fresh(i) } })
  assert.ok(!asked.includes('AAA'))
})

test('after a rate limit no more price fetches are made', async () => {
  const asked = []
  await run({ trades: [trade(null, { symbol: 'AAA' }), trade(null, { symbol: 'BBB' })],
    fetchBars: async (s, i) => { asked.push(s); if (s === 'AAA') throw new Error('Too Many Requests'); return fresh(i) } })
  assert.ok(asked.includes('AAA'))
  assert.ok(!asked.includes('BBB'))
})

test('open trades count toward the 20 once a price is found', async () => {
  const trades = Array.from({ length: 20 }, () => trade(null))
  const res = await run({ trades, stocks: { AAA: { price: 120 } } })
  assert.equal(byId(res).trades.pass, true)
  assert.equal(byId(res).trades.detail, '20 of 20')
})

test('a weekly series that lags the daily bars is not ticked', async () => {
  const res = byId(await run({ fetchBars: async (_s, i) => i === '1w' ? { data: bars(up(30), '2026-05-04', 7) } : fresh(i) }))
  assert.equal(res['spy-weekly'].pass, null)
  assert.equal(res['spy-weekly'].detail, 'price data is old')
  assert.equal(res['spy-daily'].pass, true)
})

test('old bars served because of a rate limit also stop further price fetches', async () => {
  const asked = []
  await run({ trades: [trade(null, { symbol: 'AAA' }), trade(null, { symbol: 'BBB' })],
    fetchBars: async (s, i) => {
      asked.push(s)
      return s === 'AAA' ? { ...fresh(i), stale: true, error: 'Too Many Requests' } : fresh(i)
    } })
  assert.ok(!asked.includes('BBB'))
})
