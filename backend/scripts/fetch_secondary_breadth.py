"""
fetch_secondary_breadth.py
------------------------------------------------------------
Fetches NYSE stock counts from Finviz screener for 8 performance filters.
Runs sequentially with a 5-second per-query timeout.
Called once daily at 4 PM ET by the Node.js cron task.
"""

import json
import sys
import re
import os
import requests
from datetime import datetime, timezone

# --- SILENT DEBUG LOGGER ---
DIR_NAME = os.path.dirname(os.path.abspath(__file__))
LOG_FILE = os.path.join(DIR_NAME, 'finviz_debug.log')

def log_debug(msg):
    with open(LOG_FILE, 'a') as f:
        f.write(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}\n")

def count_screener_fast(filter_codes):
    """Makes a single request to Finviz and scrapes the total count."""
    url = f"https://finviz.com/screener.ashx?v=111&f={filter_codes}"

    headers = {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_4) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/81.0.4044.138 Safari/537.36'
    }

    try:
        response = requests.get(url, headers=headers, timeout=5)

        if response.status_code == 429:
            log_debug(f"RATE LIMITED (429) for {filter_codes} — skipping, will use cached value")
            return None

        if response.status_code != 200:
            log_debug(f"HTTP ERROR {response.status_code} for {filter_codes}")
            return None

        # Finviz formats the count as "#1 / 425 Total" or "4 Total"
        match = re.search(r'count-text[^>]*>.*?([0-9,]+)\s*Total', response.text, re.IGNORECASE)

        if not match:
            match = re.search(r'screener-total[^>]*>.*?([0-9,]+)', response.text, re.IGNORECASE)

        if match:
            count = int(match.group(1).replace(',', ''))
            log_debug(f"SUCCESS {filter_codes}: {count}")
            return count

        if "No ticker found" in response.text or ">0 Total<" in response.text:
            log_debug(f"SUCCESS {filter_codes}: 0 (No matches found)")
            return 0

        log_debug(f"REGEX FAILED for {filter_codes} — could not find 'XXX Total' in HTML")
        return None

    except requests.exceptions.Timeout:
        log_debug(f"TIMEOUT (>5s) for {filter_codes} — skipping, will use cached value")
        return None
    except Exception as e:
        log_debug(f"FATAL ERROR for {filter_codes}: {str(e)}")
        return None

def main():
    log_debug("--- NEW RUN ---")

    PERF_FILTERS = [
        ('quarterUp20',   'exch_nyse,ta_perf_13w20o'),
        ('quarterDown20', 'exch_nyse,ta_perf_13w20u'),
        ('monthUp20',     'exch_nyse,ta_perf_4w20o'),
        ('monthDown20',   'exch_nyse,ta_perf_4w20u'),
        ('monthUp50',     'exch_nyse,ta_perf_4w50o'),
        ('monthDown50',   'exch_nyse,ta_perf_4w50u'),
        ('monthUp10',     'exch_nyse,ta_perf_4w10o'),
        ('monthDown10',   'exch_nyse,ta_perf_4w10u'),
    ]

    perf = {}

    for key, filter_codes in PERF_FILTERS:
        perf[key] = count_screener_fast(filter_codes)

    output = {
        'perf':      perf,
        'fetchedAt': datetime.now(timezone.utc).isoformat(),
    }

    # Send clean JSON to Node.js
    sys.stdout.write(json.dumps(output))
    sys.stdout.flush()

if __name__ == '__main__':
    main()
