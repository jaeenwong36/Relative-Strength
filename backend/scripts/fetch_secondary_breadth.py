"""
fetch_secondary_breadth.py
------------------------------------------------------------
Fetches market breadth data from Pradeep Bonde's (Stockbee)
publicly published Google Sheet embedded on:
  https://stockbee.blogspot.com/p/mm.html

The sheet has one tab per year. With no arguments, returns every row of the
current year's tab. With `--years 2024,2025`, returns those past years.
Called by secondaryBreadthService.js.
"""

import csv
import io
import json
import re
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

SHEET_BASE_URL = (
    'https://docs.google.com/spreadsheets/d'
    '/1O6OhS7ciA8zwfycBfGPbP2fWJnR0pn2UUvFZVDP9jpE'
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


def curl(url):
    """Uses curl.exe (ships with Windows 10+) to avoid Python urllib/requests
    hanging in subprocess environments."""
    result = subprocess.run(
        ['curl', '-L', '-s', '-f', '--max-time', '20', url],
        capture_output=True, encoding='utf-8', errors='replace', timeout=25,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or f'curl exit {result.returncode}')
    if not result.stdout.strip():
        raise RuntimeError('curl returned empty response')
    return result.stdout


def parse_history(text, header_rows):
    """CSV text of one tab -> [{date, perf}], newest first."""
    rows = list(csv.reader(io.StringIO(text)))

    # S&P is column 15, except in tabs with extra columns before it (2014).
    header = next((r for r in rows[:header_rows] if r and r[0].strip() == 'Date'), [])
    names = [h.strip().lower() for h in header]
    sp_idx = next((i for i, h in enumerate(names) if h in ('s&p', 's&p 500')), 15)

    history = []
    for row in rows[header_rows:]:
        if not row or not row[0].strip():
            continue

        date_key = None
        perf     = {}

        for idx, key, typ in COLUMNS:
            if key == 'spValue':
                idx = sp_idx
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
    return history


def fetch_years(years):
    """Past years, one request each. A year that fails is listed, not fatal."""
    index = curl(SHEET_BASE_URL + '/pubhtml')
    gids = dict(re.findall(r'items\.push\(\{name: "(\d{4})".*?gid: "(\d+)"', index))

    done, failed = {}, []
    for year in years:
        try:
            text = curl(f'{SHEET_BASE_URL}/pub?gid={gids[year]}&single=true&output=csv')
            rows = parse_history(text, 2)
            if not rows:
                raise RuntimeError('no rows')
            done[year] = rows
        except Exception as exc:
            print(f'{year}: {exc}', file=sys.stderr)
            failed.append(year)
    return {'years': done, 'failed': failed}


def fetch_csv():
    """Current year's tab. Returns (text, header_rows) where header_rows is how many rows to skip."""
    last_exc = None
    for url, header_rows in ((SHEET_CSV_URL, 2), (SHEET_CSV_URL_FALLBACK, 1)):
        try:
            return curl(url), header_rows
        except Exception as exc:
            last_exc = exc
    raise last_exc


def main():
    try:
        if len(sys.argv) > 2 and sys.argv[1] == '--years':
            out = fetch_years(sys.argv[2].split(','))
        else:
            text, header_rows = fetch_csv()
            out = {
                'history':   parse_history(text, header_rows),
                'fetchedAt': datetime.now(timezone.utc).isoformat(),
            }
    except Exception as exc:
        print(f'ERROR fetching sheet: {exc}', file=sys.stderr)
        sys.exit(1)

    sys.stdout.write(json.dumps(out))
    sys.stdout.flush()


if __name__ == '__main__':
    main()
