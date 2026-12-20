/**
 * marketChecksService.js
 * ----------------------
 * The five-point checklist on Macro Overview. No data of its own: index bars from
 * chartDataService, trades from the Trade Log, prices from the Universe store.
 * The rules live in marketChecksCalc.js.
 *
 * A check that can't be trusted (fetch failed, cached-old or too few bars) is
 * pass: null with a reason — never a tick.
 */
import { getChartData }                    from './chartDataService.js'
import { getTrades }                       from './tradeLogService.js'
import { getStocksMap, getDataFetchedAt }  from './universeService.js'
import { num, nyParts, summarizeTrade, isRateLimitError } from './commentaryCalc.js'
import { emaCross, weeklySlope, weekOf, isStale, recentTradeCheck, TRADE_SAMPLE, MIN_WINNERS } from './marketChecksCalc.js'

const SYMBOLS = ['SPY', 'QQQ']

export async function getMarketChecks({
  now = new Date(), fetchBars = getChartData, trades = getTrades(),
  stocks = getStocksMap(), pricesAt = getDataFetchedAt(),
} = {}) {
  const today = nyParts(now).date
  let rateLimited = false

  // null = nothing usable (failed, or an old cache served because Yahoo failed)
  async function load(symbol, interval) {
    try {
      const { data, stale, error } = await fetchBars(symbol, interval)
      if (stale && isRateLimitError(error)) rateLimited = true   // a rate limit can come back as old bars
      return !stale && data?.length ? data : null
    } catch (err) {
      if (isRateLimitError(err)) rateLimited = true
      console.warn(`[market-checks] ${symbol} ${interval}:`, err.message)
      return null
    }
  }

  // Sequential on purpose: each cache miss is one yfinance call.
  const index = []
  for (const symbol of SYMBOLS) {
    index.push({ symbol, daily: await load(symbol, '1d'), weekly: await load(symbol, '1w') })
  }

  const item = (id, label, rule, bars, daily) => {
    // The daily bars also vouch for the weekly ones: a weekly bar is dated Monday, so it can't show its own age.
    const lagging = () => weekOf(bars.at(-1)) < weekOf(daily.at(-1))   // weekly series missing this week
    const reason = !bars || !daily ? 'Yahoo unavailable' : isStale(daily, now) || lagging() ? 'price data is old' : null
    const pass = reason ? null : rule(bars)
    return { id, label, pass, detail: reason ?? (pass == null ? 'not enough price history' : null) }
  }

  const items = [
    ...index.map(({ symbol, daily }) =>
      item(`${symbol.toLowerCase()}-daily`, `${symbol} 9 EMA above 21 EMA (daily)`, emaCross, daily, daily)),
    ...index.map(({ symbol, daily, weekly }) =>
      item(`${symbol.toLowerCase()}-weekly`, `${symbol} 21-week EMA rising`, weeklySlope, weekly, daily)),
  ]

  // Open trades need a price: Universe store → last daily close → the price saved on the trade.
  const prices = {}
  const open = trades.filter((t) => summarizeTrade(t, today).open)
  for (const symbol of new Set(open.map((t) => t.symbol))) {
    let price = stocks[symbol]?.price ?? null
    if (price == null && !rateLimited) price = (await load(symbol, '1d'))?.at(-1).close ?? null
    price ??= open.filter((t) => t.symbol === symbol).map((t) => num(t.currentPrice)).find((p) => p > 0) ?? null
    if (price != null) prices[symbol] = price
  }

  const recent = recentTradeCheck(trades, prices, today)
  items.push({
    id: 'trades',
    label: `${MIN_WINNERS}+ of last ${TRADE_SAMPLE} meaningful trades profitable`,
    pass: recent.pass,
    detail: recent.pass == null ? `only ${recent.sample} meaningful trades` : `${recent.winners} of ${TRADE_SAMPLE}`,
  })

  const lastDates = index.filter((x) => x.daily).map((x) => nyParts(x.daily.at(-1).time * 1000).date).sort()
  return {
    items,
    score: items.filter((i) => i.pass === true).length,
    asOf: lastDates[0] ?? null,
    pricesAsOf: pricesAt ? new Date(pricesAt).toISOString() : null,
  }
}
