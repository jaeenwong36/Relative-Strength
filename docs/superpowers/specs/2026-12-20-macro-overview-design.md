# Macro Overview revamp — design

Date: 2026-12-20. Status: waiting for approval.

## Why

The Macro Overview tab is only a wall of price charts. It should answer "what state
is the market in, and what is leading?" in one consolidated, easy-to-read page.
Reference: the screenshot shared in the design chat (a guide, not a pixel target).

## Layout (B, chosen)

```
Macro Overview                                              [Refresh]
[ Checklist 0/5 ]   [ Leadership: BUG · Cybersecurity ]   [ MA Breadth ]
US INDICES      [card][card][card][card][card][card]
INTERNATIONAL   [card][card][card][card][card][card]
... remaining sections, as today, 6 across ...
[ Breadth ]         [ Sector leadership ]                 [ Industry ETFs ]
```

## Rules for all of it

- Reuse existing data only. No new data source, no change to the Python fetchers.
- Keep the current tickers, sections, TradingView-style mini charts and
  click-to-open chart popup.
- Keep the existing dark style, fonts and red/green meaning. Tab stays at its
  current fixed width.
- Manual refresh stays: the tab never starts a Universe pull or a Stockbee refresh.
  Refresh re-reads caches and live quotes. Each panel shows the date of its data,
  and re-reads its cache when you return to the tab.
- A missing value shows "—" with the reason (e.g. "run a Universe refresh"),
  never a zero, a tick or a cross.

## Top boxes

**Checklist** (heading shows the score, e.g. 3/5). Green tick or red cross per line:

1. SPY daily 9 EMA above 21 EMA
2. QQQ daily 9 EMA above 21 EMA
3. SPY 21-week EMA rising (this week's value above last week's)
4. QQQ 21-week EMA rising
5. At least 7 of the last 20 meaningful trades in profit (line shows "n of 20"; was more than 8, changed 2026-12-21)

- Daily and weekly bars come from the chart data service; EMA from the shared
  trade-math helpers. Both use the latest price, as your chart does.
- A **meaningful** trade is +0.5R or better, or -0.5R or worse. Smaller results are
  treated as slippage and skipped. "Last 20" = the 20 newest meaningful trades by
  entry date (reaching further back past skipped ones); same-day ties follow log order.
- R is worked out as the Trade Log does it: P&L ÷ (|first entry price − initial SL|
  × first entry shares). A trade with no initial SL or no price has no R and is skipped.
- Profit means P&L > 0. P&L is realized for a closed trade, and realized plus
  unrealized for an open one. Open price is found the same way the old Commentary tab did:
  Universe price, then last daily close, then the price saved on the trade.
- Fewer than 20 meaningful trades: grey "—".
- A check that cannot be computed shows a grey "—" and does not count as a pass.

**Leadership**: the Theme Tracker ETF with the best 1M vs RSP, with its theme,
that figure and today's %.

**MA Breadth**: % of S&P 500 above the 5, 20, 50 and 200-day averages, from the
existing MA breadth.

## Ticker cards

- 6 per row on a wide screen, fewer on narrow ones.
- Added under each chart: **1M / RSP** (the ticker's 1-month % minus RSP's, over
  the same dates) and **ATR index** (same formula as "Ext": ATR units from the
  50-day average), with a small position bar.
- Both are worked out from the daily bars the card already loads.
- Shown on every card, including yields and VIX.

## Bottom panels (each has a link to its full tab)

**Breadth** (Pradeep Bonde data): SPX level and day %; up vs down with a balance
bar for daily ±4%, quarter ±25%, 34 days ±13%, month ±25%, month ±50%; 5-day and
10-day ratios with the change from the prior session; % above 40-day average.

**Sector leadership** (Sector Strength): top four and bottom two sectors by
1M vs RSP. Columns: session %, 1M / RSP, RS Thrust.

**Industry ETFs** (Theme Tracker): top five by 1M vs RSP. Columns: session %,
1M / RSP, Thrust. Footer: today's strongest and weakest.

For sector and theme figures, RSP's 1-month % is measured up to the date of the
Universe data, so both sides cover the same dates.

## Not doing

- Positioning box (no data) and the equal-weight sector column (no data; RS Thrust
  takes its place).
- Intraday line charts from the screenshot; the current candle charts stay.
- Changes to other tabs.

## Anti-goals

- A green tick that rests on missing or stale data.
- A page that fires so many Yahoo requests that it gets rate-limited: six cards
  per row means more charts visible at once, so they load a few at a time.

## Approaches

- **A**: panels directly under the US indices row. Panels sit near the top, but
  the ticker list is split in two.
- **B (chosen)**: all ticker cards together, panels below. The ticker list stays
  whole; the panels need scrolling.

## Left to the builder

- Where the checklist is calculated (suggested: one small backend endpoint using
  the existing functions, with `node --test` cases for the five rules).
- Component and file breakdown, spacing, and loading states.
