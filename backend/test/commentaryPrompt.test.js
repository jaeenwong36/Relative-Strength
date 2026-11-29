import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COMMENTARY_SCHEMA, extractSections, buildMessages, parseResponseOutput,
} from '../services/commentaryPrompt.js'

test('schema is strict-mode valid: every object requires all keys and forbids extras', () => {
  const walk = (node, path) => {
    if (node.type === 'object') {
      assert.equal(node.additionalProperties, false, path)
      assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort(), path)
      for (const [k, v] of Object.entries(node.properties)) walk(v, `${path}.${k}`)
    }
    if (node.type === 'array') walk(node.items, `${path}[]`)
  }
  walk(COMMENTARY_SCHEMA, '$')
})

const MD = [
  '# Title', '## 0. Coach', 'COACH-TEXT', '## 2. Core', 'CORE-TEXT', '### Sub', 'SUB-TEXT',
  '## 3. Score', 'SCORE-TEXT', '## 7. Gates', 'GATES-TEXT', '## Appendix A', 'APPENDIX-TEXT', '',
].join('\n')

test('extractSections keeps only the requested numbered sections (with subheadings)', () => {
  const out = extractSections(MD, [2, 7])
  for (const s of ['CORE-TEXT', '### Sub', 'SUB-TEXT', 'GATES-TEXT']) assert.ok(out.includes(s), s)
  for (const s of ['COACH-TEXT', 'SCORE-TEXT', 'APPENDIX-TEXT', '# Title']) assert.ok(!out.includes(s), s)
})

test('buildMessages: playbook first, STRATEGY excerpt after, digest + previous in the user message', () => {
  const [sys, user] = buildMessages({
    playbookMd: 'PLAYBOOK-RULES', strategyMd: MD, digest: { a: 1 }, previous: { environment: 'weak' },
  })
  assert.equal(sys.role, 'system')
  assert.ok(sys.content.indexOf('PLAYBOOK-RULES') < sys.content.indexOf('CORE-TEXT'))
  assert.ok(!sys.content.includes('COACH-TEXT'))
  assert.equal(user.role, 'user')
  assert.deepEqual(JSON.parse(user.content), { previousCall: { environment: 'weak' }, digest: { a: 1 } })
})

test('buildMessages tolerates a missing STRATEGY.md', () => {
  const [sys] = buildMessages({ playbookMd: 'P', strategyMd: '', digest: {}, previous: null })
  assert.ok(sys.content.startsWith('P'))
})

const okBody = (text) => ({
  output: [
    { type: 'reasoning', id: 'rs_1' },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] },
  ],
})

test('parseResponseOutput returns the parsed output_text JSON', () => {
  assert.deepEqual(parseResponseOutput(okBody('{"environment":"weak"}')), { environment: 'weak' })
})

test('parseResponseOutput throws on a refusal', () => {
  const body = { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'nope' }] }] }
  assert.throws(() => parseResponseOutput(body), /refused: nope/)
})

test('parseResponseOutput throws on an incomplete response', () => {
  assert.throws(() => parseResponseOutput({ output: [], incomplete_details: { reason: 'max_output_tokens' } }),
    /incomplete \(max_output_tokens\)/)
  assert.throws(() => parseResponseOutput({}), /no text output/)
})
