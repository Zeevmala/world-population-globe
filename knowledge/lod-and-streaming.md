# Tiers, the cull, tiles and retries — lessons the geometry paid for

Read this before touching `src/lib/lod.ts`, `tierBands.ts`, `tierPlan.ts`, `footprint.ts`,
`tiles.ts`, `src/data/useTileStreaming.ts`, `wholeTiers.ts` or `retryPolicy.ts`. How the
render path is built and why is in [`docs/architecture.md`](../docs/architecture.md) (§3b for
selection and streaming); this note holds what that design was learned from. Format:
[README.md](README.md).

## The cull and the footprint

### Anything computed under a cull key must be a function of the key, never of the view that triggered the cull
- kind: measured
- evidence: paid for four times — tick 4 (a gap of up to ~6 % of the half-span under zoom
  drift), tick 9 (another view on the same key could miss 3–7 % of its on-screen cells), tick 10
  (designed for), tick 12 (the triggering view itself lost 1–4 % of its edge cells):
  `specs/TODO.md`, Done notes "Pole-aware viewport cull" ("Sent back once") and "Tier selection
  that follows latitude and canvas size" ("How it got there"); commits `55c113c3` and `1856cbe5`;
  the comment in `src/lib/lod.test.ts` ("a neighbour on the key then missed 3–7 % of its own")
- check: `src/lib/lod.test.ts`, `src/lib/cullWindow.test.ts`
- verified: 2026-12-04

A radius, a window, a tile set or a selection taken from the triggering view is wrong for
every other view on the same key. When reviewing such a change, test the key's neighbours —
other views that map to the same key — not only the view that produced it.

### Sampling a cell's boundary at a few points is not an overlap test — test edge arcs against the window's planes, and prove it against a brute force
- kind: measured
- evidence: commit `1856cbe5` (149 missed on-screen tiles in 20,000 random views on a small
  ground footprint — narrow canvas, zoom 9.5–10, high latitude); `src/lib/tiles.ts` header and
  `cellOverlapsWindow` (exact, against the window's planes)
- check: `src/lib/tiles.test.ts`, "(a) random views where the ground footprint is smallest"
- verified: 2026-12-04

### The overview is never culled — a claim about what the cull drops must name a tier above the cap
- kind: measured
- evidence: `src/lib/lod.ts` `cullSteps` (`data.h3.length <= MAX_RENDERED_CELLS` → `indices:
  null`); the overview holds fewer cells than the cap (`public/data/manifest.json` `cellCount`)
- check: `scripts/antimeridian.test.mjs`
- verified: 2026-12-04

Tick 23's item gave an r4 cell (`849a5d1ffffffff`) as a cull example; r4 is never culled, so
its columns were never dropped. Misplaced cells are dropped in every tier above the cap (r5, mid, tiled sets; `cullForView`) —
use a cell such as r6 `869b436f7ffffff`.

### Test new view-footprint logic against deck.gl's own `GlobeViewport.unproject`
- kind: measured
- evidence: `src/lib/reliefDetail.test.ts` (`cellsInView` against
  `_GlobeViewport` on a 4 px grid — 8 views including the antimeridian and a pole on screen);
  `src/lib/footprint.test.ts` (`unprojectPixel` against deck)
- check: those two tests
- verified: 2026-12-04

That is the pattern to copy; a footprint model checked only against itself is how ticks 4–12
paid for the cull.

## Tier selection

### The tier at a given zoom depends on latitude (and canvas) — a headless capture of a named tier must check which tier is wanted
- kind: measured
- evidence: `src/lib/tierBands.ts` `latitudeShift`, `wantedIndex`; tick 31 measured z5.9 → r5 at
  13.5° N but mid at 52° N
- check: `src/lib/tierBands.test.ts`
- verified: 2026-12-04

Before capturing "the mid tier", compute `wantedIndex` for the place or wait for the store's
`activeLod` to name it.

### A first entry into a tiled tier cannot be warmed ahead of time; a re-entry can — an item must name which it means
- kind: measured
- evidence: `src/lib/lod.ts` `streamWanted` ("no early entry" — nothing is requested ahead of a
  tier's band; the swap happens on the render the tiles publish); tick 35's profile: a re-entry
  leaves ~40 ms of JS that is deck.gl attribute fills, not cull or boundaries
- check: `node scripts/qa/tier_warm.mjs --runs 5` (headless, not in the gate)
- verified: 2026-12-04

## Moves, flights and streams

### "The user moved the map" is `planMoveKey`: the cull bucket of the planned view, null under auto-rotate, canvas-free
- kind: measured
- evidence: `src/lib/tierPlan.ts` `planMoveKey`, `MOVE_KEY_CANVAS` (a fixed 1280×800 bucket)
- check: `src/lib/tierPlan.test.ts`
- verified: 2026-12-04

There was no such signal outside the render cull before tick 29. Being canvas-free, a window
resize is not a move (see the correction under the 2026-12-03 ruling in
[owner-rulings.md](owner-rulings.md)).

### The cost of move-triggered retries depends on key cadence and failure latency — quote both
- kind: measured
- evidence: tick 30: under a continuous pan, 300 attempts in 10 min with a key every 2 s and
  instant failures, 86 with 5 s late failures (tick 29's "~100" was one point of that range);
  `src/data/wholeTiers.ts` `want`; `src/data/retryPolicy.ts` `WHOLE_TIER_MOVE_GAP_MS`
- check: `scripts/eval/core.test.mjs` (`NoMoveGap`); `src/data/wholeTiers.test.ts`
- verified: 2026-12-04

Retry spacing and per-burst counts are only measurable in Node with a fake clock (see
[verification-limits.md](verification-limits.md), "Retry timers").
