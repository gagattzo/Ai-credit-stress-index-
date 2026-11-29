#!/usr/bin/env python3
"""Free, read-only GPU catalogue monitor. Never enters the credit/headline formula."""
import argparse
import concurrent.futures
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = Path(__file__).resolve().parents[1]
METHOD = "gpu-list-research-v1"
RUNPOD_URL = "https://api.runpod.io/graphql"
AKASH_URL = "https://console-api.akash.network/v1/gpu-prices"
MODELS = [
    ("h100-sxm", "H100 SXM", "NVIDIA H100 80GB HBM3", "h100", "SXM5", "80Gi"),
    ("h200-sxm", "H200 SXM", "NVIDIA H200", "h200", "SXM5", "141Gi"),
    ("b200", "B200", "NVIDIA B200", "b200", "SXM6", "180Gi"),
    ("b300", "B300", "NVIDIA B300 SXM6 AC", "b300", "SXM6", "288Gi"),
]
PRICE_QUERY = "query { gpuTypes { id displayName securePrice communityPrice secureCloud communityCloud } }"
STOCK_QUERY = """query { gpuTypes { id
  secureStock: lowestPrice(input: {gpuCount: 1, secureCloud: true}) { stockStatus availableGpuCounts }
  communityStock: lowestPrice(input: {gpuCount: 1, secureCloud: false}) { stockStatus availableGpuCounts }
} }"""


def utcnow():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def dt(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def valid_price(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and 0 < value < 100


def fetch_source(name, url, query=None):
    """Two attempts only for transient failures; no keys or paid calls."""
    for attempt in range(2):
        try:
            request = urllib.request.Request(url, data=json.dumps({"query": query}).encode() if query else None,
                headers={"User-Agent": "AISTRESS-GPU-Research/1.0", "Accept": "application/json", "Content-Type": "application/json"})
            with urllib.request.urlopen(request, timeout=20) as response:
                raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise ValueError("response size limit")
            payload = json.loads(raw)
            if query and (payload.get("errors") or not isinstance(payload.get("data", {}).get("gpuTypes"), list)):
                raise ValueError("GraphQL response missing requested catalogue fields")
            if not query and not isinstance(payload.get("models"), list):
                raise ValueError("response missing model list")
            return {"source": name, "url": url, "status": "ok", "observed_at": utcnow(),
                "sha256": hashlib.sha256(raw).hexdigest(), "attempts": attempt + 1, "payload": payload}
        except Exception as exc:
            transient = isinstance(exc, (TimeoutError, urllib.error.URLError, ConnectionError))
            if isinstance(exc, urllib.error.HTTPError):
                transient = exc.code in (408, 425, 429, 500, 502, 503, 504)
            if attempt == 0 and transient:
                time.sleep(1)
                continue
            return {"source": name, "url": url, "status": "error", "checked_at": utcnow(),
                "attempts": attempt + 1, "error": str(exc)[:180]}


def stock_status(value):
    value = str(value or "").lower()
    return value if value in ("high", "medium", "low", "none") else "unknown"


def validate_source(result):
    """Quarantine a malformed provider response without losing other providers."""
    if result["status"] != "ok":
        return result
    try:
        payload = result["payload"]
        if result["source"].startswith("runpod"):
            items = payload["data"]["gpuTypes"]
            ids = [g["id"] for g in items]
            if any(not isinstance(i, str) for i in ids) or len(ids) != len(set(ids)):
                raise ValueError("invalid or duplicate GPU IDs")
            if result["source"] == "runpod_stock":
                for g in items:
                    for field in ("secureStock", "communityStock"):
                        if g.get(field) is not None and not isinstance(g[field], dict):
                            raise ValueError("invalid stock object")
        else:
            for m in payload["models"]:
                if not isinstance(m, dict):
                    raise ValueError("invalid model")
                for field in ("price", "availability"):
                    if m.get(field) is not None and not isinstance(m[field], dict):
                        raise ValueError("invalid " + field + " object")
        return result
    except (KeyError, TypeError, ValueError) as exc:
        return {k: v for k, v in result.items() if k != "payload"} | {"status": "error", "error": "schema: " + str(exc)[:150]}


def normalize(sources):
    prices, stock, akash = (sources[k] for k in ("runpod_prices", "runpod_stock", "akash"))
    gp = {g["id"]: g for g in prices.get("payload", {}).get("data", {}).get("gpuTypes", [])}
    gs = {g["id"]: g for g in stock.get("payload", {}).get("data", {}).get("gpuTypes", [])}
    rows = []
    for key, label, gpu_id, model, interface, ram in MODELS:
        for tier in ("secure", "community"):
            g = gp.get(gpu_id)
            p = g.get(tier + "Price") if g else None
            quality = "source_error" if prices["status"] != "ok" else "not_listed" if g is None else "not_offered" if g.get(tier + "Cloud") is False else "observed" if valid_price(p) else "missing_price"
            s = gs.get(gpu_id, {}).get(tier + "Stock") or {}
            rows.append({"id": f"runpod:{key}:{tier}", "provider": "RunPod", "model": label,
                "gpu_id": gpu_id, "tier": tier, "region": "global catalogue; location unspecified",
                "rental_terms": "on-demand", "unit": "USD/GPU-hour", "price_kind": "advertised list",
                "usd_per_gpu_hr": p if quality == "observed" else None, "quality": quality,
                "observed_at": prices.get("observed_at"), "source_url": "https://www.runpod.io/pricing",
                "availability": {"status": stock_status(s.get("stockStatus")), "gpu_count_query": 1,
                    "available_gpu_counts": s.get("availableGpuCounts"), "scope": "best reported stock across locations; not a reservation",
                    "observed_at": stock.get("observed_at"), "source_status": stock["status"]}})
        matches = [m for m in akash.get("payload", {}).get("models", [])
            if m.get("vendor") == "nvidia" and m.get("model") == model and m.get("interface") == interface and m.get("ram") == ram]
        m = matches[0] if len(matches) == 1 else None
        price = (m.get("price") or {}) if m else {}
        p = price.get("med") if price.get("currency") == "USD" else None
        quality = "source_error" if akash["status"] != "ok" else "not_listed" if not matches else "ambiguous_model" if len(matches) != 1 else "observed" if valid_price(p) else "missing_price"
        available = (m.get("availability") or {}).get("available") if m else None
        total = (m.get("availability") or {}).get("total") if m else None
        rows.append({"id": f"akash:{key}:marketplace", "provider": "Akash", "model": label,
            "gpu_id": f"nvidia/{model}/{interface}/{ram}", "tier": "marketplace", "region": "global marketplace; location unspecified",
            "rental_terms": "on-demand", "unit": "USD/GPU-hour", "price_kind": "marketplace median ask; offer mix varies",
            "usd_per_gpu_hr": p if quality == "observed" else None, "quality": quality,
            "observed_at": akash.get("observed_at"), "source_url": "https://akash.network/pricing/gpus/",
            "availability": {"status": "none" if available == 0 else "available" if isinstance(available, int) and available > 0 else "unknown",
                "available_gpus": available, "total_gpus": total, "scope": "advertised marketplace capacity; not utilization",
                "observed_at": akash.get("observed_at"), "source_status": akash["status"]}})
    return rows


def collect(fetcher=fetch_source):
    requests = [("runpod_prices", RUNPOD_URL, PRICE_QUERY), ("runpod_stock", RUNPOD_URL, STOCK_QUERY), ("akash", AKASH_URL, None)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda args: validate_source(fetcher(*args)), requests))
    sources = {r["source"]: r for r in results}
    rows = normalize(sources)
    return {"method": METHOD, "checked_at": utcnow(), "rows": rows,
        "sources": [{k: v for k, v in r.items() if k != "payload"} for r in results]}


def read_history(directory):
    history = []
    for file in sorted((directory / "observations").glob("*.json")):
        records = json.loads(file.read_text())
        if not isinstance(records, list):
            raise ValueError(f"invalid history: {file}")
        history.extend(records)
    return sorted(history, key=lambda s: s["checked_at"])


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as temp:
        json.dump(value, temp, indent=2, allow_nan=False)
        temp.write("\n")
        temp.flush()
        os.fsync(temp.fileno())
    os.replace(temp.name, path)


def observed(row):
    return row.get("quality") == "observed" and valid_price(row.get("usd_per_gpu_hr"))


def comparison(row, history, days):
    if not observed(row) or not row.get("observed_at"):
        return None
    endpoint = dt(row["observed_at"])
    target = endpoint - timedelta(days=days)
    candidates = [r for s in history for r in s["rows"] if r["id"] == row["id"] and observed(r)
        and r.get("observed_at") and timedelta(0) <= target - dt(r["observed_at"]) <= timedelta(hours=2)]
    if not candidates:
        return None
    prior = max(candidates, key=lambda r: r["observed_at"])
    return {"pct": round((row["usd_per_gpu_hr"] / prior["usd_per_gpu_hr"] - 1) * 100, 4),
        "from": prior["observed_at"], "to": row["observed_at"], "from_price": prior["usd_per_gpu_hr"]}


def shadow_series(history, tier):
    ids = [f"runpod:{m[0]}:{tier}" for m in MODELS]
    baseline = None
    series = []
    for snapshot in history:
        rows = {r["id"]: r for r in snapshot["rows"]}
        complete = all(k in rows and observed(rows[k]) for k in ids)
        complete = complete and all(abs((dt(snapshot["checked_at"]) - dt(rows[k]["observed_at"])).total_seconds()) <= 120 for k in ids)
        if complete and baseline is None:
            baseline = {"at": snapshot["checked_at"], "prices": {k: rows[k]["usd_per_gpu_hr"] for k in ids}}
        level = sum(rows[k]["usd_per_gpu_hr"] / baseline["prices"][k] for k in ids) * 25 if complete and baseline else None
        series.append({"at": snapshot["checked_at"], "price_index": round(level, 6) if level is not None else None,
            "price_stress_pct": round(100 - level, 6) if level is not None else None,
            "coverage": sum(k in rows and observed(rows[k]) for k in ids)})
    return {"id": "runpod-" + tier, "label": "RunPod " + tier.title(), "baseline": baseline,
        "weights": {k: 0.25 for k in ids}, "latest": series[-1] if series else None, "series": series[-24 * 35:]}


def build_latest(history):
    current = history[-1]
    rows = []
    for source_row in current["rows"]:
        row = dict(source_row)
        row["changes"] = {f"{days}d": comparison(row, history, days) for days in (1, 7, 30)}
        past = [r for s in history[:-1] for r in s["rows"] if r["id"] == row["id"] and observed(r)]
        row["first_observed_at"] = (past[0] if past else row).get("observed_at") if past or observed(row) else None
        row["last_good"] = {k: past[-1][k] for k in ("usd_per_gpu_hr", "observed_at")} if past and not observed(row) else None
        row["history"] = [{"at": r.get("observed_at") or s["checked_at"], "price": r["usd_per_gpu_hr"] if observed(r) else None}
            for s in history[-24 * 35:] for r in s["rows"] if r["id"] == row["id"]]
        rows.append(row)
    failures = [s["source"] for s in current["sources"] if s["status"] != "ok"]
    runpod_count = sum(observed(r) for r in rows if r["provider"] == "RunPod")
    return {"schema_version": 1, "method": METHOD, "checked_at": current["checked_at"],
        "history_started_at": history[0]["checked_at"], "observation_count": len(history),
        "status": "source_error" if failures else "partial" if runpod_count < 8 else "ok",
        "source_errors": failures, "sources": current["sources"], "rows": rows,
        "coverage": {"runpod_prices": runpod_count, "runpod_expected": 8, "all_prices": sum(observed(r) for r in rows), "tracked_cells": len(rows)},
        "collection": {"target_interval_minutes": 60, "stale_after_minutes": 120, "schedule_is_guaranteed": False},
        "index_weight": 0, "settlement_eligible": False,
        "shadow": [shadow_series(history, tier) for tier in ("secure", "community")],
        "note": "Advertised prices, not executed rentals. RunPod baskets have fixed 25% weights per model within each tier; baseline 100. Signed price stress is 100 minus the price index, not a calibrated default-risk score. No credit/headline weight. Akash's changing offer mix is excluded from these baskets."}


def persist(snapshot, directory):
    history = read_history(directory)
    # An exact rerun is a no-op; distinct observations, including failures, remain auditable.
    if snapshot not in history:
        day_file = directory / "observations" / (snapshot["checked_at"][:10] + ".json")
        day = json.loads(day_file.read_text()) if day_file.exists() else []
        day.append(snapshot)
        atomic_json(day_file, day)
        history.append(snapshot)
    history.sort(key=lambda s: s["checked_at"])
    latest = build_latest(history)
    atomic_json(directory / "latest.json", latest)
    return latest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "data" / "gpu")
    args = parser.parse_args()
    args.data_dir.mkdir(parents=True, exist_ok=True)
    import fcntl
    with (args.data_dir / ".collector.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = persist(collect(), args.data_dir)
    print(json.dumps({k: result[k] for k in ("checked_at", "status", "coverage", "source_errors", "observation_count")}))
    return 0 if result["status"] == "ok" else 2


if __name__ == "__main__":
    raise SystemExit(main())
