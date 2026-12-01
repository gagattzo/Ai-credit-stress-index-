"""Sensitivity of the stress gap to the index's judgment calls.

Re-scores the current build inputs (inputs.json, loan_prints.csv, edition.csv)
with one call changed at a time and writes sensitivity.json, which make_data.py
copies into data.js. The table says which edition it re-runs; it is not refreshed
by the weekly job, so re-run this script when an edition's inputs change.

Scoring follows the edition's method version. v0.1 clips every input score to
0-100. v0.2 keeps the floor at 0 and has no ceiling, and adds two rows that undo
its own changes: the v0.1 ceiling, and CoreWeave read from its 2032 bond spread
instead of its CDS.

Alternative values are the dated public prints named in each scenario (Ornn's
H100 index, the press-reported Oracle level, the v0.1 bond spread). They are
fixed here on purpose and are not looked up again.

Run from anywhere: python3 build/sensitivity.py
"""
import csv
import json
import pathlib
import statistics

B = pathlib.Path(__file__).resolve().parent

# CoreWeave 9.625% notes due 2032, spread over Treasuries: the v0.1 F1 input of the
# 24 Nov 2026 edition (/e/2026-11-24/), worked out from the 74.9 Trace print.
V01_BOND_SPREAD = 1190.8


def score(x, calm, distress, capped):
    s = max(0.0, 100 * (x - calm) / (distress - calm))
    return min(100.0, s) if capped else s


def compute(inputs, loan_prices, capped, overrides=None, drop=()):
    o = overrides or {}
    sides = {"financing": [], "asset": []}
    for i in inputs:
        if i["id"] in drop:
            continue
        raw = statistics.median(loan_prices) if i["id"] == "F3" else i["raw"]
        raw = o.get(i["id"] + "_raw", raw)
        calm = o.get(i["id"] + "_calm", i["calm"])
        distress = o.get(i["id"] + "_distress", i["distress"])
        sides[i["side"]].append(score(float(raw), float(calm), float(distress), capped))
    f = statistics.mean(sides["financing"])
    a = statistics.mean(sides["asset"])
    return f, a, f - a


def scenarios(inputs, method):
    f1 = next(i for i in inputs if i["id"] == "F1")
    crwv = "CoreWeave CDS" if "default swap" in f1["instrument"] else "CoreWeave bond"
    out = [
        ("Base reading", {}, ()),
        ("Oracle distress line at 500 bp (high-yield coupon) not 1,000", {"F2_distress": 500}, ()),
        ("Loan calm anchor at par (100) not 98", {"F3_calm": 100}, ()),
        ("Loans: only the Jupiter print (85)", {"F3_raw": 85}, ()),
        ("H100 anchors at 100% utilization ($2.85 / $1.65)", {"A1_calm": 2.85, "A1_distress": 1.65}, ()),
        ("H100 anchors at 70% utilization ($4.07 / $2.36)", {"A1_calm": 4.07, "A1_distress": 2.36}, ()),
        ("Ornn OCPI-H100 ($3.03) instead of Silicon Data", {"A1_raw": 3.03}, ()),
        ("Leave out the Oracle CDS input", {}, ("F2",)),
        ("Oracle CDS from the press report instead (327.9 bp, 20 Nov)", {"F2_raw": 327.9}, ()),
        ("Leave out the Blackwell trend input", {}, ("A2",)),
        (f"Leave out the {crwv} input", {}, ("F1",)),
        ("SocGen quote counted once (loan median 87.5)", {"F3_raw": 87.5}, ()),
        ("Ornn for H100 ($3.03); Blackwell trend unavailable", {"A1_raw": 3.03}, ("A2",)),
        ("70% utilization and no Blackwell input", {"A1_calm": 4.07, "A1_distress": 2.36}, ("A2",)),
        ("Leave out both inputs at their limits (CoreWeave, Blackwell)", {}, ("F1", "A2")),
    ]
    out = [(name, ov, drop, None) for name, ov, drop in out]
    if method != "v0.1":
        out += [
            ("Scores capped at 100, the v0.1 rule", {}, (), True),
            ("CoreWeave from its 2032 bond spread, the v0.1 input (+1,191 bp, 24 Nov)",
             {"F1_raw": V01_BOND_SPREAD}, (), None),
        ]
    return out


def table(inputs, loan_prices, method):
    capped = method == "v0.1"
    base = compute(inputs, loan_prices, capped)
    rows = []
    for name, ov, drop, cap in scenarios(inputs, method):
        f, a, g = compute(inputs, loan_prices, capped if cap is None else cap, ov, drop)
        rows.append(dict(scenario=name, financing=round(f, 1), asset=round(a, 1), gap=round(g, 1),
                         change=round(g - base[2], 1)))
    return rows


def main():
    inputs = json.load(open(B / "inputs.json"))["rows"]
    with open(B / "loan_prints.csv", newline="") as f:
        loan_prices = [float(r["price"]) for r in csv.DictReader(f)]
    with open(B / "edition.csv", newline="") as f:
        edition = next(csv.DictReader(f))
    rows = table(inputs, loan_prices, edition["method"])
    code = pathlib.Path(__file__).read_text()
    out = {"as_of": edition["as_of"], "method": edition["method"], "rows": rows, "meta": [
        {"label": "sensitivity.py", "value": code, "type": "code", "lang": "python"},
        {"label": "Input", "value": "inputs.json, loan_prints.csv, edition.csv"}]}
    with open(B / "sensitivity.json", "w") as f:
        json.dump(out, f, indent=1)
    print(f"edition {edition['as_of']} method {edition['method']}")
    for r in rows:
        print(f"{r['gap']:+7.1f} {r['change']:+7.1f}  F {r['financing']:6.1f}  A {r['asset']:5.1f}  {r['scenario']}")


if __name__ == "__main__":
    main()
