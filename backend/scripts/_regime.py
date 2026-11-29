import json, warnings
import yfinance as yf
warnings.filterwarnings("ignore")
out={}
for sym in ["SPY","QQQ","RSP","IWM"]:
    h=yf.Ticker(sym).history(period="6mo",interval="1d",auto_adjust=False).reset_index()
    h["Date"]=h["Date"].dt.strftime("%Y-%m-%d")
    h["SMA20"]=h["Close"].rolling(20).mean()
    h["SMA50"]=h["Close"].rolling(50).mean()
    rows=[]
    for _,r in h.iterrows():
        rows.append({"d":r["Date"],"c":round(float(r["Close"]),2),
                     "s20":round(float(r["SMA20"]),2) if r["SMA20"]==r["SMA20"] else None,
                     "s50":round(float(r["SMA50"]),2) if r["SMA50"]==r["SMA50"] else None})
    # only print from 2026-03-20 onward to keep it tight
    rows=[r for r in rows if r["d"]>="2026-03-20"]
    out[sym]=rows
# Print a compact weekly-ish view: every row but just close vs s20/s50 flag
for sym,rows in out.items():
    print(f"\n=== {sym} ===")
    for r in rows:
        if r["d"]>="2026-04-25":
            above20 = "ABOVE20" if (r["s20"] and r["c"]>r["s20"]) else "below20"
            above50 = "ABOVE50" if (r["s50"] and r["c"]>r["s50"]) else "below50"
            print(f"{r['d']}  {r['c']:>8}  {above20} {above50}")
