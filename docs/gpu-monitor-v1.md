# GPU catalogue research monitor v1

This monitor has **zero weight** in the existing headline or the proposed credit-spread reference. It supplies asset-side context and an experimental parallel series. No existing index calibration or historical edition changes.

## Sources and comparison keys

- RunPod's public GraphQL catalogue: `gpuTypes { id securePrice communityPrice secureCloud communityCloud }`. Exact IDs for H100 SXM, H200 SXM, B200 and B300 are pinned in `harness/gpu_monitor.py`. Secure and Community are separate offerings. No authenticated or paid calls.
- An independent public GraphQL stock query asks `lowestPrice(input: {gpuCount: 1, secureCloud: ...}) {stockStatus availableGpuCounts}` for each tier. A stock-query failure does not discard valid prices. Unknown stock is not zero. This is the best reported stock across unspecified locations, not a reservation and not proof the displayed catalogue rate is executable in a particular region.
- Akash's public `https://console-api.akash.network/v1/gpu-prices`: exact vendor/model/interface/memory match, USD `price.med`, and **availability.available**, not total capacity. Absent models, absent prices and zero availability are distinct. Its offer mix can change, so its median is shown separately and excluded from the fixed RunPod baskets.
- All prices are advertised USD per GPU-hour on demand. Storage, bandwidth, taxes and negotiated/committed contracts are outside these quotes. No location-specific comparisons are claimed. Sources do not provide quote effective times; `observed_at` is our retrieval time, not an assertion about when the provider changed its price.

Reference documentation: https://github.com/runpod/docs/blob/main/sdks/graphql/manage-pods.mdx and https://graphql-spec.runpod.io/ . RunPod GraphQL should be monitored for announced retirement; migration must preserve catalogue versus executable price semantics and be versioned.

## Calculations

Each RunPod tier has its own fixed four-model basket. At the first fully observed snapshot, each constituent gets a fixed 25% weight and its observed price becomes its baseline. The experimental price index is `100 * sum(0.25 * current_price / baseline_price)`. The optional signed research price-stress measure is `100 - price_index`: a percentage fall relative to the initial fixed basket, not a calibrated credit or default-risk score. Negative values mean advertised prices rose. Both baskets are single-provider context, not a broad market benchmark or settlement oracle.

Missing prices withhold the entire affected basket; weights never migrate to surviving models. The other tier can progress independently. A recently observed list price may still exist when capacity is unavailable; list-price baskets do not assert executable rents. Adding providers/models or changing terms requires a new method/basket version. Never append new constituents into an existing basket.

1/7/30-day cell changes compare the exact same ID to the last observation at or before the target timestamp, at most two hours older than that target. Actual endpoints accompany every change. An insufficient baseline displays `History building`. Missing current prices or observations older than two hours have no current change. No screenshot claim is backfilled as a verified provider observation. No change of a basket median substitutes for per-issue changes.

## Collection, storage and delivery

`python3 harness/gpu_monitor.py` uses the Python standard library. Three source requests run independently, each transient failure retried once. Normalized dated observations and response SHA-256 hashes persist before any failure exit; runtime locks and caches are excluded. Full provider payloads are not republished. History files retain distinct checks and errors; an exact rerun deduplicates. The first baseline is recoverable from unchanged history. Atomic file replacement and a local lock protect partial writes; GitHub concurrency protects the durable branch.

`.github/workflows/gpu-monitor.yml` targets minute 23 of each hour, seven days a week, plus manual dispatch and relevant main-branch code changes. GitHub schedules are best effort. It checks out code from main and stores the append-only observation history on `gpu-observations` under `data/gpu/`. Vercel deployments for that branch are disabled. A public repository's standard hosted Actions runners and these public endpoints require no data subscription; no paid service is added.

`/api/gpu-monitor` reads the latest observation from that branch, with a dated deployment snapshot fallback. It does not collect or persist upstream prices on page load. The endpoint and browser enforce a two-hour freshness limit. A successful HTTP response never refreshes the source date. A source error, delivery fallback, stale snapshot and missing row are visible. Failed collections still commit their evidence before the workflow fails.

The dashboard polls the saved snapshot each minute; this is not a one-minute collection frequency. Cell selection reveals exact dated history, with breaks for missing readings or collection gaps over two hours. Availability and historical changes are separate from prices. No production bond source/archive files are involved.

## Validation and rollout

Python tests cover exact variants/tiers, unknown versus zero stock, independent source progress, fixed weights, missing-data behavior, actual comparison endpoints, historical preservation, retry limits and invalid prices. Node tests cover stale and future snapshots, source-date preservation and per-basket withholding. Existing headline regression tests must continue passing.

History begins at the first real collection in this release. Initial basket levels of 100 are baselines, not historical market movements. Obtain enough independent provider and time-series evidence before proposing any versioned change to the existing GPU-stress component. This monitor is ineligible for settlement.
