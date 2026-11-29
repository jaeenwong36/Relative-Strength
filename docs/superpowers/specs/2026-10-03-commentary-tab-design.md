# Commentary Tab — Design Spec

Date: 2026-10-03 · Status: draft for user review · Path: architectural

## 1. Purpose

A **Commentary** tab: on-demand, AI-written read of the market environment, built from
the dashboard's own cached data and framed by the user's *current* trading playbook.
Runs on prepaid OpenAI API credit (~50 SGD) and only when the user clicks Generate
(matches the app's manual-refresh philosophy). Every generation is kept in an
append-only journal.

Not in scope: auto-generation, scheduling, a setup-fit stock watchlist, trade grading,
streaming output, any change to existing tabs.

## 2. What the commentary produces (structured JSON, rendered as cards)

| Field | Notes |
|---|---|
| `environment` | `strong` / `selective` / `weak` |
| `cyclePhase` | `early` (post-drawdown) / `mid` / `late` |
| `playbook` | `breakouts` / `ema_6_20_cross_5m` / `shorts` / `mean_reversion` (+ one-line why) |
| `stage2Relevance` | `on` / `deemphasised` — derived from `cyclePhase` (mid/late = deemphasised) |
| `riskTier` | `0.5-1%` or `1-1.5%`, with suggested concentration (15–20% when 0.5–1%) |
| `tractionSummary` | Why the tier was chosen (from computed traction, §5) |
| `evidence[]` | Short bullets citing digest numbers (breadth, RS, index trend) |
| `narrative` | Readable recap of sentiment / what the market did (2–4 short paragraphs) |
| `themes.leading[]` / `themes.fading[]` | ETF symbol + one-line reason, from Theme Tracker RS/perf |
| `openTrades[]` | Per open position: symbol, status vs regime, stop check (§6), flag text |
| `flipTriggers[]` | 2–3 concrete conditions that would change the environment/playbook call |
| `changeSincePrevious` | One sentence vs the previous journal entry's call |

The model is told to quote digest numbers, not invent any. Schema is enforced via
OpenAI structured outputs (exact request syntax to be confirmed against OpenAI docs
at plan time — see §11).

## 3. Architecture

```
Commentary tab → useCommentary hook → GET /api/commentary, POST /api/commentary/generate
                                            ↓
                         backend/services/commentaryService.js  (new)
   buildDigest()  reads existing services (no new fetching, no Python):
                  marketData, breadth, advDec, maBreath, secondaryBreadth,
                  sectorRS, themeTracker, universe store, tradeLog
   freshness()    compares universe fetchedAt to the last trading session
   prompt         STRATEGY.md (sections §2, §7, §9–§13) + backend/prompts/commentary.md
   OpenAI call    Node built-in fetch → Responses/Chat API (see §11), key from .env
   journal        append to backend/cache/commentary.json
```

- Follows the existing pattern: one hook ↔ one endpoint family, one service per domain.
- `GET /api/commentary` → `{ latest, journal: [full entries, newest first], freshness }`.
  No OpenAI call. Returning the whole journal is fine at ≈4 KB/entry (under 1 MB/year);
  add a per-id endpoint only if it grows.
- `POST /api/commentary/generate` body `{ staleOverride?: boolean }` → builds digest,
  calls OpenAI (single awaited call, ~10–30 s, no progress polling), appends, returns entry.
- Files touched in existing code: `server.js` (2 routes), `App.jsx` (1 `TABS` entry),
  `.env.example` (`OPENAI_API_KEY`, `OPENAI_MODEL`). Everything else is new files.

## 4. Prompt sources (precedence)

1. `STRATEGY.md` — read live on each Generate; only the regime/risk-relevant sections are
   used. §0 (coach / grading-card instructions) is excluded.
2. `backend/prompts/commentary.md` — new, owned by the user. Contains the **current
   playbook** (below), tone (blunt, skeptical, cite numbers) and output rules. It states:
   *"Where this file conflicts with STRATEGY.md, this file wins."* STRATEGY.md is not edited.

Current playbook to encode in `commentary.md` (from user, 2026-10-03):
- Strong environment → breakouts. Weak/selective → Gil Morales 6/20 EMA cross, 5-min.
- Stage 2 breakouts only after prolonged sector drawdowns (early cycle, e.g. start of
  2026, DOCN). Mid/late-cycle consolidation (current) → not a focus, higher failure.
- Minimum ADR 4.5 (see §11 for unit).
- Stops: new long = LOD × 0.95; new short = HOD × 1.02; avg entry under $10 = bare low (long) / high (short) of day. With cushion: structural — close under (long) / above (short) the 10/21 EMA, at the close. (Updated 2026-10-26.)
- Risk: 1–1.5% when gaining traction, else 0.5–1% (to build 15–20% positions).
- **No circuit breakers.** Do not flag repeat stop-outs, two-strike, or weekly trade-count.
- Shorts: when traction stops and tech is poor — against 50/200 SMA or 21 EMA, 3–5 day bursts.
- Mean reversion in downside tape: breadth < 30%, 3–5 consecutive down days on volume,
  1–2 ADR below the 8 EMA.

## 5. Digest (server-built, ~2–4 KB) and computed signals

Computed in code, **not** left to the model:

- **Mean-reversion check** — three booleans + values: breadth < 30% · index down 3–5 days
  in a row on volume · index 1–2 ADR below its 8 EMA. Model explains; it cannot overrule.
- **Traction** — a vote of three signals from the Trade Log (open *and* closed):
  1. Net result of the last 10 closed positions > 0.
  2. At least half of open positions are above their average entry (price from the
     Universe store).
  3. Recent entries (added in the last 5 trading days) are not mostly underwater.
  Thresholds live as named constants at the top of `commentaryService.js` (one place to
  tune). Output `{ traction: on|off, signals: [...] }`; the raw numbers go to the model too.
- **Open positions** (net shares > 0, derived from `actions`: `add` +, `trim`/`close` −):
  symbol, direction, avg entry, first-entry date and age, current price, % vs avg,
  distance to stop, distance from 10/21 EMA where available, ADR vs the 4.5 floor.
- **Market/breadth/sector/theme** — index trend vs key MAs, F&G, NAAIM, % above MAs,
  adv/dec, secondary breadth, sector RS ranks, top/bottom themes by RS and performance.- **Guards:** future-dated trade actions are excluded and reported in the digest as
  `dataWarnings` (the one found on 2026-10-03 was fixed by the user; the guard stays). `currentPrice` in the Trade Log is a manual,
  often-empty field — the Universe store price is used instead.

## 6. Open-trade stop check

Per position: `new` (no cushion) → compare stop with the rule above (LOD × 0.95 long, HOD × 1.02 short, bare LOD/HOD under $10); `cushioned` → structural
check against close vs 10/21 EMA. "Cushion" is derived from position % vs avg entry and
age; threshold is a named constant. The model *comments* on flagged positions; it does not
change the stop numbers.

## 7. Freshness gate

`freshness()` returns `{ pricesAsOf, lastSession, pricesStale }`.
- `pricesAsOf` = Universe store `fetchedAt` (set by both the full pull and Quick Refresh;
  Trade Log quotes read the same store, so one timestamp covers both).
- `lastSession` = most recent weekday whose 16:00 ET close has passed. US market holidays
  are not encoded (a holiday can show a false warning — the override covers it).
- Stale → amber banner: "Prices last updated <time> — run Quick Refresh (prices) or the
  Universe full pull (SMAs/ATR/RS) before generating." Generate relabels to
  **Generate anyway**. Entries record `staleOverride: true`.
- Quick Refresh updates price/1D% only; SMAs, ATR%, RS update only on the full pull.
  The banner text says so, but staleness is judged on the single timestamp.

## 8. Journal

`backend/cache/commentary.json`, append-only array. Entry:
`{ id, generatedAt, dataAsOf, staleOverride, model, usage, computed, result }` —
`computed` holds the code-derived fields (risk tier, traction signals, stage-2 relevance,
mean-reversion checks, stop checks, warnings); `result` is the model's JSON. The full
digest is not stored (keeps entries ~4 KB).
- Open-position price falls back: Universe store → last daily bar close → the Trade Log's
  manual `currentPrice`, so positions outside the Universe (e.g. 2× single-stock ETFs)
  still get an unrealized %.
- The previous entry's `playbook`/`environment` is supplied to the next prompt so
  `changeSincePrevious` is grounded.
- Never deleted by the app; treat like `trade_log.json`. Written atomically (temp file +
  rename) to avoid a half-written journal.
- Review of how past calls aged against trades is a separate, later feature.

## 9. UI (frontend/src/components/tabs/Commentary.jsx + hooks/useCommentary.js)

Matches existing style: gray-900 page / gray-800 cards, Inter + JetBrains Mono for
numbers, blue accent; emerald/red only for up/down data.

Layout, top to bottom:
1. Header row: title, "data as of …", **Generate** button (→ "Generate anyway" when stale).
2. Amber freshness banner (when stale).
3. Playbook card: environment · cycle · playbook · stage-2 note · risk tier + traction summary.
4. Evidence bullets + mean-reversion check (3 pass/fail chips).
5. Narrative card.
6. Themes: leading | fading columns.
7. Open trades vs playbook: compact table.
8. "What would change my mind" list.
9. Journal: dropdown/list of past entries; selecting one shows it read-only, labelled with
   its date and a "stale override" tag where applicable.

States: loading (button spinner, 10–30 s); empty (no journal yet — "Generate your first
commentary"); error (OpenAI failure, missing key → message naming `OPENAI_API_KEY` in
`backend/.env`; Universe never refreshed → "Run a Universe Data refresh first");
rate-limit protection: disable Generate while a request is in flight.

## 10. Testing

- Unit tests (`node --test`, no new dependency) for pure functions: `lastSession()`,
  open-position derivation, traction vote, mean-reversion check, future-date guard.
- OpenAI call is behind one function; tests stub it. One live smoke run by hand.
- `npm run lint` and `npm run build` in `frontend/`.
- Visual check of the tab via the existing headless-Edge Playwright pattern against the
  running dev server (not added to the repo).

## 11. Open items — resolve at plan time

1. **OpenAI model + request syntax** (structured outputs). Not verified; check current
   OpenAI docs. Model name lives in `OPENAI_MODEL`, not in code.
2. ~~OpenAI credit type~~ — **resolved 2026-10-03:** user has an API key with API credit.
3. ~~ADR unit~~ — **resolved:** ADR% ≥ 4.5.
4. ~~Breadth measure~~ — **resolved:** % of the S&P 500 proxy above the **20-day and the
   50-day** (`/api/ma-breadth`). Default: condition met when **both** are < 30% (named
   constant; user can switch to "either").
5. **Index for the down-days / 8-EMA check:** SPY and QQQ. **The Universe store has
   SMA 5/20/50/200 but no EMAs**, and QQQ is not in it. The 8/10/21 EMA (mean-reversion
   check, cushioned-stop check) therefore needs OHLCV from `chartDataService`: roughly
   2 index symbols + 6 open positions ≈ 8 yfinance calls per Generate. yfinance is
   rate-limit sensitive — verify `chartDataService` caching at plan time and compute EMAs
   from its cached bars; do not loop fetches.
9. **Cache is currently stale:** `universe.json` was last pulled 2026-09-28, so the
   freshness gate will fire on first use. Run Quick Refresh (or the full pull) first.
6. **Traction thresholds** in §5 are defaults; the user tunes them after seeing real output.
7. Privacy: open positions and recent trades are sent to OpenAI. Market data is not sensitive.
8. `STRATEGY.md` line 19 has a stray `cd` — harmless, not touched.

## 12. Risks

- Model-quality: output is advisory; computed signals are authoritative where they exist.
- Cost: bounded by prepaid balance; one call per click, ~4 KB in / ~2 KB out.
- Stale or partial data: surfaced by the freshness gate and `dataWarnings`.
