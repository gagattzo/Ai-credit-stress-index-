# AI Credit Stress Map — design handoff

**Status: design for review. Not approved for production. All numbers are illustrative.**

Interactive prototype (source of truth for look and behaviour):
https://claude.ai/artifact/AieaE8m3avGDBWv6LmMPKH

The question it answers: *where is AI credit getting more expensive?* Scan the map → select a borrower → read the move → open the evidence → save a dated image.

## What's in this folder

| Path | What it is |
| --- | --- |
| `source/*.dc.html`, `source/canvas.json` | The prototype's exact source. `StressMap.dc.html` (module + all logic), `Tile.dc.html` (tile and every state), `ShareImage.dc.html` (1200×630), `Main.dc.html` (homepage placement). The other files are frames that mount these with different props. They need the canvas runtime (`support.js`), so read them as a spec; do not ship them. |
| `tokens.json` | Colours (existing `:root` values plus new ramps), band edges, radii, spacing, type, motion. |
| `data/stress-map.schema.json` | The payload the front end renders. The UI never computes changes, eligibility or status. |
| `data/illustrative/{full,small,sparse,unavailable,feeddown,empty}.json` | The prototype's dataset in that shape, one file per stress-test universe. Build against `full.json`. |
| `data/real-universe-skeleton.json` | The real 19-group / 24-bond basket from `data/acsi_bond_*.json`: names, proposed segments, per-group status on the latest date, daily coverage. No values, because public values are withheld. |
| `tools/export-data.mjs` | Regenerates both data sets: `node design/stress-map/tools/export-data.mjs`. |

`design/` is listed in `.vercelignore`, so none of this is deployed to aistress.si.

## Read this before building: what the repo data says (28 Nov 2026)

1. **Public values are blocked.** `data/acsi_bond_manifest.json` has `publication_eligible: false` and `publication_blockers: ["publication_rights_unverified"]`, and every `spread_bp` in `acsi_bond_inputs_daily.json` is null with `market_data_withheld: true`. Until that blocker clears, the live map can show **statuses only**. That is the `publication_withheld` module state in the schema. It is **not yet drawn on the canvas**: render it as tiles with name + status (Traded / Carried / No eligible price), no number, no colour, and one module banner saying values are withheld pending publication authorization.
2. **Collection is paused.** Manifest `status: collection_error` (portal initialization returned HTTP 404, see the root README). That maps to `feed_unavailable`.
3. **Coverage is fine on normal days, not on half-days.** Using the proxy "active print today and five sessions earlier", median comparable coverage over the last 20 sessions is **13 of 19 groups** (10–17 on full sessions). On 27 Nov (post-Thanksgiving half-day) it was **3 of 19**. A per-borrower 5-day change is **not defined** in `docs/bond-research-v1.md`; the method only defines basket levels and five-session carry. That rule needs writing before `change_5d_bp` can exist.
4. **The real names differ from the illustrative ones.** The basket is CoreWeave, Applied Digital, Core Scientific, TeraWulf, Cipher Mining, Meridian Arc, CoreSite/CSDC, Tract Reno SV and PR, Yondr, Galaxy Helios and eight other data-center SPVs. With the proposed segments, rows are lopsided (1 / 3 / 11 / 4). The segment taxonomy is a proposal and needs the owner's sign-off before it appears publicly.

## Where it goes

A new board on `index.html`: `<section class="board" id="stress-map" aria-labelledby="b10">`, placed after `section.how` and before the history board (`aria-labelledby="b1"`), above `#borrowers`. Reuse the existing `.board`, `.board-head`, `.tag`, `.pill`, `.bandpill`, `.save`, `.viewtog` and `summary` patterns. Don't add a second nav, a "Live" badge, a new logo, glass, glow or animated gradients.

## Module anatomy (top to bottom)

1. **Board head:** tag `STRESS MAP` · h2 "AI Credit Stress Map" · pill "Cash bonds · Research" · bandpill `ILLUSTRATIVE DATA` while `illustrative` is true · `Save image` button on the right.
2. **Intro:** "Where is credit getting more expensive?" (30/26/22 px, 700) · as-of "Observed 27 Nov 2026" · coverage: active metric bold ("Comparable: 16 / 20 borrowers" in change mode, "Priced: 17 / 20" in level mode), the other one muted.
3. **Metric control:** segmented "5-day move" (default) / "Current spread", 44 px targets. Helper line: "5-day move = change over five trading days, 19 Nov → 27 Nov 2026."
4. **Read line:** "Largest widening **Bitdeer +112 bp**" (a button that selects it) / "Widening 9 · Tightening 6 · Unchanged 1". In level mode: highest and lowest spread.
5. **Map:** one grid per segment with an eyebrow label and per-segment counts. Tiles are equal size and keep their positions in both modes.
6. **Legend:** a fixed-band bar with borrower ticks on it; the hovered or selected borrower's tick turns amber and is labelled. Below it: Unchanged / Priced, no 5-day history / hatched = carried, no price or withheld / Selected / "Equal tiles: area is not debt size or index weight." Plus "Fixed display bands · provisional, not risk thresholds" and `[benchmark]`.
7. **Detail panel** (see Responsive below).

## Tile states

| status | 5-day mode | Current-spread mode |
| --- | --- | --- |
| fresh, change > 0 | red ramp, `+84 bp`, "↑ Widening", "1,240 bp current", date | level ramp, `1,240 bp`, "↑ +84 bp · 5d" |
| fresh, change < 0 | teal ramp, `−46 bp`, "↓ Tightening", current spread kept | level ramp |
| fresh, change = 0 | `#1D1D21`, solid `#3A3A41` border, `0 bp`, "→ Unchanged" | level ramp |
| insufficient_history | plain card, `—`, "Insufficient history", current spread | level ramp, "Insufficient history" |
| carried | hatch, dashed border, `—`, amber chip "Carried", "Last observed / 24 Nov 2026" | hatch, last level muted, no ramp colour |
| no_eligible_price | hatch, dashed border, `—`, "No eligible price" | same |
| withheld | hatch, dashed border, `—`, chip "Price withheld", reason in the detail panel | same |
| loading (client) | skeleton bars, same geometry, no numbers | same |

Band index = number of edges strictly below |value|. Overflow uses the last band and keeps the exact number. Colour only ever means a valid fresh number, and it is always paired with a sign and a direction word.

Selection: four amber corner marks plus a 1 px amber ring. Keyboard focus: 2 px amber outline on `:focus-visible` only. The fill never changes. Every tile is a `<button>` with `aria-pressed` and a full `aria-label` (name, move, current spread, date).

## Detail panel

Borrower · segment · status dot + text (Fresh · observed 27 Nov 2026 / Carried · last observed … / Price withheld · …), close (×, 44 px).
Two stat cards: current spread (or last observed) + date; 5-day change in `#E5534B` / `#45B08C` + direction. "Compared 19 Nov → 27 Nov 2026 · 5 trading days".
One factual sentence ("Spread widened by 84 bp over five trading days."; tightening with spread ≥ 600 adds "The current spread is still 1,120 bp."). Never a causal or trading statement.
30-trading-day history: observed = solid line, carried = dashed amber, missing = a break (never interpolate), 5-day window shaded amber at 9%, end dot coloured by direction, High/Low labels.
Withheld or no-price reason box · Evidence ("3 bonds · 41 eligible trades", window) · disclosure "Contributing instruments (n)" → instrument / spread / obs. date / status rows · Source & eligibility ↗ · Methodology ↗ · Last checked.
With no selection on desktop: an idle panel with quick picks (largest widening, largest tightening, high spread but tightening) and four "how to read" lines.

## Responsive (measure the module, not the window)

- ≥ 1080 px: panel 380 px beside the map, sticky at `top: 76px`. Tiles 5 columns.
- 600–1079: panel opens below the map on selection; × closes it. 4 columns at 768.
- < 600: selecting a tile swaps the map for the detail sheet; "← Back to map" restores the map with the tile still selected. 2 columns at 390.
- One column (≈320): row tiles (name/status on the left, value on the right, 84 px).
- Grid: `repeat(auto-fill, minmax(152px, 1fr))`, gap 8. Reflow, never shrink type. No horizontal scrolling.

## Motion

Load: tiles fade/rise once with a diagonal delay of (row+col)×26 ms, capped at 520 ms. Mode switch: background colours re-sweep along the same diagonal over 500 ms. `prefers-reduced-motion`: no transitions. Nothing loops or flashes.

## Share image (1200×630)

See `source/ShareImage.dc.html`. Brand row + "Cash bonds · Research" + `ILLUSTRATIVE DATA` · title + period/as-of line · coverage (`16 / 20 comparable`) · segment rows with compact tiles · legend bar · `aistress.si` · "Spread (bp) over [benchmark] · research view, not advice". Stale and missing tiles export as they appear. Above 20 borrowers: show the 20 largest moves and label it as a subset. Server-side rendering can follow the `api/og.js` pattern.

## Don't

Label the spread OAS, CDS, rating or default probability. Mix instruments or spread definitions on one scale. Auto-rescale to the visible borrowers. Show `0 bp` for anything that isn't a real unchanged value. Colour carried, missing or withheld tiles. Use the page refresh time as the as-of. Size tiles by debt or weight. Put quarterly private-credit marks into these colours.
