# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One user: a momentum / theme-rotation swing trader (Minervini × Qullamaggie ×
Stockbee style) running the dashboard locally on a desktop monitor, before and
during the US session. The job is to find which sectors and themes are leading,
then which stocks inside them are leaders worth trading, and to review open
positions.

## Product Purpose

A personal market-analysis dashboard fed by Yahoo Finance (yfinance) and public
ETF issuer files. Success = spotting leading groups early and picking the right
names quickly, without misreading data. Misreading a row as a different ticker
is a costly failure, not a cosmetic one.

## Operating Context

- Manual refresh philosophy: tabs render from cache; the user clicks Refresh.
  Universe Data refresh is a ~15–20 min background pull; Quick Refresh (~30 s)
  overlays live price / 1D% intraday.
- Workflow: Sector Strength / Theme Tracker → pick a group → holdings → chart
  (ChartModal) → Universe screener for cross-market scans → Trade Log.
- Data volumes: 11 SPDR sectors; ~170 thematic ETFs across many theme labels;
  Universe ≈ 5–6k US common stocks (virtualized table).

## Capabilities and Constraints

- Metric priority when scanning: RS (RS_STS, 1M-RS, RS Thrust) first, then
  Extension (ATR-units from 50SMA) + ADR%, then performance (1D/1W/1M/YTD);
  liquidity (mkt cap, avg vol, $ vol) is mainly a filter.
- Terminology is fixed: RS_STS, 1M-RS, RS Thrust, Extension, ADR%.
- Stack: React 19 + Vite + Tailwind 3; no new UI libraries without asking.
- Single local user, no auth, no mobile requirement.

## Brand Commitments

- Dark UI on stock Tailwind `gray-900` page / `gray-800` cards — explicitly kept.
- Inter for UI text, JetBrains Mono for tickers and numbers — intentional.
- Emerald/red reserved for up/down data; blue is the UI accent.

## Evidence on Hand

Real cached market data in `backend/cache/` (universe.json etc.). No marketing
content; this is a private tool.

## Product Principles

1. Never let the eye lose which ticker a number belongs to.
2. Leaders first: rank and surface strength, demote the rest.
3. Density is fine; ambiguity is not.
4. Manual, predictable refresh — no surprise data movement.
