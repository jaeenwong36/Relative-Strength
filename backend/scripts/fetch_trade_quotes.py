"""
fetch_trade_quotes.py
---------------------
Fetches latest prices for arbitrary trade-log symbols via yfinance.

Run manually:
  python fetch_trade_quotes.py SNDK AAPL

Output:
  {
    "SNDK": { "symbol": "SNDK", "price": 123.45 },
    "AAPL": { "symbol": "AAPL", "price": 234.56 }
  }
"""

import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed

import yfinance as yf


def safe_float(value, decimals=4):
    if value is None:
        return None
    try:
        number = float(value)
        if math.isnan(number) or math.isinf(number):
            return None
        return round(number, decimals)
    except (TypeError, ValueError):
        return None


def fetch_one(symbol):
    clean_symbol = symbol.strip().upper()
    if not clean_symbol:
        return None

    try:
        ticker = yf.Ticker(clean_symbol)
        fast_info = ticker.fast_info
        price = safe_float(getattr(fast_info, "last_price", None))

        if price is None:
            hist = ticker.history(period="5d", interval="1d")
            if hist is not None and len(hist) > 0:
                price = safe_float(hist["Close"].iloc[-1])

        return clean_symbol, {
            "symbol": clean_symbol,
            "price": price,
            "error": None if price is not None else "No price returned",
        }
    except Exception as exc:
        return clean_symbol, {
            "symbol": clean_symbol,
            "price": None,
            "error": str(exc),
        }


def main():
    symbols = sorted(set(arg.strip().upper() for arg in sys.argv[1:] if arg.strip()))
    results = {}

    with ThreadPoolExecutor(max_workers=min(8, max(1, len(symbols)))) as pool:
        futures = [pool.submit(fetch_one, symbol) for symbol in symbols]
        for future in as_completed(futures):
            result = future.result()
            if result:
                symbol, data = result
                results[symbol] = data

    sys.stdout.write(json.dumps(results))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
