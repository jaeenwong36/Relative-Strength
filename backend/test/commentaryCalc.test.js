import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  nyParts, daysBetween, lastSession, freshness,
  ema, sma, adrDollars, downOnVolumeStreak, barOnDate,
  indexSnapshot, meanReversionCheck,
} from '../services/commentaryCalc.js'

// ── Session / freshness ──────────────────────────────────────────────────────

test('nyParts converts an instant to New York wall-clock parts', () => {
  const p = nyParts(new Date('2026-10-02T20:30:00Z'))   // Fri 16:30 EDT
  assert.deepEqual(p, { date: '2026-10-02', minutes: 16 * 60 + 30, weekday: 5 })
})

test('daysBetween counts calendar days', () => {
  assert.equal(daysBetween('2026-10-01', '2026-10-03'), 2)
})

test('lastSession: Saturday → Friday', () => {
  assert.equal(lastSession(new Date('2026-10-03T15:00:00Z')), '2026-10-02')
})

test('lastSession: Monday before the close → previous Friday', () => {
  assert.equal(lastSession(new Date('2026-10-05T14:00:00Z')), '2026-10-02')   // 10:00 EDT
})

test('lastSession: Monday after the close → Monday', () => {
  assert.equal(lastSession(new Date('2026-10-05T20:30:00Z')), '2026-10-05')   // 16:30 EDT
})

test('lastSession: winter time (EST) handled', () => {
  assert.equal(lastSession(new Date('2026-12-07T20:30:00Z')), '2026-12-04')   // Mon 15:30 EST → Fri
})

test('freshness: pulled after Friday close is fresh on Saturday', () => {
  const f = freshness(Date.parse('2026-10-02T20:30:00Z'), new Date('2026-10-03T15:00:00Z'))
  assert.equal(f.pricesStale, false)
  assert.equal(f.lastSession, '2026-10-02')
})

test('freshness: a Sep 28 pull is stale on Oct 3', () => {
  assert.equal(freshness(Date.parse('2026-09-28T16:57:42Z'), new Date('2026-10-03T15:00:00Z')).pricesStale, true)
})

test('freshness: pull before the last session close is stale', () => {
  // Fri 15:00 EDT pull, checked Saturday → missed Friday's close
  assert.equal(freshness(Date.parse('2026-10-02T19:00:00Z'), new Date('2026-10-03T15:00:00Z')).pricesStale, true)
})

test('freshness: intraday pull today is fresh', () => {
  // Tue 10:00 EDT pull, checked Tue 11:00 EDT → last session is Monday
  assert.equal(freshness(Date.parse('2026-10-06T14:00:00Z'), new Date('2026-10-06T15:00:00Z')).pricesStale, false)
})

test('freshness: no data → stale', () => {
  const f = freshness(null, new Date('2026-10-03T15:00:00Z'))
  assert.equal(f.pricesStale, true)
  assert.equal(f.pricesAsOf, null)
})

// ── Bar math ─────────────────────────────────────────────────────────────────

test('ema seeds with the SMA and follows a linear series', () => {
  const out = ema([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3)
  assert.equal(out[1], null)
  assert.equal(out[2], 2)
  assert.equal(out[9], 9)
})

test('ema returns all nulls when there are too few values', () => {
  assert.deepEqual(ema([1, 2], 3), [null, null])
})

test('sma averages the last N values', () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5)
  assert.equal(sma([1], 2), null)
})

const bar = (close, volume, high = close + 1, low = close - 1, time = 0) =>
  ({ time, open: close, high, low, close, volume })

test('adrDollars averages high-low over the window', () => {
  assert.equal(adrDollars([bar(10, 1, 11, 9), bar(10, 1, 12, 8)]), 3)
  assert.equal(adrDollars([]), null)
})

test('downOnVolumeStreak counts consecutive down closes on rising volume', () => {
  const bars = [bar(10, 100), bar(11, 100), bar(10.5, 120), bar(10.2, 130), bar(10.0, 140)]
  assert.equal(downOnVolumeStreak(bars), 3)
})

test('downOnVolumeStreak stops at a down day on lighter volume', () => {
  const bars = [bar(11, 100), bar(10.5, 90), bar(10.2, 130)]
  assert.equal(downOnVolumeStreak(bars), 1)
})

test('barOnDate finds the bar stamped at New York midnight', () => {
  const t = Math.floor(Date.parse('2026-10-01T04:00:00Z') / 1000)   // 00:00 EDT
  const bars = [bar(10, 1, 11, 9, t - 86400), bar(12, 1, 13, 11, t)]
  assert.equal(barOnDate(bars, '2026-10-01').close, 12)
  assert.equal(barOnDate(bars, '2026-09-01'), null)
})

test('indexSnapshot measures distance below the 8 EMA in ADR units', () => {
  const bars = Array.from({ length: 25 }, () => bar(100, 1000, 101, 99))
  bars.push(bar(96, 2000, 97, 95))
  const snap = indexSnapshot('SPY', bars)
  assert.equal(snap.close, 96)
  assert.equal(snap.adrDollars, 2)
  assert.equal(snap.adrBelowEma8, 1.56)     // (99.111 − 96) / 2
  assert.equal(snap.downOnVolumeStreak, 1)
  assert.equal(snap.sma200, null)           // not enough bars
})

test('indexSnapshot reports missing bars instead of throwing', () => {
  assert.deepEqual(indexSnapshot('QQQ', []), { symbol: 'QQQ', error: 'no bars' })
})

test('meanReversionCheck: all three conditions met', () => {
  const m = meanReversionCheck({ s5tw: 25, s5fi: 28 }, { symbol: 'SPY', downOnVolumeStreak: 3, adrBelowEma8: 1.2 })
  assert.equal(m.met, true)
  assert.deepEqual(m.breadth, { met: true, pctAbove20d: 25, pctAbove50d: 28 })
})

test('meanReversionCheck: breadth needs BOTH 20d and 50d under 30', () => {
  const m = meanReversionCheck({ s5tw: 25, s5fi: 35 }, { symbol: 'SPY', downOnVolumeStreak: 4, adrBelowEma8: 1.5 })
  assert.equal(m.breadth.met, false)
  assert.equal(m.met, false)
})

test('meanReversionCheck: missing breadth and bars → not met, no throw', () => {
  const m = meanReversionCheck(null, { symbol: 'QQQ', error: 'no bars' })
  assert.equal(m.met, false)
  assert.equal(m.downDays.streak, null)
})

// ── Trade log / traction / stops ─────────────────────────────────────────────

import {
  num, summarizeTrade, unrealizedPct, isCushioned, traction, stopCheck,
} from '../services/commentaryCalc.js'

const act = (type, date, price, shares) => ({ id: `${type}-${date}`, type, date, price, shares })
const TODAY = '2026-10-03'

test('num parses strings and rejects blanks', () => {
  assert.equal(num('14.4'), 14.4)
  assert.equal(num(''), null)
  assert.equal(num(undefined), null)
})

test('summarizeTrade: adds average in, trims realise against the average', () => {
  const p = summarizeTrade({ id: 't1', symbol: 'ABC', direction: 'long', stopLoss: '10.5', actions: [
    act('add', '2026-09-01', 10, 100), act('add', '2026-09-02', 12, 100), act('trim', '2026-09-05', 15, 50),
  ] }, TODAY)
  assert.equal(p.open, true)
  assert.equal(p.shares, 150)
  assert.equal(p.avgEntry, 11)
  assert.equal(p.realizedPnl, 200)
  assert.equal(p.firstEntryDate, '2026-09-01')
  assert.equal(p.loggedStop, 10.5)
})

test('summarizeTrade: close exits the whole remainder', () => {
  const p = summarizeTrade({ id: 't2', symbol: 'ABC', direction: 'long', actions: [
    act('add', '2026-09-01', 10, 100), act('add', '2026-09-02', 12, 100),
    act('trim', '2026-09-05', 15, 50), act('close', '2026-09-08', 9, 150),
  ] }, TODAY)
  assert.equal(p.open, false)
  assert.equal(p.realizedPnl, -100)
  assert.equal(p.lastActionDate, '2026-09-08')
  assert.ok(Math.abs(p.realizedPct - (-100 / 2200 * 100)) < 1e-9)
})

test('summarizeTrade: shorts profit when price falls', () => {
  const p = summarizeTrade({ id: 't3', symbol: 'XYZ', direction: 'short', actions: [
    act('add', '2026-09-01', 50, 100), act('close', '2026-09-03', 40, 100),
  ] }, TODAY)
  assert.equal(p.realizedPnl, 1000)
})

test('summarizeTrade: future-dated actions are skipped and reported', () => {
  const p = summarizeTrade({ id: 't4', symbol: 'LABX', direction: 'long', actions: [
    act('add', '2026-10-01', 14.4, 350), act('close', '2026-10-30', 20, 350),
  ] }, TODAY)
  assert.equal(p.open, true)
  assert.deepEqual(p.skipped, ['2026-10-30'])
})

test('summarizeTrade tolerates string numbers and blanks', () => {
  const p = summarizeTrade({ id: 't5', symbol: 'ABC', direction: 'long', stopLoss: '', currentPrice: '12.5', actions: [
    act('add', '2026-09-01', '10', '100'), act('add', '2026-09-02', '', 50), act('weird', '2026-09-03', 11, 10),
  ] }, TODAY)
  assert.equal(p.shares, 100)
  assert.equal(p.avgEntry, 10)
  assert.equal(p.loggedStop, null)
  assert.equal(p.manualPrice, 12.5)
  assert.ok(!Number.isNaN(p.realizedPnl))
})

test('unrealizedPct handles long, short and missing price', () => {
  assert.equal(unrealizedPct({ open: true, avgEntry: 10, direction: 'long' }, 11), 10)
  assert.equal(unrealizedPct({ open: true, avgEntry: 10, direction: 'short' }, 9), 10)
  assert.equal(unrealizedPct({ open: true, avgEntry: 10, direction: 'long' }, null), null)
})

test('isCushioned uses 2 × ADR%, else 10%', () => {
  assert.equal(isCushioned(10, 4.5), true)
  assert.equal(isCushioned(8, 4.5), false)
  assert.equal(isCushioned(12, null), true)
  assert.equal(isCushioned(null, 4.5), false)
})

const pos = (o) => ({ open: false, realizedPnl: 0, unrealizedPct: null, firstEntryDate: '2026-08-01', lastActionDate: '2026-08-10', ...o })

test('traction: closed net positive + open mostly up → on', () => {
  const t = traction([
    pos({ realizedPnl: 500 }), pos({ realizedPnl: -200 }),
    pos({ open: true, unrealizedPct: 5 }), pos({ open: true, unrealizedPct: -1 }),
  ], TODAY)
  assert.equal(t.on, true)
  assert.deepEqual(t.signals.map((s) => s.value), [true, true, null])
})

test('traction: recent entries underwater and closed net negative → off', () => {
  const t = traction([
    pos({ realizedPnl: -300 }),
    pos({ open: true, unrealizedPct: -4, firstEntryDate: '2026-10-01' }),
    pos({ open: true, unrealizedPct: -2, firstEntryDate: '2026-10-02' }),
  ], TODAY)
  assert.equal(t.on, false)
  assert.deepEqual(t.signals.map((s) => s.value), [false, false, false])
})

test('traction ignores open positions without a price', () => {
  const t = traction([pos({ open: true, unrealizedPct: null }), pos({ open: true, unrealizedPct: 3 })], TODAY)
  assert.deepEqual(t.signals[1].detail, { up: 1, of: 1 })
})

test('traction: no trades at all → off, every signal null', () => {
  const t = traction([], TODAY)
  assert.equal(t.on, false)
  assert.deepEqual(t.signals.map((s) => s.value), [null, null, null])
})

test('stopCheck new long: logged stop looser than LOD × 0.95 → watch', () => {
  const s = stopCheck({ direction: 'long', cushioned: false, loggedStop: 9, entryDayLow: 10 })
  assert.equal(s.ruleStop, 9.5)
  assert.equal(s.status, 'watch')
})

test('stopCheck new long: logged stop within rule → ok; missing → watch', () => {
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: 9.6, entryDayLow: 10 }).status, 'ok')
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: null, entryDayLow: 10 }).note, 'no stop logged')
})

test('stopCheck new short: rule is HOD × 1.02', () => {
  const s = stopCheck({ direction: 'short', cushioned: false, loggedStop: 22, entryDayHigh: 20 })
  assert.equal(s.ruleStop, 20.4)
  assert.equal(s.status, 'watch')
})

test('stopCheck new: entry bar missing → unknown', () => {
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: 9, entryDayLow: null }).status, 'unknown')
})

test('stopCheck cushioned long: judged on the close vs 10/21 EMA', () => {
  const base = { direction: 'long', cushioned: true, ema10: 106, ema21: 100 }
  assert.equal(stopCheck({ ...base, lastClose: 110 }).status, 'ok')
  assert.equal(stopCheck({ ...base, lastClose: 105 }).status, 'watch')
  assert.equal(stopCheck({ ...base, lastClose: 99 }).status, 'act')
  assert.equal(stopCheck({ ...base, lastClose: 99, ema10: null }).status, 'unknown')
})

test('stopCheck new: a logged stop within 0.5% of the rule counts as within rule', () => {
  // rule = 10 × 0.95 = 9.5; 9.46 is 0.42% below it (hand-entered rounding), 9.4 is 1.05% below
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: 9.46, entryDayLow: 10 }).status, 'ok')
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: 9.4, entryDayLow: 10 }).status, 'watch')
  // short: rule = 20 × 1.02 = 20.4; 20.45 is 0.25% above it
  assert.equal(stopCheck({ direction: 'short', cushioned: false, loggedStop: 20.45, entryDayHigh: 20 }).status, 'ok')
})

// ── Final-review fixes ───────────────────────────────────────────────────────
import { settledBars } from '../services/commentaryCalc.js'

test('summarizeTrade: a blank stop saved as 0 (Trade Log UI) means "no stop logged"', () => {
  const p = summarizeTrade({ id: 'z', symbol: 'XYZ', direction: 'short', stopLoss: 0, currentPrice: 0, actions: [
    act('add', '2026-09-01', 50, 100),
  ] }, TODAY)
  assert.equal(p.loggedStop, null)
  assert.equal(p.manualPrice, null)
  const s = stopCheck({ direction: 'short', cushioned: false, loggedStop: p.loggedStop, entryDayHigh: 20 })
  assert.equal(s.status, 'watch')
  assert.equal(s.note, 'no stop logged')
})

const nyMidnight = (iso) => Math.floor(Date.parse(`${iso}T04:00:00Z`) / 1000)   // 00:00 EDT (Oct = EDT)
const dayBars = (...isos) => isos.map((d, i) => bar(100 + i, 1000, 101 + i, 99 + i, nyMidnight(d)))

test('settledBars drops today\'s in-progress candle before the 16:00 ET close', () => {
  const bars = dayBars('2026-10-05', '2026-10-06')
  const out = settledBars(bars, new Date('2026-10-06T15:00:00Z'))          // Tue 11:00 EDT
  assert.equal(out.length, 1)
  assert.equal(out.at(-1).time, nyMidnight('2026-10-05'))
})

test('settledBars keeps today\'s candle once the close has passed', () => {
  assert.equal(settledBars(dayBars('2026-10-05', '2026-10-06'), new Date('2026-10-06T21:00:00Z')).length, 2)   // 17:00 EDT
})

test('settledBars keeps everything when the last bar is a previous session (weekend / pre-market)', () => {
  assert.equal(settledBars(dayBars('2026-10-01', '2026-10-02'), new Date('2026-10-03T15:00:00Z')).length, 2)   // Saturday
  assert.equal(settledBars(dayBars('2026-10-05'), new Date('2026-10-06T12:00:00Z')).length, 1)                   // Tue 08:00 EDT
})

test('settledBars tolerates empty input', () => {
  assert.deepEqual(settledBars([], new Date('2026-10-06T15:00:00Z')), [])
})

test('indexSnapshot: down-on-volume streak is read from settled bars, price stats from live bars', () => {
  const settled = [bar(100, 100), bar(99, 110), bar(98, 120), bar(97, 130)]    // 3 down sessions, rising volume
  const live = [...settled, bar(96.5, 20)]                                     // partial candle: down, tiny volume
  assert.equal(indexSnapshot('SPY', live).downOnVolumeStreak, 0)               // old behaviour, shown for contrast
  const snap = indexSnapshot('SPY', live, settled)
  assert.equal(snap.downOnVolumeStreak, 3)
  assert.equal(snap.close, 96.5)
})

// ── Ticker group labels (Commentary UI shows "SMH  Semiconductors") ──────────
import { symbolLabels } from '../services/commentaryCalc.js'

test('symbolLabels: ETFs use their theme, sector ETFs their name, stocks a trimmed industry', () => {
  const labels = symbolLabels({
    themes:  { top: [{ symbol: 'SMH', theme: 'Semiconductors' }], bottom: [{ symbol: 'XBI', theme: 'Biotechnology' }] },
    sectors: [{ symbol: 'XLK', name: 'Technology' }, { symbol: 'SMH', name: 'must not override the theme' }],
    openPositions: [
      { symbol: 'OKTA', sector: 'Technology', industry: 'Computer Software: Prepackaged Software' },
      { symbol: 'LABX', sector: '', industry: '' },
    ],
  })
  assert.deepEqual(labels, { SMH: 'Semiconductors', XBI: 'Biotechnology', XLK: 'Technology', OKTA: 'Prepackaged Software' })
})

test('symbolLabels tolerates missing sections', () => {
  assert.deepEqual(symbolLabels({}), {})
})

// ── Rate-limit detection (Generate aborts before OpenAI when Yahoo rate-limits) ──
import { isRateLimitError } from '../services/commentaryCalc.js'

test('isRateLimitError recognises Yahoo/yfinance rate-limit failures', () => {
  assert.equal(isRateLimitError(new Error('No data returned for SPY (Too Many Requests. Rate limited. Try after a while.)')), true)
  assert.equal(isRateLimitError(new Error('HTTP Error 429: Too Many Requests')), true)
  assert.equal(isRateLimitError('rate limit exceeded'), true)
})

test('isRateLimitError ignores other failures', () => {
  assert.equal(isRateLimitError(new Error('No data returned for ZZZZ (symbol may be delisted)')), false)
  assert.equal(isRateLimitError(new Error('spawn python ENOENT')), false)
  assert.equal(isRateLimitError(null), false)
})

// ── Stop rules by price: under $10 the stop is the bare low / high of day ─────

test('stopCheck: priced under $10 a long follows the low of day, no 0.95 factor', () => {
  const base = { direction: 'long', cushioned: false, entryDayLow: 7.5, entryPrice: 8 }
  const ok = stopCheck({ ...base, loggedStop: 7.5 })
  assert.equal(ok.ruleStop, 7.5)
  assert.equal(ok.status, 'ok')
  assert.equal(ok.ruleText, 'Low of day')
  assert.equal(stopCheck({ ...base, loggedStop: 7.0 }).status, 'watch')          // 6.7% looser than the low
})

test('stopCheck: priced under $10 a short follows the high of day, no 1.02 factor', () => {
  const base = { direction: 'short', cushioned: false, entryDayHigh: 8.6, entryPrice: 8 }
  const s = stopCheck({ ...base, loggedStop: 8.62 })                              // 0.23% above the high: within tolerance
  assert.equal(s.ruleStop, 8.6)
  assert.equal(s.ruleText, 'High of day')
  assert.equal(s.status, 'ok')
  assert.equal(stopCheck({ ...base, loggedStop: 8.7 }).status, 'watch')           // 1.2% above the high: looser than the rule
})

test('stopCheck: $10 and above keeps the multipliers (long × 0.95, short × 1.02) and names them', () => {
  const long  = stopCheck({ direction: 'long',  cushioned: false, loggedStop: 9.5,  entryDayLow: 10,  entryPrice: 10 })
  const short = stopCheck({ direction: 'short', cushioned: false, loggedStop: 20.4, entryDayHigh: 20, entryPrice: 25 })
  assert.equal(long.ruleStop, 9.5)
  assert.equal(long.ruleText, 'Low of day × 0.95')
  assert.equal(short.ruleStop, 20.4)
  assert.equal(short.ruleText, 'High of day × 1.02')
})

test('stopCheck: an unknown entry price falls back to the normal multipliers', () => {
  assert.equal(stopCheck({ direction: 'long', cushioned: false, loggedStop: 9.5, entryDayLow: 10 }).ruleStop, 9.5)
})

test('stopCheck cushioned: the rule text follows direction (long closes under, short closes above)', () => {
  const base = { cushioned: true, ema10: 100, ema21: 98, lastClose: 105 }
  assert.equal(stopCheck({ ...base, direction: 'long' }).ruleText, 'Close under the 10/21 EMA')
  assert.equal(stopCheck({ ...base, direction: 'short' }).ruleText, 'Close above the 10/21 EMA')
  // a short that closed above both EMAs has lost both → exit signal
  assert.equal(stopCheck({ ...base, direction: 'short' }).status, 'act')
})
