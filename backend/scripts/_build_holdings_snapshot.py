"""
_build_holdings_snapshot.py  (one-off tool, not part of the app)
----------------------------------------------------------------
Rebuilds manual_holdings_snapshot.json — holdings for theme ETFs whose issuers
publish no machine-readable file (iShares is Akamai-gated; First Trust hides
exports behind an ASP.NET postback; Invesco 406s non-browser TLS; Amplify uses
a Firestore JS app; Roundhill publishes quarterly PDFs). Source:
stockanalysis.com's server-rendered holdings tables (one request per fund).

Run it from anywhere; it writes next to itself:
  python _build_holdings_snapshot.py

Foreign listings are converted to the app's display-only space form
('005930 KS'), single-letter class suffixes to yfinance dash form (BRK-B).
"""

import html
import json
import os
import re
import sys
import time

import requests

FUNDS = [
    "AMLP", "ASHR", "BAI", "BLOK", "CHAT", "CIBR", "DRAM", "ENFR", "ERTH",
    "ESGU", "ESPO", "EWY", "EWZ", "FAN", "FCG", "FDN", "FRI", "FXI", "GENZ", "GRID",
    "GUNR", "HACK", "HLAL", "IAI", "IAK", "IBB", "IBUY", "ICLN", "IDGT",
    "IEO", "IGF", "IGPT", "IGV", "IHF", "IHI", "ILF", "IPAY", "ITA", "ITB", "IYC",
    "IYG", "IYK", "IYT", "IYZ", "JETS", "LYTE", "MEME", "METV", "MJ", "MTUM",
    "NANC", "NCLD", "NLR", "PBE", "PBW", "PEJ", "PHO", "QTUM", "REMX", "ROBO", "ROBT", "SCHH",
    "SILJ", "SKYY", "SOXX", "SPMO", "SVOL", "TAN", "UFO", "URNM", "USCA",
    "VEGI", "WCLD", "WGMI", "WOOD",
    # Global X: its site stopped offering plain CSV links (Dec 2026). These return 12+ names here,
    # more than Yahoo's top 10. COPX/LIT/SIL/BOTZ/HYDR/URA return fewer, so they stay on Yahoo.
    "AIQ", "ARGT", "BUG", "CLOU", "DRIV", "DTCR", "PAVE", "SHLD", "SOCL",
]

UA = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
}
MAX_ROWS = 200
WEIGHT_RE = re.compile(r"^\d+(\.\d+)?%$")
SYM_RE    = re.compile(r"^[A-Z0-9.\-]{1,12}$")

# Cash sweeps / currency rows that leak through as "tickers". XTSLA is BlackRock's
# securities-lending cash fund (shows up in iShares funds; FXI/EWY returned only that row).
NON_EQUITY = {"USD", "CASH", "BRL", "EUR", "GBP", "JPY", "KRW", "XTSLA"}

# US class-share suffixes; any other dotted suffix is a foreign exchange code
CLASS_SUFFIXES = {"A", "B", "C", "K"}


def _fix_symbol(sym):
    """stockanalysis symbol -> app convention. Dotted class-share suffixes go
    to yfinance dash form (BRK.B -> BRK-B); foreign exchange suffixes go to the
    display-only space form (005930.KS -> '005930 KS', YCA.L -> 'YCA L')."""
    if "." in sym:
        base, suffix = sym.rsplit(".", 1)
        return f"{base}-{suffix}" if suffix in CLASS_SUFFIXES else f"{base} {suffix}"
    return sym


def scrape(fund):
    r = requests.get(f"https://stockanalysis.com/etf/{fund.lower()}/holdings/",
                     headers=UA, timeout=25)
    if r.status_code != 200:
        print(f"{fund}: HTTP {r.status_code}", file=sys.stderr)
        return []
    out = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", r.text, re.S):
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)).strip()
                 for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        if len(cells) < 4:
            continue
        weight = next((c for c in cells if WEIGHT_RE.match(c)), None)
        sym, name = cells[1], cells[2]
        if not weight or not sym or not SYM_RE.match(sym) or sym == "N/A":
            continue
        # money-market sweeps (FGXXX/AGPXX) and currency rows aren't constituents
        if sym in NON_EQUITY or sym.endswith("XX"):
            continue
        out.append({
            "symbol": _fix_symbol(sym),
            "name":   name,
            "weight": round(float(weight.rstrip("%")), 4),
        })
        if len(out) >= MAX_ROWS:
            break
    out.sort(key=lambda h: h["weight"] or 0, reverse=True)
    return out


def main():
    snapshot = {"_note": f"Scraped from stockanalysis.com on {time.strftime('%Y-%m-%d')} "
                         "by _build_holdings_snapshot.py — re-run it to refresh."}
    for fund in FUNDS:
        try:
            rows = scrape(fund)
        except Exception as exc:
            print(f"{fund}: FAILED {exc}", file=sys.stderr)
            rows = []
        if rows:
            snapshot[fund] = rows
        print(f"{fund}: {len(rows)} holdings"
              + (f", top5: {[h['symbol'] for h in rows[:5]]}" if rows else ""))
        time.sleep(0.35)

    path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                        "manual_holdings_snapshot.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(snapshot, f)
    print(f"\nwrote {path} with {len(snapshot) - 1} funds")


if __name__ == "__main__":
    main()
