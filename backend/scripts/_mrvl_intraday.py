import json, os, warnings
import yfinance as yf
import pandas as pd
warnings.filterwarnings("ignore")

OUT = os.path.join(os.path.dirname(__file__), "_audit_out")

# Daily tail into 6/18
with open(os.path.join(OUT, "MRVL.json")) as f:
    bars = json.load(f)
print("=== MRVL DAILY (from 2026-05-22) ===")
print(f"{'date':12} {'open':>8} {'high':>8} {'low':>8} {'close':>8} {'9ema?':>7} {'vol/avg':>8}")
df = pd.DataFrame(bars)
df["ema9"] = df["c"].ewm(span=9, adjust=False).mean()
for _, r in df.iterrows():
    if r["date"] >= "2026-05-22":
        vx = round(r["vol"]/r["volavg20"],2) if r.get("volavg20") else None
        above = "above" if r["c"] >= r["ema9"] else "BELOW"
        print(f"{r['date']:12} {r['o']:>8} {r['h']:>8} {r['l']:>8} {r['c']:>8} {above:>7} {str(vx):>8}  9ema={round(r['ema9'],1)}")

# Intraday 5-min for 6/17 and 6/18
print("\n=== MRVL 5-MIN INTRADAY 6/17-6/18 (first 90 min each day) ===")
t = yf.Ticker("MRVL")
h = t.history(start="2026-06-17", end="2026-06-19", interval="5m")
if h.empty:
    print("no intraday data (outside yfinance 5m window)")
else:
    h = h.reset_index()
    tcol = "Datetime" if "Datetime" in h.columns else h.columns[0]
    h["ts"] = pd.to_datetime(h[tcol])
    for day in ["2026-06-17", "2026-06-18"]:
        d = h[h["ts"].dt.strftime("%Y-%m-%d") == day]
        if d.empty: continue
        print(f"\n--- {day} ---")
        opening_high = None
        for i, (_, r) in enumerate(d.iterrows()):
            tm = r["ts"].strftime("%H:%M")
            o,hi,lo,c = round(r["Open"],2),round(r["High"],2),round(r["Low"],2),round(r["Close"],2)
            tag = ""
            if i == 0:
                opening_high = hi; tag = f"<- 5m OR high={hi} low={round(r['Low'],2)}"
            elif opening_high and hi > opening_high and i < 30:
                tag = "ORH break" if c > opening_high else ""
            if i < 18 or tag:
                print(f"  {tm}  O{o:>8} H{hi:>8} L{lo:>8} C{c:>8}  {tag}")
        # day summary
        print(f"  DAY: open {round(d.iloc[0]['Open'],2)}  high {round(d['High'].max(),2)}  low {round(d['Low'].min(),2)}  close {round(d.iloc[-1]['Close'],2)}")
