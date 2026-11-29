"""
fetch_universe_list.py
----------------------
Builds the *ticker list* for the Universe tab — US-listed COMMON stocks with a
market cap at or above MIN_MARKET_CAP (≥ $800M) — WITHOUT touching Yahoo.

Single source: the NASDAQ stock-screener API, which returns the whole US-listed
market (symbol, name, market cap, sector, industry) in one request. Non-common
instruments are stripped by name (warrants, preferreds, closed-end funds, notes)
and by symbol shape (preferred/unit suffixes like ABR^D). Class shares arrive in
slash form (AKO/A) and are converted to yfinance form (AKO-A).

The NASDAQ Trader symbol-directory files (nasdaqlisted.txt / otherlisted.txt)
were the previous universe source but are now bot-gated behind Imperva/Incapsula
(probed 2026-09: HTTP 200 with a JS-challenge HTML page) — don't retry with
plain requests. The screener rows don't carry an exchange, so `exchange` is
emitted as "" to keep the output shape unchanged; nothing in the app renders it.

This is intentionally separate from the price/metric fetch (fetch_universe_data.py)
so the list can be refreshed cheaply and often, and — because it hits only
api.nasdaq.com — it never competes with the Yahoo rate limit used by the
Theme / Sector / Universe-data pulls.

Exits non-zero if the universe comes out empty (screener down, blocked, or
format change) so the service keeps the previous cached list instead of
overwriting it with nothing.

Output (stdout JSON):
  { symbols: [ { symbol, name, exchange, marketCap, sector, industry }, ... ],
    count, fetchedAt }
"""

import json
import re
import sys
from datetime import datetime, timezone


# NASDAQ stock screener — one request returns the whole market with market cap,
# sector and industry. download=true makes it ignore the limit and return all rows.
SCREENER_URL    = "https://api.nasdaq.com/api/screener/stocks"
SCREENER_PARAMS = {"tableonly": "true", "limit": "25", "download": "true"}

# Universe-level floor: only common stocks with a market cap at or above this.
MIN_MARKET_CAP = 800_000_000

# api.nasdaq.com 403s without a browser-like Accept header.
SCREENER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    ),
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

# Accept only clean tickers: 1-5 letters, or a single-letter class suffix.
# The screener uses slash form (AKO/A); dotted form is kept for safety. Both
# convert to yfinance dash form (AKO-A). Everything carrying ^ or $ (preferred /
# unit / when-issued suffixes) is dropped.
PLAIN_SYM_RE = re.compile(r"^[A-Z]{1,5}$")
CLASS_SYM_RE = re.compile(r"^[A-Z]{1,4}[./][A-Z]$")


def _clean_symbol(raw):
    """Return a yfinance-ready symbol, or None if it isn't a plain common share."""
    s = (raw or "").strip().upper()
    if PLAIN_SYM_RE.match(s):
        return s
    if CLASS_SYM_RE.match(s):
        return s.replace(".", "-").replace("/", "-")
    return None


def _parse_cap(raw):
    """Parse a screener market-cap string ('39080108091.00') to a float; 0.0 if blank/bad."""
    try:
        return float(str(raw).replace(",", "").replace("$", "").strip() or 0)
    except (TypeError, ValueError):
        return 0.0


def _fetch_screener_rows():
    """Return the raw screener rows for the whole market. Raises on failure."""
    import requests
    r = requests.get(SCREENER_URL, params=SCREENER_PARAMS, headers=SCREENER_HEADERS, timeout=30)
    r.raise_for_status()
    payload = r.json().get("data") or {}
    rows = payload.get("rows")
    if rows is None:                                  # alternate shape: data.table.rows
        rows = (payload.get("table") or {}).get("rows", [])
    return rows or []


def build_universe():
    """Return a de-duplicated, sorted list of large-cap common stocks."""
    rows = _fetch_screener_rows()
    print(f"[universe-list] screener returned {len(rows)} rows", file=sys.stderr)

    seen = {}
    for row in rows:
        name = (row.get("name") or "").strip()
        if not name or EXCLUDE_NAME_RE.search(name):
            continue
        sym = _clean_symbol(row.get("symbol"))
        if not sym:
            continue
        if _parse_cap(row.get("marketCap")) < MIN_MARKET_CAP:
            continue
        seen.setdefault(sym, {
            "symbol":    sym,
            "name":      name,
            "exchange":  "",
            "marketCap": _parse_cap(row.get("marketCap")),
            "sector":    (row.get("sector")   or "").strip(),
            "industry":  (row.get("industry") or "").strip(),
        })

    universe = sorted(seen.values(), key=lambda r: r["symbol"])
    print(f"[universe-list] {len(universe)} common stocks ≥ "
          f"${MIN_MARKET_CAP/1e6:.0f}M after filtering", file=sys.stderr)
    return universe


def main():
    universe = build_universe()
    if not universe:
        # Never emit an empty universe — a non-zero exit makes the service keep
        # the previous cached list instead of overwriting it with nothing.
        print("[universe-list] universe is EMPTY — screener blocked or format "
              "changed; refusing to overwrite cache", file=sys.stderr)
        sys.exit(1)
    sys.stdout.write(json.dumps({
        "symbols":   universe,
        "count":     len(universe),
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
