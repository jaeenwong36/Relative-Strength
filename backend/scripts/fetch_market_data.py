"""
fetch_market_data.py  —  Market quote + sparkline + performance fetcher
-----------------------------------------------------------------------
Called by marketDataService.js as a child process.
Fetches live quote data, 5-day hourly sparkline, and 1D/1W/YTD performance
for all dashboard symbols using yfinance, then prints a single JSON object to stdout.

Output shape:
  {
    "SPY": {
      symbol, name, price, change, changePercent, prevClose,
      sparkline[], perf1d, perf1w, perfYtd
    },
    ...
  }

Run manually to test:
  python fetch_market_data.py
"""

import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed

import yfinance as yf

SYMBOLS = {
    # US Indices
    "SPY":     "S&P 500 ETF",
    "QQQ":     "Nasdaq 100 ETF",
    "DIA":     "Dow Jones ETF",
    "IWM":     "Russell 2000 ETF",
    "RSP":     "S&P 500 Equal Wt",
    "^GSPC":   "S&P 500 Index",
    # International
    "^HSI":    "Hang Seng Index",
    "EWJ":     "Japan (EWJ)",
    "EWG":     "Germany (EWG)",
    "EWU":     "UK (EWU)",
    "EEM":     "Emerging Markets",
    "FXI":     "China (FXI)",
    # Commodities
    "CL=F":    "Crude Oil",
    "GC=F":    "Gold",
    "SI=F":    "Silver",
    "PL=F":    "Platinum",
    "HG=F":    "Copper",
    "NG=F":    "Natural Gas",
    # Crypto
    "BTC-USD": "Bitcoin",
    "ETH-USD": "Ethereum",
    "SOL-USD": "Solana",
    # Volatility & Dollar
    "^VIX":    "Volatility Index",
    "DXY":     "US Dollar Index",
    # Rates
    "^IRX":    "2Y Treasury Yield",
    "^TNX":    "10Y Treasury Yield",
    "^TYX":    "30Y Treasury Yield",
    # Bonds
    "TLT":     "20Y+ Treasury ETF",
    "HYG":     "High Yield Bond ETF",
}

# yfinance uses a different symbol for some tickers
YF_SYMBOL_MAP = {
    "DXY": "DX-Y.NYB",
}
# Fallback symbols to try if the primary yfinance lookup fails
YF_SYMBOL_FALLBACKS = {
    "DXY": ["DX=F"],
}


def safe_float(val, decimals=4):
    """Return a clean Python float, or None if the value is NaN/Inf/None."""
    if val is None:
        return None
    try:
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else round(f, decimals)
    except (TypeError, ValueError):
        return None


def _fetch_ticker_data(yf_sym):
    """Run all yfinance calls for one symbol. Returns (fast_info, hist_1h, hist_daily)."""
    t = yf.Ticker(yf_sym)
    fi = t.fast_info
    hist_1h    = t.history(period="5d",  interval="1h")
    hist_daily = t.history(period="ytd", interval="1d")
    return fi, hist_1h, hist_daily


def fetch_one(symbol, label):
    """Fetch quote + sparkline + performance for a single ticker."""
    yf_sym = YF_SYMBOL_MAP.get(symbol, symbol)
    fallbacks = YF_SYMBOL_FALLBACKS.get(symbol, [])

    fi = hist_1h = hist_daily = None
    last_exc = None

    for candidate in [yf_sym] + fallbacks:
        try:
            fi, hist_1h, hist_daily = _fetch_ticker_data(candidate)
            # Consider it a success if we got at least some history
            if hist_1h is not None and len(hist_1h) > 0:
                break
        except Exception as exc:
            last_exc = exc
            fi = hist_1h = hist_daily = None

    if fi is None:
        exc_msg = str(last_exc) if last_exc else "no data returned"
        return symbol, {
            "symbol": symbol, "name": label,
            "price": None, "change": None, "changePercent": None, "prevClose": None,
            "sparkline": [], "perf1d": None, "perf1w": None, "perfYtd": None,
            "error": exc_msg,
        }

    try:
        price      = safe_float(fi.last_price)
        prev_close = safe_float(fi.previous_close)

        closes = [safe_float(v) for v in hist_1h["Close"].tolist() if safe_float(v) is not None]

        if not price and closes:
            price = closes[-1]

        # 1D performance
        change     = safe_float(price - prev_close) if price is not None and prev_close is not None else None
        change_pct = safe_float((change / prev_close) * 100, 2) if change is not None and prev_close else None

        # 1W and YTD from daily history
        perf_1w = perf_ytd = None
        if hist_daily is not None and len(hist_daily) > 0 and price is not None:
            ytd_start = safe_float(hist_daily["Close"].iloc[0])
            if ytd_start:
                perf_ytd = safe_float((price - ytd_start) / ytd_start * 100, 2)

            # 5 trading days back
            week_idx = max(0, len(hist_daily) - 6)
            week_ago = safe_float(hist_daily["Close"].iloc[week_idx])
            if week_ago:
                perf_1w = safe_float((price - week_ago) / week_ago * 100, 2)

        return symbol, {
            "symbol":        symbol,
            "name":          label,
            "price":         price,
            "change":        change,
            "changePercent": change_pct,
            "prevClose":     prev_close,
            "sparkline":     closes,
            "perf1d":        change_pct,
            "perf1w":        perf_1w,
            "perfYtd":       perf_ytd,
        }
    except Exception as exc:
        return symbol, {
            "symbol": symbol, "name": label,
            "price": None, "change": None, "changePercent": None, "prevClose": None,
            "sparkline": [], "perf1d": None, "perf1w": None, "perfYtd": None,
            "error": str(exc),
        }


def main():
    results = {}
    with ThreadPoolExecutor(max_workers=12) as pool:
        futures = {pool.submit(fetch_one, sym, label): sym for sym, label in SYMBOLS.items()}
        for future in as_completed(futures):
            sym, data = future.result()
            results[sym] = data

    sys.stdout.write(json.dumps(results))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
