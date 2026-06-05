"""
fetch_theme_data.py
-------------------
Fetches price + 1D/1W/1M/YTD for ~80 thematic ETFs (plus SPY benchmark),
filters by AUM >= $100M, plus the top-10 holdings by weight per ETF
(from yfinance), with the same Extension / ADR% / RS_STS metrics as the
sector script.

Per-ETF AND per-holding metrics:
  - extension : ((price - 50SMA) / 50SMA) * 100 / atr14Pct
  - adrPct    : mean of 100 * (high/low - 1) over last 20 trading days
  - rsSts     : percent rank of today's (close/SPY_close) ratio within
                the last 22 daily ratios. SPY itself = 1.0.

Holdings source: yfinance Ticker.info["holdings"] (top ~10).

Output:
  {
    themes: {
      SOXX: {
        symbol, name, theme, price, perf1d, perf1w, perf1m, perfYtd,
        extension, adrPct, rsSts, sma50, atr14Pct, aum
      }, ...
    },
    holdings: {
      SOXX: [
        { symbol, name, weight, price, perf1d, perf1w, perf1m, perfYtd,
          extension, adrPct, rsSts },
        ...  (max 10)
      ], ...
    },
    fetchedAt: ISO string
  }
"""

import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed  # ThreadPoolExecutor used for ETF fetches
from datetime import datetime, timezone

import yfinance as yf

from fetch_sector_data import (
    safe_float,
    compute_rs_sts,
    fetch_one_etf,
    fetch_holdings_for_etf,
    batch_fetch_holdings,
    _yahoo_symbol,
)


MIN_AUM = 100_000_000  # $100M
HOLDINGS_PER_ETF = 10

# Curated thematic ETF universe (~98 entries; AUM filter prunes anything <$100M)
# Tuple form: (ticker, display name, theme label)
THEME_ETFS = [
    # Semiconductors
    ("SOXX",  "iShares Semiconductor",              "Semiconductors"),
    ("SMH",   "VanEck Semiconductor",               "Semiconductors"),
    ("XSD",   "SPDR S&P Semiconductor",             "Semiconductors"),
    ("PSI",   "Invesco Dynamic Semiconductors",     "Semiconductors"),
    # Software
    ("IGV",   "iShares Expanded Tech-Software",     "Software"),
    ("XSW",   "SPDR S&P Software & Services",       "Software"),
    # AI
    ("AIQ",   "Global X AI & Tech",                 "AI"),
    ("CHAT",  "Roundhill Generative AI & Tech",     "AI"),
    # Cloud
    ("SKYY",  "First Trust Cloud Computing",        "Cloud Computing"),
    ("WCLD",  "WisdomTree Cloud Computing",         "Cloud Computing"),
    # Data Centers  [NEW]
    ("VPN",   "Global X Data Center REITs & Digital Infra", "Data Centers"),
    ("DTCR",  "Global X Data Center & Digital Infra",       "Data Centers"),
    # Internet
    ("FDN",   "First Trust Dow Jones Internet",     "Internet"),
    # Cybersecurity
    ("HACK",  "Amplify Cybersecurity",              "Cybersecurity"),
    ("BUG",   "Global X Cybersecurity",             "Cybersecurity"),
    ("CIBR",  "First Trust NASDAQ Cybersecurity",   "Cybersecurity"),
    # Robotics & AI
    ("BOTZ",  "Global X Robotics & AI",             "Robotics & AI"),
    ("ROBO",  "ROBO Global Robotics & Automation",  "Robotics & AI"),
    ("IRBO",  "iShares Robotics & AI",              "Robotics & AI"),
    # Innovation
    ("ARKK",  "ARK Innovation",                     "Innovation"),
    ("ARKQ",  "ARK Autonomous Tech & Robotics",     "Innovation"),
    ("KOMP",  "SPDR Innovative Technology",         "Innovation"),
    # Fintech
    ("ARKF",  "ARK Fintech Innovation",             "Fintech"),
    ("FINX",  "Global X Fintech",                   "Fintech"),
    ("IPAY",  "ETFMG Prime Mobile Payments",        "Fintech"),
    # Gaming
    ("HERO",  "Global X Video Games & Esports",     "Gaming & Esports"),
    ("ESPO",  "VanEck Video Gaming & Esports",      "Gaming & Esports"),
    # Blockchain / Crypto Industry
    ("BLOK",  "Amplify Transformational Data",      "Blockchain"),
    ("WGMI",  "Valkyrie Bitcoin Miners",            "Bitcoin Miners"),
    ("BITQ",  "Bitwise Crypto Industry",            "Crypto Industry"),
    # Biotech
    ("XBI",   "SPDR S&P Biotech",                   "Biotech"),
    ("IBB",   "iShares Biotechnology",              "Biotech"),
    # Genomics & Healthcare
    ("ARKG",  "ARK Genomic Revolution",             "Genomics"),
    ("IHI",   "iShares US Medical Devices",         "Medical Devices"),
    ("IHF",   "iShares US Healthcare Providers",    "Healthcare Services"),
    # Defense / Aerospace / Space
    ("ITA",   "iShares US Aerospace & Defense",     "Aerospace & Defense"),
    ("PPA",   "Invesco Aerospace & Defense",        "Aerospace & Defense"),
    ("SHLD",  "Global X Defense Tech",              "Aerospace & Defense"),
    ("UFO",   "Procure Space",                      "Space"),
    # Electric Vehicles
    ("DRIV",  "Global X Autonomous & Electric Vehicles", "Electric Vehicles"),
    ("IDRV",  "iShares Self-Driving EV and Tech",        "Electric Vehicles"),
    # Solar / Clean Energy
    ("TAN",   "Invesco Solar",                      "Solar"),
    ("QCLN",  "First Trust NASDAQ Clean Edge Energy", "Clean Energy"),
    ("FAN",   "First Trust Global Wind Energy",     "Wind Energy"),
    # Battery / Lithium / Uranium
    ("LIT",   "Global X Lithium & Battery Tech",    "Lithium & Battery"),
    ("URA",   "Global X Uranium",                   "Uranium"),
    ("URNM",  "Sprott Uranium Miners",              "Uranium"),
    ("URNJ",  "Sprott Junior Uranium Miners",       "Uranium"),
    # Nuclear Energy (utilities + miners — distinct from pure miners above)
    ("NLR",   "VanEck Uranium and Nuclear Energy",  "Nuclear Energy"),
    # Natural Gas  [NEW]
    ("FCG",   "First Trust Natural Gas",            "Natural Gas"),
    # Oil & Gas / MLP
    ("XOP",   "SPDR S&P Oil & Gas E&P",             "Oil & Gas"),
    ("AMLP",  "Alerian MLP",                        "MLPs"),
    # Agriculture  [NEW]
    ("MOO",   "VanEck Agribusiness",                "Agriculture"),
    # Water  [NEW]
    ("PHO",   "Invesco Water Resources",            "Water"),
    # Mining / Metals
    ("GDX",   "VanEck Gold Miners",                 "Gold Miners"),
    ("GDXJ",  "VanEck Junior Gold Miners",          "Gold Miners"),
    ("SIL",   "Global X Silver Miners",             "Silver Miners"),
    ("SILJ",  "Amplify Junior Silver Miners",       "Silver Miners"),
    ("COPX",  "Global X Copper Miners",             "Copper"),
    ("REMX",  "VanEck Rare Earth/Strategic Metals", "Rare Earth"),
    ("SLX",   "VanEck Steel",                       "Steel"),
    ("XME",   "SPDR S&P Metals & Mining",           "Metals & Mining"),
    # Infrastructure
    ("PAVE",  "Global X US Infrastructure",         "Infrastructure"),
    ("IFRA",  "iShares US Infrastructure",          "Infrastructure"),
    ("GRID",  "First Trust Smart Grid",             "Smart Grid"),
    ("SNSR",  "Global X Internet of Things",        "IoT"),
    # Homebuilders 
    ("ITB",   "iShares US Home Construction",       "Homebuilders"),
    ("XHB",   "SPDR S&P Homebuilders",              "Homebuilders"),
    # Regional Banks
    ("KRE",   "SPDR S&P Regional Banking",          "Regional Banks"),
    # Travel / Consumer
    ("JETS",  "US Global Jets",                     "Airlines"),
    ("AWAY",  "ETFMG Travel Tech",                  "Travel"),
    ("PEJ",   "Invesco Leisure & Entertainment",    "Leisure"),
    ("IBUY",  "Amplify Online Retail",              "Online Retail"),
    # Cannabis / Insurance
    ("MSOS",  "AdvisorShares Pure US Cannabis",     "Cannabis"),
    ("KIE",   "SPDR S&P Insurance",                 "Insurance"),
    # China
    ("KWEB",  "KraneShares CSI China Internet",     "China Internet"),

    # ── Expanded coverage (added 2026-06-05) ──────────────────────────────────
    # Semiconductors / Memory
    ("FTXL",  "First Trust Nasdaq Semiconductor",   "Semiconductors"),
    ("DRAM",  "Roundhill Memory",                   "Memory"),
    # AI (broad)
    ("IGPT",  "Invesco AI & Next Gen Software",     "AI"),
    ("WTAI",  "WisdomTree Artificial Intelligence", "AI"),
    ("THNQ",  "ROBO Global Artificial Intelligence","AI"),
    # Quantum Computing
    ("QTUM",  "Defiance Quantum",                   "Quantum Computing"),
    # Space (pure-play)
    ("ARKX",  "ARK Space & Defense Innovation",     "Space"),
    ("ROKT",  "SPDR S&P Kensho Final Frontiers",    "Space"),
    # Clean Energy (broad)
    ("ICLN",  "iShares Global Clean Energy",        "Clean Energy"),
    ("PBW",   "Invesco WilderHill Clean Energy",    "Clean Energy"),
    # Nuclear Energy
    ("NUKZ",  "Range Nuclear Renaissance",          "Nuclear Energy"),
    # Lithium & Battery
    ("BATT",  "Amplify Lithium & Battery Tech",     "Lithium & Battery"),
    # Oil Services
    ("OIH",   "VanEck Oil Services",                "Oil Services"),
    # Pharmaceuticals
    ("PPH",   "VanEck Pharmaceutical",              "Pharmaceuticals"),
    ("IHE",   "iShares US Pharmaceuticals",         "Pharmaceuticals"),
    # Health Care Equipment
    ("XHE",   "SPDR S&P Health Care Equipment",     "Medical Devices"),
    # Transportation
    ("IYT",   "iShares US Transportation",          "Transportation"),
    ("XTN",   "SPDR S&P Transportation",            "Transportation"),
    # Retail (broad)
    ("XRT",   "SPDR S&P Retail",                    "Retail"),
    # Banks (broad)
    ("KBE",   "SPDR S&P Bank",                      "Banks"),
    # Telecom
    ("IYZ",   "iShares US Telecommunications",      "Telecom"),
    # Cannabis (global)
    ("MJ",    "ETFMG Alternative Harvest",          "Cannabis"),
]


def get_aum(symbol):
    """yfinance Ticker.info['totalAssets'] — None if lookup fails."""
    try:
        info = yf.Ticker(symbol).info or {}
        v = info.get("totalAssets")
        return safe_float(v, 0)
    except Exception as exc:
        print(f"[AUM {symbol}] {exc}", file=sys.stderr)
        return None


def fetch_one_theme_etf(symbol, name, theme):
    """Returns (symbol, dict) or (symbol, None) if AUM filter excludes it."""
    aum = get_aum(symbol)
    if aum is not None and aum < MIN_AUM:
        print(f"[Theme {symbol}] dropped — AUM ${aum/1e6:.0f}M < ${MIN_AUM/1e6:.0f}M",
              file=sys.stderr)
        return symbol, None

    sym, data = fetch_one_etf(symbol, name)
    if data.get("price") is None:
        print(f"[Theme {symbol}] dropped — no price data", file=sys.stderr)
        return symbol, None

    data["theme"] = theme
    data["aum"]   = aum
    return symbol, data


def main():
    # Step 1: fetch SPY benchmark (for RS_STS) + every theme ETF + holdings
    spy_data = None
    themes = {}
    holdings_raw = {}

    with ThreadPoolExecutor(max_workers=24) as pool:
        # SPY benchmark
        spy_fut = pool.submit(fetch_one_etf, "SPY", "S&P 500 ETF")

        # Theme ETF prices/perf
        etf_futs = {
            pool.submit(fetch_one_theme_etf, sym, name, theme): sym
            for sym, name, theme in THEME_ETFS
        }
        # Top-10 holdings per ETF
        hold_futs = {
            pool.submit(fetch_holdings_for_etf, sym): sym
            for sym, _, _ in THEME_ETFS
        }

        spy_sym, spy_data = spy_fut.result()

        for fut in as_completed(etf_futs):
            sym, data = fut.result()
            if data is not None:
                themes[sym] = data

        for fut in as_completed(hold_futs):
            sym = hold_futs[fut]
            holdings_raw[sym] = fut.result()[:HOLDINGS_PER_ETF]

    # Step 1b: compute RS_STS for each theme ETF using SPY's last 22 closes
    spy_closes = spy_data.get("_closes22") if spy_data else None
    for sym, t in themes.items():
        t["rsSts"] = compute_rs_sts(t.get("_closes22"), spy_closes)
        t.pop("_closes22", None)

    # Step 2: fetch prices for unique holding tickers (only for ETFs that
    # passed the AUM filter)
    surviving_etfs = set(themes.keys())
    unique_syms = list({
        h["symbol"]
        for etf, items in holdings_raw.items()
        if etf in surviving_etfs
        for h in items
        if h.get("symbol")
    })

    holding_prices = batch_fetch_holdings(unique_syms)

    # Step 2b: RS_STS for each holding
    for sym, hp in holding_prices.items():
        hp["rsSts"] = compute_rs_sts(hp.get("_closes22"), spy_closes)
        hp.pop("_closes22", None)

    # Step 3: merge holding prices into holdings (only for surviving ETFs)
    holdings = {}
    for etf in surviving_etfs:
        items = holdings_raw.get(etf, [])
        holdings[etf] = [
            {**h, **holding_prices.get(h["symbol"], {})}
            for h in items
        ]

    sys.stdout.write(json.dumps({
        "themes":    themes,
        "holdings":  holdings,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
