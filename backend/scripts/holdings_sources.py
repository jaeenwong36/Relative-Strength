"""
holdings_sources.py
-------------------
Full ETF constituent lists from public issuer daily files — no accounts, no API
keys. Each fetcher returns [{symbol, name, weight}] sorted by weight desc, or []
on any failure so callers fall back to fetch_sector_data.fetch_holdings_for_etf
(SSGA -> yfinance top-10 -> hardcoded).

Covered issuers (verified 2026-07; AdvisorShares/Tema verified 2026-09):
  Global X      — BROKEN since Dec 2026: the fund page no longer links the CSV (its
                  site builds the download with a script), so fetch_globalx_holdings
                  returns [] for every fund. Those ETFs ride the stockanalysis
                  snapshot (where it returns 12+ names) or Yahoo's top 10.
  ARK           — fixed daily CSV per fund on assets.ark-funds.com
  AdvisorShares — fixed daily CSV per fund on advisorshares.com (MSOS)
  Tema          — fund page links a date-stamped daily CSV on temaetfs.com
                  (two requests: page -> CSV; NASA)
  SPDR          — NOT here; fetch_sector_data.fetch_ssga_holdings already
                  returns full lists and fetch_holdings_for_etf tries it first
  Roundhill     — publishes only quarterly PDFs, so MAGS / DRAM / MEME use the
                  hand-curated MANUAL_HOLDINGS lists below instead of the
                  yfinance top-10 fallback (which returns swap collateral like
                  FGXXX for these swap-based funds)

iShares was probed and is intentionally absent: the historical
`.ajax?fileType=csv` endpoint (and the JSON variant, with or without
siteEntryPassthrough / browser headers) now returns the JS page shell to plain
HTTP clients — an Akamai bot gate. Those funds stay on the yfinance top-10
fallback.
"""

import csv
import io
import re
import sys

from fetch_sector_data import _yahoo_symbol

UA_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
}

# Theme tickers handled per issuer (from THEME_ETFS in fetch_theme_data.py)
GLOBALX_FUNDS = {
    "AIQ", "VPN", "DTCR", "BUG", "BOTZ", "FINX", "HERO", "DRIV",
    "LIT", "URA", "SIL", "COPX", "PAVE", "SNSR", "SHLD",
    "ARGT", "CHIQ", "CLOU", "HYDR", "SOCL", "SIX",
}
ARK_FUNDS = {
    "ARKK": "ARK_INNOVATION_ETF_ARKK_HOLDINGS",
    "ARKQ": "ARK_AUTONOMOUS_TECH._&_ROBOTICS_ETF_ARKQ_HOLDINGS",
    "ARKF": "ARK_FINTECH_INNOVATION_ETF_ARKF_HOLDINGS",
    "ARKG": "ARK_GENOMIC_REVOLUTION_ETF_ARKG_HOLDINGS",
    "ARKX": "ARK_SPACE_EXPLORATION_&_INNOVATION_ETF_ARKX_HOLDINGS",
    "ARKW": "ARK_NEXT_GENERATION_INTERNET_ETF_ARKW_HOLDINGS",
}
ADVISORSHARES_FUNDS = {"MSOS"}
TEMA_FUNDS          = {"NASA", "CANC"}
# ESPO/NLR/REMX have no working xlsx path (probed 2026-09) — they ride the
# stockanalysis snapshot instead.
VANECK_FUNDS        = {"GDX", "GDXJ", "OIH", "SMH", "SLX", "MOO", "RTH", "PPH"}
# KRBN deliberately absent: it holds carbon futures + collateral, and futures
# proxies stay blank like IBIT/GLD.
KRANESHARES_FUNDS   = {"KWEB", "KURE"}

# Rows that aren't equity constituents (cash sweeps, forwards)
NON_EQUITY = {"CASH", "USD", "USD CASH", "-", "--"}


def _norm_symbol(raw):
    """Issuer ticker -> display/yfinance symbol. Foreign listings with an
    exchange suffix ('AGE AU', '6857 JP') are kept verbatim — they still show
    name+weight in the holdings modal but are never sent to yfinance."""
    t = (raw or "").strip().upper()
    if not t or t in NON_EQUITY:
        return None
    if " " in t:
        return t                      # foreign listing, display-only
    return _yahoo_symbol(t)           # BRK.B -> BRK-B etc.


def _weight(raw):
    try:
        return round(float(str(raw).replace("%", "").replace(",", "").strip()), 4)
    except (TypeError, ValueError):
        return None


def fetch_globalx_holdings(etf_symbol):
    """Global X: fund page embeds
    https://assets.globalxetfs.com/funds/holdings/{fund}_full-holdings_{YYYYMMDD}.csv
    CSV header (after 2 title lines):
    % of Net Assets,Ticker,Name,SEDOL,Market Price ($),Shares Held,Market Value ($)
    """
    try:
        import requests
        page = requests.get(
            f"https://www.globalxetfs.com/funds/{etf_symbol.lower()}/",
            headers=UA_HEADERS, timeout=20,
        )
        m = re.search(
            r"https://assets\.globalxetfs\.com/funds/holdings/[a-z0-9]+_full-holdings_\d{8}\.csv",
            page.text,
        )
        if not m:
            print(f"[GlobalX {etf_symbol}] no holdings CSV link on fund page", file=sys.stderr)
            return []
        r = requests.get(m.group(0), headers=UA_HEADERS, timeout=20)
        if r.status_code != 200:
            print(f"[GlobalX {etf_symbol}] CSV HTTP {r.status_code}", file=sys.stderr)
            return []

        lines = r.text.splitlines()
        start = next((i for i, l in enumerate(lines) if l.startswith("% of Net Assets")), None)
        if start is None:
            print(f"[GlobalX {etf_symbol}] unexpected CSV header", file=sys.stderr)
            return []

        out = []
        for row in csv.DictReader(io.StringIO("\n".join(lines[start:]))):
            sym = _norm_symbol(row.get("Ticker"))
            if not sym:
                continue
            out.append({
                "symbol": sym,
                "name":   (row.get("Name") or sym).strip().title(),
                "weight": _weight(row.get("% of Net Assets")),
            })
        out.sort(key=lambda h: h["weight"] or 0, reverse=True)
        return out
    except Exception as exc:
        print(f"[GlobalX {etf_symbol}] {exc}", file=sys.stderr)
        return []


# ARK appends Bloomberg composite exchange codes to some tickers. The U* codes
# are US venues (UQ=NASDAQ, UN=NYSE, UW=NASDAQ GS, ...) — strip those so the
# symbol joins the metrics union; other codes (FP, GR, JP...) stay foreign.
_ARK_US_SUFFIX = re.compile(r"^([A-Z0-9.\-]+) U[A-Z]$")


def fetch_ark_holdings(etf_symbol):
    """ARK: daily CSV with columns
    date,fund,company,ticker,cusip,shares,market value ($),weight (%)"""
    fund_file = ARK_FUNDS.get(etf_symbol)
    if not fund_file:
        return []
    try:
        import requests
        r = requests.get(
            f"https://assets.ark-funds.com/fund-documents/funds-etf-csv/{fund_file}.csv",
            headers=UA_HEADERS, timeout=20,
        )
        if r.status_code != 200 or not r.text.lstrip().startswith("date"):
            print(f"[ARK {etf_symbol}] HTTP {r.status_code} / unexpected body", file=sys.stderr)
            return []

        out = []
        for row in csv.DictReader(io.StringIO(r.text)):
            raw = (row.get("ticker") or "").strip().upper()
            us = _ARK_US_SUFFIX.match(raw)
            sym = _norm_symbol(us.group(1) if us else raw)
            if not sym:
                continue
            out.append({
                "symbol": sym,
                "name":   (row.get("company") or sym).strip().title(),
                "weight": _weight(row.get("weight (%)")),
            })
        out.sort(key=lambda h: h["weight"] or 0, reverse=True)
        return out
    except Exception as exc:
        print(f"[ARK {etf_symbol}] {exc}", file=sys.stderr)
        return []


def fetch_advisorshares_holdings(etf_symbol):
    """AdvisorShares: fixed daily CSV per fund. Header:
    Date,Account Symbol,Stock Ticker,Security Number,Security Description,
    Shares/Par (Full),Price (Base),Traded Market Value (Base),
    Portfolio Weight %,Asset Group — swap rows carry the underlying's ticker."""
    try:
        import requests
        r = requests.get(
            "https://advisorshares.com/wp-content/uploads/csv/holdings/"
            f"AdvisorShares_{etf_symbol.upper()}_Holdings_File.csv",
            headers=UA_HEADERS, timeout=20,
        )
        if r.status_code != 200 or "Stock Ticker" not in r.text.splitlines()[0]:
            print(f"[AdvisorShares {etf_symbol}] HTTP {r.status_code} / unexpected body", file=sys.stderr)
            return []
        out = []
        for row in csv.DictReader(io.StringIO(r.text)):
            # MM = derivatives collateral / money market, CA = cash sweep
            if (row.get("Asset Group") or "").strip().upper() in {"MM", "CA", "C"}:
                continue
            sym = _norm_symbol(row.get("Stock Ticker"))
            if not sym:
                continue
            name = (row.get("Security Description") or sym).strip().title()
            name = re.sub(r"\s+Swap$", "", name)
            out.append({"symbol": sym, "name": name, "weight": _weight(row.get("Portfolio Weight %"))})
        out.sort(key=lambda h: h["weight"] or 0, reverse=True)
        return out
    except Exception as exc:
        print(f"[AdvisorShares {etf_symbol}] {exc}", file=sys.stderr)
        return []


def fetch_tema_holdings(etf_symbol):
    """Tema: the fund page links a date-stamped daily CSV. Header:
    holdings_date,ticker,cusip,proper_name,shares,market_value,percent_of_nav,
    is_cash,country,sector — percent_of_nav is a FRACTION (0.094 = 9.4%).
    Foreign tickers are already Bloomberg-style ('3491 TT'), display-only."""
    try:
        import requests
        page = requests.get(f"https://temaetfs.com/{etf_symbol.lower()}",
                            headers=UA_HEADERS, timeout=20)
        m = re.search(
            rf"https://temaetfs\.com/hubfs/Website/Holdings/{etf_symbol.upper()}-holdings-\d+\.csv",
            page.text,
        )
        if not m:
            print(f"[Tema {etf_symbol}] no holdings CSV link on fund page", file=sys.stderr)
            return []
        r = requests.get(m.group(0), headers=UA_HEADERS, timeout=20)
        if r.status_code != 200:
            print(f"[Tema {etf_symbol}] CSV HTTP {r.status_code}", file=sys.stderr)
            return []
        out = []
        for row in csv.DictReader(io.StringIO(r.text)):
            if (row.get("is_cash") or "").strip() == "1":
                continue
            sym = _norm_symbol(row.get("ticker"))
            if not sym:
                continue
            w = _weight(row.get("percent_of_nav"))
            out.append({
                "symbol": sym,
                "name":   (row.get("proper_name") or sym).strip().title(),
                "weight": round(w * 100, 4) if w is not None else None,
            })
        out.sort(key=lambda h: h["weight"] or 0, reverse=True)
        return out
    except Exception as exc:
        print(f"[Tema {etf_symbol}] {exc}", file=sys.stderr)
        return []


def fetch_vaneck_holdings(etf_symbol):
    """VanEck: direct daily-holdings XLSX per fund. Sheet layout: two title
    rows, then Number,Ticker,Holding Name,Identifier (FIGI),Shares,Asset Class,
    Market Value (US$),Notional Value,% of Net Assets."""
    try:
        import io as _io
        import requests
        from openpyxl import load_workbook
        t = etf_symbol.lower()
        r = requests.get(
            f"https://www.vaneck.com/us/en/etf/equity/{t}/holdings/download/xlsx/",
            headers=UA_HEADERS, timeout=25,
        )
        if r.status_code != 200 or "sheet" not in r.headers.get("content-type", ""):
            # Not every fund lives under /etf/equity/ — discover the real
            # download path from the fund page (short URL redirects there).
            page = requests.get(f"https://www.vaneck.com/us/en/{t}/",
                                headers=UA_HEADERS, timeout=25)
            m = re.search(rf'"(/us/en/etf/[a-z0-9\-]+/{t}/holdings/download/xlsx/)"', page.text)
            if not m:
                print(f"[VanEck {etf_symbol}] no xlsx download path found", file=sys.stderr)
                return []
            r = requests.get(f"https://www.vaneck.com{m.group(1)}", headers=UA_HEADERS, timeout=25)
            if r.status_code != 200 or "sheet" not in r.headers.get("content-type", ""):
                print(f"[VanEck {etf_symbol}] HTTP {r.status_code} / not xlsx", file=sys.stderr)
                return []
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")   # "no default style" noise
            ws = load_workbook(_io.BytesIO(r.content), read_only=True).active
            out = []
            header_seen = False
            for row in ws.iter_rows(values_only=True):
                if not header_seen:
                    header_seen = bool(row and str(row[0] or "").strip() == "Number")
                    continue
                if not row or len(row) < 9 or row[1] is None:
                    continue
                ac = str(row[5] or "").lower()
                if ac and "stock" not in ac and "receipt" not in ac:   # cash / futures rows
                    continue
                sym = _norm_symbol(str(row[1]))
                if not sym:
                    continue
                out.append({
                    "symbol": sym,
                    "name":   str(row[2] or sym).strip().title(),
                    "weight": _weight(row[8]),
                })
        out.sort(key=lambda h: h["weight"] or 0, reverse=True)
        return out
    except Exception as exc:
        print(f"[VanEck {etf_symbol}] {exc}", file=sys.stderr)
        return []


def fetch_kraneshares_holdings(etf_symbol):
    """KraneShares: fund page links a date-stamped daily CSV
    (kraneshares.com/csv/MM_DD_YYYY_<fund>_holdings.csv). Layout: one title
    row, then Rank,Company Name,% of Net Assets,Ticker,Identifier,...
    Bare numeric tickers are HK/China lines — emitted in the display-only
    'NNNN HK' space form so they never reach yfinance."""
    try:
        import requests
        page = requests.get(f"https://kraneshares.com/{etf_symbol.lower()}/",
                            headers=UA_HEADERS, timeout=20)
        m = re.search(
            rf"https://kraneshares\.com/csv/\d\d_\d\d_\d{{4}}_{etf_symbol.lower()}_holdings\.csv",
            page.text,
        )
        if not m:
            print(f"[KraneShares {etf_symbol}] no holdings CSV link on fund page", file=sys.stderr)
            return []
        r = requests.get(m.group(0), headers=UA_HEADERS, timeout=20)
        if r.status_code != 200:
            print(f"[KraneShares {etf_symbol}] CSV HTTP {r.status_code}", file=sys.stderr)
            return []
        lines = r.text.splitlines()
        start = next((i for i, l in enumerate(lines) if l.startswith("Rank,")), None)
        if start is None:
            print(f"[KraneShares {etf_symbol}] unexpected CSV header", file=sys.stderr)
            return []
        out = []
        for row in csv.DictReader(io.StringIO("\n".join(lines[start:]))):
            raw = (row.get("Ticker") or "").strip().upper()
            sym = f"{raw} HK" if raw.isdigit() else _norm_symbol(raw)
            if not sym:
                continue
            out.append({
                "symbol": sym,
                "name":   (row.get("Company Name") or sym).strip().title(),
                "weight": _weight(row.get("% of Net Assets")),
            })
        out.sort(key=lambda h: h["weight"] or 0, reverse=True)
        return out
    except Exception as exc:
        print(f"[KraneShares {etf_symbol}] {exc}", file=sys.stderr)
        return []


# One-time holdings snapshots for funds whose issuers publish no machine-
# readable file: iShares (Akamai-gated), First Trust (ASP.NET postback),
# Invesco (TLS-fingerprint 406), Amplify (Firestore JS), Roundhill (quarterly
# PDFs), and misc small issuers. Scraped from stockanalysis.com — the file's
# _note records the snapshot date. Constituents drift slowly; re-run
# _build_holdings_snapshot.py to refresh.
_SNAPSHOT = None


def _snapshot_holdings(sym):
    global _SNAPSHOT
    if _SNAPSHOT is None:
        import json as _json
        import os
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                            "manual_holdings_snapshot.json")
        try:
            with open(path, encoding="utf-8") as f:
                _SNAPSHOT = _json.load(f)
        except Exception as exc:
            print(f"[snapshot] unreadable ({exc})", file=sys.stderr)
            _SNAPSHOT = {}
    return [dict(r) for r in (_SNAPSHOT.get(sym) or [])]


# Hand-curated constituents for funds with no machine-readable issuer file
# (Roundhill publishes quarterly PDFs only). These are swap-based funds, so the
# yfinance top-10 fallback returns collateral (FGXXX money market, XBOX swaps)
# instead of real constituents. Weights are INDICATIVE, not daily marks —
# membership verified 2026-09; symbols with a space are display-only foreign
# listings per the app convention.
MANUAL_HOLDINGS = {
    # Equal-weight Magnificent Seven
    "MAGS": [
        {"symbol": "NVDA",  "name": "Nvidia Corp",       "weight": 14.3},
        {"symbol": "MSFT",  "name": "Microsoft Corp",    "weight": 14.3},
        {"symbol": "AAPL",  "name": "Apple Inc",         "weight": 14.3},
        {"symbol": "GOOGL", "name": "Alphabet Inc",      "weight": 14.3},
        {"symbol": "AMZN",  "name": "Amazon.com Inc",    "weight": 14.3},
        {"symbol": "META",  "name": "Meta Platforms Inc", "weight": 14.3},
        {"symbol": "TSLA",  "name": "Tesla Inc",         "weight": 14.3},
    ],
    # Global DRAM / NAND / storage-memory names
    "DRAM": [
        {"symbol": "005930 KS", "name": "Samsung Electronics",   "weight": 19.0},
        {"symbol": "000660 KS", "name": "Sk Hynix",              "weight": 17.0},
        {"symbol": "MU",        "name": "Micron Technology",     "weight": 15.0},
        {"symbol": "SNDK",      "name": "Sandisk Corp",          "weight": 10.0},
        {"symbol": "285A JP",   "name": "Kioxia Holdings",       "weight": 8.0},
        {"symbol": "WDC",       "name": "Western Digital",       "weight": 6.0},
        {"symbol": "STX",       "name": "Seagate Technology",    "weight": 5.0},
        {"symbol": "SIMO",      "name": "Silicon Motion",        "weight": 3.0},
    ],
    # ponytail: MEME's basket rotates every few weeks — static snapshot of
    # recurring names; refresh by hand when it drifts.
    "MEME": [
        {"symbol": "GME",  "name": "Gamestop Corp",           "weight": 10.0},
        {"symbol": "AMC",  "name": "Amc Entertainment",       "weight": 10.0},
        {"symbol": "HOOD", "name": "Robinhood Markets",       "weight": 10.0},
        {"symbol": "PLTR", "name": "Palantir Technologies",   "weight": 10.0},
        {"symbol": "MSTR", "name": "Strategy Inc",            "weight": 10.0},
        {"symbol": "DJT",  "name": "Trump Media & Technology", "weight": 10.0},
        {"symbol": "RDDT", "name": "Reddit Inc",              "weight": 10.0},
        {"symbol": "COIN", "name": "Coinbase Global",         "weight": 10.0},
        {"symbol": "SMCI", "name": "Super Micro Computer",    "weight": 10.0},
        {"symbol": "RKT",  "name": "Rocket Companies",        "weight": 10.0},
    ],
}


def fetch_issuer_holdings(etf_symbol):
    """Dispatch: full holdings from the issuer's public file, else the
    stockanalysis snapshot, else the hand-curated list. [] if none applies
    (caller then uses fetch_holdings_for_etf)."""
    sym = etf_symbol.upper()
    rows = []
    if sym in GLOBALX_FUNDS:
        rows = fetch_globalx_holdings(sym)
    elif sym in ARK_FUNDS:
        rows = fetch_ark_holdings(sym)
    elif sym in ADVISORSHARES_FUNDS:
        rows = fetch_advisorshares_holdings(sym)
    elif sym in TEMA_FUNDS:
        rows = fetch_tema_holdings(sym)
    elif sym in VANECK_FUNDS:
        rows = fetch_vaneck_holdings(sym)
    elif sym in KRANESHARES_FUNDS:
        rows = fetch_kraneshares_holdings(sym)
    # A failed adapter falls back to the snapshot, then the hand-curated lists
    return rows or _snapshot_holdings(sym) or MANUAL_HOLDINGS.get(sym, [])
