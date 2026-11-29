"""
_trade_audit.py — one-off: pull daily OHLCV for every symbol in the trade log,
compute swing-trading technicals, and dump per-symbol JSON for analysis.
"""
import json, math, os, sys, warnings
import yfinance as yf
import pandas as pd

warnings.filterwarnings("ignore")

OUT = os.path.join(os.path.dirname(__file__), "_audit_out")
os.makedirs(OUT, exist_ok=True)

SYMBOLS = ["MRVL","DDOG","ARM","FROG","AKAM","DOCU","SCCO","TSLL","IREN",
           "RKLX","CRCL","MP","NBIL","AEHR","PLTZ","USAR","AAOI","DOCN","DELL","SNDK"]

def sf(v, d=2):
    try:
        f = float(v)
        return None if (math.isnan(f) or math.isinf(f)) else round(f, d)
    except Exception:
        return None

summary = {}
for sym in SYMBOLS:
    try:
        t = yf.Ticker(sym)
        h = t.history(period="1y", interval="1d", auto_adjust=False)
        if h is None or h.empty:
            summary[sym] = {"error": "no data"}
            continue
        h = h.reset_index()
        h["Date"] = h["Date"].dt.strftime("%Y-%m-%d")
        close = h["Close"]
        h["EMA10"] = close.ewm(span=10, adjust=False).mean()
        h["EMA21"] = close.ewm(span=21, adjust=False).mean()
        h["SMA50"] = close.rolling(50).mean()
        h["SMA200"] = close.rolling(200).mean()
        h["VolAvg20"] = h["Volume"].rolling(20).mean()
        # ATR(14)
        pc = close.shift(1)
        tr = pd.concat([h["High"]-h["Low"], (h["High"]-pc).abs(), (h["Low"]-pc).abs()], axis=1).max(axis=1)
        h["ATR14"] = tr.rolling(14).mean()

        rows = []
        for _, r in h.iterrows():
            rows.append({
                "date": r["Date"],
                "o": sf(r["Open"]), "h": sf(r["High"]), "l": sf(r["Low"]), "c": sf(r["Close"]),
                "vol": int(r["Volume"]) if not math.isnan(r["Volume"]) else 0,
                "ema10": sf(r["EMA10"]), "ema21": sf(r["EMA21"]),
                "sma50": sf(r["SMA50"]), "sma200": sf(r["SMA200"]),
                "volavg20": int(r["VolAvg20"]) if not math.isnan(r["VolAvg20"]) else None,
                "atr14": sf(r["ATR14"]),
            })
        with open(os.path.join(OUT, f"{sym}.json"), "w") as f:
            json.dump(rows, f)

        # 52-week high/low + recent stats
        hi52 = sf(h["High"].max()); lo52 = sf(h["Low"].min())
        last = rows[-1]
        summary[sym] = {
            "bars": len(rows),
            "first_date": rows[0]["date"], "last_date": last["date"],
            "last_close": last["c"], "hi52": hi52, "lo52": lo52,
            "pct_off_hi": sf((last["c"]/hi52 - 1)*100) if hi52 else None,
        }
        print(f"{sym}: {len(rows)} bars {rows[0]['date']}..{last['date']} last={last['c']} hi52={hi52}", file=sys.stderr)
    except Exception as e:
        summary[sym] = {"error": str(e)}
        print(f"{sym}: ERROR {e}", file=sys.stderr)

with open(os.path.join(OUT, "_summary.json"), "w") as f:
    json.dump(summary, f, indent=2)
print("DONE", file=sys.stderr)
