import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nyParts, daysBetween, ema, num, summarizeTrade, isRateLimitError } from '../services/tradeMath.js'

test('nyParts converts an instant to New York wall-clock parts', () => {
  const p = nyParts(new Date('2026-10-02T20:30:00Z'))   // Fri 16:30 EDT
  assert.deepEqual(p, { date: '2026-10-02', minutes: 16 * 60 + 30, weekday: 5 })
})

test('daysBetween counts calendar days', () => {
  assert.equal(daysBetween('2026-10-01', '2026-10-03'), 2)
})

test('ema seeds with the SMA and follows a linear series', () => {
  const out = ema([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 3)
  assert.equal(out[1], null)
  assert.equal(out[2], 2)
  assert.equal(out[9], 9)
})

test('ema returns all nulls when there are too few values', () => {
  assert.deepEqual(ema([1, 2], 3), [null, null])
})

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

test('summarizeTrade: a blank stop saved as 0 (Trade Log UI) means "not set"', () => {
  const p = summarizeTrade({ id: 'z', symbol: 'XYZ', direction: 'short', stopLoss: 0, currentPrice: 0, actions: [
    act('add', '2026-09-01', 50, 100),
  ] }, TODAY)
  assert.equal(p.loggedStop, null)
  assert.equal(p.manualPrice, null)
})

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
