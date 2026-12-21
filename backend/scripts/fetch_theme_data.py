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
  - rsThrust  : 5-day rate of change of that same ratio, as a % (uncapped,
                can exceed 100%). SPY itself = 100.0.
  - rs1m      : cross-sectional percentile rank (0-100) of 1-month
                performance relative to SPY, ranked against every other
                theme ETF (or holding) in the same list.

Holdings source: yfinance Ticker.info["holdings"] (top ~10).

Output:
  {
    themes: {
      SOXX: {
        symbol, name, theme, price, perf1d, perf1w, perf1m, perfYtd,
        extension, adrPct, rsSts, rsThrust, rs1m, sma50, atr14Pct, aum
      }, ...
    },
    holdings: {
      SOXX: [
        { symbol, name, weight, price, perf1d, perf1w, perf1m, perfYtd,
          extension, adrPct, rsSts, rsThrust, rs1m },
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
    compute_rs_thrust,
    rank_relative_1m,
    fetch_one_etf,
    fetch_holdings_for_etf,
    batch_fetch_holdings,
    _yahoo_symbol,
)


MIN_AUM = 100_000_000  # $100M
HOLDINGS_PER_ETF = 10

# Curated thematic ETF universe (177 entries; AUM filter prunes anything <$100M)
# Tuple form: (ticker, description, theme label)
THEME_ETFS = [
    ("NANC", "Stocks disclosed as purchases by Democratic lawmakers and spouses", "Political"),
    ("PSIL", "Actively selected psychedelic-medicine companies", "Psychedelics"),
    ("BAI", "Actively selected companies across the AI value chain", "AI"),
    ("ASHR", "300 large mainland Chinese A-share companies", "China"),
    ("HELX", "Actively selected gene-editing and genomic-medicine companies", "Genomics"),
    ("FCG", "Natural-gas producers, not the gas commodity", "Natural Gas"),
    ("IEO", "Market-cap-weighted large U.S. oil and gas producers", "Oil & Gas"),
    ("BOAT", "Global marine shipping operators", "Shipping"),
    ("XES", "Equal-weight oil equipment and service companies", "Oil Services"),
    ("OIH", "Concentrated exposure to the largest oilfield-service companies", "Oil Services"),
    ("PLTM", "Physically backed platinum-price exposure", "Platinum"),
    ("CANC", "Actively selected cancer-treatment and oncology companies", "Healthcare"),
    ("PBE", "Biotech and genomic companies selected using multiple factors", "Biotechnology"),
    ("PHO", "U.S. water infrastructure, treatment and technology companies", "Water"),
    ("XSD", "Equal-weight semiconductors with greater small-company exposure", "Semiconductors"),
    ("KURE", "Healthcare companies operating primarily in China", "China Healthcare"),
    ("GUNR", "Upstream companies extracting energy, metals and agricultural resources", "Natural Resources"),
    ("EVX", "Waste-management and environmental-service companies", "Environment"),
    ("RACK", "Chips, power, cooling and equipment supplying data centers", "Data Centers"),
    ("FFTY", "The 50 highest-ranked stocks from the IBD growth methodology", "Growth Stocks"),
    ("USO", "WTI crude-oil futures, not oil-company stocks", "Crude Oil"),
    ("GXC", "Broad Chinese market across multiple sectors and company sizes", "China"),
    ("CHIQ", "Chinese consumer-discretionary companies", "China Consumer"),
    ("GNR", "Large global energy, metals and agriculture producers", "Natural Resources"),
    ("JETS", "Global airline operators and related aviation companies", "Airlines"),
    ("TAN", "Global solar manufacturers, installers and technology suppliers", "Solar"),
    ("IBB", "Market-cap-weighted large Nasdaq-listed biotechnology companies", "Biotechnology"),
    ("NLR", "Nuclear utilities, reactor suppliers and uranium companies", "Nuclear"),
    ("ARGT", "Argentine companies and companies deriving revenue from Argentina", "Argentina"),
    ("IYZ", "Market-cap-weighted U.S. telecom companies", "Telecom"),
    ("XOP", "Equal-weight U.S. oil and gas producers and refiners", "Oil & Gas"),
    ("FDRV", "EV, autonomous-driving and supporting technology companies", "Electric Vehicles"),
    ("SLX", "Global steel producers and related mining companies", "Steel"),
    ("FXI", "Approximately 50 large Chinese companies listed in Hong Kong", "China"),
    ("SUPL", "Global logistics, freight and supply-chain technology companies", "Logistics"),
    ("HYDR", "Hydrogen producers, fuel cells and electrolyzer companies", "Hydrogen"),
    ("PPH", "Concentrated portfolio of large global drug manufacturers", "Pharmaceuticals"),
    ("ITB", "Market-cap-weighted U.S. homebuilders and housing suppliers", "Homebuilding"),
    ("BLOK", "Actively selected companies using or developing blockchain", "Blockchain"),
    ("XAR", "Equal-weight aerospace and defense, including smaller contractors", "Defense"),
    ("ILF", "40 large companies from Brazil, Mexico, Chile and other Latin markets", "Latin America"),
    ("XRPI", "One-times XRP exposure through futures and derivatives, not spot XRP", "Cryptocurrency"),
    ("FAN", "Global wind-turbine manufacturers, suppliers and wind-power operators", "Wind Energy"),
    ("HLAL", "U.S. stocks screened for Sharia compliance", "Values-Based"),
    ("DRIV", "Broad EV and autonomous-driving value chain", "Electric Vehicles"),
    ("AMLP", "Midstream pipelines and MLPs focused on fees and distributions", "Energy Infrastructure"),
    ("PBW", "Diversified clean-energy companies with a smaller-growth-stock tilt", "Clean Energy"),
    ("XHB", "Equal-weight homebuilders, building products and home retailers", "Housing"),
    ("IDGT", "Data-center and telecom-tower REITs plus communications equipment", "Digital Infrastructure"),
    ("ITA", "Market-cap-weighted portfolio dominated by major U.S. defense contractors", "Defense"),
    ("PAVE", "U.S. construction, engineering, materials and industrial infrastructure", "Infrastructure"),
    ("IHI", "Market-cap-weighted large U.S. medical-device manufacturers", "Medical Devices"),
    ("KWEB", "Chinese internet, e-commerce and digital-platform companies", "China Internet"),
    ("OZEM", "Actively selected GLP-1 drugs and weight-loss supply-chain companies", "Weight Loss"),
    ("SOLZ", "One-times Solana exposure through futures, not spot SOL", "Cryptocurrency"),
    ("UNG", "Henry Hub natural-gas futures, not gas-producing stocks", "Natural Gas"),
    ("KRE", "Equal-weight U.S. regional banks", "Banks"),
    ("ARKX", "Actively selected space companies plus enabling technologies", "Space"),
    ("ARKW", "Actively selected cloud, digital media, blockchain and internet companies", "Internet"),
    ("ESPO", "Video-game publishers, esports platforms and gaming hardware", "Gaming"),
    ("IBIT", "Holds Bitcoin directly for spot-price exposure", "Bitcoin"),
    ("MOO", "Global fertilizer, equipment, seed and agricultural companies", "Agriculture"),
    ("XTL", "Equal-weight telecom carriers, equipment makers and satellite companies", "Telecom"),
    ("MAGS", "Equal-weight exposure to only the Magnificent Seven", "Mega-Cap Technology"),
    ("RTH", "Concentrated portfolio of the largest U.S.-listed retailers", "Retail"),
    ("EWZ", "Large and mid-sized Brazilian companies", "Brazil"),
    ("BUZZ", "Large U.S. stocks receiving positive online attention", "Social Sentiment"),
    ("IGV", "Market-cap-weighted large software companies", "Software"),
    ("ARKQ", "Actively selected robotics, autonomy, drones and industrial AI", "Robotics"),
    ("XBI", "Equal-weight biotech with substantial small-company exposure", "Biotechnology"),
    ("IGF", "Global owners and operators of utilities, transport and infrastructure", "Infrastructure"),
    ("ESGU", "Broad U.S. market tilted toward stronger ESG-rated companies", "ESG"),
    ("SHLD", "Global drones, cybersecurity, AI and advanced-defense technology", "Defense Technology"),
    ("ICLN", "Broad global renewable-energy producers and equipment companies", "Clean Energy"),
    ("BETZ", "Global sports-betting, casino and online-gambling companies", "Gambling"),
    ("QTUM", "Equal-weight quantum, machine-learning and enabling-chip companies", "Quantum Computing"),
    ("PBJ", "U.S. food and beverage companies selected using multiple factors", "Food & Beverage"),
    ("USCA", "Broad U.S. companies leading their sectors on climate policies", "Climate"),
    ("ARKG", "Actively selected genomics, diagnostics and gene-therapy companies", "Genomics"),
    ("URNM", "Pure-play uranium miners plus some physical uranium exposure", "Uranium"),
    ("CNBS", "Actively selected global cannabis-related companies", "Cannabis"),
    ("ROBO", "Diversified, relatively equal-weight global robotics and automation", "Robotics"),
    ("XHE", "Equal-weight U.S. medical equipment and supply companies", "Medical Equipment"),
    ("METV", "Gaming, virtual platforms, computing and metaverse infrastructure", "Metaverse"),
    ("SHE", "U.S. companies with relatively strong female leadership", "Gender Diversity"),
    ("GRID", "Grid equipment, power management and electrical infrastructure", "Electrical Grid"),
    ("XTN", "Equal-weight airlines, railroads, trucking and logistics", "Transportation"),
    ("GLD", "Holds physical gold bullion for direct gold-price exposure", "Gold"),
    ("XPH", "Equal-weight U.S. drugmakers, giving smaller companies more influence", "Pharmaceuticals"),
    ("ETHA", "Holds Ether directly for spot-price exposure", "Ethereum"),
    ("CIBR", "Cybersecurity software, networking and security-service companies", "Cybersecurity"),
    ("KBE", "Equal-weight mix of large, regional and diversified U.S. banks", "Banks"),
    ("IAI", "Market-cap-weighted brokers, investment banks and stock exchanges", "Capital Markets"),
    ("ARKF", "Actively selected digital payments, banking and financial platforms", "Fintech"),
    ("XHS", "Equal-weight insurers, facilities, distributors and healthcare services", "Healthcare Services"),
    ("AIQ", "Passive global AI, big-data, software and hardware exposure", "AI"),
    ("SVIX", "Targets the inverse daily performance of short-term VIX futures", "Volatility"),
    ("PEJ", "Restaurants, entertainment, hotels and leisure companies", "Leisure"),
    ("KCE", "Equal-weight asset managers, brokers, exchanges and investment banks", "Capital Markets"),
    ("GDX", "Large and mid-sized global gold-mining companies", "Gold Miners"),
    ("HOMZ", "Entire housing cycle: builders, REITs, materials and home services", "Housing"),
    ("COPX", "Global copper miners, not the physical copper price", "Copper"),
    ("PAWZ", "Pet food, veterinary care and animal-health companies", "Pet Industry"),
    ("PALL", "Physically backed palladium-price exposure", "Palladium"),
    ("VICE", "Alcohol, tobacco, gambling and other vice-related businesses", "Vice Industries"),
    ("SCHH", "Broad U.S. equity REITs, generally excluding mortgage REITs", "Real Estate"),
    ("CLOU", "Global companies deriving meaningful revenue from cloud computing", "Cloud"),
    ("SPMO", "The 100 S&P 500 stocks with the strongest price momentum", "Momentum"),
    ("SILJ", "Smaller, more speculative silver-mining companies", "Silver Miners"),
    ("XME", "Equal-weight U.S. steel, coal and diversified mining companies", "Metals & Mining"),
    ("IYT", "Market-cap-weighted large U.S. transport companies", "Transportation"),
    ("LIT", "Global lithium miners, processors and battery manufacturers", "Lithium"),
    ("GENZ", "Fintech, gig-economy and online-betting platforms serving digital natives", "Digital Economy"),
    ("GDXJ", "Smaller and more speculative gold-mining companies", "Gold Miners"),
    ("AWAY", "Booking platforms and travel technology, not airlines themselves", "Travel Technology"),
    ("FDN", "Approximately 40 large U.S. internet and digital-platform companies", "Internet"),
    ("ARKK", "Actively selected disruptive companies across multiple industries", "Innovation"),
    ("REMX", "Rare-earth and strategic-metal miners, processors and refiners", "Strategic Metals"),
    ("IHF", "Market-cap-weighted U.S. insurers, hospitals and care providers", "Healthcare Providers"),
    ("SLV", "Holds physical silver bullion for direct silver-price exposure", "Silver"),
    ("XRT", "Equal-weight retailers with much more small-company exposure", "Retail"),
    ("KIE", "Equal-weight property, life, health and reinsurance companies", "Insurance"),
    ("MEME", "Stocks driven by social attention, volatility and retail participation", "Meme Stocks"),
    ("URA", "Uranium miners plus nuclear-equipment and component manufacturers", "Uranium"),
    ("WOOD", "Global forestry, paper, packaging and timber REIT companies", "Timber"),
    ("SIL", "Established global silver-mining companies", "Silver Miners"),
    ("IBUY", "Companies earning most of their revenue from online sales", "Online Retail"),
    ("MSOS", "U.S. cannabis operators accessed mainly through swap contracts", "Cannabis"),
    ("SKYY", "Established cloud infrastructure, platform and software companies", "Cloud"),
    ("BOTZ", "Large global industrial-robotics, automation and AI-hardware companies", "Robotics"),
    ("SOCL", "Global social networks, messaging and content platforms", "Social Media"),
    ("XSW", "Equal-weight U.S. software with greater small-company exposure", "Software"),
    ("SMH", "Concentrated in approximately 25 dominant global chip companies", "Semiconductors"),
    ("WCLD", "Equal-weight emerging cloud-software companies with higher growth exposure", "Cloud"),
    ("IPAY", "Global card networks, payment processors and digital-wallet companies", "Payments"),
    ("WGMI", "Bitcoin-mining companies, not Bitcoin itself", "Bitcoin"),
    ("NASA", "Actively selected public and limited pre-IPO space companies", "Space"),
    ("UFO", "Rules-based companies deriving substantial revenue directly from space", "Space"),
    ("SOXX", "Approximately 30 large U.S.-listed chipmakers and equipment suppliers", "Semiconductors"),
    ("DXYZ", "Closed-end fund holding private high-growth technology companies", "Private Technology"),
    ("EWY", "Large and mid-sized South Korean companies", "South Korea"),
    ("DRAM", "Concentrated exposure to global DRAM, NAND and storage-memory companies", "Memory"),

    ("BUG", "Companies positioned to benefit from rising cybersecurity technology adoption", "Cybersecurity"),
    ("CABZ", "Actively selected robotaxi, autonomous-vehicle and enabling-technology companies", "Robotaxi & Autonomous Vehicles"),
    ("CHAT", "Actively selected companies focused on generative AI and related technology", "Gen AI & Technology"),
    ("ENFR", "North American midstream energy infrastructure and pipeline companies", "Energy Infrastructure & Pipelines"),
    ("ERTH", "Companies offering products that support a more resource-efficient economy", "Clean Energy & Sustainable Tech"),
    ("FRI", "U.S.-domiciled publicly traded REITs across property sectors", "Real Estate Investment Trusts (REITs)"),
    ("FTXG", "U.S. food and beverage companies selected by liquidity and size", "Food & Beverage Giants"),
    ("GBTC", "Holds Bitcoin directly through a trust structure for spot-price exposure", "Bitcoin Spot"),
    ("HACK", "Companies actively involved in providing cybersecurity technology and services", "Cybersecurity"),
    ("HUMN", "Actively selected companies designing and building human-like robots", "Humanoid Robotics"),
    ("IAK", "Market-cap-weighted U.S. insurance companies", "Property & Casualty Insurance"),
    ("IYC", "Market-cap-weighted U.S. consumer discretionary sector companies", "Consumer Services & Discretionary"),
    ("IYG", "Market-cap-weighted U.S. financial services companies", "Financial Services & Investment Banking"),
    ("IYK", "Market-cap-weighted U.S. consumer staples sector companies", "Consumer Staples Giants"),
    ("KRBN", "Futures on carbon emission allowances from cap-and-trade regimes", "Carbon Credit Allowances (Cap-and-Trade)"),
    ("LOHA", "Heavy-asset, low-obsolescence companies built to resist AI disruption", "AI-Immune Companies"),
    ("LYTE", "Companies providing exposure to photonic and optical technology", "Photonics & Optics"),
    ("MARS", "Actively selected space and enabling-technology companies", "Space & Technology"),
    ("MJ", "Global cannabis cultivation, production and distribution companies", "Global Cannabis Industry"),
    ("MTUM", "U.S. stocks exhibiting the strongest recent price momentum", "USA Momentum Factor Stocks"),
    ("NCLD", "Actively selected companies providing GPU cloud infrastructure for AI", "Neo Clouds"),
    ("NERD", "Actively selected video-game publisher and developer companies", "Video Games"),
    ("PRNT", "Companies involved in the 3D-printing industry", "3D Printing"),
    ("TLT", "U.S. Treasury bonds with more than twenty years to maturity", "20+ Year Treasury Bonds"),
    ("UX", "Direct and equity exposure to uranium companies and trusts", "Uranium"),
    ("SVOL", "Short-VIX-futures strategy combined with a Treasury-bill income portfolio", "Volatility Optimization & Futures Strategy"),
    ("VEGI", "Global companies engaged in agricultural production across developed and emerging markets", "Agriculture"),
    ("WEED", "Cannabis and hemp ecosystem companies via equity and swap exposure", "Cannabis"),
    ("EUV", "Lithography, semiconductor-photonics and related chip-equipment companies", "Semiconductors"),
    ("SIX", "Concentrated exposure to six mega-cap technology leaders", "Mega-Cap Technology"),
    ("AIPO", "AI infrastructure companies and the power supply behind them", "AI"),
    ("DTCR", "Data-center owners, operators and digital-infrastructure suppliers", "Data Centers"),
    ("IGPT", "AI and next-generation software companies", "AI"),
    ("ROBT", "Artificial-intelligence and robotics companies selected from the Nasdaq index", "Robotics"),
    ("WTAI", "Companies enabling or benefiting from artificial intelligence", "AI"),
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

    # Step 1b: compute RS_STS / RS Thrust for each theme ETF using SPY's last
    # 22 closes, then 1M-RS cross-sectionally across all surviving theme ETFs.
    spy_closes = spy_data.get("_closes22") if spy_data else None
    spy_perf1m = spy_data.get("perf1m") if spy_data else None
    for sym, t in themes.items():
        t["rsSts"] = compute_rs_sts(t.get("_closes22"), spy_closes)
        t["rsThrust"] = compute_rs_thrust(t.get("_closes22"), spy_closes)
        t.pop("_closes22", None)
    rank_relative_1m(list(themes.values()), spy_perf1m)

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

    # Step 2b: RS_STS / RS Thrust for each holding, then 1M-RS cross-sectionally
    for sym, hp in holding_prices.items():
        hp["rsSts"] = compute_rs_sts(hp.get("_closes22"), spy_closes)
        hp["rsThrust"] = compute_rs_thrust(hp.get("_closes22"), spy_closes)
        hp.pop("_closes22", None)
    rank_relative_1m(list(holding_prices.values()), spy_perf1m)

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
