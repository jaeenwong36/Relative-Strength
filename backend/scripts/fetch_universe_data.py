"""
fetch_universe_data.py
----------------------
Fetches price + 1D/1W/1M/YTD + Extension / ADR% / RS_STS / 5/20/50/200 SMA /
ATR%, plus average volume and dollar volume, for a list of US common stocks
(~5-6k names).

The ticker list is *not* built here — it comes from fetch_universe_list.py and is
passed in via `--list <path>` (a JSON file holding {symbols:[...]} or the
service's {data:{symbols:[...]}} cache wrapper). This keeps the cheap, Yahoo-free
list refresh separate from the slow, Yahoo-bound data refresh. If `--list` is
omitted or unreadable, the universe is built on the fly as a fallback so the
script still works standalone.

Prices/metrics come from yfinance's batched `yf.download()` in chunks, with
per-chunk retry/backoff and progress emission. This mirrors (and hardens) the
`batch_fetch_holdings` engine in fetch_sector_data.py.

Progress: after each chunk the script prints `PROGRESS <done> <total>` to
stderr so the Node background runner can report live progress.

This is the dashboard's single heavy yfinance pull: it fetches metrics for the
UNION of (a) the >=$800M stock list, (b) every Sector + Theme ETF, (c) their
holdings (full lists from issuer daily files — SSGA/Global X/ARK — else
yfinance top-10; see holdings_sources.py), and (d) the trade-log
symbols, and also builds the ETF "structure" (sector/theme membership + AUM).
Theme Tracker, Sector Strength and Trade Log then assemble their views from this
one store with no yfinance calls. Price + 1D% come from a live bulk-quote overlay
(Yahoo v7) so they reflect the latest session, not the laggy daily bars.

Output (stdout JSON):
  {
    stocks: {                       # metrics for EVERY symbol in the union
      AAPL: { symbol, name, exchange, marketCap, sector, industry, price,
              perf1d, perf1w, perf1m, perfYtd, extension, adrPct, rsSts,
              rsThrust, rs1m, sma5, sma20, sma50, sma200, atr14Pct, avgVol,
              dollarVol }, ...
    },
    structure: {
      sectors:        { XLK: {name}, ... },           # incl. SPY
      sectorOrder:    [SPY, XLK, ...],
      sectorHoldings: { XLK: [{symbol,name,weight}], ... },
      themes:         { SOXX: {name, theme, aum}, ... },
      themeHoldings:  { SOXX: [{symbol,name,weight}], ... },
    },
    count: <int>,
    fetchedAt: ISO string
  }

CLI:
  python fetch_universe_data.py [--list PATH] [--trades PATH] [--limit N]
    --list PATH    ticker universe JSON (from fetch_universe_list.py)
    --trades PATH  trade_log.json — adds trade symbols to the union
    --limit N      small smoke test: first N stocks + a handful of ETFs

  python fetch_universe_data.py --quick --cache PATH
    QUICK mode: no history pull. Loads an existing universe.json, overlays the
    live bulk quotes (price / 1D%, plus 1W/1M/YTD/extension recomputed against
    the stored daily bases) and re-emits the same shape. ~40 quote requests
    total (~30 s) — safe to run intraday between full pulls.
"""

import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone

import yfinance as yf

from fetch_sector_data import (
    safe_float,
    perf_pct,
    find_ytd_open,
    calc_atr14_pct,
    calc_adr_pct,
    calc_extension,
    compute_rs_sts,
    compute_rs_thrust,
    rs_ratio_shape,
    rank_relative_1m,
    fetch_one_etf,
    fetch_ssga_holdings,
    fetch_holdings_for_etf,
    SECTOR_SYMBOLS,
)
from fetch_theme_data import THEME_ETFS, get_aum, MIN_AUM
from fetch_universe_list import build_universe
from holdings_sources import fetch_issuer_holdings

# Theme holdings: full issuer lists where a public file exists (Global X, ARK,
# SPDR via SSGA), yfinance top-10 otherwise. Weight-sorted, safety-capped.
MAX_THEME_HOLDINGS = 500


# ── Universe input ────────────────────────────────────────────────────────────

def _load_list(path):
    """Load the ticker universe from a JSON file produced by fetch_universe_list.py
    (or the service's {data:{...}} cache wrapper). Returns [{symbol,name,exchange}]."""
    with open(path, "r", encoding="utf-8") as f:
        obj = json.load(f)
    payload = obj.get("data", obj) if isinstance(obj, dict) else obj
    raw = payload.get("symbols", []) if isinstance(payload, dict) else (payload or [])

    out = []
    for s in raw:
        if isinstance(s, dict) and s.get("symbol"):
            out.append({
                "symbol":    str(s["symbol"]).upper(),
                "name":      s.get("name", ""),
                "exchange":  s.get("exchange", ""),
                "marketCap": s.get("marketCap"),
                "sector":    s.get("sector", ""),
                "industry":  s.get("industry", ""),
            })
        elif isinstance(s, str) and s.strip():
            out.append({"symbol": s.strip().upper(), "name": "", "exchange": "",
                        "marketCap": None, "sector": "", "industry": ""})
    return out


def _resolve_universe(argv):
    """Use the --list file if given/readable, else build the universe directly."""
    if "--list" in argv:
        try:
            path = argv[argv.index("--list") + 1]
            rows = _load_list(path)
            if rows:
                print(f"[universe-data] loaded {len(rows)} symbols from {path}", file=sys.stderr)
                return rows
            print(f"[universe-data] {path} had no symbols — rebuilding", file=sys.stderr)
        except (IndexError, OSError, ValueError) as exc:
            print(f"[universe-data] --list unreadable ({exc}) — rebuilding", file=sys.stderr)
    return build_universe()


# ── Metrics ───────────────────────────────────────────────────────────────────

def _empty_universe():
    return {
        "price": None, "perf1d": None, "perf1w": None, "perf1m": None, "perfYtd": None,
        "extension": None, "adrPct": None,
        "sma5": None, "sma20": None, "sma50": None, "sma200": None, "atr14Pct": None,
        "avgVol": None, "dollarVol": None, "_closes22": None,
        "_prevClose": None, "_weekAgo": None, "_monthAgo": None, "_ytdStart": None,
    }


def _universe_metrics(closes, highs, lows, volumes):
    """Per-ticker metrics from pandas Series — mirrors _metrics_from_ohlcv plus volume."""
    n          = len(closes)
    price      = safe_float(closes.iloc[-1])
    prev_close = safe_float(closes.iloc[-2])
    week_ago   = safe_float(closes.iloc[max(0, n - 6)])
    month_ago  = safe_float(closes.iloc[max(0, n - 22)])
    ytd_start  = find_ytd_open(closes)
    sma5       = safe_float(closes.iloc[-5:].mean())   if n >= 5   else safe_float(closes.mean())
    sma20      = safe_float(closes.iloc[-20:].mean())  if n >= 20  else safe_float(closes.mean())
    sma50      = safe_float(closes.iloc[-50:].mean())  if n >= 50  else safe_float(closes.mean())
    sma200     = safe_float(closes.iloc[-200:].mean()) if n >= 200 else safe_float(closes.mean())
    atr14_pct  = calc_atr14_pct(list(highs.values), list(lows.values), list(closes.values), price)
    adr_pct    = calc_adr_pct(list(highs.values), list(lows.values))
    extension  = calc_extension(price, sma50, atr14_pct)
    closes22   = [safe_float(c, 6) for c in closes.iloc[-22:][::-1].values]

    avg_vol = safe_float(volumes.iloc[-20:].mean(), 0) if volumes is not None and len(volumes) else None
    dollar_vol = safe_float(avg_vol * price, 0) if (avg_vol is not None and price is not None) else None

    return {
        "price":     price,
        "perf1d":    perf_pct(price, prev_close),
        "perf1w":    perf_pct(price, week_ago),
        "perf1m":    perf_pct(price, month_ago),
        "perfYtd":   perf_pct(price, ytd_start),
        "extension": safe_float(extension, 2),
        "adrPct":    safe_float(adr_pct, 2),
        "sma5":      safe_float(sma5, 2),
        "sma20":     safe_float(sma20, 2),
        "sma50":     safe_float(sma50, 2),
        "sma200":    safe_float(sma200, 2),
        "atr14Pct":  safe_float(atr14_pct, 2),
        "avgVol":    avg_vol,
        "dollarVol": dollar_vol,
        "_closes22": closes22,
        # raw bases kept so price-relative metrics can be recomputed against the
        # live price in the bulk-quote overlay (stripped before output).
        "_prevClose": prev_close,
        "_weekAgo":   week_ago,
        "_monthAgo":  month_ago,
        "_ytdStart":  ytd_start,
    }


def _overlay_live(m, q):
    """Override price + price-relative metrics with the live bulk quote (if any).
    Longer-horizon perfs are recomputed from the live price vs the daily bases."""
    if not q or q.get("price") is None:
        return m
    price = q["price"]
    m["price"]   = price
    m["perf1d"]  = q["perf1d"] if q.get("perf1d") is not None else perf_pct(price, q.get("prevClose") or m.get("_prevClose"))
    # Only recompute a perf when its base exists — a --quick run over a cache
    # written before the bases were persisted keeps its daily-derived values.
    if m.get("_weekAgo")  is not None: m["perf1w"]  = perf_pct(price, m["_weekAgo"])
    if m.get("_monthAgo") is not None: m["perf1m"]  = perf_pct(price, m["_monthAgo"])
    if m.get("_ytdStart") is not None: m["perfYtd"] = perf_pct(price, m["_ytdStart"])
    m["extension"] = safe_float(calc_extension(price, m.get("sma50"), m.get("atr14Pct")), 2)
    if m.get("avgVol") is not None:
        m["dollarVol"] = safe_float(m["avgVol"] * price, 0)
    return m


# ── Batched download ──────────────────────────────────────────────────────────

CHUNK_SIZE        = 200
INTER_CHUNK_SLEEP = 1.0   # seconds, to be gentle on Yahoo
DL_TRIES          = 3


def _download_chunk(chunk):
    """yf.download with retry/backoff. Returns a DataFrame or None."""
    for attempt in range(DL_TRIES):
        try:
            df = yf.download(
                chunk, period="1y", interval="1d", group_by="ticker",
                auto_adjust=True, threads=True, progress=False,
            )
            if df is not None and not df.empty:
                return df
        except Exception as exc:
            print(f"[universe chunk attempt {attempt + 1}] {exc}", file=sys.stderr)
        time.sleep(2 * (attempt + 1))
    return None


def _extract(df, sym, chunk_len):
    try:
        hist = df[sym] if chunk_len > 1 else df
        if hist is None or hist.empty or len(hist) < 2:
            return _empty_universe()
        hist = hist.dropna(subset=["Close"])
        if len(hist) < 2:
            return _empty_universe()
        vol = hist["Volume"] if "Volume" in hist else None
        return _universe_metrics(hist["Close"], hist["High"], hist["Low"], vol)
    except Exception as exc:
        print(f"[universe extract {sym}] {exc}", file=sys.stderr)
        return _empty_universe()


def batch_fetch_universe(symbols, on_progress=None):
    results = {}
    total = len(symbols)
    done = 0
    for i in range(0, total, CHUNK_SIZE):
        chunk = symbols[i:i + CHUNK_SIZE]
        df = _download_chunk(chunk)
        if df is None:
            for sym in chunk:
                results[sym] = _empty_universe()
        else:
            for sym in chunk:
                results[sym] = _extract(df, sym, len(chunk))
        done += len(chunk)
        if on_progress:
            on_progress(done, total)
        if i + CHUNK_SIZE < total:
            time.sleep(INTER_CHUNK_SLEEP)
    return results


# ── Live bulk-quote overlay ─────────────────────────────────────────────────────
# Yahoo's daily download lags (the latest daily bar is often NaN for active
# names), so price + 1D% computed from it can be a session or two stale. The v7
# quote endpoint returns the live price / change% / previous close for ~100
# symbols per request, through yfinance's authenticated session.

QUOTE_URL   = "https://query2.finance.yahoo.com/v7/finance/quote"
QUOTE_CHUNK = 100


def fetch_live_quotes(symbols):
    """{ SYM: {price, perf1d, prevClose} } via the v7 bulk-quote endpoint.

    Best-effort: any symbol not returned simply keeps its daily-derived values.
    """
    out = {}
    try:
        from yfinance import data as _yfdata
        yf.Ticker("SPY").fast_info.last_price      # warm cookie/crumb
        d = _yfdata.YfData()
    except Exception as exc:
        print(f"[universe-data] live-quote init failed ({exc}); using EOD closes", file=sys.stderr)
        return out

    for i in range(0, len(symbols), QUOTE_CHUNK):
        chunk = symbols[i:i + QUOTE_CHUNK]
        try:
            r = d.get(QUOTE_URL, params={"symbols": ",".join(chunk)})
            if r.status_code != 200:
                print(f"[universe-data] live-quote chunk {i} HTTP {r.status_code}", file=sys.stderr)
                continue
            for q in r.json().get("quoteResponse", {}).get("result", []):
                sym = (q.get("symbol") or "").upper()
                if not sym:
                    continue
                out[sym] = {
                    "price":     safe_float(q.get("regularMarketPrice")),
                    "perf1d":    safe_float(q.get("regularMarketChangePercent")),
                    "prevClose": safe_float(q.get("regularMarketPreviousClose")),
                }
        except Exception as exc:
            print(f"[universe-data] live-quote chunk {i} failed: {exc}", file=sys.stderr)
        time.sleep(0.2)

    print(f"[universe-data] live quotes for {len(out)}/{len(symbols)} symbols", file=sys.stderr)
    return out


# ── ETF structure + trade symbols ──────────────────────────────────────────────

def _load_trades(argv):
    """Symbols from a trade_log.json passed via --trades (array or {data:[...]} )."""
    if "--trades" not in argv:
        return []
    try:
        path = argv[argv.index("--trades") + 1]
        with open(path, "r", encoding="utf-8") as f:
            obj = json.load(f)
    except (IndexError, OSError, ValueError) as exc:
        print(f"[universe-data] --trades unreadable ({exc})", file=sys.stderr)
        return []
    trades = obj.get("data", obj) if isinstance(obj, dict) else obj
    syms = set()
    for t in trades or []:
        if isinstance(t, dict):
            s = str(t.get("symbol") or "").strip().upper()
            if s:
                syms.add(s)
    print(f"[universe-data] {len(syms)} trade symbols", file=sys.stderr)
    return sorted(syms)


def build_structure(theme_etfs, sector_items):
    """Build the ETF membership structure (no price data here — metrics come from
    the shared batch). Sector holdings via SSGA; theme holdings via the all-issuer
    dispatch, after an AUM filter. Returns the `structure` dict."""
    sectors = {sym: {"name": name} for sym, name in sector_items}
    non_spy = [sym for sym, _ in sector_items if sym != "SPY"]

    sector_holdings = {}
    aum_results     = {}
    with ThreadPoolExecutor(max_workers=16) as pool:
        sh_futs  = {pool.submit(fetch_ssga_holdings, etf): etf for etf in non_spy}
        aum_futs = {pool.submit(get_aum, sym): sym for sym, _, _ in theme_etfs}
        for fut in as_completed(sh_futs):
            etf = sh_futs[fut]
            try:
                sector_holdings[etf] = fut.result() or fetch_holdings_for_etf(etf)
            except Exception as exc:
                print(f"[structure sector {etf}] {exc}", file=sys.stderr)
                sector_holdings[etf] = []
        for fut in as_completed(aum_futs):
            sym = aum_futs[fut]
            try:
                aum_results[sym] = fut.result()
            except Exception:
                aum_results[sym] = None

    # AUM filter, then full holdings for survivors (the all-issuer dispatch)
    themes    = {}
    survivors = []
    for sym, name, theme in theme_etfs:
        aum = aum_results.get(sym)
        if aum is not None and aum < MIN_AUM:
            print(f"[structure theme {sym}] dropped — AUM ${ (aum or 0)/1e6:.0f}M", file=sys.stderr)
            continue
        themes[sym] = {"name": name, "theme": theme, "aum": aum}
        survivors.append((sym, name))

    def _theme_holdings_for(sym):
        """Issuer full list first (Global X / ARK); otherwise the existing chain
        (SSGA full for SPDR funds -> yfinance top-10 -> hardcoded)."""
        return fetch_issuer_holdings(sym) or fetch_holdings_for_etf(sym) or []

    theme_holdings = {}
    with ThreadPoolExecutor(max_workers=12) as pool:
        th_futs = {pool.submit(_theme_holdings_for, sym): sym for sym, _ in survivors}
        for fut in as_completed(th_futs):
            sym = th_futs[fut]
            try:
                theme_holdings[sym] = (fut.result() or [])[:MAX_THEME_HOLDINGS]
            except Exception as exc:
                print(f"[structure theme-holdings {sym}] {exc}", file=sys.stderr)
                theme_holdings[sym] = []

    print(f"[universe-data] structure: {len(sectors)} sectors, {len(themes)} themes", file=sys.stderr)
    return {
        "sectors":        sectors,
        "sectorOrder":    [s for s, _ in sector_items],
        "sectorHoldings": sector_holdings,
        "themes":         themes,
        "themeHoldings":  theme_holdings,
    }


# ── Ranking ───────────────────────────────────────────────────────────────────

def _apply_1m_ranks(stocks, structure):
    """1M-RS: cross-sectional percentile rank of 1-month performance relative
    to SPY. Default pass ranks every symbol against the whole union (right for
    individual stocks on the Universe tab). Sector and theme ETFs are then
    re-ranked against just their own peer group, so Sector Strength / Theme
    Tracker show "this sector/theme vs other sectors/themes" rather than "vs
    the entire stock market"."""
    spy_perf1m = (stocks.get("SPY") or {}).get("perf1m")
    rank_relative_1m(list(stocks.values()), spy_perf1m)
    if not structure:
        return
    sector_syms = [s for s in (structure.get("sectors") or {}) if s != "SPY" and s in stocks]
    rank_relative_1m([stocks[s] for s in sector_syms], spy_perf1m)
    theme_syms = [s for s in (structure.get("themes") or {}) if s in stocks]
    rank_relative_1m([stocks[s] for s in theme_syms], spy_perf1m)


# ── Quick mode (live-quote overlay only) ──────────────────────────────────────

def _quick_refresh(argv):
    """--quick: overlay live bulk quotes on an existing universe.json — updates
    price / 1D% everywhere, and recomputes 1W/1M/YTD/extension/dollarVol where
    the daily bases exist (caches written after 2026-09 have them). No history
    pull, so SMAs / ATR% / ADR% / RS_STS keep their last full-pull values."""
    try:
        path = argv[argv.index("--cache") + 1]
        with open(path, "r", encoding="utf-8") as f:
            obj = json.load(f)
    except (IndexError, OSError, ValueError) as exc:
        print(f"[universe-quick] cache unreadable ({exc}) — run a full Data refresh first", file=sys.stderr)
        sys.exit(1)

    payload   = obj.get("data", obj) if isinstance(obj, dict) else {}
    stocks    = (payload or {}).get("stocks") or {}
    structure = (payload or {}).get("structure")
    if not stocks:
        print("[universe-quick] cache has no stocks — run a full Data refresh first", file=sys.stderr)
        sys.exit(1)

    syms = list(stocks.keys())
    print(f"[universe-quick] overlaying live quotes on {len(syms)} cached symbols", file=sys.stderr)
    quotes = fetch_live_quotes(syms)
    if not quotes:
        print("[universe-quick] no live quotes returned — leaving cache untouched", file=sys.stderr)
        sys.exit(1)

    for sym, st in stocks.items():
        _overlay_live(st, quotes.get(sym))
    _apply_1m_ranks(stocks, structure)

    sys.stdout.write(json.dumps({
        "stocks":    stocks,
        "structure": structure,
        "count":     len(stocks),
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }))
    sys.stdout.flush()


# ── Main ──────────────────────────────────────────────────────────────────────

def _parse_limit(argv):
    if "--limit" in argv:
        try:
            return int(argv[argv.index("--limit") + 1])
        except (IndexError, ValueError):
            print("[universe] --limit needs an integer; ignoring", file=sys.stderr)
    return None


def main():
    argv = sys.argv[1:]
    if "--quick" in argv:
        return _quick_refresh(argv)
    limit = _parse_limit(argv)

    # 1. >=$800M stock list (the Universe-tab membership)
    universe = _resolve_universe(argv)
    if limit:
        universe = universe[:limit]
        print(f"[universe] --limit {limit} → {len(universe)} stocks + a few ETFs", file=sys.stderr)

    # 2. ETF structure (sector + theme membership). Under --limit, use a small
    #    subset so the smoke test stays fast.
    theme_etfs   = THEME_ETFS[:5] if limit else THEME_ETFS
    sector_items = list(SECTOR_SYMBOLS.items())[:3] if limit else list(SECTOR_SYMBOLS.items())
    structure    = build_structure(theme_etfs, sector_items)

    # 3. Trade-log symbols
    trade_syms = _load_trades(argv)

    # 4. Build the name/meta map and the symbol UNION.
    #    Priority for a symbol's display fields: list meta (richest) wins; ETF/
    #    holding/trade names fill the gaps. SPY is always present for RS_STS.
    meta = {u["symbol"]: dict(u) for u in universe}

    def add_name(sym, name):
        if sym not in meta:
            meta[sym] = {"symbol": sym, "name": name}

    for sym, s in structure["sectors"].items():
        add_name(sym, s["name"])
    for sym, t in structure["themes"].items():
        add_name(sym, t["name"])
    # Only US-fetchable holding symbols join the metrics union. Foreign listings
    # ('CCO CN', '700 HK') stay in the structure for the holdings modal (name +
    # weight) but would only waste chunks / fail in the yfinance batch.
    fetchable = re.compile(r"[A-Z0-9]{1,6}([.\-][A-Z0-9]{1,3})?$")
    for hmap in (structure["sectorHoldings"], structure["themeHoldings"]):
        for items in hmap.values():
            for h in items:
                sym = h.get("symbol") or ""
                if sym and fetchable.fullmatch(sym):
                    add_name(sym, h.get("name") or sym)
    for s in trade_syms:
        add_name(s, s)
    add_name("SPY", "S&P 500 ETF")

    union = list(meta.keys())
    total = len(union)
    print(f"[universe-data] union = {total} symbols", file=sys.stderr)

    def on_progress(done, tot):
        print(f"PROGRESS {done} {tot}", file=sys.stderr, flush=True)

    # 5. One batched OHLCV pull for the whole union (daily history → metrics).
    on_progress(0, total)
    metrics = batch_fetch_universe(union, on_progress)

    # 5b. Live bulk-quote overlay so price + 1D% reflect the latest session.
    print("[universe-data] live-quote overlay...", file=sys.stderr)
    quotes = fetch_live_quotes(union)

    # 6. RS_STS / RS Thrust for everything against SPY.
    spy_closes = (metrics.get("SPY") or {}).get("_closes22")

    stocks = {}
    for sym in union:
        m = dict(metrics.get(sym) or _empty_universe())
        m["rsSts"] = compute_rs_sts(m.get("_closes22"), spy_closes)
        m["rsThrust"] = compute_rs_thrust(m.get("_closes22"), spy_closes)
        m["rsRatio22"] = rs_ratio_shape(m.get("_closes22"), spy_closes)
        _overlay_live(m, quotes.get(sym))
        # _closes22 is 22 floats/symbol — too bulky to cache (rsRatio22 keeps
        # its RS shape as small ints instead). The scalar perf
        # bases (_prevClose etc.) stay so --quick can recompute perfs later.
        m.pop("_closes22", None)
        info = meta.get(sym) or {"symbol": sym, "name": sym}
        stocks[sym] = {
            "symbol":    sym,
            "name":      info.get("name") or sym,
            "exchange":  info.get("exchange", ""),
            "marketCap": info.get("marketCap"),
            "sector":    info.get("sector", ""),
            "industry":  info.get("industry", ""),
            **m,
        }

    # 6b. 1M-RS ranks (whole union, then sector/theme peer groups).
    _apply_1m_ranks(stocks, structure)

    sys.stdout.write(json.dumps({
        "stocks":    stocks,
        "structure": structure,
        "count":     len(stocks),
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
