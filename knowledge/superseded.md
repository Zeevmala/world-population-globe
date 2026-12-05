# Retired inbox entries — superseded or already resolved

Where an inbox entry goes when a curation pass removes it without turning it into a note
entry of its own: a later, measured entry or a ruling superseded it, or the tree already
fixed what it reported. One line each — the inbox section it came from, its first words, and
what retired it, with the evidence checked on the date of the pass. The entry's full text is in
the git history of [INBOX.md](INBOX.md) (`git log -p -- knowledge/INBOX.md`). Format and rules:
[README.md](README.md).

## Curation pass of 2026-12-04

| Inbox section | Entry (first words) | Retired because |
|---|---|---|
| 2026-11-24 · curation pass · second review | [stale] `docs/data.md` §4 — it says `verify_data.mjs` only bounds-checks | Resolved: `docs/data.md` "CRS handling" now says the centroid-vs-H3-centre check catches a swap anywhere |
| tick 16 · Factory eval scorecard | [missing] HUD surfaces nest — `.hud-panel` (black/40) is overridden | Resolved: `.hud-panel` is one dense surface (`src/index.css`), `ShortcutsDialog`'s panel is a `.hud-panel`, `FirstRunCue` has no `bg-black/60`; `scripts/eval/hud-contrast.test.mjs` pairs each text with its surface. Its suggestion became the entry "A check proves something only once it has been seen to fail" ([verification-limits.md](verification-limits.md)) |
| tick 16 · Factory eval scorecard | [missing] the eval's cold-cache runtime — "about four minutes" | Resolved: `docs/evals.md` now says `verify:data`'s result is cached and `--full` re-runs it |
| tick 21 · Stream a flight | [missing] `serve` publishes at once, with `settled` = the served key's tiles | Recorded where it belongs: `docs/architecture.md` §3b, "Serving any key other than the camera's…" (the paragraph's accuracy is still an open inbox entry) |
| tick 22 · True cell area | [stale] `scripts/qa/lighting_qa.mjs`'s OCEAN probe — since the relief became the default | Resolved in `bf7e71ec`: `lighting_qa.mjs` marks the relief failed for that capture (tick 26's and tick 39's entries say the same) |
| tick 22 · True cell area | [missing] stored centroids feed more than the cull — any per-cell model | Resolved: the antimeridian centroids were repaired in tick 23 and `verify:data` holds every whole-tier cell to its H3 centre (the `verify:data` entry in [verification-limits.md](verification-limits.md)) |
| tick 22 · True cell area | [wrong] `docs/data.md` said `build_parents.py` output is byte-identical except `generatedAt` | Resolved in `docs/data.md` (names `created_by`) and `pipeline/requirements.txt` (duckdb pinned); superseded by "No rebuild of the committed data is byte-identical" ([pipeline-and-data.md](pipeline-and-data.md)) |
| tick 23 · Antimeridian centroids | [wrong] the tick brief's "the committed files were written by DuckDB v2.0.0" | Superseded by tick 39's footer entry, curated as "No rebuild of the committed data is byte-identical" ([pipeline-and-data.md](pipeline-and-data.md)), re-measured 2026-12-04 |
| tick 24 · HUD legibility | [missing] the legend's width is fixed (`LEGEND_RAMP_PX`), so "no overlap at 1280 and 390" | Superseded: the legend is narrower on a phone under 376 px since tick 37 (`src/lib/hudLayout.ts`); curated as the legend entry in [hud-and-copy.md](hud-and-copy.md) |
| tick 25 · Retry a failed whole tier | [stale] the reviewer's routing probe (`scratchpad/swe/entry.mjs`) | About a scratch probe that no longer exists; the fact behind it — routing reads the caller's cost hint — is the `cost` field's doc in `src/data/decodePool.ts` |
| tick 26 · Ramp floor | [stale] (checker) the tick-22 inbox entry on `lighting_qa`'s OCEAN probe — fixed here | A resolution notice for the tick-22 entry above, retired with it |
| tick 29 · Gentle retry | [missing] The ruling "one retry, then wait a few minutes or until the user moves the map" … do not say how often | Answered by the owner on 2026-12-03, item (2), "Once per 60 s" ([owner-rulings.md](owner-rulings.md)); the cost figures were corrected by tick 30's entry, curated in [lod-and-streaming.md](lod-and-streaming.md) |
| tick 29 · Gentle retry | [missing] Wheel and +/- zoom do not stop auto-rotate | Answered by the owner on 2026-12-03, item (3), and fixed in tick 30: `src/lib/autoRotate.ts` `stopsAutoRotate`, `zoomNudge` |
| tick 37 · Phone and search leftovers | [missing] The Search button is a focus target but handles no Escape | Fixed in tick 39: `src/lib/searchState.ts` `buttonPress`; `src/lib/searchState.test.ts`, "buttonPress — the search button never leaves a list nothing can close" |
| tick 39 · Split the Globe chunk | [wrong] `delivery.hero_total_mb` followed the Globe chunk's dynamic imports | Fixed in the same tick: `scripts/eval/measures/delivery.mjs` (the hero closure follows no dynamic imports of the Globe chunk) |
