"""
fetch_universe_list.py
----------------------
Builds the *ticker list* for the Universe tab — US-listed COMMON stocks with a
market cap at or above MIN_MARKET_CAP (≥ $800M) — WITHOUT touching Yahoo.

Two sources, both Yahoo-free:
  - The two NASDAQ Trader symbol-directory files define the common-stock universe:
      nasdaqlisted.txt  (Nasdaq-listed)
      otherlisted.txt   (NYSE / NYSE American / NYSE Arca / etc.)
    ETFs, funds, preferreds, warrants, rights, units, notes and test issues are
    stripped out, leaving plain common shares (class shares like BRK.B are kept
    and converted to yfinance form, BRK-B).
  - The NASDAQ stock-screener API supplies fundamentals for the whole market in a
    single request: market cap, sector and industry. These are merged onto the
    common-stock universe by symbol, then the universe is filtered to names with
    market cap ≥ MIN_MARKET_CAP. (If the screener is unreachable, the cap filter
    is skipped so the list still builds, just without fundamentals.)

This is intentionally separate from the price/metric fetch (fetch_universe_data.py)
so the list can be refreshed cheaply and often, and — because it hits only
nasdaqtrader.com / api.nasdaq.com — it never competes with the Yahoo rate limit
used by the Theme / Sector / Universe-data pulls.

Output (stdout JSON):
  { symbols: [ { symbol, name, exchange, marketCap, sector, industry }, ... ],
    count, fetchedAt }
"""

import json
import re
import sys
from datetime import datetime, timezone


NASDAQ_LISTED_URL = "https://www.nasdaqtrader.com/dynamic/symdir/nasdaqlisted.txt"
OTHER_LISTED_URL  = "https://www.nasdaqtrader.com/dynamic/symdir/otherlisted.txt"

# NASDAQ stock screener — one request returns the whole market with market cap,
# sector and industry. download=true makes it ignore the limit and return all rows.
SCREENER_URL    = "https://api.nasdaq.com/api/screener/stocks"
SCREENER_PARAMS = {"tableonly": "true", "limit": "25", "download": "true"}

# Universe-level floor: only common stocks with a market cap at or above this.
MIN_MARKET_CAP = 800_000_000

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    ),
}

# api.nasdaq.com 403s without a browser-like Accept header.
SCREENER_HEADERS = {
    **HEADERS,
    "Accept":          "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
}

# Reject anything that isn't a plain common share by name. NOTE: "when-issued" is
# deliberately NOT excluded — real common stocks (e.g. post-spinoff SanDisk/SNDK)
# carry a transient "When-Issued" tag; genuine non-common WI rows (preferred/unit
# WI) are still caught by their own keywords below.
EXCLUDE_NAME_RE = re.compile(
    r"\b(preferred|warrants?|rights?|units?|notes?|debentures?|convertible|"
    r"fund|etf|etn|index)\b|%",
    re.IGNORECASE,
)

# Accept only clean tickers: 1-5 letters, or a single-letter class suffix
# (e.g. BRK.B -> BRK-B). Everything carrying $, =, ^ or multi-char dotted
# suffixes (preferred/warrant/rights/unit/when-issued) is dropped.
PLAIN_SYM_RE = re.compile(r"^[A-Z]{1,5}$")
CLASS_SYM_RE = re.compile(r"^[A-Z]{1,4}\.[A-Z]$")

# otherlisted exchange code -> label
EXCHANGE_LABELS = {
    "A": "NYSE American",
    "N": "NYSE",
    "P": "NYSE Arca",
    "Z": "Cboe BZX",
    "V": "IEX",
}


def _clean_symbol(raw):
    """Return a yfinance-ready symbol, or None if it isn't a plain common share."""
    s = (raw or "").strip().upper()
    if PLAIN_SYM_RE.match(s):
        return s
    if CLASS_SYM_RE.match(s):
        return s.replace(".", "-")
    return None


def _norm_symbol(raw):
    """Normalise any symbol to the dash form used by the universe (BRK/B, BRK.B → BRK-B)."""
    return (raw or "").strip().upper().replace("/", "-").replace(".", "-")


def _parse_cap(raw):
    """Parse a screener market-cap string ('39080108091.00') to a float; 0.0 if blank/bad."""
    try:
        return float(str(raw).replace(",", "").replace("$", "").strip() or 0)
    except (TypeError, ValueError):
        return 0.0


def _download_text(url):
    import requests
    r = requests.get(url, headers=HEADERS, timeout=20)
    r.raise_for_status()
    return r.text


def _fetch_screener_meta():
    """Return { NORMSYM: {marketCap, sector, industry} } for the whole market.

    One call to the NASDAQ screener API. Raises on network/parse failure so the
    caller can decide to skip the cap filter rather than build an empty universe.
    """
    import requests
    r = requests.get(SCREENER_URL, params=SCREENER_PARAMS, headers=SCREENER_HEADERS, timeout=30)
    r.raise_for_status()
    payload = r.json().get("data") or {}
    rows = payload.get("rows")
    if rows is None:                                  # alternate shape: data.table.rows
        rows = (payload.get("table") or {}).get("rows", [])

    meta = {}
    for row in rows or []:
        sym = _norm_symbol(row.get("symbol"))
        if not sym:
            continue
        meta[sym] = {
            "marketCap": _parse_cap(row.get("marketCap")),
            "sector":    (row.get("sector")   or "").strip(),
            "industry":  (row.get("industry") or "").strip(),
        }
    return meta


def _parse_listing(text, sym_idx, name_idx, exch_idx, etf_idx, test_idx, exch_label=None):
    """Parse one pipe-delimited NASDAQ Trader file into common-stock rows."""
    out = []
    lines = text.splitlines()
    if not lines:
        return out
    # First line is the header, last line is "File Creation Time: ...".
    for line in lines[1:]:
        if not line or line.startswith("File Creation Time"):
            continue
        cols = line.split("|")
        if len(cols) <= max(sym_idx, name_idx, etf_idx, test_idx):
            continue

        if cols[etf_idx].strip().upper() == "Y":         # ETFs / ETNs
            continue
        if cols[test_idx].strip().upper() == "Y":        # test issues
            continue

        name = cols[name_idx].strip()
        if not name or EXCLUDE_NAME_RE.search(name):
            continue

        sym = _clean_symbol(cols[sym_idx])
        if not sym:
            continue

        if exch_label is not None:
            exchange = exch_label
        else:
            exchange = EXCHANGE_LABELS.get(cols[exch_idx].strip().upper(), cols[exch_idx].strip())

        out.append({"symbol": sym, "name": name, "exchange": exchange})
    return out


def build_universe():
    """Return a de-duplicated, sorted list of {symbol, name, exchange} common stocks."""
    rows = []

    try:
        # nasdaqlisted: Symbol|Security Name|Market Category|Test Issue|Financial Status|Round Lot|ETF|NextShares
        txt = _download_text(NASDAQ_LISTED_URL)
        rows += _parse_listing(txt, sym_idx=0, name_idx=1, exch_idx=None,
                               etf_idx=6, test_idx=3, exch_label="Nasdaq")
    except Exception as exc:
        print(f"[universe-list] nasdaqlisted failed: {exc}", file=sys.stderr)

    try:
        # otherlisted: ACT Symbol|Security Name|Exchange|CQS Symbol|ETF|Round Lot|Test Issue|NASDAQ Symbol
        txt = _download_text(OTHER_LISTED_URL)
        rows += _parse_listing(txt, sym_idx=0, name_idx=1, exch_idx=2,
                               etf_idx=4, test_idx=6, exch_label=None)
    except Exception as exc:
        print(f"[universe-list] otherlisted failed: {exc}", file=sys.stderr)

    seen = {}
    for r in rows:
        seen.setdefault(r["symbol"], r)
    universe = sorted(seen.values(), key=lambda r: r["symbol"])
    print(f"[universe-list] {len(universe)} common stocks after name/symbol filtering", file=sys.stderr)

    # Merge in market cap / sector / industry, then keep only large caps.
    meta = {}
    try:
        meta = _fetch_screener_meta()
        print(f"[universe-list] screener returned fundamentals for {len(meta)} symbols", file=sys.stderr)
    except Exception as exc:
        print(f"[universe-list] screener fetch failed ({exc}) — keeping all caps", file=sys.stderr)

    for r in universe:
        m = meta.get(r["symbol"])
        r["marketCap"] = m["marketCap"] if m else None
        r["sector"]    = m["sector"]    if m else ""
        r["industry"]  = m["industry"]  if m else ""

    if meta:
        before = len(universe)
        universe = [r for r in universe if (r["marketCap"] or 0) >= MIN_MARKET_CAP]
        print(f"[universe-list] market-cap filter ≥ ${MIN_MARKET_CAP/1e6:.0f}M: "
              f"{before} → {len(universe)} stocks", file=sys.stderr)

    return universe


def main():
    universe = build_universe()
    sys.stdout.write(json.dumps({
        "symbols":   universe,
        "count":     len(universe),
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
