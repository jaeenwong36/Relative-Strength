"""
fetch_universe_list.py
----------------------
Builds the *ticker list* for the Universe tab: US-listed COMMON stocks with a
market cap at or above MIN_MARKET_CAP (>= $1B).

Source: Yahoo's stock screener (yfinance `screen`), a few dozen cheap requests.
It replaced the NASDAQ screener API (api.nasdaq.com), which stopped answering
from the user's connection in Dec 2026: TLS completes, then every request hangs,
for curl, Python and a real browser alike, on every edge address; other Akamai
sites were fine. An IP block on NASDAQ's side, not fixable from code.

Completeness matters more than anything here (the list is refreshed monthly or
after a big IPO, and a missed ticker never shows up in the screener), so:
  * Two screens are combined: one on `intradaymarketcap`, one on last close's
    market cap. Some names (Woodside, WDS) carry only one of the two.
  * Every screen reads ALL its pages, sorted by ticker (a stable order, unlike
    market cap) and raises if a page comes back short.
  * Names in the previous list that the screens missed are re-checked one by one
    and kept if they still trade and are still >= $1B (`rescue`).
  * Exits non-zero, so the service keeps the old list, if the result is empty or
    under 75% of the previous list.

Sector / industry: Yahoo's screener doesn't return them. Names already in the
previous list keep their labels; new names get Yahoo's (`apply_labels`), with the
sector renamed to the NASDAQ-style names the Universe filter already uses.
At most MAX_NEW_LABELS lookups per run; names left blank are retried next run.

Usage:  fetch_universe_list.py [--previous path/to/universe_list.json]

Output (stdout JSON):
  { symbols: [ { symbol, name, exchange, marketCap, sector, industry }, ... ],
    count, fetchedAt }
"""

import json
import re
import sys
from datetime import datetime, timezone

# Universe-level floor: only common stocks with a market cap at or above this.
MIN_MARKET_CAP = 1_000_000_000

# NASDAQ Global Select / NYSE / NASDAQ Global Market / NASDAQ Capital / NYSE American / Cboe BZX / NYSE Arca.
# OTC venues (PNK, OQX, OQB, ...) are left out: they are foreign ordinaries.
EXCHANGES = ["NMS", "NYQ", "NGM", "NCM", "ASE", "BTS", "PCX"]
CAP_FIELDS = ["intradaymarketcap", "lastclosemarketcap.lasttwelvemonths"]
PAGE_SIZE = 250
MIN_KEEP_RATIO = 0.75
MAX_NEW_LABELS = 150

# Yahoo sector name -> the NASDAQ-style name the saved list and the Universe filter use.
SECTOR_NAMES = {
    "Healthcare":             "Health Care",
    "Financial Services":     "Finance",
    "Consumer Cyclical":      "Consumer Discretionary",
    "Consumer Defensive":     "Consumer Staples",
    "Communication Services": "Telecommunications",
}

# Reject anything that isn't a plain common share by name. NOTE: "when-issued" is
# deliberately NOT excluded: real common stocks (e.g. post-spinoff SanDisk/SNDK)
# carry a transient "When-Issued" tag.
EXCLUDE_NAME_RE = re.compile(
    r"\b(preferred|warrants?|rights?|units?|notes?|debentures?|convertible|"
    r"fund|etf|etn|index)\b|%",
    re.IGNORECASE,
)

# Accept only clean tickers: 1-5 letters, or a single-letter class suffix (BRK-B).
# Preferred / warrant / unit suffixes (ADC-PA, ABR^D) don't match.
PLAIN_SYM_RE = re.compile(r"^[A-Z]{1,5}$")
CLASS_SYM_RE = re.compile(r"^[A-Z]{1,4}[./-][A-Z]$")


def _clean_symbol(raw):
    """Return a yfinance-ready symbol, or None if it isn't a plain common share."""
    s = (raw or "").strip().upper()
    if PLAIN_SYM_RE.match(s):
        return s
    if CLASS_SYM_RE.match(s):
        return s.replace(".", "-").replace("/", "-")
    return None


def select_common(quotes):
    """Screener quotes -> sorted, de-duplicated rows of common stocks >= MIN_MARKET_CAP."""
    seen = {}
    for q in quotes:
        name = (q.get("longName") or q.get("shortName") or "").strip()
        sym = _clean_symbol(q.get("symbol"))
        cap = q.get("marketCap") or 0
        if q.get("quoteType") != "EQUITY" or not name or not sym:
            continue
        if EXCLUDE_NAME_RE.search(name) or cap < MIN_MARKET_CAP:
            continue
        seen.setdefault(sym, {
            "symbol": sym, "name": name, "exchange": "",
            "marketCap": float(cap), "sector": "", "industry": "",
        })
    return sorted(seen.values(), key=lambda r: r["symbol"])


def collect(get_page):
    """All quotes of one screen, by symbol. `get_page(offset)` -> {quotes, total}.
    Raises if the pages come up short, so a partial answer never becomes the list."""
    quotes, offset, total = {}, 0, None
    while total is None or offset < total:
        page = get_page(offset)
        total = page.get("total") or 0
        got = page.get("quotes") or []
        if not got:
            break
        for q in got:
            quotes[q["symbol"]] = q
        offset += PAGE_SIZE
    if len(quotes) < total * 0.99:
        raise RuntimeError(f"screener returned {len(quotes)} of {total} names (pages came up short)")
    return quotes


def rescue(previous, have, probe):
    """Previous-list names (>= $1B) missing from the screens that still trade and are
    still >= $1B. `probe(symbol)` -> current market cap, or None if it no longer trades."""
    kept = []
    for p in previous:
        sym = p["symbol"]
        if sym in have or (p.get("marketCap") or 0) < MIN_MARKET_CAP:
            continue
        cap = probe(sym)
        if cap and cap >= MIN_MARKET_CAP:
            kept.append({**p, "marketCap": float(cap)})
    return kept


def apply_labels(rows, previous, lookup):
    """Fill sector/industry in place: from the previous list where known, else from
    `lookup(symbol)` -> {sector, industry} (Yahoo), at most MAX_NEW_LABELS per run."""
    old = {p["symbol"]: p for p in previous}
    unknown = []
    for r in rows:
        p = old.get(r["symbol"]) or {}
        if p.get("sector") or p.get("industry"):
            r["sector"], r["industry"] = p.get("sector") or "", p.get("industry") or ""
        else:
            unknown.append(r)
    for r in unknown[:MAX_NEW_LABELS]:
        try:
            info = lookup(r["symbol"]) or {}
        except Exception:
            continue
        sector = info.get("sector") or ""
        r["sector"] = SECTOR_NAMES.get(sector, sector)
        r["industry"] = info.get("industry") or ""
    return len(unknown)


def check_size(rows, previous):
    """Refuse a list far smaller than the last one: that is a partial answer, not news."""
    before = sum(1 for p in previous if (p.get("marketCap") or 0) >= MIN_MARKET_CAP)
    if before and len(rows) < before * MIN_KEEP_RATIO:
        raise RuntimeError(f"only {len(rows)} names against {before} in the previous list; refusing to overwrite it")


# ── Network side (yfinance) ─────────────────────────────────────────────────

def _load_previous(path):
    if not path:
        return []
    try:
        with open(path, "r", encoding="utf-8") as fh:
            obj = json.load(fh)
        return (obj.get("data", obj) or {}).get("symbols") or []
    except (OSError, ValueError):
        return []


def _screen_quotes():
    import yfinance as yf
    from yfinance import EquityQuery
    merged = {}
    for field in CAP_FIELDS:
        query = EquityQuery("and", [
            EquityQuery("is-in", ["exchange", *EXCHANGES]),
            EquityQuery("gt", [field, MIN_MARKET_CAP]),
        ])
        get_page = lambda offset, q=query: yf.screen(q, size=PAGE_SIZE, offset=offset, sortField="ticker", sortAsc=True)
        got = collect(get_page)
        print(f"[universe-list] screen on {field}: {len(got)} names", file=sys.stderr)
        merged.update(got)
    return list(merged.values())


def _probe_factory(symbols):
    """Returns probe(symbol): market cap if it traded in the last 5 days, is >= $1B and is a stock, else None."""
    import yfinance as yf
    alive = set()
    if symbols:
        px = yf.download(symbols, period="5d", progress=False, auto_adjust=False, group_by="ticker", threads=True)
        names = set(px.columns.get_level_values(0))
        alive = {s for s in symbols if s in names and px[s]["Close"].dropna().shape[0] > 0}

    def probe(sym):
        if sym not in alive:
            return None
        cap = yf.Ticker(sym).fast_info.get("marketCap") or 0
        if cap < MIN_MARKET_CAP:
            return None
        # Closed-end funds (e.g. CSQ) were mislabelled as stock in the old NASDAQ list; Yahoo's own
        # name for them ("... Fund") gives them away.
        info = yf.Ticker(sym).info
        name = info.get("longName") or info.get("shortName") or ""
        return cap if info.get("quoteType") == "EQUITY" and not EXCLUDE_NAME_RE.search(name) else None
    return probe


def _lookup(sym):
    import yfinance as yf
    return yf.Ticker(sym).info


def build_universe(previous):
    rows = select_common(_screen_quotes())
    have = {r["symbol"] for r in rows}
    missing = [p for p in previous if p["symbol"] not in have and (p.get("marketCap") or 0) >= MIN_MARKET_CAP]
    kept = rescue(previous, have, _probe_factory([p["symbol"] for p in missing]))
    for r in kept:
        print(f"[universe-list] kept {r['symbol']}: missed by the screens but still trading", file=sys.stderr)
    rows = sorted(rows + kept, key=lambda r: r["symbol"])
    check_size(rows, previous)
    blank = apply_labels(rows, previous, _lookup)
    print(f"[universe-list] {len(rows)} common stocks >= ${MIN_MARKET_CAP/1e9:.0f}B "
          f"({len(kept)} rescued, {blank} new names needed labels)", file=sys.stderr)
    return rows


def main():
    previous = _load_previous(sys.argv[sys.argv.index("--previous") + 1] if "--previous" in sys.argv else None)
    universe = build_universe(previous)
    if not universe:
        # Never emit an empty universe: a non-zero exit makes the service keep
        # the previous cached list instead of overwriting it with nothing.
        print("[universe-list] universe is EMPTY; refusing to overwrite cache", file=sys.stderr)
        sys.exit(1)
    sys.stdout.write(json.dumps({
        "symbols":   universe,
        "count":     len(universe),
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }))
    sys.stdout.flush()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[universe-list] FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
