# AI Credit Stress Map — research v1

The map explains borrower-level cash-bond observations. It does not change the headline index, its weights, publication decisions or settlement eligibility. Method identifier: `stress-map-research-v1`, using `bond-research-v1` bond inputs.

## Fixed membership and a comparable change

The canonical universe is `config/bond_universe.json`: 24 configured issues in 19 borrower groups. Each tile represents one configured group. Each configured issue has equal weight within its group. Tiles have equal area and stable ordering; area does not express index weight or debt size. The initial release uses one “Research borrowers” section, without adopting the design prototype's proposed economic-sector taxonomy.

A group level is the arithmetic mean of **all** its configured bond spreads. No missing bond is dropped and no available subset is reweighted. The underlying spread is the median eligible reported yield minus the same-date, maturity-interpolated Treasury par yield, in basis points. It is a research proxy, not OAS, a CDS premium or a probability of default. The existing [bond method](bond-research-v1.md) controls print eligibility and five-session carry.

A group is fresh only when every configured issue has a valid same-session observation. If any contributing issue is carried, the group is carried: its last composite level is muted, source dates remain visible, and no five-day change colour is assigned. If any constituent is missing or has exceeded the carry limit, there is no complete group value.

The five-day comparison uses the exact session five SIFMA bond-market sessions before the selected observation date, not five calendar days and not the fifth available data row. Every configured issue must be fresh at **both** endpoints. The difference is the current full-group arithmetic mean minus the earlier full-group arithmetic mean. This is equivalent to averaging the changes in the same configured bonds. The current level can exist with insufficient comparison history; that state is labelled separately.

For example, the 27 November 2026 early-close session compares with 19 November, because Thanksgiving is closed. The early-close session is not dropped. A holiday, missing input file, missing endpoint or stale price never becomes a zero change.

## Source and calculation gates

Method versions, IDs, membership, dates and duplicate rows are checked before aggregation. Missing-Treasury and declared-default gates in the existing daily calculation remain binding even if individual input rows contain numerical marks. There is no approved recovery-to-spread fixing policy: the map must not remove a defaulting borrower or display a fabricated recovery level.

Observed history uses a solid line, carried observations a distinct dashed treatment, and unavailable/withheld observations create gaps. Data dates are not replaced with request time. The API distinguishes observation date, last checked time and collection status. An outage does not create fresh trades or a newly published fixing.

## Public and private use

`GET /api/stress-map` reads the current exported manifest, input rows, daily calculation and universe. It does not load prototype fixtures or private files. Public numerical observations require the existing verified-snapshot and recorded-publication-authorization checks, including the authorization hash and date scope for each output and original source date. A private candidate accidentally copied into the public data directory is rejected.

When publication is not authorized, the map returns real configured names, dates and collection diagnostics only. Current levels, changes, historical marks and instrument values are all withheld. The UI also suppresses these values defensively. Publication suppression takes precedence over an outage, while collection failure remains a separate visible condition. A partial overall basket does not by itself prevent an independently complete borrower from being researched once its source and publication gates pass.

Explicitly opted-in private replay is different from public publication. The existing `--private-replay` bond workflow can produce a retrospective candidate with unverified original collection provenance. The private map must say **Private research · Historical replay**, preserve that verification limitation, and remain outside Git, deployment assets and the public endpoint. It does not establish point-in-time history, restore collection or authorize publication/settlement.

## Render and export rules

The server supplies levels, changes, statuses, comparison dates and coverage. The browser renders these fields; it does not choose a price, infer missing observations or calculate financial changes.

In change mode, red means widening and teal means tightening during the comparison period. The current spread remains visible because improvement is not the same as low risk. Current-spread mode uses its own sequential ramp. Display bands are fixed, provisional visual bins rather than risk thresholds: change magnitudes use 10, 25, 50 and 100 bp edges; levels use 150, 300, 600, 1,000 and 1,500 bp. Overflow keeps the exact numerical label. Valid zero and negative spreads are retained.

Coverage distinguishes current fresh prices from valid fresh comparisons. Carried groups are not counted as fresh/comparable. Save image retains the observation date, metric, legend, coverage, missing-data states and research/private label. Quarterly private-credit marks are not mixed into this map.

## Run and verify

Public-only local preview:

```sh
npm run dev
```

The development server explicitly allowlists public files and has no private-data or design-fixture route. The normal deployment uses the Vercel function and static assets.

After creating a private replay with the current bond harness, build an offline internal view:

```sh
node harness/stress_map_preview.js \
  --data-dir private_data/stress-map-replay \
  --out private_data/stress-map-preview.html
```

The generated HTML embeds the real replay payload and needs no data request. Both input and output must be under ignored `private_data/`. Do not upload the resulting HTML or JSON to a public site. The source code can be published independently of those private results.

```sh
npm run test:stress-map
```

The tests cover complete fixed membership, exact session comparisons, carry and missing history, source/default gates, zero/negative values, and suppression of unauthorized or accidentally copied private values. UI behaviour and responsive layout are separate checks.
