"""
fetch_sector_data.py
--------------------
Fetches price + 1D/1W/1M/YTD for 11 SPDR sector ETFs + SPY,
plus the FULL holdings list per sector ETF (from State Street's daily SSGA
holdings file), plus price performance and Extension / ADR% / RS_STS for
each holding.

Per-sector AND per-holding metrics:
  - extension : ((price - 50SMA) / 50SMA) * 100 / atr14Pct
  - adrPct    : mean of 100*(high/low - 1) over last 20 trading days
  - rsSts     : percent rank of today's (close/SPY_close) ratio within the
                last 22 daily ratios. SPY itself = 1.0.

Holdings source priority:
  1. SSGA daily holdings XLSX (full constituents, official, refreshed daily)
  2. yfinance ticker.info["holdings"] (top ~10 only)
  3. Hardcoded fallback (top 10, last-resort)

Output:
  {
    sectors:  { SPY: {...}, XLK: { symbol, name, price, perf1d, perf1w, perf1m, perfYtd, extension, adrPct, rsSts, sma50, atr14Pct }, ... },
    holdings: { XLK: [{ symbol, name, weight, price, perf1d, perf1w, perf1m, perfYtd, extension, adrPct, rsSts }, ...], ... },
    fetchedAt: ISO string
  }
"""

import io
import json
import math
import sys
from bisect import bisect_left
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone

import yfinance as yf


SECTOR_SYMBOLS = {
    "SPY":  "S&P 500 ETF",
    "XLK":  "Technology",
    "XLV":  "Health Care",
    "XLY":  "Consumer Disc.",
    "XLF":  "Financials",
    "XLI":  "Industrials",
    "XLE":  "Energy",
    "XLC":  "Comm. Services",
    "XLP":  "Consumer Staples",
    "XLRE": "Real Estate",
    "XLU":  "Utilities",
    "XLB":  "Materials",
}

# Hardcoded fallback in case yfinance holdings are unavailable
HOLDINGS_FALLBACK = {
    "XLK": [
        {"symbol": "MSFT",  "name": "Microsoft Corp",           "weight": 22.5},
        {"symbol": "AAPL",  "name": "Apple Inc",                "weight": 18.2},
        {"symbol": "NVDA",  "name": "NVIDIA Corp",              "weight": 15.8},
        {"symbol": "AVGO",  "name": "Broadcom Inc",             "weight": 5.4},
        {"symbol": "CRM",   "name": "Salesforce Inc",           "weight": 3.2},
        {"symbol": "AMD",   "name": "Advanced Micro Devices",   "weight": 2.8},
        {"symbol": "ORCL",  "name": "Oracle Corp",              "weight": 2.7},
        {"symbol": "QCOM",  "name": "Qualcomm Inc",             "weight": 2.5},
        {"symbol": "ACN",   "name": "Accenture PLC",            "weight": 2.3},
        {"symbol": "NOW",   "name": "ServiceNow Inc",           "weight": 2.1},
    ],
    "XLV": [
        {"symbol": "LLY",   "name": "Eli Lilly & Co",           "weight": 12.8},
        {"symbol": "UNH",   "name": "UnitedHealth Group",       "weight": 11.2},
        {"symbol": "JNJ",   "name": "Johnson & Johnson",        "weight": 7.1},
        {"symbol": "ABBV",  "name": "AbbVie Inc",               "weight": 6.9},
        {"symbol": "MRK",   "name": "Merck & Co",               "weight": 5.8},
        {"symbol": "TMO",   "name": "Thermo Fisher Scientific", "weight": 4.2},
        {"symbol": "ABT",   "name": "Abbott Laboratories",      "weight": 3.9},
        {"symbol": "DHR",   "name": "Danaher Corp",             "weight": 3.5},
        {"symbol": "PFE",   "name": "Pfizer Inc",               "weight": 3.1},
        {"symbol": "AMGN",  "name": "Amgen Inc",                "weight": 2.8},
    ],
    "XLY": [
        {"symbol": "AMZN",  "name": "Amazon.com Inc",           "weight": 24.6},
        {"symbol": "TSLA",  "name": "Tesla Inc",                "weight": 15.3},
        {"symbol": "HD",    "name": "Home Depot Inc",           "weight": 9.8},
        {"symbol": "MCD",   "name": "McDonald's Corp",          "weight": 5.1},
        {"symbol": "NKE",   "name": "Nike Inc",                 "weight": 3.8},
        {"symbol": "LOW",   "name": "Lowe's Companies",         "weight": 3.6},
        {"symbol": "BKNG",  "name": "Booking Holdings",         "weight": 3.4},
        {"symbol": "TJX",   "name": "TJX Companies",            "weight": 3.1},
        {"symbol": "SBUX",  "name": "Starbucks Corp",           "weight": 2.4},
        {"symbol": "CMG",   "name": "Chipotle Mexican Grill",   "weight": 2.2},
    ],
    "XLF": [
        {"symbol": "BRK-B", "name": "Berkshire Hathaway B",     "weight": 13.4},
        {"symbol": "JPM",   "name": "JPMorgan Chase & Co",      "weight": 12.8},
        {"symbol": "V",     "name": "Visa Inc",                 "weight": 7.9},
        {"symbol": "MA",    "name": "Mastercard Inc",           "weight": 6.5},
        {"symbol": "BAC",   "name": "Bank of America Corp",     "weight": 4.8},
        {"symbol": "WFC",   "name": "Wells Fargo & Co",         "weight": 4.1},
        {"symbol": "GS",    "name": "Goldman Sachs Group",      "weight": 3.2},
        {"symbol": "MS",    "name": "Morgan Stanley",           "weight": 2.9},
        {"symbol": "SCHW",  "name": "Charles Schwab Corp",      "weight": 2.6},
        {"symbol": "AXP",   "name": "American Express Co",      "weight": 2.4},
    ],
    "XLI": [
        {"symbol": "GE",    "name": "GE Aerospace",             "weight": 5.9},
        {"symbol": "RTX",   "name": "RTX Corp",                 "weight": 5.4},
        {"symbol": "CAT",   "name": "Caterpillar Inc",          "weight": 5.1},
        {"symbol": "UNP",   "name": "Union Pacific Corp",       "weight": 4.8},
        {"symbol": "HON",   "name": "Honeywell International",  "weight": 4.5},
        {"symbol": "BA",    "name": "Boeing Co",                "weight": 4.2},
        {"symbol": "UPS",   "name": "United Parcel Service",    "weight": 3.8},
        {"symbol": "DE",    "name": "Deere & Company",          "weight": 3.5},
        {"symbol": "LMT",   "name": "Lockheed Martin Corp",     "weight": 3.1},
        {"symbol": "ETN",   "name": "Eaton Corp",               "weight": 2.9},
    ],
    "XLE": [
        {"symbol": "XOM",   "name": "Exxon Mobil Corp",         "weight": 22.8},
        {"symbol": "CVX",   "name": "Chevron Corp",             "weight": 15.4},
        {"symbol": "EOG",   "name": "EOG Resources Inc",        "weight": 5.2},
        {"symbol": "SLB",   "name": "SLB",                      "weight": 4.8},
        {"symbol": "MPC",   "name": "Marathon Petroleum Corp",  "weight": 4.5},
        {"symbol": "COP",   "name": "ConocoPhillips",           "weight": 4.1},
        {"symbol": "PSX",   "name": "Phillips 66",              "weight": 3.9},
        {"symbol": "VLO",   "name": "Valero Energy Corp",       "weight": 3.6},
        {"symbol": "OXY",   "name": "Occidental Petroleum",     "weight": 3.3},
        {"symbol": "HES",   "name": "Hess Corp",                "weight": 2.8},
    ],
    "XLC": [
        {"symbol": "META",  "name": "Meta Platforms Inc",       "weight": 22.6},
        {"symbol": "GOOGL", "name": "Alphabet Inc Class A",     "weight": 12.8},
        {"symbol": "GOOG",  "name": "Alphabet Inc Class C",     "weight": 11.4},
        {"symbol": "NFLX",  "name": "Netflix Inc",              "weight": 5.4},
        {"symbol": "TMUS",  "name": "T-Mobile US Inc",          "weight": 4.8},
        {"symbol": "DIS",   "name": "Walt Disney Co",           "weight": 3.9},
        {"symbol": "CHTR",  "name": "Charter Communications",   "weight": 2.8},
        {"symbol": "VZ",    "name": "Verizon Communications",   "weight": 2.6},
        {"symbol": "T",     "name": "AT&T Inc",                 "weight": 2.4},
        {"symbol": "EA",    "name": "Electronic Arts Inc",      "weight": 1.9},
    ],
    "XLP": [
        {"symbol": "PG",    "name": "Procter & Gamble Co",      "weight": 14.8},
        {"symbol": "COST",  "name": "Costco Wholesale Corp",    "weight": 13.2},
        {"symbol": "WMT",   "name": "Walmart Inc",              "weight": 11.8},
        {"symbol": "KO",    "name": "Coca-Cola Co",             "weight": 9.4},
        {"symbol": "PEP",   "name": "PepsiCo Inc",              "weight": 8.6},
        {"symbol": "PM",    "name": "Philip Morris International","weight": 4.8},
        {"symbol": "MDLZ",  "name": "Mondelez International",   "weight": 3.5},
        {"symbol": "CL",    "name": "Colgate-Palmolive Co",     "weight": 3.2},
        {"symbol": "MO",    "name": "Altria Group Inc",         "weight": 2.9},
        {"symbol": "KMB",   "name": "Kimberly-Clark Corp",      "weight": 2.4},
    ],
    "XLRE": [
        {"symbol": "PLD",   "name": "Prologis Inc",             "weight": 12.8},
        {"symbol": "AMT",   "name": "American Tower Corp",      "weight": 9.4},
        {"symbol": "EQIX",  "name": "Equinix Inc",              "weight": 7.8},
        {"symbol": "SPG",   "name": "Simon Property Group",     "weight": 5.9},
        {"symbol": "CCI",   "name": "Crown Castle Inc",         "weight": 5.4},
        {"symbol": "PSA",   "name": "Public Storage",           "weight": 5.1},
        {"symbol": "O",     "name": "Realty Income Corp",       "weight": 4.8},
        {"symbol": "DLR",   "name": "Digital Realty Trust",     "weight": 4.5},
        {"symbol": "WY",    "name": "Weyerhaeuser Co",          "weight": 3.2},
        {"symbol": "AVB",   "name": "AvalonBay Communities",    "weight": 3.1},
    ],
    "XLU": [
        {"symbol": "NEE",   "name": "NextEra Energy Inc",       "weight": 14.8},
        {"symbol": "SO",    "name": "Southern Co",              "weight": 7.2},
        {"symbol": "DUK",   "name": "Duke Energy Corp",         "weight": 7.1},
        {"symbol": "AEP",   "name": "American Electric Power",  "weight": 4.8},
        {"symbol": "EXC",   "name": "Exelon Corp",              "weight": 4.5},
        {"symbol": "XEL",   "name": "Xcel Energy Inc",          "weight": 3.9},
        {"symbol": "SRE",   "name": "Sempra Energy",            "weight": 3.8},
        {"symbol": "D",     "name": "Dominion Energy Inc",      "weight": 3.6},
        {"symbol": "PEG",   "name": "Public Service Enterprise","weight": 3.4},
        {"symbol": "PCG",   "name": "PG&E Corp",                "weight": 3.1},
    ],
    "XLB": [
        {"symbol": "LIN",   "name": "Linde PLC",                "weight": 17.8},
        {"symbol": "APD",   "name": "Air Products & Chemicals", "weight": 6.4},
        {"symbol": "SHW",   "name": "Sherwin-Williams Co",      "weight": 6.2},
        {"symbol": "FCX",   "name": "Freeport-McMoRan Inc",     "weight": 5.8},
        {"symbol": "ECL",   "name": "Ecolab Inc",               "weight": 5.1},
        {"symbol": "NEM",   "name": "Newmont Corp",             "weight": 4.8},
        {"symbol": "NUE",   "name": "Nucor Corp",               "weight": 4.5},
        {"symbol": "CTVA",  "name": "Corteva Inc",              "weight": 4.2},
        {"symbol": "IP",    "name": "International Paper Co",   "weight": 3.9},
        {"symbol": "IFF",   "name": "International Flavors",    "weight": 3.6},
    ],
}


# ── Helpers ───────────────────────────────────────────────────────────────────

def safe_float(val, decimals=2):
    if val is None:
        return None
    try:
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else round(f, decimals)
    except (TypeError, ValueError):
        return None


def perf_pct(current, base):
    c, b = safe_float(current, 6), safe_float(base, 6)
    if c is None or b is None or b == 0:
        return None
    return round((c - b) / b * 100, 2)


def find_ytd_open(closes):
    """First close of the current calendar year."""
    current_year = datetime.now().year
    try:
        ytd = closes[closes.index.year == current_year]
        if not ytd.empty:
            return safe_float(ytd.iloc[0])
    except Exception:
        pass
    return safe_float(closes.iloc[0])


# ── Extension / ADR / ATR helpers ─────────────────────────────────────────────

def calc_atr14_pct(highs, lows, closes, current_price):
    """14-day ATR as % of price.

    TR[i] = max(high[i], close[i-1]) - min(low[i], close[i-1])
    ATR%  = avg(TR over last 14 days) / current_price * 100
    """
    if len(highs) < 15 or current_price is None or current_price == 0:
        return None
    h = highs[-14:]
    l = lows[-14:]
    c_prev = closes[-15:-1]   # close from day before each of the 14 periods
    if len(h) != 14 or len(l) != 14 or len(c_prev) != 14:
        return None
    trs = []
    for hi, lo, cp in zip(h, l, c_prev):
        if hi is None or lo is None or cp is None:
            continue
        trs.append(max(hi, cp) - min(lo, cp))
    if not trs:
        return None
    atr = sum(trs) / len(trs)
    return atr / current_price * 100


def calc_adr_pct(highs, lows):
    """20-day ADR%: mean of 100 * (high/low - 1) over the last 20 trading days."""
    if len(highs) < 1 or len(lows) < 1:
        return None
    h = highs[-20:]
    l = lows[-20:]
    vals = []
    for hi, lo in zip(h, l):
        if hi is None or lo is None or lo == 0:
            continue
        vals.append(100 * (hi / lo - 1))
    if not vals:
        return None
    return sum(vals) / len(vals)


def calc_extension(price, sma50, atr14_pct):
    """((price - 50SMA) / 50SMA) * 100 / atr14_pct, mirroring the Sheets formula."""
    if price is None or sma50 is None or atr14_pct is None or sma50 == 0 or atr14_pct == 0:
        return None
    return ((price - sma50) / sma50) * 100 / atr14_pct


def compute_rs_sts(sector_closes, spy_closes):
    """Excel/Sheets PERCENTRANK of today's sector/SPY ratio within the
    last 22 daily ratios.

    sector_closes / spy_closes are most-recent-first lists of up to 22 closes.
    Returns a value in [0, 1] (1.0 = highest of the window, 0.0 = lowest), or None.
    """
    if not sector_closes or not spy_closes:
        return None
    n = min(len(sector_closes), len(spy_closes))
    if n < 2:
        return None
    ratios = []
    for s, p in zip(sector_closes[:n], spy_closes[:n]):
        if s is None or p is None or p == 0:
            continue
        ratios.append(s / p)
    if len(ratios) < 2:
        return None
    today = ratios[0]
    less = sum(1 for r in ratios if r < today)
    return round(less / (len(ratios) - 1), 4)


def rs_ratio_shape(ticker_closes, spy_closes):
    """The ticker/SPY ratios that compute_rs_sts ranks today against, for the
    frontend's 22-day RS chart. Oldest → newest (last = today), min-max scaled
    to 0–100 ints: the chart only needs the shape, and scaling is monotonic so
    today's rank is unchanged. None when there's nothing to draw."""
    if not ticker_closes or not spy_closes:
        return None
    n = min(len(ticker_closes), len(spy_closes))
    ratios = [s / p for s, p in zip(ticker_closes[:n], spy_closes[:n])
              if s is not None and p is not None and p != 0]
    if len(ratios) < 2:
        return None
    lo, hi = min(ratios), max(ratios)
    if hi == lo:
        return None
    return [round((r - lo) / (hi - lo) * 100) for r in reversed(ratios)]


def compute_rs_thrust(ticker_closes, spy_closes, lookback=5):
    """Rate of change of the ticker/SPY price ratio over the last `lookback`
    trading days, as a percentage. Unlike RS_STS (a 0-100% percentile of the
    name's own history), this is an uncapped ratio: >100% means relative
    strength vs SPY has risen over the window, <100% means it's fading.

    ticker_closes / spy_closes are most-recent-first lists of closes.
    """
    if not ticker_closes or not spy_closes:
        return None
    n = min(len(ticker_closes), len(spy_closes))
    if n <= lookback:
        return None
    t_now, p_now = ticker_closes[0], spy_closes[0]
    t_then, p_then = ticker_closes[lookback], spy_closes[lookback]
    if None in (t_now, p_now, t_then, p_then) or p_now == 0 or p_then == 0 or t_then == 0:
        return None
    ratio_now = t_now / p_now
    ratio_then = t_then / p_then
    if ratio_then == 0:
        return None
    return round(ratio_now / ratio_then * 100, 2)


def rank_relative_1m(items, spy_perf1m, key_out="rs1m"):
    """Cross-sectional percentile rank (0-100) of each item's 1-month
    performance relative to SPY, ranked against every other item in `items`.

    This is "1M-RS": where a name's 1-month relative strength stands *today
    versus its peers* — distinct from RS_STS, which only checks a name's RS
    ratio against its own 22-day history and says nothing about its peers.

    Mutates each dict in `items` in place, setting `item[key_out]`.
    """
    rels = []
    for it in items:
        p1m = it.get("perf1m")
        rels.append(None if p1m is None or spy_perf1m is None else p1m - spy_perf1m)
    valid_sorted = sorted(r for r in rels if r is not None)
    n = len(valid_sorted)
    for it, r in zip(items, rels):
        if r is None or n < 2:
            it[key_out] = None
        else:
            less = bisect_left(valid_sorted, r)
            it[key_out] = round(less / (n - 1) * 100, 2)


# ── ETF price fetching ────────────────────────────────────────────────────────

def fetch_one_etf(symbol, name):
    empty = {
        "symbol": symbol, "name": name,
        "price": None, "perf1d": None, "perf1w": None,
        "perf1m": None, "perfYtd": None,
        "extension": None, "adrPct": None, "sma50": None, "atr14Pct": None,
        "_closes22": None,
    }
    try:
        ticker = yf.Ticker(symbol)
        hist   = ticker.history(period="1y", interval="1d")

        if hist is None or len(hist) < 2:
            return symbol, empty

        hist       = hist.dropna(subset=["Close"])
        closes     = hist["Close"]
        highs      = hist["High"]
        lows       = hist["Low"]
        n          = len(closes)
        try:
            price = safe_float(ticker.fast_info.last_price)
        except Exception:
            price = None
        price      = price or safe_float(closes.iloc[-1])
        prev_close = safe_float(closes.iloc[-2])
        week_ago   = safe_float(closes.iloc[max(0, n - 6)])
        month_ago  = safe_float(closes.iloc[max(0, n - 22)])
        ytd_start  = find_ytd_open(closes)

        # 50-day SMA from the most recent 50 closes
        sma50 = safe_float(closes.iloc[-50:].mean()) if n >= 50 else safe_float(closes.mean())

        atr14_pct = calc_atr14_pct(
            list(highs.values), list(lows.values), list(closes.values), price,
        )
        adr_pct   = calc_adr_pct(list(highs.values), list(lows.values))
        extension = calc_extension(price, sma50, atr14_pct)

        # Last 22 closes (most recent first), used for RS_STS later
        closes22 = [safe_float(c, 6) for c in closes.iloc[-22:][::-1].values]

        return symbol, {
            "symbol":   symbol,
            "name":     name,
            "price":    price,
            "perf1d":   perf_pct(price, prev_close),
            "perf1w":   perf_pct(price, week_ago),
            "perf1m":   perf_pct(price, month_ago),
            "perfYtd":  perf_pct(price, ytd_start),
            "extension": safe_float(extension, 2),
            "adrPct":   safe_float(adr_pct, 2),
            "sma50":    safe_float(sma50, 2),
            "atr14Pct": safe_float(atr14_pct, 2),
            "_closes22": closes22,
        }
    except Exception as exc:
        print(f"[ETF fetch failed: {symbol}] {exc}", file=sys.stderr)
        return symbol, empty


# ── Holdings fetching ─────────────────────────────────────────────────────────

SSGA_URL = (
    "https://www.ssga.com/library-content/products/fund-data/etfs/us/"
    "holdings-daily-us-en-{etf}.xlsx"
)
SSGA_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
    ),
}


def _yahoo_symbol(sym):
    """Convert SSGA-style ticker (BRK.B) to yfinance-style (BRK-B)."""
    return sym.replace(".", "-").upper().strip()


def fetch_ssga_holdings(etf_symbol):
    """Download the SPDR daily holdings XLSX from State Street and return
    [{symbol, name, weight}, ...] sorted by weight desc.

    Returns [] on any error so callers can fall back to other sources.
    """
    try:
        import requests
        import openpyxl
    except ImportError as exc:
        print(f"[SSGA {etf_symbol}] missing dependency: {exc}", file=sys.stderr)
        return []

    try:
        url = SSGA_URL.format(etf=etf_symbol.lower())
        r = requests.get(url, headers=SSGA_HEADERS, timeout=15)
        if r.status_code != 200 or len(r.content) < 2000:
            print(f"[SSGA {etf_symbol}] HTTP {r.status_code} len={len(r.content)}", file=sys.stderr)
            return []
        wb = openpyxl.load_workbook(io.BytesIO(r.content), data_only=True, read_only=True)
        ws = wb["holdings"] if "holdings" in wb.sheetnames else wb.active

        out = []
        # Header row at index 5: Name | Ticker | Identifier | SEDOL | Weight | ...
        for row in ws.iter_rows(min_row=6, values_only=True):
            if row is None or len(row) < 5:
                continue
            name, ticker = row[0], row[1]
            weight       = row[4] if len(row) > 4 else None
            if not ticker or not name:
                continue
            sym = _yahoo_symbol(str(ticker))
            if not sym or sym == "-":
                continue
            w = safe_float(weight, 4)
            out.append({
                "symbol": sym,
                "name":   str(name).strip(),
                "weight": w,
            })

        # Highest weight first
        out.sort(key=lambda h: (h["weight"] is None, -(h["weight"] or 0)))
        print(f"[SSGA {etf_symbol}] Got {len(out)} holdings", file=sys.stderr)
        return out
    except Exception as exc:
        print(f"[SSGA {etf_symbol}] failed: {exc}", file=sys.stderr)
        return []


def fetch_yfinance_holdings(etf_symbol):
    """Fetch top holdings from yfinance.

    Tries two paths:
      1. Ticker.info["holdings"]  — works for many ETFs (SPDR, Vanguard, etc.)
      2. Ticker.funds_data.top_holdings — works for iShares and others
    Returns [] if both fail.
    """
    ticker = yf.Ticker(etf_symbol)
    out = []

    # Path 1: info["holdings"]
    try:
        raw = (ticker.info or {}).get("holdings") or []
        for h in raw:
            # yfinance already returns symbols in the correct format (e.g. CCO.TO, BRK-B)
            # — do NOT apply _yahoo_symbol here or it will corrupt exchange suffixes
            sym = str(h.get("symbol") or "").upper().strip()
            if not sym:
                continue
            pct    = safe_float(h.get("holdingPercent"), 6)
            weight = round(pct * 100, 2) if pct is not None else None
            out.append({
                "symbol": sym,
                "name":   str(h.get("holdingName") or sym),
                "weight": weight,
            })
    except Exception as exc:
        print(f"[yfinance info holdings {etf_symbol}] {exc}", file=sys.stderr)

    if out:
        return out

    # Path 2: funds_data.top_holdings (iShares, ARK, Global X, etc.)
    try:
        top = ticker.funds_data.top_holdings
        if top is not None and not top.empty:
            for sym_raw, row in top.iterrows():
                sym = str(sym_raw).upper().strip()
                if not sym or sym == "-":
                    continue
                pct    = safe_float(row.get("Holding Percent"), 6)
                weight = round(pct * 100, 2) if pct is not None else None
                out.append({
                    "symbol": sym,
                    "name":   str(row.get("Holding Name") or sym),
                    "weight": weight,
                })
            if out:
                print(f"[yfinance funds_data {etf_symbol}] {len(out)} holdings", file=sys.stderr)
    except Exception as exc:
        print(f"[yfinance funds_data {etf_symbol}] {exc}", file=sys.stderr)

    return out


def fetch_holdings_for_etf(etf_symbol):
    """SSGA -> yfinance -> hardcoded, returns full list of holdings (best available)."""
    out = fetch_ssga_holdings(etf_symbol)
    if out:
        return out

    out = fetch_yfinance_holdings(etf_symbol)
    if out:
        print(f"[Holdings {etf_symbol}] yfinance fallback ({len(out)})", file=sys.stderr)
        return out

    fallback = HOLDINGS_FALLBACK.get(etf_symbol, [])
    if fallback:
        print(f"[Holdings {etf_symbol}] hardcoded fallback ({len(fallback)})", file=sys.stderr)
    return fallback


# ── Individual holding price fetching ─────────────────────────────────────────

def _empty_holding():
    return {
        "price": None, "perf1d": None,
        "perf1w": None, "perf1m": None, "perfYtd": None,
        "extension": None, "adrPct": None, "sma50": None, "atr14Pct": None,
        "_closes22": None,
    }


def _metrics_from_ohlcv(closes, highs, lows):
    """Compute all per-ticker metrics from pandas Series. Returns a metrics dict."""
    n          = len(closes)
    price      = safe_float(closes.iloc[-1])
    prev_close = safe_float(closes.iloc[-2])
    week_ago   = safe_float(closes.iloc[max(0, n - 6)])
    month_ago  = safe_float(closes.iloc[max(0, n - 22)])
    ytd_start  = find_ytd_open(closes)
    sma50      = safe_float(closes.iloc[-50:].mean()) if n >= 50 else safe_float(closes.mean())
    atr14_pct  = calc_atr14_pct(list(highs.values), list(lows.values), list(closes.values), price)
    adr_pct    = calc_adr_pct(list(highs.values), list(lows.values))
    extension  = calc_extension(price, sma50, atr14_pct)
    closes22   = [safe_float(c, 6) for c in closes.iloc[-22:][::-1].values]
    return {
        "price":     price,
        "perf1d":    perf_pct(price, prev_close),
        "perf1w":    perf_pct(price, week_ago),
        "perf1m":    perf_pct(price, month_ago),
        "perfYtd":   perf_pct(price, ytd_start),
        "extension": safe_float(extension, 2),
        "adrPct":    safe_float(adr_pct, 2),
        "sma50":     safe_float(sma50, 2),
        "atr14Pct":  safe_float(atr14_pct, 2),
        "_closes22": closes22,
    }


def batch_fetch_holdings(symbols):
    """Batch-download OHLCV for all holding symbols using yf.download().

    Chunks into groups of 200 to stay under URL limits and avoid rate limiting.
    Returns {symbol: metrics_dict} with the same shape as fetch_one_holding.
    """
    if not symbols:
        return {}

    results = {}
    CHUNK = 200

    for i in range(0, len(symbols), CHUNK):
        chunk = symbols[i:i + CHUNK]
        try:
            df = yf.download(
                chunk,
                period="1y",
                interval="1d",
                group_by="ticker",
                auto_adjust=True,
                threads=True,
                progress=False,
            )
        except Exception as exc:
            print(f"[batch_fetch chunk {i}] download failed: {exc}", file=sys.stderr)
            for sym in chunk:
                results[sym] = _empty_holding()
            continue

        if df is None or df.empty:
            for sym in chunk:
                results[sym] = _empty_holding()
            continue

        for sym in chunk:
            try:
                # Single-ticker download returns flat DataFrame; multi-ticker returns (sym, field)
                hist = df[sym] if len(chunk) > 1 else df
                if hist is None or hist.empty or len(hist) < 2:
                    results[sym] = _empty_holding()
                    continue
                hist = hist.dropna(subset=["Close"])
                if len(hist) < 2:
                    results[sym] = _empty_holding()
                    continue
                results[sym] = _metrics_from_ohlcv(hist["Close"], hist["High"], hist["Low"])
            except Exception as exc:
                print(f"[batch_fetch {sym}] {exc}", file=sys.stderr)
                results[sym] = _empty_holding()

    return results


def fetch_one_holding(symbol):
    empty = _empty_holding()
    try:
        ticker = yf.Ticker(symbol)
        hist   = ticker.history(period="1y", interval="1d")

        if hist is None or len(hist) < 2:
            return symbol, empty

        hist = hist.dropna(subset=["Close"])
        if len(hist) < 2:
            return symbol, empty
        return symbol, _metrics_from_ohlcv(hist["Close"], hist["High"], hist["Low"])
    except Exception:
        return symbol, empty


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    sector_etfs = [s for s in SECTOR_SYMBOLS if s != "SPY"]

    # Step 1: fetch ETF prices + holdings structure in parallel
    sectors      = {}
    holdings_raw = {}

    with ThreadPoolExecutor(max_workers=24) as pool:
        s_futs = {pool.submit(fetch_one_etf, sym, name): ("s", sym)
                  for sym, name in SECTOR_SYMBOLS.items()}
        h_futs = {pool.submit(fetch_holdings_for_etf, etf): ("h", etf)
                  for etf in sector_etfs}
        all_futs = {**s_futs, **h_futs}

        for fut in as_completed(all_futs):
            tag, key = all_futs[fut]
            if tag == "s":
                sym, data = fut.result()
                sectors[sym] = data
            else:
                holdings_raw[key] = fut.result()

    # Step 1b: compute RS_STS (percent rank of today's sector/SPY ratio
    # against the same ratio over the last 22 trading days). SPY itself = 1.0.
    # Also compute RS Thrust (5-day rate of change of that ratio) and 1M-RS
    # (cross-sectional percentile rank of 1-month relative performance).
    spy_closes = sectors.get("SPY", {}).get("_closes22") if sectors.get("SPY") else None
    spy_perf1m = sectors.get("SPY", {}).get("perf1m") if sectors.get("SPY") else None
    for sym, sec in sectors.items():
        if sym == "SPY":
            sec["rsSts"] = 1.0
            sec["rsThrust"] = 100.0
        else:
            sec_closes = sec.get("_closes22")
            sec["rsSts"] = compute_rs_sts(sec_closes, spy_closes)
            sec["rsThrust"] = compute_rs_thrust(sec_closes, spy_closes)
        # strip the helper field before output
        sec.pop("_closes22", None)
    rank_relative_1m(list(sectors.values()), spy_perf1m)

    # Step 2: batch-fetch prices for all unique holding tickers
    unique_syms = list({
        h["symbol"]
        for items in holdings_raw.values()
        for h in items
        if h.get("symbol")
    })

    holding_prices = batch_fetch_holdings(unique_syms)

    # Step 2b: compute RS_STS / RS Thrust for every holding using SPY's 22-day
    # closes, then 1M-RS cross-sectionally across all holdings.
    for sym, hp in holding_prices.items():
        hp["rsSts"] = compute_rs_sts(hp.get("_closes22"), spy_closes)
        hp["rsThrust"] = compute_rs_thrust(hp.get("_closes22"), spy_closes)
        hp.pop("_closes22", None)
    rank_relative_1m(list(holding_prices.values()), spy_perf1m)

    # Step 3: merge holding prices into holdings
    holdings = {}
    for etf, items in holdings_raw.items():
        holdings[etf] = [
            {**h, **holding_prices.get(h["symbol"], {})}
            for h in items
        ]

    sys.stdout.write(json.dumps({
        "sectors":   sectors,
        "holdings":  holdings,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
