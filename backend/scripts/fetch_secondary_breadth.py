"""
fetch_secondary_breadth.py
------------------------------------------------------------
Fetches market breadth data from Pradeep Bonde's (Stockbee)
publicly published Google Sheet embedded on:
  https://stockbee.blogspot.com/p/mm.html

Returns all historical rows from the sheet.
Called by secondaryBreadthService.js.
"""

import csv
import io
import json
import subprocess
import sys
from datetime import datetime, timezone

# Primary URL: pub endpoint (new Sheets format — old /spreadsheet/pub?key= is dead)
SHEET_CSV_URL = (
    'https://docs.google.com/spreadsheets/d'
    '/1O6OhS7ciA8zwfycBfGPbP2fWJnR0pn2UUvFZVDP9jpE'
    '/pub?output=csv'
)
# Fallback: gviz endpoint uses a different CDN, 1 header row instead of 2
SHEET_CSV_URL_FALLBACK = (
    'https://docs.google.com/spreadsheets/d'
    '/1O6OhS7ciA8zwfycBfGPbP2fWJnR0pn2UUvFZVDP9jpE'
    '/gviz/tq?tqx=out:csv'
)

# (csv_index, json_key, type)
COLUMNS = [
    (0,  'date',           'date'),
    (1,  'up4Today',       'int'),
    (2,  'down4Today',     'int'),
    (3,  'ratio5Day',      'float2'),
    (4,  'ratio10Day',     'float2'),
    (5,  'up25Quarter',    'int'),
    (6,  'down25Quarter',  'int'),
    (7,  'up25Month',      'int'),
    (8,  'down25Month',    'int'),
    (9,  'up50Month',      'int'),
    (10, 'down50Month',    'int'),
    (11, 'up13In34Days',   'int'),
    (12, 'down13In34Days', 'int'),
    (13, 'wordenUniverse', 'int'),
    (14, 't2108',          'float2'),
    (15, 'spValue',        'float2'),
]


def parse_date(s):
    """Convert M/D/YYYY -> YYYY-MM-DD."""
    s = s.strip()
    try:
        return datetime.strptime(s, '%m/%d/%Y').strftime('%Y-%m-%d')
    except ValueError:
        return s


def parse_val(s, typ):
    s = s.strip().replace(',', '')
    if not s:
        return None
    try:
        if typ == 'int':
            return int(float(s))
        if typ in ('float', 'float2'):
            f = round(float(s), 2)
            return f
        return s
    except (ValueError, TypeError):
        return None


def fetch_csv():
    """Returns (text, header_rows) where header_rows is how many rows to skip.
    Uses curl.exe (ships with Windows 10+) to avoid Python urllib/requests
    hanging in subprocess environments."""
    last_exc = None
    for url, header_rows in ((SHEET_CSV_URL, 2), (SHEET_CSV_URL_FALLBACK, 1)):
        try:
            result = subprocess.run(
                ['curl', '-L', '-s', '-f', '--max-time', '20', url],
                capture_output=True, text=True, timeout=25,
            )
            if result.returncode != 0:
                raise RuntimeError(result.stderr.strip() or f'curl exit {result.returncode}')
            if not result.stdout.strip():
                raise RuntimeError('curl returned empty response')
            return result.stdout, header_rows
        except Exception as exc:
            last_exc = exc
    raise last_exc


def main():
    try:
        text, header_rows = fetch_csv()
    except Exception as exc:
        print(f'ERROR fetching sheet: {exc}', file=sys.stderr)
        sys.exit(1)

    reader = csv.reader(io.StringIO(text))
    rows   = list(reader)

    history = []
    for row in rows[header_rows:]:
        if not row or not row[0].strip():
            continue

        date_key = None
        perf     = {}

        for idx, key, typ in COLUMNS:
            if idx >= len(row):
                if key != 'date':
                    perf[key] = None
                continue
            if typ == 'date':
                date_key = parse_date(row[idx])
            else:
                perf[key] = parse_val(row[idx], typ)

        if date_key:
            history.append({'date': date_key, 'perf': perf})

    # Descending by date
    history.sort(key=lambda r: r['date'], reverse=True)

    out = {
        'history':   history,
        'fetchedAt': datetime.now(timezone.utc).isoformat(),
    }
    sys.stdout.write(json.dumps(out))
    sys.stdout.flush()


if __name__ == '__main__':
    main()
