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


def _live_quote(symbol):
    """Latest regular-market OHLC + price via Yahoo's v7 quote endpoint (through
    yfinance's authenticated session). Yahoo's daily history often omits/NaNs the
    current session, so this is used to make the daily chart's last candle live.
    Returns the quote dict, or None on any failure."""
    try:
        from yfinance import data as _yfdata
        yf.Ticker("SPY").fast_info.last_price          # warm cookie/crumb
        r = _yfdata.YfData().get(
            "https://query2.finance.yahoo.com/v7/finance/quote",
            params={"symbols": symbol},
        )
        if r.status_code != 200:
            return None
        res = r.json().get("quoteResponse", {}).get("result", [])
        return res[0] if res else None
    except Exception:
        return None


def _append_live_candle(result, hist, quote):
    """Fold today's live price into the daily series: update the in-progress bar
    if present, else append today's candle (the bar Yahoo's history dropped)."""
    if not result or not quote or quote.get("regularMarketPrice") is None:
        return
    import pandas as pd
    price = safe_float(quote.get("regularMarketPrice"))
    if price is None:
        return
    o   = safe_float(quote.get("regularMarketOpen"))    or price
    hi  = safe_float(quote.get("regularMarketDayHigh")) or price
    lo  = safe_float(quote.get("regularMarketDayLow"))  or price
    vol = safe_float(quote.get("regularMarketVolume"), 0) or 0
    hi  = max(hi, price, o)
    lo  = min(lo, price, o)

    tz = getattr(hist.index, "tz", None)
    mt = quote.get("regularMarketTime")
    try:
        ts = pd.Timestamp(mt, unit="s", tz="UTC")
        ts = ts.tz_convert(tz) if tz is not None else ts.tz_localize(None)
    except Exception:
        ts = pd.Timestamp.now(tz) if tz is not None else pd.Timestamp.now()
    t_today = int(ts.normalize().timestamp())          # midnight of the session, same convention as history

    last = result[-1]
    if last["time"] >= t_today:                        # in-progress bar already there
        last["close"] = price
        last["high"]  = max(last["high"], hi)
        last["low"]   = min(last["low"], lo)
    elif t_today > last["time"]:                        # today's bar missing → add it
        result.append({"time": t_today, "open": o, "high": hi, "low": lo, "close": price, "volume": vol})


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
    last_err = None
    for candidate in [yf_sym] + fallbacks:
        try:
            t = yf.Ticker(candidate)
            h = _history_with_retry(t, period, cfg["yf_interval"])
            if h is not None and not h.empty:
                hist = h
                break
        except Exception as exc:
            last_err = exc
            continue

    if hist is None:
        # Exit non-zero so the service treats this as a failure (serving stale
        # candles if it has them) instead of caching an empty array for the
        # whole TTL — a transient Yahoo error must not poison the cache.
        detail = f" ({last_err})" if last_err else ""
        sys.stderr.write(f"No data returned for {symbol}{detail}\n")
        sys.exit(1)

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

    # Daily history lags (latest bar is often NaN/missing) → make the last candle
    # reflect today's live price so the chart matches the live header quote.
    if interval == "1d":
        _append_live_candle(result, hist, _live_quote(yf_sym))

    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
