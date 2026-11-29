"""
_ema_check.py — for each trade action, show close vs 9/21 EMA & 50/200 SMA on
that date, to test whether exits were consistent with a 9/21-EMA trail rule.
Reads saved bars in _audit_out/<SYM>.json (which include o/h/l/c per date).
"""
import json, os
import pandas as pd

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, "_audit_out")
LOG = os.path.join(HERE, "../cache/trade_log.json")

def series(sym):
    with open(os.path.join(OUT, f"{sym}.json")) as f:
        bars = json.load(f)
    df = pd.DataFrame(bars)
    df["ema9"] = df["c"].ewm(span=9, adjust=False).mean()
    df["ema21"] = df["c"].ewm(span=21, adjust=False).mean()
    df["sma50"] = df["c"].rolling(50).mean()
    df["sma200"] = df["c"].rolling(200).mean()
    return df.set_index("date")

with open(LOG) as f:
    trades = json.load(f)

def tag(close, ema9, ema21, sma50):
    # where does close sit relative to the trailing guides?
    if close >= ema9: return "ABOVE 9EMA (intact)"
    if close >= ema21: return "below 9, above 21"
    if sma50 and close >= sma50: return "below 21, above 50"
    return "below 50SMA (broken)"

# Focus list: the trades where exit-speed / shakeout was the question, plus winners for contrast
focus = {"FROG","NBIL","AEHR","AAOI","SCCO","DDOG","IREN","AKAM","MP","CRCL",
         "ARM","RKLX","DOCN","DELL","SNDK","DOCU","TSLL"}

for t in trades:
    sym = t["symbol"]
    if sym not in focus: continue
    df = series(sym)
    print(f"\n===== {sym}  (id {t['id'][:8]}, initSL {t.get('initialStopLoss')}) =====")
    for a in t["actions"]:
        d = a["date"]
        if d not in df.index:
            # find first >= d
            later = [x for x in df.index if x >= d]
            if not later:
                print(f"  {a['type']:5} {d} {a['price']}  (no bar)"); continue
            d2 = later[0]
        else:
            d2 = d
        r = df.loc[d2]
        e9 = round(r['ema9'],2); e21 = round(r['ema21'],2)
        s50 = round(r['sma50'],2) if pd.notna(r['sma50']) else None
        ext9 = round((a['price']/r['ema9']-1)*100,1)
        print(f"  {a['type']:5} {d}  px {a['price']:>8}  | close {r['c']:>8}  9EMA {e9:>8}  21EMA {e21:>8}  50SMA {s50}  | px vs 9EMA {ext9:+}%  -> {tag(r['c'],r['ema9'],r['ema21'],r['sma50'] if pd.notna(r['sma50']) else 0)}")
