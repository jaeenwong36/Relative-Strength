import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffLists } from '../services/universeListCalc.js'

const sym = (...s) => s.map((symbol) => ({ symbol }))

test('diffLists: what the new list added and removed, sorted', () => {
  const prev = sym('PSNL', 'AAPL', 'AES')
  const next = sym('AAPL', 'ZZZZ', 'LIS')
  assert.deepEqual(diffLists(prev, next), { added: ['LIS', 'ZZZZ'], removed: ['AES', 'PSNL'] })
})

test('diffLists: identical lists and a first-ever list', () => {
  assert.deepEqual(diffLists(sym('A', 'B'), sym('B', 'A')), { added: [], removed: [] })
  assert.deepEqual(diffLists(null, sym('A')), { added: ['A'], removed: [] })
})
