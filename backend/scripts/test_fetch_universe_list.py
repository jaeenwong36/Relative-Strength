"""Unit tests for the pure parts of fetch_universe_list.py (no network).

Run:  python -m unittest backend/scripts/test_fetch_universe_list.py   (from market-dashboard/)
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import fetch_universe_list as f


def quote(symbol, name="Acme Corp.", cap=2e9, kind="EQUITY"):
    return {"symbol": symbol, "longName": name, "marketCap": cap, "quoteType": kind}


class SelectCommon(unittest.TestCase):
    def test_keeps_common_stock_and_class_shares_in_dash_form(self):
        rows = f.select_common([quote("AAPL"), quote("BRK-B", "Berkshire Hathaway Inc.")])
        self.assertEqual([r["symbol"] for r in rows], ["AAPL", "BRK-B"])

    def test_drops_non_common_and_small(self):
        rows = f.select_common([
            quote("ADC-PA", "Agree Realty Preferred"),     # preferred: symbol shape
            quote("ALVOW", "Alvotech Warrants"),            # warrant: name
            quote("HTOEU", "H2O America - Equity Units"),   # units: name
            quote("SMALL", cap=9.9e8),                      # under $1B
            quote("NOCAP", cap=None),
            quote("FUND", kind="ETF"),
            quote("OK"),
        ])
        self.assertEqual([r["symbol"] for r in rows], ["OK"])

    def test_one_row_per_symbol_sorted_with_blank_labels(self):
        rows = f.select_common([quote("ZZZ"), quote("AAA"), quote("AAA")])
        self.assertEqual([r["symbol"] for r in rows], ["AAA", "ZZZ"])
        self.assertEqual((rows[0]["sector"], rows[0]["industry"], rows[0]["exchange"]), ("", "", ""))


class Collect(unittest.TestCase):
    def pages(self, n, per=250):
        data = [quote(f"S{i:04d}") for i in range(n)]
        calls = []

        def get_page(offset):
            calls.append(offset)
            return {"quotes": data[offset:offset + per], "total": n}
        return get_page, calls

    def test_reads_every_page(self):
        get_page, calls = self.pages(600)
        self.assertEqual(len(f.collect(get_page)), 600)
        self.assertEqual(calls, [0, 250, 500])

    def test_raises_when_a_page_comes_back_empty_early(self):
        data = [quote(f"S{i:04d}") for i in range(250)]
        get_page = lambda offset: {"quotes": data if offset == 0 else [], "total": 600}
        with self.assertRaises(RuntimeError):
            f.collect(get_page)


class Rescue(unittest.TestCase):
    def test_keeps_previous_names_the_screen_missed_that_are_alive_and_big(self):
        previous = [
            {"symbol": "WDS", "name": "Woodside", "marketCap": 38e9},   # screen missed it, alive
            {"symbol": "PSNL", "name": "Personalis", "marketCap": 1.5e9},   # delisted
            {"symbol": "DROP", "name": "Shrunk", "marketCap": 1.2e9},   # now small
            {"symbol": "HAVE", "name": "Have", "marketCap": 5e9},       # already in the screen
            {"symbol": "OLD", "name": "Old band", "marketCap": 9e8},    # was never in the $1B universe
        ]
        probe = {"WDS": 39e9, "PSNL": None, "DROP": 8e8}.get
        kept = f.rescue(previous, {"HAVE"}, probe)
        self.assertEqual([(r["symbol"], r["marketCap"]) for r in kept], [("WDS", 39e9)])


class Labels(unittest.TestCase):
    def test_carries_old_labels_and_looks_up_only_unknown_names(self):
        rows = f.select_common([quote("KNOWN"), quote("NEW"), quote("BLANK")])
        previous = [
            {"symbol": "KNOWN", "sector": "Finance", "industry": "Banks"},
            {"symbol": "BLANK", "sector": "", "industry": ""},
        ]
        asked = []

        def lookup(sym):
            asked.append(sym)
            return {"sector": "Healthcare", "industry": "Biotechnology"}
        f.apply_labels(rows, previous, lookup)
        by = {r["symbol"]: r for r in rows}
        self.assertEqual((by["KNOWN"]["sector"], by["KNOWN"]["industry"]), ("Finance", "Banks"))
        self.assertEqual(sorted(asked), ["BLANK", "NEW"])
        self.assertEqual((by["NEW"]["sector"], by["NEW"]["industry"]), ("Health Care", "Biotechnology"))

    def test_lookup_failure_leaves_labels_blank_and_stops_after_the_cap(self):
        rows = f.select_common([quote("N" + chr(65 + i // 26) + chr(65 + i % 26)) for i in range(f.MAX_NEW_LABELS + 5)])
        calls = []

        def lookup(sym):
            calls.append(sym)
            raise RuntimeError("rate limited")
        f.apply_labels(rows, [], lookup)
        self.assertEqual(len(calls), f.MAX_NEW_LABELS)
        self.assertEqual(rows[0]["sector"], "")


class Guard(unittest.TestCase):
    def test_refuses_a_list_far_smaller_than_the_last_one(self):
        previous = [{"symbol": f"P{i}", "marketCap": 2e9} for i in range(100)]
        with self.assertRaises(RuntimeError):
            f.check_size([{"symbol": "A"}] * 60, previous)
        f.check_size([{"symbol": "A"}] * 80, previous)   # fine
        f.check_size([{"symbol": "A"}] * 5, [])          # nothing to compare with


if __name__ == "__main__":
    unittest.main()
