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
import sys
import urllib.request
from datetime import datetime, timezone

SHEET_CSV_URL = (
    'https://docs.google.com/spreadsheet/pub'
    '?key=0Am_cU8NLIU20dEhiQnVHN3Nnc3B1S3J6eGhKZFo0N3c'
    '&output=csv'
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


def main():
    req = urllib.request.Request(
        SHEET_CSV_URL,
        headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        text = resp.read().decode('utf-8')

    reader = csv.reader(io.StringIO(text))
    rows   = list(reader)

    # rows[0] = group header, rows[1] = column names, rows[2:] = data
    history = []
    for row in rows[2:]:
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
