"""
fetch_chart_data.py  —  OHLCV candle fetcher
---------------------------------------------
Called by chartDataService.js as a child process.
Usage:  python fetch_chart_data.py <symbol> <interval>

Supported intervals: 1m, 5m, 15m, 1h, 4h, 1d, 1w
  • 4h is synthesised by resampling 1-hour bars with pandas.
  • yfinance history limits apply (e.g. 1m only covers the last 7 days).

Prints a JSON array to stdout — each element:
  { time: <unix_seconds>, open, high, low, close, volume }

The array is guaranteed to be sorted ascending by time (required by
Lightweight Charts).

Run manually to test:
  python fetch_chart_data.py SPY 1d
"""

import json
import math
import sys
import time
import warnings

import yfinance as yf

warnings.filterwarnings("ignore")

# Mirror the same mapping used by fetch_market_data.py
YF_SYMBOL_MAP = {
    "DXY": "DX-Y.NYB",
}
YF_SYMBOL_FALLBACKS = {
    "DXY": ["DX=F"],
}


def _history_with_retry(ticker, period, interval, max_retries=4):
    """Retry yfinance history on rate-limit errors with exponential backoff."""
    for attempt in range(max_retries):
        try:
            return ticker.history(period=period, interval=interval)
        except Exception as exc:
            msg = str(exc).lower()
            is_rate_limit = "rate" in msg or "429" in msg or "too many" in msg
            if is_rate_limit and attempt < max_retries - 1:
                time.sleep(2 ** attempt)  # 1s, 2s, 4s
                continue
            raise

# Maps dashboard interval codes → yfinance parameters
INTERVAL_CONFIG = {
    "1m":  {"yf_interval": "1m",  "yf_period": "1d",   "resample": None},
    "5m":  {"yf_interval": "5m",  "yf_period": "5d",   "resample": None},
    "15m": {"yf_interval": "15m", "yf_period": "30d",  "resample": None},
    "1h":  {"yf_interval": "1h",  "yf_period": "6mo",  "resample": None},
    "4h":  {"yf_interval": "1h",  "yf_period": "1y",   "resample": "4h"},  # resampled
    "1d":  {"yf_interval": "1d",  "yf_period": "2y",   "resample": None},
    "1w":  {"yf_interval": "1wk", "yf_period": "10y",  "resample": None},
}


def safe_float(val, decimals=6):
    """Return a clean Python float, or None if the value is NaN/Inf/None."""
    if val is None:
        return None
    try:
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else round(f, decimals)
    except (TypeError, ValueError):
        return None


def main():
    if len(sys.argv) < 3:
        sys.stderr.write("Usage: fetch_chart_data.py <symbol> <interval> [period]\n")
        sys.exit(1)

    symbol   = sys.argv[1]
    interval = sys.argv[2]
    cfg      = INTERVAL_CONFIG.get(interval, INTERVAL_CONFIG["1d"])

    # Optional period override (e.g. "3mo" for mini-chart previews)
    period = sys.argv[3] if len(sys.argv) >= 4 else cfg["yf_period"]

    yf_sym    = YF_SYMBOL_MAP.get(symbol, symbol)
    fallbacks = YF_SYMBOL_FALLBACKS.get(symbol, [])

    hist = None
    for candidate in [yf_sym] + fallbacks:
        try:
            t = yf.Ticker(candidate)
            h = _history_with_retry(t, period, cfg["yf_interval"])
            if h is not None and not h.empty:
                hist = h
                break
        except Exception:
            continue

    if hist is None:
        sys.stderr.write(f"No data returned for {symbol}\n")
        sys.stdout.write("[]")
        sys.stdout.flush()
        return

    # Resample 1-hour bars → 4-hour bars when requested
    if cfg["resample"]:
        if hist.index.tz is None:
            import pandas as pd
            hist.index = hist.index.tz_localize("UTC")
        hist = hist.resample(cfg["resample"]).agg({
            "Open":   "first",
            "High":   "max",
            "Low":    "min",
            "Close":  "last",
            "Volume": "sum",
        }).dropna(subset=["Open", "Close"])

    result = []
    seen   = set()   # deduplicate timestamps (can occur after resampling)

    for ts, row in hist.iterrows():
        o = safe_float(row.get("Open"))
        h = safe_float(row.get("High"))
        l = safe_float(row.get("Low"))
        c = safe_float(row.get("Close"))
        v = safe_float(row.get("Volume", 0)) or 0

        if None in (o, h, l, c):
            continue   # skip bars with missing OHLC

        try:
            t = int(ts.timestamp())
        except Exception:
            continue

        if t in seen:
            continue
        seen.add(t)

        result.append({"time": t, "open": o, "high": h, "low": l, "close": c, "volume": v})

    result.sort(key=lambda x: x["time"])   # Lightweight Charts requires ascending order

    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
