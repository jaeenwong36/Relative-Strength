# Market Dashboard

## Summary

A personal market research dashboard built with React and Node.js. It pulls live data from Yahoo Finance via Python (yfinance) and presents it across seven tabs: Theme Tracker, Sector Strength, Universe, Movers, Macro Overview, Breadth Indicators, and Trade Log.

**Macro Overview** opens with a market checklist, a leadership box and MA breadth, then shows major indices, commodities, crypto, volatility, rates, and bonds as ticker cards, each with a live TradingView Lightweight Charts mini candlestick, and ends with breadth, sector leadership and industry ETF panels. Clicking a card opens a full-screen chart with OHLCV candles, volume, EMA 8/21, SMA 50, and seven selectable timeframes (1m to 1w).

**Sector Strength** and **Theme Tracker** rank ETFs using RS_STS — a relative strength score calculated as the PERCENTRANK of today's ETF/SPY price ratio within the last 22 daily ratios, scaled 0 to 1. A score of 1.0 means the ETF is at its strongest relative to SPY in the rolling one-month window.

**Universe** screens every US common stock with a market cap of $1 billion or more (about 2,500 names). **Movers** shows the day's biggest gainers and decliners side by side, grouped by industry.

**Breadth Indicators** aggregates sentiment and participation data including Fear & Greed, advance/decline, moving-average breadth, and Pradeep Bonde's Stockbee Market Monitor.

**Trade Log** tracks positions and calculates Van Tharp R-multiples on closed trades. Initial risk (1R) is frozen at entry as the dollar distance from entry price to initial stop loss across all add actions. Realized P&L is then divided by 1R to produce the R-multiple, giving a risk-normalized view of each trade's outcome independent of position size.

A local React and Node dashboard for monitoring market breadth, sector strength, themes, macro tickers, and your own trade log.

The app has two parts:

- `frontend`: Vite/React browser app.
- `backend`: Express API server that runs Python scripts to fetch market data.

Most market data comes from `yfinance`. Some breadth data also comes from public web sources such as CNN, Finviz, State Street files, the Stockbee Google Sheet, and Yahoo's stock screener.

## First-Time Setup

Install these before running the programme:

- Node.js 20 or newer.
- Python 3.10 or newer.
- Python packages used by the backend scripts:

```powershell
pip install yfinance requests
```

Then install the JavaScript dependencies from the project root:

```powershell
cd market-dashboard
npm run install:all
```

## Load The Programme

Start the backend and frontend together:

```powershell
npm run dev
```

Open the local frontend URL shown in the terminal. It is normally:

```text
http://localhost:5173
```

The backend normally runs at:

```text
http://localhost:3000
```

If Python is not found, edit `backend/.env` and set `PYTHON_CMD` to the Python executable on your machine. On Windows this is usually:

```env
PYTHON_CMD=python
```

On Mac/Linux this may be:

```env
PYTHON_CMD=python3
```

## First Run With No Cache

Some tabs fetch data immediately. Others start empty until you press `Refresh`.

Expected first-run behavior:

- `Macro Overview` fetches live data automatically.
- `Breadth Indicators` fetches Fear & Greed automatically. Manual fields like S&P 500 breadth and advancing declining data start empty and are manually inputted daily and cached. The Stockbee Market Monitor is retrieved via its refresh button.
- `Universe`, `Movers`, `Theme Tracker` and `Sector Strength` all read the Universe data. On a fresh install press `Refresh List` and then `Refresh Data` on the Universe tab (the data pull takes about 15 to 20 minutes).
- `Sector Strength` starts empty if `backend/cache/sector_rs.json` does not exist. Press `Refresh` once.
- `Theme Tracker` starts empty if `backend/cache/theme_tracker.json` does not exist. Press `Refresh` once.
- `Trade Log` loads from `backend/cache/trade_log.json`. It starts empty on a fresh install. Add your first trade manually.

Manual refreshes for heavier datasets are rate-limited, usually to one refresh every 10 minutes. If you press `Refresh` too soon, the app shows a cooldown timer, else there is a standard cooldown of 5 minutes. The total time needed to get everything running daily should take about 15 minutes.

## Features

### Macro Overview

A summary of the other tabs. It reads their cached data and never starts a data pull; `Refresh` re-reads caches and live quotes.

Top boxes:

- **Checklist** (score out of 5): SPY and QQQ daily 9 EMA above 21 EMA, SPY and QQQ 21-week EMA rising, and at least 7 of your last 20 meaningful trades in profit. A meaningful trade is +0.5R or better, or -0.5R or worse. A check that cannot be worked out shows a grey dash.
- **Leadership**: the theme ETF with the best 1-month return against RSP.
- **MA Breadth**: % of the S&P 500 above its 5, 20, 50 and 200-day averages.

Below them the market groups appear as ticker cards:

- US indices.
- International indices (Selected few).
- Commodities (Selected few).
- Crypto (Top 3).
- Volatility and dollar.
- Rates.
- Bonds (TLT, HYG).

Each card displays quote data, short performance numbers, and a TradingView Lightweight Charts mini candlestick. Click a card to open a full-screen chart modal with OHLCV candles, volume histogram, EMA 8/21, SMA 50, and seven timeframes (1m, 5m, 15m, 1h, 4h, 1d, 1w). An OHLC info bar above the chart updates in real time as you move the crosshair over any candle. The bottom row holds Breadth, Sector leadership (top four and bottom two sectors) and Industry ETFs (top five themes) panels.

### Theme Tracker

Tracks thematic ETFs and groups them by theme. The table includes:

- ETF ticker and name.
- Theme.
- Price.
- Extension.
- ADR%.
- RS_STS.
- 1D, 1W, 1M, and YTD performance.

Click column headers to sort. Click a row to view the ETF's top holdings. Holdings can also be sorted, and their tickers can be opened in a chart. Press `Refresh` to fetch and cache the latest theme data.

### Sector Strength

Tracks the 11 SPDR sector ETFs and ranks their relative strength. The table includes:

- Sector name.
- Price.
- Extension.
- ADR%.
- RS_STS.
- 1D, 1W, 1M, and YTD performance.

Click column headers to sort. Click a sector row to open its holdings table. Click tickers to open charts. Press `Refresh` to fetch and cache the latest sector data.

RS_STS is calculated as the PERCENTRANK of today's sector/SPY closing price ratio within the last 22 daily ratios (approximately one month). A value of 1.0 means the sector is at its highest relative strength versus SPY within that window; 0.0 means its lowest. Both the sector ETF and each individual holding are scored this way.

### Universe

A screener over every US common stock with a market cap of $1 billion or more, with search, price, dollar-volume and sector filters, column sorting and two column views. Click a row to lock it and see every metric; Enter opens the chart.

Two buttons feed it:

- `Refresh List` rebuilds the ticker list from Yahoo's stock screener (about 20 seconds). It shows how many names were added and removed ("+N / -M"), so new IPOs appear and delisted names drop out. The NASDAQ screener is not used because it blocks requests from this machine.
- `Refresh Data` pulls prices and metrics for the whole list (about 15 to 20 minutes, runs in the background). New names only appear in the table after this step. `Quick Refresh` (about 30 seconds) overlays live prices on the cached data.

ETF holdings for Theme Tracker and Sector Strength come from issuer files, a dated snapshot (`backend/scripts/manual_holdings_snapshot.json`, rebuild with `python backend/scripts/_build_holdings_snapshot.py` about once a month), or Yahoo's top 10.

### Movers

The day's movers from the Universe data, Positive on the left and Negative on the right, each half of the screen. Stocks are grouped by industry (or sector) and each ticker shows its hits (`|1D %| x 10`). Groups are ranked by total hits. Use `Min move %` to set the floor for a mover. Click a ticker to open its chart.

### Breadth Indicators

Shows broad market risk and participation indicators:

- Fear & Greed dial, with MA breadth beside it.
- Moving-average breadth values.
- Pradeep Bonde's Stockbee Market Monitor. Click the card to open a full view with today's numbers, six graphs and a history table. The 1D, 1W and 1M buttons set the bar size and show 1, 2 and 5 years. The five years before this one are downloaded once and kept in `backend/cache/secondary_breadth_archive.json`.
- ATR extension data.
- Manual advance/decline entry.

Manual advance/decline values are stored by the backend for the current session/day. If no value has been entered, that section starts blank.

### Trade Log

A local trading journal saved to `backend/cache/trade_log.json`. It does not require an account or database.

Use `Add Trade` to enter:

- Symbol.
- Entry date.
- Entry price.
- Number of positions.
- Stoploss.

Click a trade row to edit the trade, update the stoploss, add actions, trim positions, close positions, or delete the trade.

The trade table calculates:

- `Open Position`: shares/contracts still open.
- `Dollar Cost`: remaining cost basis.
- `Position Value`: open position multiplied by the latest refreshed current price.
- `Max Loss`: `(stoploss - average entry price) * open position`. Negative values are expected loss if stopped out; positive values mean the stop is above cost.
- `Realised P/L`: calculated from trim/close actions.
- `Actual Realised P/L`: optional manual realised result when closing a trade.
- `Status`: open or closed.

Use the Trade Log `Refresh` button to update current prices for the symbols in your log.

#### R-Multiples (Van Tharp)

R-multiples are calculated on closed trades only. Initial risk (1R) is the total dollar risk frozen at entry: for each add action, `|entry price − initial stop loss| × shares`, summed across all adds so averaged-in positions are correctly reflected. The R-multiple is then `realized P&L ÷ total 1R`. This gives a risk-normalized outcome that is independent of position size — a +2R trade means you made twice your initial risk regardless of how many shares you held.

#### Global Stats

Eight stat cards sit above the monthly accordions and cover all trades across all time:

- `Open Trades` / `Closed Trades`: live position counts.
- `Open Position Value`: sum of open position market values.
- `Win Rate`: winners as a percentage of all trades (open and closed).
- `Avg Holding Period`: average days held for winners and losers separately.
- `Avg Gain / Loss`: average realized or unrealized P/L for winners and losers.
- `Profit Factor`: gross profit divided by gross loss. Above 1.0 is profitable. Shows ∞ if there are no losing trades.
- `Expectancy`: average dollar return per trade. Calculated as `(win rate × avg win) − (loss rate × avg loss)`.

#### Monthly Journaling

Trades are grouped into monthly accordion boxes below the global stats. Click a box to expand it.

- All trades entered in April 2026 or May 2026 are combined into a single **APRIL / MAY 2026** group.
- From June 2026 onward each calendar month gets its own box, created automatically when the first trade for that month is added.
- Open positions from a prior period are shown inside the next month's accordion with a **↗ Rolled** badge so you can track them without losing sight of where they were entered. Rolled-in trades do not affect the destination month's stats.

Each expanded accordion shows a stats row for that period:

- `Total Trades`: number of trades entered in that month.
- `Open Trades`: open positions currently displayed in the accordion (including rolled-in).
- `Closed Trades`: trades that closed during that month (close-date basis).
- `Monthly Net P/L`: sum of realized P/L for trades that closed in that month.
- `Win Rate` / `Avg Gain` / `Avg Loss` / `Biggest Win` / `Biggest Loss`: calculated from trades that closed in that month only. Realized P/L only — open positions do not affect monthly stats.

## Cache And Storage

Backend cache files are written to:

```text
backend/cache/
```

These files let the app load heavier datasets quickly after the first refresh. If the folder is empty, the relevant tabs will show no cached data until you press `Refresh`.

Trade Log data is stored in:

```text
backend/cache/trade_log.json
```

If the backend file is empty on first load, the app checks browser localStorage under `market-dashboard.trade-log.v1` and migrates any existing data across automatically. After migration, localStorage is no longer used.

## Common Commands

Install all JavaScript dependencies:

```powershell
npm run install:all
```

Start the full development app:

```powershell
npm run dev
```

Start only the frontend:

```powershell
npm run dev:frontend
```

Start only the backend:

```powershell
npm run dev:backend
```

Build the frontend:

```powershell
npm run build
```

## Troubleshooting

If the frontend loads but data does not appear, check that the backend is running on `http://localhost:3000`.

If Python data fetches fail, confirm Python is installed and the required packages are available:

```powershell
python --version
pip show yfinance requests
```

If a manual refresh says it is rate-limited, wait for the cooldown shown in the app.

If first-load theme or sector data is empty, press that tab's `Refresh` button. Empty cache is normal on a clean install.
