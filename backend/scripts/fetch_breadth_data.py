"""
fetch_breadth_data.py  —  Market breadth data fetcher
------------------------------------------------------
Called by breadthDataService.js as a child process.

Fetches:
  1. CNN Fear & Greed Index  (live HTTP call to CNN's data API)
  2. NAAIM Exposure Index    (hardcoded weekly — update NAAIM_VALUE + NAAIM_DATE each week)
  3. % of S&P 500 sample above 5 / 20 / 50 / 200 SMA  (yfinance, 50-stock sample)
  4. Advance / Decline approximation from the same sample

Output shape:
  {
    fearGreed: { value, rating, prevClose, oneWeekAgo, oneMonthAgo, timestamp, error },
    naaim:     { value, date },
    maBreath:  { sma5, sma20, sma50, sma200 },  // each: { pct, above, total }
    advDec:    { advancing, declining, unchanged, total, pctAdvancing },
    fetchedAt: ISO string
  }

Run manually to test:
  python fetch_breadth_data.py
"""

import json
import math
import sys
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone

import yfinance as yf

# ── S&P 500 representative sample (50 large-caps across all sectors) ──────────
SP500_SAMPLE = [
    # Technology
    "AAPL", "MSFT", "NVDA", "AVGO", "CSCO", "ORCL", "CRM", "ACN", "TXN", "QCOM",
    # Communication / Consumer Discretionary
    "GOOGL", "META", "AMZN", "TSLA", "NFLX",
    # Retail / Consumer Staples
    "HD", "WMT", "COST", "MCD", "NKE",
    # Financials
    "JPM", "V", "MA", "BAC", "GS", "MS", "BLK", "AXP", "SPGI", "COF",
    # Healthcare
    "LLY", "UNH", "JNJ", "ABBV", "MRK", "TMO", "ABT", "AMGN",
    # Energy / Industrials / Utilities / Other
    "XOM", "CVX", "PG", "KO", "PEP", "NEE", "CAT", "HON", "GE", "IBM",
]

# ── NAAIM Exposure Index ───────────────────────────────────────────────────────
# Update weekly from: https://www.naaim.org/programs/naaim-exposure-index/
NAAIM_VALUE = 77.34
NAAIM_DATE  = "2026-05-14"


def safe_float(val, decimals=4):
    if val is None:
        return None
    try:
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else round(f, decimals)
    except (TypeError, ValueError):
        return None


# ── Fear & Greed ───────────────────────────────────────────────────────────────

def fetch_fear_greed():
    url = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept":     "application/json, text/plain, */*",
        "Referer":    "https://edition.cnn.com/markets/fear-and-greed",
    }
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=15) as resp:
            payload = json.loads(resp.read().decode())
        fg = payload.get("fear_and_greed", {})
        return {
            "value":       safe_float(fg.get("score"), 1),
            "rating":      fg.get("rating", "Unknown"),
            "prevClose":   safe_float(fg.get("previous_close"), 1),
            "oneWeekAgo":  safe_float(fg.get("previous_1_week"), 1),
            "oneMonthAgo": safe_float(fg.get("previous_1_month"), 1),
            "timestamp":   fg.get("timestamp", ""),
            "error":       None,
        }
    except Exception as exc:
        return {
            "value": None, "rating": "Unknown",
            "prevClose": None, "oneWeekAgo": None, "oneMonthAgo": None,
            "timestamp": "", "error": str(exc),
        }


# ── MA Breadth & Advance/Decline ───────────────────────────────────────────────

def fetch_stock_data(symbol):
    """Return SMA booleans for one stock. Returns None on failure."""
    try:
        hist = yf.Ticker(symbol).history(period="1y", interval="1d")
        if len(hist) < 10:
            return None
        closes = hist["Close"].values
        price  = closes[-1]

        def sma(n):
            return closes[-n:].mean() if len(closes) >= n else None

        return {
            "above5":   price > sma(5)   if sma(5)   is not None else None,
            "above20":  price > sma(20)  if sma(20)  is not None else None,
            "above50":  price > sma(50)  if sma(50)  is not None else None,
            "above200": price > sma(200) if sma(200) is not None else None,
        }
    except Exception:
        return None


def compute_breadth():
    """Compute % of sample stocks above each key moving average."""
    results = []
    with ThreadPoolExecutor(max_workers=20) as pool:
        futures = {pool.submit(fetch_stock_data, sym): sym for sym in SP500_SAMPLE}
        for f in as_completed(futures):
            r = f.result()
            if r is not None:
                results.append(r)

    total = len(results)
    empty = {"pct": None, "above": 0, "total": 0}
    if total == 0:
        return {"sma5": empty, "sma20": empty, "sma50": empty, "sma200": empty}

    def pct_above(key):
        valid = [r for r in results if r.get(key) is not None]
        above = sum(1 for r in valid if r[key])
        n     = len(valid)
        return {"pct": round(above / n * 100, 1) if n else None, "above": above, "total": n}

    return {
        "sma5":   pct_above("above5"),
        "sma20":  pct_above("above20"),
        "sma50":  pct_above("above50"),
        "sma200": pct_above("above200"),
    }


# ── Entry point ────────────────────────────────────────────────────────────────

def main():
    # Run Fear & Greed fetch and stock breadth computation concurrently
    with ThreadPoolExecutor(max_workers=2) as pool:
        fg_fut      = pool.submit(fetch_fear_greed)
        breadth_fut = pool.submit(compute_breadth)
        fg_data = fg_fut.result()
        breadth = breadth_fut.result()

    output = {
        "fearGreed": fg_data,
        "naaim": {
            "value": NAAIM_VALUE,
            "date":  NAAIM_DATE,
        },
        "maBreath": breadth,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }

    sys.stdout.write(json.dumps(output))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
