import json
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "build"))

import sensitivity  # noqa: E402


def edition_data(date):
    text = (ROOT / "e" / date / "data.js").read_text()
    return json.loads(text[text.index("{"):text.rindex("}") + 1])


def loan_prices(data):
    return [float(r["price"]) for r in data["loan_prints"]]


class SensitivityTest(unittest.TestCase):
    def test_reproduces_the_published_v01_table(self):
        d = edition_data("2026-11-24")
        self.assertEqual(sensitivity.table(d["inputs"], loan_prices(d), "v0.1"), d["sensitivity"])

    def test_v02_base_matches_the_published_27_nov_edition(self):
        d = edition_data("2026-11-27")
        base = sensitivity.table(d["inputs"], loan_prices(d), "v0.2")[0]
        self.assertEqual(base["scenario"], "Base reading")
        self.assertEqual((base["financing"], base["asset"], base["gap"]), (83.1, 15.3, 67.8))

    def test_v02_rows_undo_its_two_changes_and_keep_the_sign(self):
        d = edition_data("2026-11-27")
        rows = {r["scenario"]: r for r in sensitivity.table(d["inputs"], loan_prices(d), "v0.2")}
        self.assertEqual(len(rows), 17)
        self.assertIn("Leave out the CoreWeave CDS input", rows)
        self.assertEqual(rows["Scores capped at 100, the v0.1 rule"]["gap"], 42.9)
        self.assertTrue(all(r["gap"] > 0 for r in rows.values()))

    def test_committed_table_matches_the_edition_it_names(self):
        stored = json.loads((ROOT / "build" / "sensitivity.json").read_text())
        d = edition_data(stored["as_of"])
        self.assertEqual(stored["method"], d["edition"][0]["method"])
        self.assertEqual(stored["rows"], sensitivity.table(d["inputs"], loan_prices(d), stored["method"]))


if __name__ == "__main__":
    unittest.main()
