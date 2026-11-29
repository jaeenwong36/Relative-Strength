/**
 * commentaryPrompt.js
 * -------------------
 * Pure, model-facing helpers for the Commentary tab: the strict JSON schema
 * the model must fill, prompt assembly, and parsing the OpenAI Responses API
 * output. No I/O — tested in backend/test/commentaryPrompt.test.js.
 *
 * Request shape (OpenAI Responses API, checked against the docs 2026-10-03):
 *   POST /v1/responses { model, input: [messages], text: { format: { type: 'json_schema', name, schema, strict: true } } }
 * The JSON comes back in output[].content[] items of type 'output_text'.
 */

const str    = { type: 'string' }
const strArr = { type: 'array', items: str }
const obj    = (properties) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})
const symbolReason = obj({ symbol: str, reason: str })

export const COMMENTARY_SCHEMA = obj({
  environment: { type: 'string', enum: ['strong', 'selective', 'weak'] },
  cyclePhase:  { type: 'string', enum: ['early', 'mid', 'late'] },
  playbook: obj({
    primary: { type: 'string', enum: ['breakouts', 'ema_6_20_cross_5m', 'shorts', 'mean_reversion'] },
    why:     str,
  }),
  tractionSummary: str,
  evidence:        strArr,
  narrative:       str,
  themes: obj({
    leading: { type: 'array', items: symbolReason },
    fading:  { type: 'array', items: symbolReason },
  }),
  openTrades: {
    type: 'array',
    items: obj({ symbol: str, status: { type: 'string', enum: ['ok', 'watch', 'act'] }, note: str }),
  },
  flipTriggers:        strArr,
  changeSincePrevious: str,
})

// STRATEGY.md sections that matter for a market read (§0 coach/grading-card is excluded).
export const STRATEGY_SECTIONS = [2, 7, 9, 10, 11, 12, 13]

/** Keep only the `## N.` sections of a markdown doc whose number is in `numbers`. */
export function extractSections(md, numbers) {
  const want = new Set(numbers.map(String))
  return md
    .split(/^(?=## )/m)
    .filter((chunk) => {
      const m = chunk.match(/^## (\d+)\./)
      return m && want.has(m[1])
    })
    .join('')
    .trim()
}

export function buildMessages({ playbookMd, strategyMd, digest, previous }) {
  const excerpt = strategyMd ? extractSections(strategyMd, STRATEGY_SECTIONS) : ''
  const system = excerpt
    ? `${playbookMd.trim()}\n\n# Reference framework — STRATEGY.md excerpts (lower precedence than everything above)\n\n${excerpt}`
    : playbookMd.trim()
  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify({ previousCall: previous, digest }) },
  ]
}

/** Pull the structured JSON out of a Responses API body. */
export function parseResponseOutput(body) {
  for (const item of body?.output ?? []) {
    if (item.type !== 'message') continue
    for (const c of item.content ?? []) {
      if (c.type === 'refusal') throw new Error(`Model refused: ${c.refusal}`)
      if (c.type === 'output_text') return JSON.parse(c.text)
    }
  }
  const why = body?.incomplete_details?.reason
  throw new Error(why ? `Model response incomplete (${why})` : 'Model returned no text output')
}
