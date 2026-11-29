import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

SPEC = importlib.util.spec_from_file_location("gpu_monitor", Path(__file__).resolve().parents[1] / "harness" / "gpu_monitor.py")
gpu = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(gpu)


def sources(at="2026-11-29T12:00:00Z"):
    catalog = [{"id": m[2], "securePrice": p, "communityPrice": p / 2, "secureCloud": True, "communityCloud": True} for m, p in zip(gpu.MODELS, [4, 5, 9, 10])]
    stocks = [{"id": m[2], "secureStock": {"stockStatus": "High"}, "communityStock": {"stockStatus": None}} for m in gpu.MODELS]
    return {
        "runpod_prices": {"source": "runpod_prices", "status": "ok", "observed_at": at, "payload": {"data": {"gpuTypes": catalog}}},
        "runpod_stock": {"source": "runpod_stock", "status": "ok", "observed_at": at, "payload": {"data": {"gpuTypes": stocks}}},
        "akash": {"source": "akash", "status": "ok", "observed_at": at, "payload": {"models": [
            {"vendor": "nvidia", "model": "h100", "interface": "SXM5", "ram": "80Gi", "price": {"currency": "USD", "med": 2.56}, "availability": {"total": 64, "available": 28}},
            {"vendor": "nvidia", "model": "b300", "interface": "SXM6", "ram": "288Gi", "price": None, "availability": {"total": 16, "available": 0}},
        ]}},
    }


def snapshot(at="2026-11-29T12:00:00Z", src=None):
    src = src or sources(at)
    return {"method": gpu.METHOD, "checked_at": at, "rows": gpu.normalize(src), "sources": [{k: v for k, v in s.items() if k != "payload"} for s in src.values()]}


class GPUMonitorTests(unittest.TestCase):
    def test_tiers_and_hardware_are_not_averaged(self):
        src = sources()
        src["runpod_prices"]["payload"]["data"]["gpuTypes"].append({"id": "NVIDIA H100 PCIe", "securePrice": .01})
        rows = {r["id"]: r for r in gpu.normalize(src)}
        self.assertEqual(len(rows), 12)
        self.assertEqual(rows["runpod:h100-sxm:secure"]["usd_per_gpu_hr"], 4)
        self.assertEqual(rows["runpod:h100-sxm:community"]["usd_per_gpu_hr"], 2)

    def test_unknown_stock_and_zero_available_are_distinct(self):
        rows = {r["id"]: r for r in gpu.normalize(sources())}
        self.assertEqual(rows["runpod:b300:community"]["availability"]["status"], "unknown")
        self.assertEqual(rows["akash:b300:marketplace"]["availability"]["status"], "none")
        self.assertIsNone(rows["akash:b300:marketplace"]["usd_per_gpu_hr"])
        self.assertEqual(rows["akash:h100-sxm:marketplace"]["availability"]["available_gpus"], 28)

    def test_stock_failure_does_not_discard_prices(self):
        src = sources(); src["runpod_stock"] = {"source": "runpod_stock", "status": "error"}
        result = gpu.build_latest([snapshot(src=src)])
        self.assertEqual(result["coverage"]["runpod_prices"], 8)
        self.assertEqual(result["status"], "source_error")
        self.assertEqual(result["shadow"][0]["latest"]["price_index"], 100)

    def test_malformed_provider_is_quarantined_without_discarding_other_sources(self):
        src = sources()
        src["runpod_prices"]["payload"]["data"]["gpuTypes"] = [{"displayName": "renamed API"}]
        result = gpu.collect(fetcher=lambda name, *_: src[name])
        self.assertEqual(sum(gpu.observed(r) for r in result["rows"]), 1)
        self.assertEqual(next(s for s in result["sources"] if s["source"] == "runpod_prices")["status"], "error")

    def test_unsupported_tier_cannot_create_an_observation(self):
        src = sources(); src["runpod_prices"]["payload"]["data"]["gpuTypes"][0]["communityCloud"] = False
        row = next(r for r in gpu.normalize(src) if r["id"] == "runpod:h100-sxm:community")
        self.assertIsNone(row["usd_per_gpu_hr"])
        self.assertEqual(row["quality"], "not_offered")

    def test_fixed_weight_baskets_and_signed_price_stress(self):
        a = snapshot("2026-11-28T12:00:00Z"); b = snapshot()
        next(r for r in b["rows"] if r["id"] == "runpod:b200:secure")["usd_per_gpu_hr"] = 18
        latest = gpu.build_latest([a, b])
        self.assertEqual(latest["shadow"][0]["latest"]["price_index"], 125)
        self.assertEqual(latest["shadow"][0]["latest"]["price_stress_pct"], -25)
        self.assertEqual(latest["shadow"][1]["latest"]["price_index"], 100)
        self.assertEqual(latest["index_weight"], 0)

    def test_missing_input_withholds_basket_without_renormalizing(self):
        a = snapshot("2026-11-28T12:00:00Z"); b = snapshot()
        row = next(r for r in b["rows"] if r["id"] == "runpod:b200:secure")
        row.update(usd_per_gpu_hr=None, quality="missing_price")
        result = gpu.build_latest([a, b])
        self.assertIsNone(result["shadow"][0]["latest"]["price_index"])
        self.assertEqual(result["shadow"][1]["latest"]["price_index"], 100)
        old = next(r for r in result["rows"] if r["id"] == row["id"])
        self.assertEqual(old["last_good"]["observed_at"], "2026-11-28T12:00:00Z")
        self.assertIsNone(old["changes"]["1d"])

    def test_changes_require_matched_endpoints_with_bounded_age(self):
        a = snapshot("2026-11-28T12:00:00Z"); b = snapshot()
        row = next(r for r in b["rows"] if r["id"] == "runpod:b200:secure")
        row["usd_per_gpu_hr"] = 9.9
        c = gpu.comparison(row, [a, b], 1)
        self.assertEqual(c["pct"], 10)
        self.assertEqual(c["from"], "2026-11-28T12:00:00Z")
        self.assertIsNone(gpu.comparison(row, [snapshot("2026-11-28T09:59:59Z")], 1))
        self.assertIsNone(gpu.comparison(row, [snapshot("2026-11-28T12:00:01Z")], 1))
        self.assertIsNone(gpu.comparison(row, [a, b], 7))

    def test_exact_rerun_deduplicates_and_failure_preserves_history(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp); a = snapshot("2026-11-28T12:00:00Z")
            gpu.persist(a, directory); original = (directory / "observations/2026-11-28.json").read_bytes()
            gpu.persist(a, directory)
            src = sources(); src["runpod_prices"] = {"source": "runpod_prices", "status": "error"}
            result = gpu.persist(snapshot(src=src), directory)
            self.assertEqual(result["observation_count"], 2)
            self.assertEqual(original, (directory / "observations/2026-11-28.json").read_bytes())
            self.assertEqual(result["coverage"]["all_prices"], 1)
            self.assertEqual(result["status"], "source_error")
            self.assertIsNone(result["shadow"][0]["latest"]["price_index"])

    def test_invalid_prices(self):
        for bad in (None, True, False, 0, -1, float("nan"), float("inf"), "9.99"):
            self.assertFalse(gpu.valid_price(bad))

    def test_retry_transient_once(self):
        with patch.object(gpu.urllib.request, "urlopen", side_effect=urllib.error.URLError("temporary")) as fetch, patch.object(gpu.time, "sleep"):
            result = gpu.fetch_source("akash", gpu.AKASH_URL)
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["attempts"], 2)

    def test_no_retry_for_auth_error(self):
        error = urllib.error.HTTPError(gpu.AKASH_URL, 403, "forbidden", None, None)
        with patch.object(gpu.urllib.request, "urlopen", side_effect=error) as fetch:
            result = gpu.fetch_source("akash", gpu.AKASH_URL)
        self.assertEqual(fetch.call_count, 1)
        self.assertEqual(result["status"], "error")


if __name__ == "__main__":
    unittest.main()
