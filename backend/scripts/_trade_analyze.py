"""
_trade_analyze.py — join trade_log with fetched daily bars and emit a
structured per-trade audit (entry context, extension, stop vs ATR,
forward price action after exit). Reads _audit_out/<SYM>.json.
"""
import json, os, sys

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, "_audit_out")
LOG = os.path.join(HERE, "../cache/trade_log.json")

def load(sym):
    p = os.path.join(OUT, f"{sym}.json")
    if not os.path.exists(p): return None
    with open(p) as f: return json.load(f)

def bar_on_or_after(bars, date):
    for i,b in enumerate(bars):
        if b["date"] >= date: return i,b
    return None,None

def bar_idx(bars, date):
    # exact or first >= date
    for i,b in enumerate(bars):
        if b["date"] == date: return i
    for i,b in enumerate(bars):
        if b["date"] > date: return i
    return len(bars)-1

def pct(a,b):
    if a is None or b in (None,0): return None
    return round((a/b-1)*100,1)

with open(LOG) as f: trades = json.load(f)

def avg_entry_exit(actions):
    open_sh=0.0; open_cost=0.0; realized=0.0; exit_sh=0.0; exit_val=0.0; first_entry=None; last_exit=None
    add_sh=0.0; add_val=0.0
    for a in actions:
        s=float(a["shares"]); p=float(a["price"])
        if a["type"]=="add":
            open_sh+=s; open_cost+=s*p; add_sh+=s; add_val+=s*p
            if first_entry is None: first_entry=a
        else:
            avg = open_cost/open_sh if open_sh>0 else 0
            closed=min(s,open_sh)
            open_sh-=closed; open_cost-=closed*avg
            realized+=closed*(p-avg); exit_sh+=closed; exit_val+=closed*p
            last_exit=a
    return {
        "avg_add": round(add_val/add_sh,2) if add_sh else None,
        "total_add_shares": add_sh,
        "open_shares": round(open_sh,2),
        "avg_exit": round(exit_val/exit_sh,2) if exit_sh else None,
        "realized": round(realized,2),
        "first_entry": first_entry, "last_exit": last_exit,
    }

report=[]
for t in trades:
    sym=t["symbol"]; bars=load(sym)
    info={"symbol":sym,"id":t["id"][:8],"stop":t.get("stopLoss"),"initStop":t.get("initialStopLoss"),
          "currentPrice":t.get("currentPrice"),"actualPnl":t.get("actualRealizedPnl")}
    ae=avg_entry_exit(t["actions"])
    info.update(ae)
    status="OPEN" if ae["open_shares"]>0.001 else "CLOSED"
    info["status"]=status
    fe=ae["first_entry"]
    if bars and fe:
        ei=bar_idx(bars, fe["date"])
        eb=bars[ei]
        entry=float(fe["price"])
        info["entry_date"]=fe["date"]
        info["entry_px"]=entry
        info["entry_day_range"]=[eb["l"],eb["h"]]
        # position in day's range 0=low 1=high
        rng=(eb["h"]-eb["l"]) or 1
        info["entry_in_range_pct"]=round((entry-eb["l"])/rng*100)
        info["ext_ema10"]=pct(entry, eb["ema10"])
        info["ext_ema21"]=pct(entry, eb["ema21"])
        info["ext_sma50"]=pct(entry, eb["sma50"])
        info["above_sma50"]= (eb["c"]>eb["sma50"]) if eb["sma50"] else None
        info["above_sma200"]= (eb["c"]>eb["sma200"]) if eb["sma200"] else None
        info["atr_at_entry"]=eb["atr14"]
        # stop distance
        initstop=float(t.get("initialStopLoss") or t.get("stopLoss") or 0)
        if initstop>0:
            info["stop_dist_pct"]=pct(initstop,entry)  # negative = stop below entry
            if eb["atr14"]:
                info["stop_dist_atr"]=round((entry-initstop)/eb["atr14"],2)
        # vol vs avg on entry day
        if eb["volavg20"]:
            info["entry_vol_x_avg"]=round(eb["vol"]/eb["volavg20"],2)
        # 20-day prior runup (how extended the move already was)
        if ei>=20:
            base=bars[ei-20]["c"]
            info["prior20d_runup_pct"]=pct(entry, base)
        # distance below recent high at entry (prior 60d high)
        lo=max(0,ei-60)
        prior_hi=max(b["h"] for b in bars[lo:ei+1])
        info["entry_vs_60d_hi_pct"]=pct(entry, prior_hi)
    # exit context + forward action
    le=ae["last_exit"]
    if bars and le:
        xi=bar_idx(bars, le["date"])
        xb=bars[xi]
        info["exit_date"]=le["date"]; info["exit_px"]=float(le["price"]); info["exit_type"]=le["type"]
        # forward price action after exit day
        fwd={}
        for n in (3,5,10,20):
            j=xi+n
            if j < len(bars):
                fwd[f"+{n}d_close"]=bars[j]["c"]
        # max high and min low in 20 days after exit
        seg=bars[xi+1:xi+21]
        if seg:
            fwd["max_high_20d"]=max(b["h"] for b in seg)
            fwd["min_low_20d"]=min(b["l"] for b in seg)
        info["after_exit"]=fwd
        # current price vs exit (the "what happened since")
        info["last_close_in_data"]=bars[-1]["c"]
    report.append(info)

print(json.dumps(report, indent=2))
