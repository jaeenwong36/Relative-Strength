import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Sandbox: temp journal, no Python/yfinance (bogus interpreter), no OpenAI (fetch stub).
// The service still reads the real cache files read-only, which is fine.
const dir  = mkdtempSync(join(tmpdir(), 'commentary-test-'))
const FILE = join(dir, 'commentary.json')
process.env.COMMENTARY_JOURNAL_FILE = FILE
process.env.PYTHON_CMD     = 'definitely-not-a-python-interpreter'
process.env.OPENAI_API_KEY = 'test-key'
process.env.OPENAI_MODEL   = 'test-model'

const MODEL_RESULT = {
  environment: 'selective', cyclePhase: 'mid',
  playbook: { primary: 'ema_6_20_cross_5m', why: 'stub' }, tractionSummary: 'stub',
  evidence: ['stub'], narrative: 'stub',
  themes: { leading: [], fading: [] }, openTrades: [], flipTriggers: ['stub'], changeSincePrevious: 'First commentary.',
}
let openaiCalls = 0
globalThis.fetch = async () => {
  openaiCalls++
  return new Response(JSON.stringify({
    model: 'stub-model',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(MODEL_RESULT) }] }],
  }), { status: 200 })
}

writeFileSync(FILE, '[]')
let svc
before(async () => { svc = await import('../services/commentaryService.js') })

test('generate appends one entry and persists it to the journal file', async () => {
  const entry = await svc.generateCommentary({ staleOverride: true })
  assert.equal(entry.result.environment, 'selective')
  assert.equal(entry.staleOverride === true || entry.staleOverride === false, true)
  assert.equal(JSON.parse(readFileSync(FILE, 'utf8')).length, 1)
  assert.equal(svc.getCommentary().journal.length, 1)
})

test('a journal corrupted while the server is running is never overwritten', async () => {
  const CORRUPT = '[{"half-edited": '
  writeFileSync(FILE, CORRUPT)                       // edited/broken AFTER the module loaded
  const callsBefore = openaiCalls
  await assert.rejects(
    svc.generateCommentary({ staleOverride: true }),
    (err) => err.status === 500 && /commentary\.json/.test(err.message),
  )
  assert.equal(readFileSync(FILE, 'utf8'), CORRUPT)  // byte-for-byte unchanged
  assert.equal(openaiCalls, callsBefore)             // and no paid call was made
})

test('GET payload carries a live symbol → group labels map (so older entries still show groups)', () => {
  const { labels } = svc.getCommentary()
  assert.equal(typeof labels, 'object')
  assert.notEqual(labels, null)
})

test('a Yahoo rate limit aborts Generate at once: no more fetches, no OpenAI call, nothing journaled', async () => {
  writeFileSync(FILE, '[]')                       // earlier test left a corrupt file on purpose
  let fetches = 0
  svc.__setBarsFetcher(async (symbol) => {
    fetches++
    throw new Error(`No data returned for ${symbol} (Too Many Requests. Rate limited. Try after a while.)`)
  })
  const callsBefore = openaiCalls
  try {
    await assert.rejects(
      svc.generateCommentary({ staleOverride: true }),
      (err) => err.status === 429 && /rate limiting/i.test(err.message) && /no tokens spent/i.test(err.message),
    )
    assert.equal(fetches, 1)                      // stopped at the first failed fetch (SPY), didn't hammer QQQ / positions
    assert.equal(openaiCalls, callsBefore)        // OpenAI never called
    assert.equal(readFileSync(FILE, 'utf8'), '[]')
  } finally {
    svc.__setBarsFetcher(null)
  }
})
