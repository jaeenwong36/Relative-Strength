"""
_seed_notes.py — one-off: back-fill notes (entry/exit/lessons) onto each trade
in cache/trade_log.json, keyed by the 8-char id prefix. Idempotent: only fills
notes that are currently empty/missing, so it won't clobber edits you make later.
"""
import json, os

LOG = os.path.join(os.path.dirname(__file__), "../cache/trade_log.json")

# keyed by first 8 chars of trade id
NOTES = {
 "94480c74": {  # MRVL 6/18 (open)
  "entry": "5-min ORH buy on the morning gap-up, added 322.81 on intraday follow-through. Theme: AI/custom silicon. PROBLEM: day-16 / +68% into the move and +20% above the 21 EMA — a late, extended gap, not a day-1 episodic pivot. ORH is for a gap out of a base, not a stretched runner.",
  "exit": "Open. Gap ran 312->329.88 then gave it ALL back, closing 310.58 at the opening-range low on 3.55x volume = exhaustion / failed-breakout reversal. By the 'close below VWAP / OR-low = exit' rule this should be cut, or at least the 322.8 add removed.",
  "lessons": "On an extended name the gap is a TRIM zone, not an add. Better entry was the 6/17 inside day (stop <283); use the gap to sell into strength."
 },
 "6df7f922": {  # DDOG 6/16 -375
  "entry": "Bought 235.68 trying to catch a bounce — but it CLOSED below the 9 EMA (233) and ~15% under the 60-day high. Not a breakout or valid U&R; a failed-bounce/falling knife. Added twice more, still below the 9 EMA.",
  "exit": "Closed 217.98 on 6/18 when it lost the 21 EMA (rule-consistent). -$375.",
  "lessons": "Entry gate: never buy a name that CLOSES below its 9 EMA. Wait for a reclaim."
 },
 "040e30db": {  # ARM 6/11 (open, green)
  "entry": "Re-entry of the 5/13 leader. Bought 319.42 on the reclaim (entry day closed 342, back above the 9 EMA) after a ~25% pullback. AI/IP leader.",
  "exit": "Open. Trimmed 3 @405.38 into strength (6/16); trailing the 21 EMA on the core.",
  "lessons": "Good re-entry of a proven leader on the reclaim. Trail core on 21 EMA, trim the spikes."
 },
 "39f780fc": {  # FROG 6/10 -270
  "entry": "Bought 83.20 on an intraday pop, but it CLOSED 80.36 — below the 9 EMA (81.7), a reversal day. The entry was already broken by my own rule at the close.",
  "exit": "Stopped 79.60 on 6/11 (below 9 EMA) — rule-consistent. Recovered to ~83 days later (mild shakeout). -$270.",
  "lessons": "Exit was fine; the ENTRY was the error (bought a close below the 9 EMA). Demand an inside day that HOLDS the 9 EMA."
 },
 "0c68327a": {  # AKAM 6/4 -216
  "entry": "Bought 159.34 on a late-stage breakout (+31% in 20d). Below-conviction name in a weak June tape.",
  "exit": "Sold the intraday dip at 152.13 — but AKAM CLOSED 158.98, back ABOVE the 9 EMA. My EOD 9/21 system would NOT have exited here; this was an intraday panic, not a rule. -$216.",
  "lessons": "Act on the CLOSE, not intraday noise. Same-day round-trips = overtrading."
 },
 "afb1f324": {  # DOCU 6/4 -86
  "entry": "Bought 53.70 on a gap, but DOCU was BELOW its 200-day SMA (not a Stage-2 leader) and closed below the 9 EMA same day. Low-quality setup in a hostile tape.",
  "exit": "Cut same day 52.98. -$86. Right to bail a failed entry — but it shouldn't have been taken.",
  "lessons": "50/200 filter: don't buy below the 200-day. Skip non-leaders."
 },
 "4b356b7f": {  # SCCO 6/4 -87 (2nd)
  "entry": "Second SCCO entry in two days (194.43). Copper/materials — not a high-momentum leader; range-bound chop.",
  "exit": "Stopped 191.31 on loss of the 9 EMA. -$87. (SCCO later fell to 165 then back to 192 — no trend.)",
  "lessons": "Don't re-enter a non-trending name the next day. Two strikes = stand down."
 },
 "7b7132a5": {  # TSLL 6/3 -78
  "entry": "Bought 15.68 (2x leveraged TSLA ETF) on a pop; closed below the 9 EMA same day, below the 200-day. Wrong instrument for a tight-stop swing.",
  "exit": "Cut same day 15.09. -$78.",
  "lessons": "Trade the underlying (TSLA), not the 2x ETF — double the whipsaw + decay; the 9 EMA whips twice as much on leverage."
 },
 "bc24a25a": {  # SCCO 6/3 -133 (1st)
  "entry": "Bought 196.93 as a breakout; SCCO isn't an ultra-momentum leader. Entered above the 9 EMA but into a choppy, news-driven copper move.",
  "exit": "Stopped 191.62 next day on loss of the 9 EMA. -$133.",
  "lessons": "Quality of name matters. This became two losing SCCO trades in two days — overtrading."
 },
 "513c6e91": {  # IREN 6/2 -473
  "entry": "Bought 66.26 (bitcoin-miner momentum), but +34% in 20d and +6.5% above the 9 EMA — extended, and large size (94 sh).",
  "exit": "Closed 60.88 on 6/4 when it lost the 9 EMA. The rule worked — it then fell to ~50, so the exit dodged a far bigger loss. -$473.",
  "lessons": "Exit discipline good; the error was an extended entry at full size. Size down when >5% above the 9 EMA."
 },
 "0edd4fdf": {  # RKLX 6/2 -406 (re-entry)
  "entry": "Re-bought the space winner (78.66) AFTER +110% in 20d, 2x leveraged, 31% below its just-made high — bought BELOW the 9 EMA (88) into a parabola. The exact inverse of the 4/10 entry that worked.",
  "exit": "Stopped same day, avg ~75.8. -$406. RKLX kept bleeding into the 50s.",
  "lessons": "Never re-buy a parabolic theme leader when it's extended and below the 9 EMA. The easy money was already made."
 },
 "6a51597d": {  # CRCL 6/2 -117 (4th)
  "entry": "Fourth CRCL attempt (102.40). Bought BELOW the 9, 21 AND 50 SMA — a knife in a stock bleeding from 299. Direct violation of the 50/200 filter.",
  "exit": "Cut 100.39 same day. -$117. CRCL went on to ~80.",
  "lessons": "Four tries in one name = revenge/overtrading. Two strikes then STOP. Never buy below the 50-day."
 },
 "0729130c": {  # CRCL 6/1 -238 (3rd)
  "entry": "Third CRCL attempt (106.30), still below the 50-day as it bled lower. The stablecoin/crypto theme had already topped.",
  "exit": "Closed 102.26 on 6/2. -$238.",
  "lessons": "Stop re-trying a broken leader — the first two losses were the signal."
 },
 "3da35648": {  # MP 6/1 -142
  "entry": "Rare-earth re-entry (67.60). Added 72.25 on 6/2 — +8.7% above the 9 EMA, chasing the spike.",
  "exit": "Trimmed 6/3, closed 65.70 on 6/4 on loss of the 9 EMA. -$142.",
  "lessons": "Rare earths = the theme I flagged as failed. Stop re-trying it; don't add 5 points above entry into a spike."
 },
 "4cb06bb7": {  # NBIL 5/27 -913 (worst)
  "entry": "Bought 36.41 AFTER a +116% 20-day run (a climax, not a flag), then ADDED 35 @49.76 on 6/4 near the top (+5% above the 9 EMA) — chasing.",
  "exit": "Price lost the 9 EMA on 6/5 (~$41) but I HELD to 6/11, closing 33.81 — overrode my own exit rule. ~$700 of the loss came from not selling the EMA break. NBIL then ran to $63. Worst trade. -$913.",
  "lessons": "Two failures: chased the add at the top AND held past the 9/21 EMA break. Honor the EMA exit; never average down below it."
 },
 "2e404f84": {  # CRCL 5/22 -268 (2nd)
  "entry": "Second CRCL attempt (114.55); the entry day already closed below the 9 EMA. Theme rolling over.",
  "exit": "Closed 106.43 on 5/26, below the 50-day. -$268.",
  "lessons": "Part of the CRCL bleed (4 trades, -$850 total). One-and-done per broken name."
 },
 "962e3064": {  # CRCL 5/14 -228 (1st)
  "entry": "First CRCL attempt (122.10) — bought above the 9 EMA on a pop, but CRCL had already topped (~299) and was 13% off highs. Tried to buy a pullback in a brand-new IPO with no real base.",
  "exit": "Stopped 114.27 next day on loss of the 9 EMA. -$228. The start of four CRCL losses.",
  "lessons": "Recent IPOs without a base aren't VCPs. The first loss should have ended CRCL for weeks."
 },
 "67b8d8d4": {  # ARM 5/13 +2912 (winner)
  "entry": "VCP/continuation entry (218.89) above the 9 EMA, AI-IP leader early in its move. Added on pullbacks toward the 9/21 EMA (212, 209) — textbook pyramiding.",
  "exit": "Trimmed all the way up into strength (255, 292, 407...), closed final 20 @310.67 on loss of the 21 EMA (6/10). +$2,912. (Ran to 452 after — but exiting on the 21 EMA loss was correct; re-entered 6/11.)",
  "lessons": "A+ template: enter at pivot, add on EMA pullbacks, trim spikes, exit core on 21 EMA loss."
 },
 "5a4a5914": {  # AEHR 5/13 -431
  "entry": "Bought 98.77 (semis-test theme), but +35% in 20d and extended; pyramided 98-101 right before a flush.",
  "exit": "Closed 90.76 on 5/18 when it closed below the 21 EMA — a real breakdown, rule-consistent. It then V-reversed to 126. -$431.",
  "lessons": "Exit was defensible; the miss was the extended entry (big avg cost) AND not re-entering on the 9/21 reclaim that ran to 126."
 },
 "2703adaa": {  # PLTZ 5/13 +134
  "entry": "Bought 31.61 (2x leveraged PLTR ETF) above the 9 EMA on a continuation.",
  "exit": "Closed 32.73 next day for +$134. Got out before PLTZ collapsed to 21 — lucky-good.",
  "lessons": "Won, but it's a 2x ETF (decay/whipsaw). Trade PLTR instead; don't mistake luck for process."
 },
 "ded4cf62": {  # USAR 5/12 -100
  "entry": "Bought 26.32 (rare-earth theme), +55% in 20d — an extended chase.",
  "exit": "Cut same day 25.32. -$100.",
  "lessons": "Rare-earth theme failed; entries were extended chases. Recognize a failing theme after the first stop-out."
 },
 "5ec7158d": {  # MP 5/11 -202
  "entry": "Rare-earth entry 68.73 above the 9 EMA on a pop.",
  "exit": "Stopped 64.25 next day on loss of the 9 EMA. -$202.",
  "lessons": "Second of three losing MP trades — rare earths weren't following through. Confirm the theme before re-trying."
 },
 "d64b4ce5": {  # MP 5/5 +166
  "entry": "Earlier, lower MP entry (66.26) near the 9 EMA — the one good rare-earth trade (entered before the theme stalled).",
  "exit": "Closed 70.54 on 5/8 while still above the 9 EMA (slightly early). +$166.",
  "lessons": "Entering earlier/lower in the theme = the winner. Could have trailed for more, but a clean small win."
 },
 "14d3df5a": {  # AAOI 5/1 -111
  "entry": "Bought 169.20 (optical/AI theme), but +63% in 20d — extended.",
  "exit": "Exited 163.44 on 5/7 on a 9-EMA loss — but it NEVER lost the 21 EMA (152) and ran to 233. Shaken out by using too tight a guide. -$111.",
  "lessons": "On a true rocket, trail the 21 EMA / 50 SMA on the core; use the 9 only to trim. The 9 EMA was too tight here."
 },
 "48c2c767": {  # DOCN 4/27 (open, winner)
  "entry": "Big-base Stage-1->2 breakout (92.28) at the pivot, above the 9 EMA, quiet-volume entry. DigitalOcean / AI-cloud.",
  "exit": "Open. Scaled out into strength repeatedly (+24-32% above the 9 EMA), held the core, trailing the 21 EMA. +$2,412 realized so far.",
  "lessons": "A+ Stage-2 breakout managed correctly — pivot entry, trim spikes, hold core. Keep doing exactly this."
 },
 "9d9f75a9": {  # DELL 4/28 (open, winner)
  "entry": "Big-base breakout (203.33) right at the pivot, tight stop (~0.2 ATR) under the base. AI-server theme.",
  "exit": "Open. Trimmed into parabolic strength (+56% above the 9 EMA at 439!), held the core on the 21 EMA. +$2,618 realized so far.",
  "lessons": "Textbook: bought the pivot, sold the spikes, held the runner. The model trade."
 },
 "6ddaff1a": {  # RKLX 4/10 +9768 (masterpiece)
  "entry": "Undercut & Rally off the lows (28.45, ~63% off highs) — earliest entry in the SPACE theme, the leader. Added on pullbacks to the 9/21 EMA.",
  "exit": "Scaled out into strength all the way up (5x+), closed final on loss of the 21 EMA (6/1, 83.15). +$9,768 — the year's anchor trade.",
  "lessons": "A+++ : right theme early, U&R near lows, pyramided on EMA pullbacks, trimmed spikes, exited core on 21 EMA. THE playbook."
 },
 "4c4b8463": {  # SNDK 4/1 (open, winner)
  "entry": "Bought 671.99 early in the memory/storage supercycle, above the 9 EMA, out of a base. Leader in a fresh theme.",
  "exit": "Open. Trimmed into strength the whole way up (700->2030), held a small core, trailing wide. +$3,903 realized so far plus a large open gain.",
  "lessons": "Early theme + leader + hold the runner = the biggest winners. Patience on the core paid."
 },
}

with open(LOG, encoding="utf-8") as f:
    trades = json.load(f)

filled = 0
for t in trades:
    key = t.get("id", "")[:8]
    seed = NOTES.get(key)
    if not seed:
        print("  (no note for", t.get("symbol"), key, ")")
        continue
    cur = t.get("notes") or {}
    merged = {
        "entry":   cur.get("entry")   or seed["entry"],
        "exit":    cur.get("exit")    or seed["exit"],
        "lessons": cur.get("lessons") or seed["lessons"],
    }
    t["notes"] = merged
    filled += 1

with open(LOG, "w", encoding="utf-8") as f:
    json.dump(trades, f, indent=2)
    f.write("\n")

print(f"Filled notes on {filled}/{len(trades)} trades -> {os.path.abspath(LOG)}")
