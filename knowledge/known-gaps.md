# Known at HEAD, not yet fixed — text that is wrong and small defects

Read this before trusting a doc, a comment or an eval level-up line on the subject below.
Each entry was checked against the tree on the date shown; when you fix one, delete its
entry in the same commit. None of these is a rule — they are open work, kept here so the next
agent is not misled while it waits. Edits to `CLAUDE.md` are the owner's. Format:
[README.md](README.md).

## Text that says the wrong thing

### `CLAUDE.md`'s Commands table calls `qa:render` a "stall + console-error gate" — stalls never fail it
- kind: measured
- evidence: `scripts/qa/render_qa.mjs` `parseArgs` (`maxStallMs: 0`); freezes go to
  `findings.warnings`; `scripts/factory/gate.mjs` passes no `--baseline`
- check: none
- verified: 2026-12-04

Suggested wording (an owner edit): "frame timing (advisory) + console-error / cell-cap /
blank-canvas gate". The behaviour is in [verification-limits.md](verification-limits.md).

### `CLAUDE.md`'s "CI:" line lists only `verify` + `verify:data` + queue lint — `ci.yml` also has a `render` job
- kind: measured
- evidence: `.github/workflows/ci.yml` job `render` ("Render gate (qa:render --quick)")
- check: none
- verified: 2026-12-04

Suggested wording (an owner edit): "CI: `ci.yml` — `build` (`verify` + `verify:data` + queue
lint) and `render` (`qa:render --quick`, report + screenshots as artifact `render-qa`)".

### `render_qa.mjs`'s `report.limitations` says a long frame "is a freeze on any hardware"
- kind: measured
- evidence: `scripts/qa/render_qa.mjs`, the SwiftShader line in `limitations`; against
  `PROJECT_STATE.md`, "What the render harness could NOT show — and why" (the stalls are
  SwiftShader's vertex pipeline)
- check: none
- verified: 2026-12-04

### The render path is described as a `PolygonLayer` in places — it is a `SolidPolygonLayer` fed binary geometry
- kind: measured
- evidence: `docs/architecture.md` (the Render row of the stack table; the `layers/useGlobeLayers`
  line of the module tree); `scripts/qa/zoom_rebuild.mjs` header ("the fill sublayer's
  PolygonTesselator"); `src/layers/populationLayer.ts`, `buildPopulationLayer`'s doc comment
  ("lit by the fixed directional sun" — that sun is gone; the lights are view-attached,
  `src/components/Globe.tsx` `aimLights`)
- check: none
- verified: 2026-12-04

### Zoom 1.3 is still called "the hero" — the app opens at `heroZoom(canvas)`
- kind: measured
- evidence: `scripts/eval/measures/delivery.mjs` `HERO` (zoom 1.3); `scripts/qa/basemap_qa.mjs`
  (the `hero` view, zoom 1.3); `src/lib/scales.ts` and `docs/architecture.md` ("the zoom-1.3
  hero"); against `src/lib/hero.ts` `heroZoom` (used by `render_qa.mjs` and the eval's
  `tiling.mjs`)
- check: none
- verified: 2026-12-04

Import `heroZoom` as `render_qa.mjs` does; where a calibration was made at 1.3, say "calibrated
at zoom 1.3 (the former fixed hero)".

### `docs/data.md` says the manifest's attribution string is rendered by `Attribution.tsx` — it is not
- kind: measured
- evidence: `docs/data.md`, the "Attribution is an obligation" paragraph; `src/components/Attribution.tsx`
  renders the Kontur link, the license and the date, and nothing in `src/` reads
  `manifest.attribution` (`grep -rn "\.attribution" src`); the upstream inputs appear in "About
  the data"
- check: none
- verified: 2026-12-04

`docs/data.md` also has no line for the relief's source (AWS Terrain Tiles: GMTED2010, ETOPO1,
Mapzen — [basemap-and-colour.md](basemap-and-colour.md)).

### `pipeline/requirements.txt` says the r8 tiles carry DuckDB 1.5.3 — some carry 2.0.1
- kind: measured
- evidence: the Parquet footers' `created_by` over every r8 tile (hyparquet `parquetMetadata`,
  2026-12-04): both 1.5.3 and 2.0.1 occur
- check: none
- verified: 2026-12-04

### Eval level-up lines that no longer fit their measure
- kind: measured
- evidence: `scripts/eval/registry.mjs`: `data.centroid_off_edge` still says to derive centroids
  from the H3 index, though the committed value is 0 (`evals/scorecard.json`);
  `render.tier_entry_mid_ms` suggests warming, which its cold one-shot measure cannot show
  ([tooling-and-eval.md](tooling-and-eval.md))
- check: none
- verified: 2026-12-04

### The flight model and the tiling measure do not know the take-off tier
- kind: measured
- evidence: `scripts/bench/flight_sim.mjs` and `scripts/eval/measures/tiling.mjs` never mention
  `takeoffTier`, which the loader requests once per search flight into a tiled band
  (`docs/architecture.md` §3b). The records still list it as a level-up although tick 36 did it:
  `PROJECT_STATE.md`, Sprint 11 "Level-up plan", item 4 "Tiling" ("Request a small whole tier at
  take-off…"), and `evals/judgments.json` (two `levelUp` lines, "request a small covering whole
  tier (r5) at take-off as the landing fallback")
- check: none
- verified: 2026-12-04

### The legend's "fixed at every viewport" comments are out of date
- kind: measured
- evidence: `src/lib/legendTicks.ts` `LEGEND_PANEL_PX` doc ("sets it at every viewport") and the
  comment above "spans the panel" in `legendTicks.test.ts`; against `src/lib/hudLayout.ts`
  (narrower on a phone under 376 px)
- check: none
- verified: 2026-12-04

### `limbShadeExtension.ts` hedges "this one is right if that changes" — in GLOBE mode `commonOrigin` cannot change
- kind: measured
- evidence: `src/layers/limbShadeExtension.ts`, the comment above `vs:DECKGL_FILTER_GL_POSITION`;
  `getOffsetOrigin` sets `offsetMode = false` for `PROJECTION_MODE.GLOBE`
  ([globe-and-deck.md](globe-and-deck.md))
- check: `src/lib/limbShade.test.ts`
- verified: 2026-12-04

### Code, scripts and docs point at `knowledge/INBOX.md` for owner rulings that now live in `owner-rulings.md`
- kind: measured
- evidence: `grep -rn "knowledge/INBOX.md" src scripts docs PROJECT_STATE.md` — `src/lib/colorRamp.ts`,
  `src/lib/hero.ts`, `scripts/texture/encode_relief.py`, `scripts/eval/registry.mjs`;
  `docs/architecture.md` (the "A floor above the basemap" and "A greyer low end" bullets);
  `docs/evals.md` (the Sprint 11 brief); `PROJECT_STATE.md` ("The brief (owner, verbatim in…)"
  and "The owner ruled on the sprint's open decisions (verbatim in…)"). The curation pass of
  2026-12-04 moved the rulings; `INBOX.md` keeps a pointer. (`PROJECT_STATE.md`'s mention of the
  inbox as where flags are appended is correct and stays.)
- check: none
- verified: 2026-12-04

## Small defects

### A repeat search to the place already in view streams for the target centre while the tween writes the live centre
- kind: measured
- evidence: `src/lib/flight.ts` `flightTween` (`moving` is false when the centre does not move,
  and `Globe.tsx` then writes the live centre each frame); `src/lib/lod.ts` `streamView` (a
  non-`zoomOnly` flight streams for `flightDestination`, the target centre) — so a drag during
  such a flight re-serves at landing
- check: none
- verified: 2026-12-04

Suggested fix (tick 21's checker): treat a non-moving flight as `zoomOnly` in `streamView`.
