# knowledge/INBOX — flags waiting to be curated

Append-only during a tick. The orchestrator copies each `KNOWLEDGE:` entry from the
maker's report and the checker's verdict here verbatim, and the owner's rulings in their
own words (`.claude/commands/factory.md`, step 7 and "The owner's rulings"). Nothing here
is a rule yet: an entry becomes one only when a curation pass moves it into a note, with
its evidence re-checked ([README.md](README.md)). A curated entry is deleted from this
file in the commit that adds it to the note.

```
### <YYYY-MM-DD> · tick <n> · <item title>
- [missing|wrong|stale] (maker|checker) <topic> — <what misled the agent, or what it had
  to find out> — evidence: <command, file and heading, commit or URL>
  suggest: <the correction, if the agent had one>
- [owner] <YYYY-MM-DD> "<the ruling, in the owner's words>" — context: <what it was about>
```

## Waiting

### 2026-11-24 · seeded from the records of ticks 1–14 (not raised by an agent at the time)

Lessons the first fourteen ticks paid for that no note holds yet. Each was read out of a
Done note or a commit; none is new.

- [missing] (checker) the checker cannot see the orchestrator's headless runs — in tick 8
  the only reason for a FAIL was that three headless checks the item required had been run
  by the orchestrator, and the reviewer is handed the item text only —
  evidence: `specs/TODO.md`, Done note "Re-band on on-screen cell size" ("returned FAIL for
  one reason only"); `.claude/commands/factory.md`, "One tick" step 4
  suggest: hand the checker the gate's summary block and the output of any headless script
  the item names, as evidence only — not the maker's report. This changes the loop contract,
  so it is an owner decision, not a curation edit.
- [missing] (checker) anything computed under a cull key must be a function of the key, not
  of the view that happened to trigger the cull — a radius, a window, a tile set or a
  selection taken from the triggering view is wrong for every other view on the same key.
  Paid for in tick 4 (a gap of up to ~6 % of the half-span under zoom drift), seen again in
  tick 9 (another view on the same key could miss 3–7 % of its on-screen cells), designed
  for in tick 10, and paid for again in tick 12 (the triggering view itself lost 1–4 % of
  its edge cells) — evidence: `specs/TODO.md`, Done notes "Pole-aware viewport cull" ("Sent
  back once") and "Tier selection that follows latitude and canvas size" ("How it got
  there"); commits `55c113c3` ("Known, and recorded for the selection item") and `1856cbe5`
  suggest: an entry in a geometry note, with "test same-key neighbours" added to the
  checker's list of inputs to try. No topic-indexed record states the rule.
- [missing] (checker) sampling a cell's boundary at a few points is not an overlap test —
  on a small ground footprint (narrow canvas, zoom 9.5–10, high latitude) an on-screen tile
  was skipped: 149 misses in 20,000 random views — evidence: commit `1856cbe5`;
  `specs/TODO.md`, Done note "Tile streaming for any tiled tier"
  suggest: an entry in a geometry note: test overlap exactly (edge arcs against the
  window's planes), and prove it against a brute force.
- [wrong] (maker) the pole-cull item's premise was half right — it said a fixed lng/lat
  window over-scans near the poles and asked for the longitude span to be scaled by
  1/cos(lat); the visible ground also shrinks toward the poles, and on a wide canvas the
  screen reaches far past the window. The item was written before anyone had measured
  GlobeView's projection — evidence: `specs/TODO.md`, Done note "Pole-aware viewport cull"
  ("The item's premise was only half right")
  suggest: nothing further for the code (ticks 4 and 9 fixed it); it is here as the case
  for "Writing a queue item" in `.claude/commands/factory.md`.

### 2026-11-24 · curation pass · `knowledge/verification-limits.md` · first review

- [wrong] (checker) `CLAUDE.md`'s Commands table calls `qa:render` a "stall + console-error
  gate", but stalls never fail it by default: `--max-stall-ms` defaults to off, long frames
  go to `findings.warnings`, and the gate passes no `--baseline` — evidence:
  `scripts/qa/render_qa.mjs` `parseArgs` defaults and the freezes → `findings.warnings`
  push; `scripts/factory/gate.mjs` `plan()`
  suggest: "frame timing (advisory) + console-error / cell-cap / blank-canvas gate". The
  table is in `CLAUDE.md`, so this is an owner edit, not a curation edit.

### 2026-11-24 · curation pass · `knowledge/verification-limits.md` · second review

- [wrong] (checker) render gate / failed requests — Chromium's own "Failed to load
  resource: net::ERR_FAILED" (and HTTP 4xx/5xx) reaches Playwright's `page.on('console')`
  as type `error` for main-thread fetches, not for Worker fetches, so `render_qa.mjs` fails
  on any failed main-thread request. The previous curation pass treated the opposite as
  established — evidence: scratch probe with the repo's playwright-core and
  `findChromium()`; `render_qa.mjs` `page.on('console')`; `useTileStreaming.ts` `streamFor`
  `console.error`
  suggest: "A failed request from a Worker (tile and tier decode) is only a warning; a
  failed main-thread request (manifest, tile index, a lazy chunk, an inline-fallback
  decode) fails the gate through Chromium's own console error."
  *(Orchestrator's note: the first review said the reverse, from reading the
  `requestfailed` handler alone. The entry was withdrawn from the note. It should return
  only with a committed probe as its `check:` — one that aborts a main-thread request and
  a Worker request in a gate run and asserts which turns it red.)*
- [stale] (checker) `render_qa.mjs` `report.limitations` SwiftShader line — it still says
  stall detection transfers to any hardware ("a ${FREEZE_MS} ms+ frame is a freeze on any
  hardware"), against the Sprint 7 measurement that the stalls are SwiftShader's vertex
  pipeline — evidence: `PROJECT_STATE.md`, "What the render harness could NOT show — and
  why"
  suggest: change the line in `render_qa.mjs` (a code edit, not a curation edit).
- [stale] (checker) `docs/data.md` §4 — it says `verify_data.mjs` only bounds-checks
  lng/lat, but it now also asserts that r5 and r7 `lng/lat == H3 cell center`. Those tiers
  do not go through the reprojection, so the conclusion stands — evidence:
  `scripts/verify_data.mjs`, the checks named "lng/lat == H3 cell center (EPSG:4326, lng
  first)"
  suggest: add one sentence to §4.
- [missing] (checker) the complete list of what fails the render gate — a draft entry
  listing it was withdrawn because it left out `--max-stall-ms` (which fails a run when the
  flag is passed) and its heading was a title, not a claim — evidence: the
  `findings.failures.push(…)` calls in `scripts/qa/render_qa.mjs` `main()`
  suggest: do not enumerate; point to the calls, or generate the list from them.
- [missing] (orchestrator) what a scheduled run's "succeeded" status means — recollection
  of this session, not a record: the factory schedule fired on 2026-09-02, the runs that
  finished were recorded as succeeded, and none left a branch or a pull request. A draft
  entry was withdrawn because nothing in the repository recorded it before this change, and
  details of the recollection do not match what the repository does record (commit
  `eb353753` documents the schedule as running since 2026-08-30) — evidence:
  `PROJECT_STATE.md`, Sprint 8 "What the review found" (the outcome only: nothing landed
  after 2026-09-02)
  suggest: when a schedule is next registered, fire it once by hand, record the run's
  status next to `git ls-remote --heads origin <branch>`, and write the entry from that.

### 2026-11-25 · tick 15 · Wire the render gate into CI

Entries as the maker (two rounds) and the two checkers reported them; where more than one
agent flagged the same thing it is listed once with all of them named.

- [wrong] (maker, checker 1, checker 2) `scripts/qa/browser.mjs` pool lookup —
  `findChromium()` searches `PLAYWRIGHT_BROWSERS_PATH`/`/opt/pw-browsers` for
  `chromium-*/chrome-linux/chrome`, but the pool here, and playwright-core 1.62's Chrome for
  Testing builds, use `chrome-linux64/`. The pool branch never matches; local runs only
  work because the container sets `CHROME_PATH=/usr/bin/google-chrome`, and CI only works
  because the workflow sets `QA_CHROMIUM_PATH` — evidence: `ls /opt/pw-browsers/chromium-1243`
  → `chrome-linux64`; `node -e "import('./scripts/qa/browser.mjs').then(m=>console.log(m.findChromium()))"`
  → `/usr/bin/google-chrome`; `npx playwright-core install --dry-run --no-shell chromium`
  suggest: add `chrome-linux64/chrome` to the candidate list (a code item), and record that
  the binary in use is the one `report.browser.executable` names.
- [stale] (maker) `CLAUDE.md` CI line — "CI: `.github/workflows/ci.yml` (`verify` +
  `verify:data` + queue lint)" is wrong once this lands: there is also a `render` job
  running `qa:render --quick` — evidence: `CLAUDE.md`, "Commands", the "CI:" line;
  `.github/workflows/ci.yml` job `render`
  suggest: "CI: `ci.yml` — `build` (`verify` + `verify:data` + queue lint) and `render`
  (`qa:render --quick`, report + screenshots as artifact `render-qa`)". An owner edit.
- [stale] (maker, checker 1, checker 2) `knowledge/verification-limits.md`, "`verify:live`
  accepts a deployed manifest that has lost a tier" — this change fixes that — evidence:
  `scripts/verify_live.mjs` `tierSetProblems`; a manifest without r8 now exits 1 with
  `missing tier "r8"`, and HEAD's version passed it
  suggest: rewrite the entry: `verify:live` asserts the deployed tier set (lod, order,
  h3Res, tiled, cellCount) equals the checkout's `public/data/manifest.json`, so running it
  from a checkout whose manifest differs from the deployment fails by design; check:
  `scripts/verify_live.test.mjs`.
- [missing] (maker) the gate's path scoping does not cover `.github/workflows/**` or
  `scripts/verify_live.mjs` — a change to how CI runs the render gate never triggers the
  render gate locally, so an item like this needs its own headless run — evidence:
  `npm run gate -- --skip-render --dry-run` → only `queue lint` and `verify`;
  `scripts/factory/gate.mjs` `RENDER_PATHS`
  suggest: say so in the note on what each check can see.
- [missing] (maker) the proxy refuses the live Pages host, so `verify:live` cannot be run
  from this container at all — evidence:
  `curl -sS https://zeevmala.github.io/world-population-globe/data/manifest.json` →
  `CONNECT tunnel failed, response 403`
  suggest: an entry under "No local check sees what the CDN does": from an agent box here,
  only the deploy workflow's `verify-live` job can run it.
- [missing] (maker, checker 1, checker 2) the QA dev server's bind address —
  `ensureDevServer` started Vite with no `--host` while probing a literal 127.0.0.1. Vite
  binds whatever Node's lookup of `localhost` returns first, so on a host where that is not
  127.0.0.1 every headless harness dies at boot after 90 s. This sandbox maps `localhost`
  to 127.0.0.1 only and has no IPv6, so no local run could show it. That an Ubuntu runner
  resolves `localhost` to `::1` first is unmeasured — evidence:
  `node_modules/vite/dist/node/chunks/node.js` `resolveHostname`, `tryBindServer`;
  `cat /etc/hosts`; `node -e "require('net').createServer().listen(0,'::1')"` →
  `EAFNOSUPPORT`; a preload making `localhost` resolve to 127.0.0.2 (90,375 ms failure
  before the fix, ready in 868 ms after)
  suggest: an entry in verification-limits.md: "a green headless run here proves nothing
  about name resolution or IPv6; the harness binds and drives `DEV_HOST`, a literal", with
  `check: scripts/qa/server.test.mjs`; once an Actions run exists, record what its "dev
  server ready on" line shows.
- [missing] (maker) stopping a background server from a shell —
  `(cd dir && python3 -m http.server … &); echo $!` records the wrapper's pid, not the
  server's; a probe server outlived its `kill` and kept serving a deleted directory, which
  made a later control fail with a 404 HTML page — evidence: `pgrep -af http.server` showed
  the pid still alive after `kill $(cat srv.pid)`
  suggest: start it as `python3 -m http.server PORT --directory DIR &` in the same shell
  and check `pgrep` after the kill.

### 2026-11-30 · tick 16 · Factory eval scorecard — `npm run eval`

- [wrong] (maker, checker 1, checker 2) the item's centroid bracket "18 r4 + 9 r6 + 4 r8 = 31"
  — the data audit sampled r8 (|lng| > 170, |lat| > 60 or every 23rd cell); a full scan
  gives 9 for r8, 36 in all — evidence: `npm run eval -- --only=data`, detail of
  `data.centroid_off_edge` ("r8 9 of 32,957,699"); checker 1's independent
  `parquetReadObjects` pass over every r8 tile
  suggest: quote 36 (18 + 9 + 9); the queued centroid item was corrected in `4b9dd5a7`.
- [wrong] (maker) the item's tooltip bracket 0.506 — r5's pentagon `85300003fffffff` is worse
  (0.5053) than r4's (0.5064) — evidence: eval detail of `data.tooltip_area_ratio`.
- [missing] (maker, checker 2) gzip figures differ by tool — Vite's build report prints
  75.64 / 285.17 kB where Node zlib gives 74.8 / 283.0 for the same files, at any level —
  evidence: `npm run build` output vs `scripts/eval/measures/delivery.mjs`
  suggest: whoever quotes a chunk size says which tool measured it (`VISION.md`'s "~70 KB").
- [missing] (maker) `src/` cannot be imported from plain Node without a resolve hook — it
  mixes extensionless and `.ts` relative imports, so `scripts/bench/*` only work for files
  whose import chains happen to use `.ts` — evidence: `src/lib/lod.ts` imports
  `'./tierBands'`, `src/lib/tierPlan.ts` imports `'./footprint.ts'`;
  `scripts/eval/ts-hooks.mjs`.
- [missing] (checker 1) H3 edge length — the reviews used H3 v3's average edge table
  (22.606 / 3.229 / 0.461 km for r4 / r6 / r8), h3-js v4 `getHexagonEdgeLengthAvg` returns
  26.07 / 3.725 / 0.531; today's counts agree under both, but a "one cell edge" threshold
  should name which — evidence: checker scratch `r8off.mjs`; `docs/evals.md` now states v4.
- [missing] (maker, checker 1) the backdrop for any HUD contrast claim — HUD text sits over
  the data, so contrast must be computed over the ramp's brightest colour (`inferno(1)`),
  not the page background; the first cut read 6.26:1 where the design review measured
  1.8–3.75:1 — evidence: `scripts/eval/measures/ui.mjs` before and after (6.26 → 1.03:1).
- [missing] (maker, checker 2) HUD surfaces nest — `.hud-panel` (black/40) is overridden per
  component (ShortcutsDialog `bg-black/70` over a `bg-black/55` scrim, FirstRunCue
  `bg-black/60`), so a text's surface is its container's — evidence:
  `src/components/ShortcutsDialog.tsx`, `FirstRunCue.tsx`, `src/index.css` `.hud-panel`
  suggest: a rule for any measure: it must change when the thing its level-up names is
  changed, proved by a test that edits the input.
- [missing] (maker) the orchestrator commits `specs/TODO.md` while a maker is working, so
  HEAD moves mid-tick — anything a maker keys on HEAD (a scorecard's commit, a report's
  currency) shifts under it — evidence: `git log` of 2026-11-30, `6c1fddb3` → `4b9dd5a7`.
- [missing] (checker 3) pentagons in the tiled tiers — `scripts/eval/measures/data.mjs`
  skips r7/r8 for the tooltip factor on the claim that neither holds a pentagon; no
  committed check enforces it — evidence: checker scratch `pent.mjs` (`getPentagons(7|8)`
  → parent tile → membership): 0 and 0 on 2026-11-30
  suggest: have `verify:data` assert it.
- [missing] (checker 3) the eval's cold-cache runtime — "about four minutes" in
  `docs/evals.md` was measured with a cached `verify:data` result
  suggest: time `npm run eval -- --offline --full` on a fresh checkout and state it.
- [missing] (checker 2) where `scripts/**/*.test.mjs` are run — the `include` in
  `vitest.config.ts`; `npm test` picks them up.
- [owner] 2026-11-30 open — the loop contract's "a second FAIL → BLOCKED, stop". In tick 16
  the orchestrator sent a single narrow finding back a second time instead of blocking
  (`specs/TODO.md`, Done note of tick 16). Not ruled on: should the contract allow a
  third pass when every other criterion is met and the remaining finding is one defect
  with a stated fix, or should it have stopped?

### 2026-11-30 · tick 17 · Matte, view-attached lighting — column tops equal the legend

- [missing] (maker, checker) how deck/luma light the globe, and why mutating a light in
  place works — common space is c·256 (`project_globe_`); the phong light vector is
  `-directionalLight.direction`, normalized only at construction; extruded top normals are
  radial via `project_normal`, LNGLAT side normals skip that rotation; land (unextruded)
  and BitmapLayer are unlit; `getProjectedLight` returns `this`, `_getLights` runs per
  layer per draw, and luma's `UniformBlock._setUniform` copies and compares by value —
  evidence: `node_modules/@deck.gl/core/dist/shaderlib/project/project.glsl.js`,
  `effects/lighting/lighting-effect.js`, `directional-light.js`;
  `@luma.gl/core/dist/portable/uniform-block.js`;
  `@deck.gl/layers/dist/solid-polygon-layer/solid-polygon-layer-vertex-main.glsl.js`
  suggest: a "lighting on GlobeView" entry in the render-path notes, check
  `src/lib/lighting.test.ts`.
- [stale] (maker) `populationLayer.ts`, `buildPopulationLayer` JSDoc, last paragraph — still
  says "lit by the fixed directional sun"; that sun is gone
  suggest: "lit by a directional light", or point to `docs/architecture.md`.
- [wrong] (checker) the item's ocean base colour "(8,17,31)" — a rendered pixel under the
  old lighting; the constant is `OCEAN` = 8,18,33 — evidence: `lighting_qa.mjs` output
  "ocean base 8,18,33"; `src/layers/useGlobeLayers.ts`
  suggest: quote the constant, or say "rendered", when an item gives a colour.

### 2026-11-30 · tick 18 · Shaded-relief basemap, default on — the globe reads as terrain

- [stale] (maker) the item's premise colours — "ocean (3,7,12) against a page of (5,7,13)"
  predates tick 17's matte lighting; under it the flat sphere's ocean renders (8,17,32) —
  evidence: `scripts/qa/png.mjs` on the maker's `relief-fail-flat.png`
  suggest: quote a colour as measured after the last lighting change, with its commit.
- [missing] (maker) colour endpoints with no codec headroom — the item's shelf (11,24,42) is
  Y 0.00892 against its own "sea ≤ 0.009"; dither + JPEG q92 noise is about ±0.0012 Y, so
  the sea had to be held under 0.0080 — evidence: `encode_relief.py` docstring step 7
  suggest: in a texture item give endpoints as "≈" or bounds that leave headroom.
- [missing] (maker) the Terrain Tiles' sources and attribution — at zoom 4 every tile is
  GMTED2010 on land + ETOPO1 (Bed) at sea; joerd's attribution doc asks for both lines plus
  "Mapzen" for the hosted service — evidence: HEAD `x-amz-meta-x-imagery-sources` on all
  256 tiles; tilezen/joerd `docs/attribution.md`, read 2026-11-30
  suggest: a `docs/data.md` line for the relief source next to Black Marble's.
- [missing] (maker) a backslash inside a Playwright init-script template literal is eaten by
  the template, so `/\/basemap\//` became `//basemap//` — a comment — and the only symptom
  was a page error "Unexpected token 'return'" — evidence: the maker's first
  `basemap_qa` run
  suggest: a verification-limits entry: no backslashes in init-script strings (use
  `includes`), and read the page-error list after adding one.
- [missing] (maker, checker) rows for "Only a real machine can settle these": the relief
  texture magnified at r8 zoom, the land outline against the relief mesh, the hitch of
  switching relief ↔ night (a second 4096² upload).
- [missing] (checker) a deliberately blocked request always logs one browser-owned
  `console.error` ("Failed to load resource") even when the app only warns; `basemap_qa`
  filters it by text, a harness that counts every console error would go red — evidence:
  the checker's `basemap_qa` log, "console errors: 2 (the browser's own …)".
- [missing] (checker) headless, the first basemap fetch comes 20–23 s after the population
  layer first draws — the software rasterizer keeps the thread from idling, so the 2 s
  `requestIdleCallback` timeout is not what fires — evidence: `basemap_qa` cold load,
  "first fetch … at 29585 ms, population first drawn at 6671 ms"
  suggest: a worked example under "A headless step waits on app state".

### 2026-12-01 · tick 19 · Atmosphere on the real limb, and a hero sized to the viewport

- [stale] (maker, checker) zoom 1.3 as "the hero" — `scripts/eval/measures/delivery.mjs`,
  `tiling.mjs` and `scripts/qa/basemap_qa.mjs` hard-code it, and `src/lib/scales.ts` +
  `docs/architecture.md` calibrate column height against "the zoom-1.3 hero"; the app now
  opens at `heroZoom(canvas)` (2.17 on 1280×800, 0.59 on 390×844) — evidence:
  `src/lib/hero.ts`; the files named
  suggest: import `heroZoom` as `render_qa.mjs` does; say "calibrated at zoom 1.3 (the
  former fixed hero)".
- [missing] (maker) headless capture of the default view — the relief finishes loading
  after the overview paints, so a screenshot taken once the population layer has cells can
  catch the surface mid-change (745 spurious in-disc pixels in a first overlay diff); wait
  for `basemap.relief === 'ready'` (the status; `'loaded'` is the event). The CSS star
  twinkle means two full-page shots are never byte-identical — evidence:
  `src/lib/basemap.ts` `TextureStatus`; the maker's first vs second run
  suggest: a verification-limits entry under the render gate.
- [missing] (checker) GlobeView's limb radius is absolute pixels set by canvas height, zoom
  and latitude — `footprint.ts` `limbRadiusPx`, held to deck by `footprint.test.ts`
  suggest: a one-line entry for anyone sizing a screen-space overlay to the globe.
- [owner] 2026-12-01 open — the phone hero. Clear of the control rail (238 px disc on
  390×844, as shipped) or larger and partly under it (≈ 296 px, the item's rule)? —
  context: `specs/TODO.md`, Done note of tick 19; `HERO_RAIL_CLEARANCE_PX` in
  `src/lib/hero.ts`.

### 2026-12-01 · tick 20 · Binary geometry for the population layer — skip earcut and `_getPaths`

- [wrong] (maker, checker) the item's "one index template for 7-vertex hexagon rings" —
  the H3 cells that contain a pole wrap every longitude, are not convex in [lng, lat], and
  deck's earcut triangulates them differently (r4 `84f2939ffffffff`: stock
  `5,0,1,2,3,4,4,5,1,1,2,4`) — evidence: `src/lib/columnGeometry.test.ts`, "leaves the pole
  cells … to earcut"; the checker's fuzz of 1.92 M real hexagons (0 counterexamples among
  convex ones)
  suggest: any precomputed triangulation is held to the stock tesselator on pole and
  antimeridian cells; say "strictly convex CCW hexagons in [lng, lat]; earcut otherwise".
- [missing] (maker) deck internals are reachable only by filesystem path —
  `@deck.gl/layers` exports only ".", so `getSurfaceIndices`, `PolygonTesselator` and
  `h3-utils` can be imported by tests and benches via `node_modules/...` but not cleanly by
  app code — evidence: `node -e "console.log(require('./node_modules/@deck.gl/layers/package.json').exports)"`
  suggest: an item that names a deck internal plans for it.
- [missing] (checker) feeding `SolidPolygonLayer` binary data is a supported deck 9.3 path —
  `data.attributes.getPolygon = {value: Float64Array, size: 2}` with `_normalize: false`
  and `attributes.indices`; the size-2 accessor overrides the attribute's size 3; the
  tesselator adds `vertexPositions` to `data.attributes`; `DataColumn.getBounds()` returns
  null for it — evidence: `node_modules/@deck.gl/core/dist/utils/tesselator.js`,
  `dist/lib/attribute/data-column.js`, `dist/lib/layer.js` (`_setModelAttributes`)
  suggest: one entry in the render-path notes.
- [stale] (maker, checker) the render-path description — `docs/architecture.md` (four
  places) still says `PolygonLayer`; `scripts/qa/zoom_rebuild.mjs`'s header says "fill
  sublayer"; `populationLayer.ts`'s doc comment says "the fixed directional sun"
  (`CLAUDE.md`'s first line was corrected in this tick's commit).
- [stale] (maker) the eval `--check` baseline — `evals/scorecard.json` is pinned before
  ticks 17–19, so the delivery byte-size parameters fail `--check` for every tick until
  the scorecard is updated at the end of the run.

### 2026-12-01 · tick 21 · Stream a flight's destination from take-off

- [missing] (checker 1, maker) zoom nudges are flights — `zoomBy` sets `flyTarget` (420 ms,
  now `zoomOnly`), so any per-flight rule runs on every +/− click, where the camera starts
  inside the tier on screen — evidence: `src/store/useGlobeStore.ts` `zoomBy`; checker 1's
  probe (13/26 uncovered frames at Tokyo z9.1 → 9.8 on the first cut)
  suggest: an item that says "while `flyTarget` is set" names nudges explicitly.
- [missing] (checker 1, maker) `serve` publishes at once, with `settled` = the served key's
  tiles, whenever those tiles are cached — so serving the tier on screen any key but the
  camera's can drop it in the same frame — evidence: `src/data/useTileStreaming.ts`
  `serve`; `src/lib/tiles.ts` `tileSetCovers`; now in `docs/architecture.md` §3b.
- [wrong] (maker) "a user drag interrupts a flight and `landed` clears `flyTarget`" (the
  orchestrator's tick notes) — nothing on a drag calls `landed`; the tween overwrites the
  camera every frame until t = 1, so a drag during a search flight is overridden —
  evidence: `src/components/Globe.tsx`, the fly-to effect and `onInteractionStateChange`
  suggest: say "a target replaced or cleared (unmount, a newer `flyTo`)".
- [wrong] (checker 2) `docs/architecture.md` §3b, the new "Serving any key other than the
  camera's…" paragraph — with uncached destination tiles the old `settled` set is kept
  while loading, so the departure tier drops when the camera pans off it, not at take-off,
  and the fallback is the whole tier (mid), since r7 does not stream in flight —
  evidence: `useTileStreaming.ts` `serve`, the `put({...prev, status:'loading'})` branch;
  checker 2's scratch `probe.mjs` / `probe2.mjs`
  suggest: "during a search flight the tier on screen stops streaming; once the camera pans
  off its tiles the nearest loaded whole tier draws until the destination's merge covers
  the camera".
- [missing] (checker 2) a repeat search to the place already in view — `flightTween`'s
  non-moving path writes the live centre while the streams key on the target centre, so a
  drag during it re-serves at landing — evidence: `src/lib/flight.ts` `flightTween`;
  `src/lib/lod.ts` `streamView`
  suggest: treat a non-moving flight as `zoomOnly` in `streamView`.
- [stale] (maker) `scripts/eval/measures/delivery.mjs` still hard-codes the hero at zoom 1.3.
- [owner] 2026-12-01 open — search flights no longer stream the ground they cross, so a
  flight that starts in a tiled tier shows a whole tier during the pan (mid instead of r7
  for ~35 frames, Tokyo → Delhi). Keep (fewer requests, the landing arrives sooner) or
  let the departure tier follow the camera too? — context: `specs/TODO.md`, Done note of
  tick 21.

### 2026-12-01 · tick 22 · True cell area for every density number — tooltip, legend, encoding

- [stale] (maker, checker) `scripts/qa/lighting_qa.mjs`'s OCEAN probe — since the relief
  became the default (`b1b478b4`) `earth-sphere` is `visible: false`, so the probe captures
  0 px and always fails; TOPS and PAIR pass — evidence: `src/lib/basemap.ts` `basemapPlan`;
  the run's log "OCEAN mid-Pacific: 0 sphere px"
  suggest: switch to the flat basemap before that capture.
- [missing] (maker) stored centroids feed more than the cull — any per-cell model that reads
  lng/lat (the unit vectors) inherits the antimeridian defect; `849b5d7ffffffff`'s modelled
  area is 23 % off — evidence: `scripts/cell_density.test.mjs` header.
- [wrong] (maker) `docs/data.md` said `build_parents.py` output is byte-identical except
  `generatedAt` — the Parquet footer's `created_by` carries the DuckDB version, so a run
  under 2.0.1 rewrites every r5 / r7 file (11 bytes each) — evidence: `tail -c 120
  public/data/r5.parquet | strings`
  suggest: pin duckdb in the pipeline's requirements (docs corrected in this tick).
- [missing] (maker) the area constants — `H3_AREA_SCALE` is 1.206 (a floor) where prose says
  1.2066; measured true ÷ (cos³θ·mean) is 1.20654–1.20863 over whole tiers; pentagon ÷ mean
  is 0.5064 at r4 falling to 0.5046 at r8 — evidence: `tierFit.ts`; `verify:data` output.
- [missing] (maker) `build_parents.py` runs in this sandbox unchanged (duckdb 2.0.1, h3ronpy
  0.22.0, pyarrow; ~98 s); `h3ronpy.cells_area_km2` is vectorized and returns an arro3
  array that needs `pa.array(...)` — evidence: `pipeline/max_density.py`. DuckDB extension
  downloads (`spatial`, `h3`) are blocked here, so `build_lods.py` / `build_tiles.py`
  cannot run (orchestrator's probe, 2026-12-01).
- [missing] (checker) a scratch "copy" of the repo built from directory symlinks writes
  into the real tree — `scratchpad/repo/public` pointed at the real `public/`, and a
  checker's write there replaced `public/data/manifest.json` for a moment — evidence: the
  checker's verdict, tick 22
  suggest: scratch copies are real directories (symlink files, never directories, for
  read-only inputs); a checker never reuses a scratch tree it did not create.
- [stale] (checker) eval `data.tooltip_area_ratio` now divides a helper by itself (1 by
  construction) — evidence: `scripts/eval/measures/data.mjs`
  suggest: measure the hover path (`buildPopulationLayer`'s `onHover`) or retire it.

### 2026-12-01 · tick 23 · Antimeridian centroids — every tier's lng/lat gated against its H3 cell

- [stale] (maker, checker) `knowledge/verification-limits.md`, "`verify:data`'s bounds check
  does not catch a swapped lng/lat axis inside ±90° longitude … check: none" — now covered:
  every overview / mid cell, the r8 cells of the 234 tiles reaching |lng| > 169° plus every
  16th elsewhere, and r5 / r7 (1e-4°) are held to their h3-js centre; a systematic swap is
  caught at any longitude except near lat ≈ lng — evidence: `node scripts/verify_data.mjs
  --public=<a copy of HEAD's data>` → 3 FAILs (18 / 9 / 9)
  suggest: retitle the entry to the remaining gap (r8 is strided; the eval's
  `data.centroid_off_edge` is the all-cell scan) with `check: verify_data.mjs "stored
  lng/lat within one cell edge of its H3 centre"`.
- [wrong] (maker, checker) the item's cull example — `849a5d1ffffffff` is r4 at −9.21°, and
  the overview (71 k ≤ the 120 k cap) is never culled (`cullForView` returns `indices:
  null`), so r4 columns were never dropped; the cull drops misplaced cells only in mid and
  in tiled sets — evidence: `src/lib/lod.ts` `cullForView`; `scripts/antimeridian.test.mjs`
  suggest: tie a cull claim to a tier above the cap, e.g. `869b436f7ffffff`.
- [wrong] (maker) the tick brief's "the committed files were written by DuckDB v2.0.0" — the
  Kontur-sourced tiers say v1.5.3; only r5 / r7 say v2.0.0 — evidence: `SELECT created_by
  FROM parquet_file_metadata(...)` on HEAD's files.
- [missing] (maker) DuckDB 2.x `COPY (SELECT … FROM read_parquet(…)) TO … (FORMAT PARQUET)`
  writes columns REQUIRED when the statistics show no NULLs; every committed tier declares
  them OPTIONAL — go through an Arrow table to keep the schema, as `build_parents.py` and
  `repair_antimeridian.py` do — evidence: `parquet_schema` of such a COPY.
- [missing] (checker) a LEFT JOIN in a DuckDB COPY does not preserve insertion order (a
  plain scan does), so a lookup join in the builds makes rebuild bytes non-reproducible —
  evidence: the checker's scratch `order.py` (plain True, joined False, 3/3)
  suggest: an ORDER BY on a scan row number in `build_lods.py` / `build_tiles.py`; record
  it in `docs/data.md`.
- [stale] (maker) the eval's level-up line for `data.centroid_off_edge` still says to derive
  centroids from the H3 index now that the value is 0.

### 2026-12-01 · tick 24 · HUD legibility, legend truth and data disclosure

- [stale] (maker) `docs/data.md` §2 says the manifest's attribution string "is rendered by
  `src/components/Attribution.tsx`" — the component renders only the Kontur link, the
  license and the date; the upstream inputs now appear in "About the data" — evidence:
  `grep -n attribution src/components/Attribution.tsx`.
- [missing] (maker) ad-hoc headless screenshots time out (30 s) under SwiftShader while
  auto-rotate is on — stop rotation (`__globe.getState().toggleAutoRotate()`) and raise
  Playwright's default timeout before any capture — evidence: the maker's first run,
  "page.screenshot: Timeout 30000ms exceeded".
- [missing] (maker) `.hud-panel`'s `backdrop-filter` makes each panel a stacking context, so
  an absolutely positioned sibling declared before it paints under it (the invisible search
  magnifier) — evidence: `src/components/Search.tsx`, the icon's placement comment.
- [missing] (maker) the legend's width is fixed (`LEGEND_RAMP_PX`), so "no overlap at 1280
  and 390" is one layout, provable by one Node test — evidence: `src/lib/legendTicks.ts`.
- [missing] (checker) sampling real HUD contrast headlessly — `getComputedStyle(...).color`
  returns `oklab(... / a)` under Tailwind v4, so an rgba regex silently yields garbage; hide
  the text with an injected `color: transparent !important` and screenshot to get the
  composited (blurred) background. Over bright data the blur puts real contrast far above
  the static model's `inferno(1)` worst case (8.1 against 4.93:1) — evidence: the checker's
  scratch `probe.mjs` (nonsense 1.06–1.23) vs `probe2.mjs` (8.06–10.96).

### 2026-12-01 · tick 25 · Retry a failed whole tier; keep tiles off the worker decoding one

- [stale] (maker) the reviewer's routing probe (`scratchpad/swe/entry.mjs`) still prints
  `w0 w1 w0 w1` after the fix, because it calls `decode` with no cost hint — the app passes
  the manifest's bytes via `loadLod`.
- [missing] (maker) to measure a hook's decision from Node, extract it into a module that
  does not import the store — `src/store/useGlobeStore.ts` reads `window.innerWidth` at
  module load; Node's type stripping handles the rest (`scripts/eval/ts-hooks.mjs`).
- [missing] (checker) retry timers under headless SwiftShader — main-thread stalls delay the
  2 s / 4 s timers by 10–30 s at boot; a partial burst delayed past the 30 s cool-down is
  booked as a new burst and logs one extra `console.error` — evidence: the checker's
  `mid_fail.mjs` run (abort #1 at +12.3 s, #2 at +42.7 s with a second error; later bursts
  spaced exactly)
  suggest: verification-limits: retry spacing and per-burst error counts are reliable in
  Node (fake clock) only.
- [owner] 2026-12-01 open — the retry cost of a dead whole tier. The shared policy gives at
  most 3 attempts per ~36 s (51 in 10 min) while the view still wants the tier; if `mid`
  fails late in its download that is up to ~3 × 31 MB per cycle. A longer cool-down or
  fewer attempts for whole tiers than for 32 kB tiles? — context: `src/data/retryPolicy.ts`;
  `specs/TODO.md`, Done note of tick 25.

### 2026-12-01 · owner rulings on Sprint 11's open decisions

- [owner] 2026-12-01, verbatim: "about my decisions. Low density, no, The shaded relief and
  the globe vision should be visible only where the population has no columns, so the globe
  would appear more real. About number 2, okay. Number 3, okay. And 4 through 7, I didn't
  realize what you want, so we explained them." — context: the seven decisions listed at
  the end of Sprint 11 (`PROJECT_STATE.md`, "Level-up plan"; `specs/TODO.md` Backlog).
  The orchestrator's reading, to be confirmed with the owner before it is built:
  (1) low-density cells — "no" answers "should any cell be allowed to render darker than
  the land it stands on?"; and columns stay opaque: the relief is seen only where there is
  no column, never through one (so: a floor on the ramp's dark end, not fading or
  translucency); (2) relief strength — go louder, toward the encoder's 0.050 ceiling;
  (3) phone hero — "okay" is ambiguous between the two options and was asked again;
  (4)–(7) — not ruled on: the owner asked for them to be explained.

- [owner] 2026-12-02, chosen in a form — the cell-size wording: "True width" ("≈ 0.9 km
  cells" and so on for each level), not the provider's side-length names and not the area —
  context: `specs/TODO.md` Backlog, "OWNER DECISION … the cell-size wording".
- [owner] 2026-12-02, chosen in a form — search: "Search on Enter only", not
  search-as-you-type against public Nominatim and not a bundled gazetteer — context:
  `specs/TODO.md` Backlog, "OWNER DECISION … search-as-you-type against public Nominatim".

- [owner] 2026-12-02, chosen in a form — sparse cells: "Yes, that's it" to "no cell darker
  than the land (the darkest become a dim purple), keep every column solid, and show terrain
  only where there are no columns" — confirms the reading of the 2026-12-01 ruling: a floor
  on the ramp's dark end, no fading, no translucency.
- [owner] 2026-12-02, chosen in a form — the phone hero: "Larger" (≈ 296 px across on a
  390 px phone; the globe's right edge runs under the buttons), not the shipped 238 px disc.
- [owner] 2026-12-02, chosen in a form — search flights: "Keep fast landing" (download only
  the destination's detail; coarser ground for ~half a second mid-flight is accepted).
- [owner] 2026-12-02, chosen in a form — retrying a failed whole tier: "Gentle" (one retry,
  then wait a few minutes or until the user moves the map), not the tiles' persistent policy.
- [owner] 2026-12-01 — relief strength: "okay" to making it louder, toward the encoder's
  0.050 luminance ceiling (see the verbatim entry above).

### 2026-12-02 · tick 26 · Ramp floor above a louder relief

- [missing] (maker) the relief encoder's correction loop raised every land pixel of a
  failing block by 5 %; with the land reaching toward `MAX_Y`, blocks holding both a shadow
  and a bright slope alternated between too dark and over 0.050 and never converged — a
  louder retune needs the direction-aware correction now in `encode_bounded` — evidence:
  the maker's trace (one pixel flipping 0.0136 ↔ 0.0504 each pass).
- [missing] (maker) `basemap.ts` and `colorRamp.ts` cannot import each other —
  `INFERNO_MID_LUMINANCE` calls `inferno` at module load, so a cycle hits an uninitialised
  const; shared colour / basemap constants belong in `colorRamp.ts`.
- [missing] (maker, checker) Inferno's 8-bit output is not strictly monotonic in luminance
  at fine steps (a dip of 0.000217 Y at t ≈ 0.292, present before this tick) — a "strictly
  monotonic" criterion needs a step count or a rounding slack.
- [stale] (maker) the item's "at a 0.050 ceiling t0 is ≈ 0.30" — 0.321 with the 0.005
  margin, 0.306 without.
- [missing] (maker) putting a headless check on the flat basemap without a blocked request:
  `__globe.setState({basemap: {...was, relief: 'failed'}})`, then restore — only 'loading'
  triggers a fetch — evidence: `src/data/useBasemapTexture.ts`.
- [stale] (checker) the tick-22 inbox entry on `lighting_qa`'s OCEAN probe — fixed here.
- [missing] (checker) the decoded relief maximum has almost no margin (0.04995 against
  0.050) and only `qa:basemap` checks the browser's decoder
  suggest: target ~0.049 in the encoder, or re-run `qa:basemap` after any re-encode.
- [missing] (checker) counting column tops in a screenshot — near the limb most top-centre
  samples are occluded or edge-on, and raw pixel counts mix in sides and blends (62 by raw
  count, 0 once pixels are matched to the expected colour × the lighting factor)
  suggest: match the pixel to the expected colour before comparing it with the ground.

### 2026-12-02 · tick 27 · Phone layout pass

- [wrong] The item's Accept "bottom stack ≤ 150 px tall with the relief credit shown"
  contradicted its own Change list (second credit line inside "About the data"): the
  credit is not shown in the closed state. "Stack" was also ambiguous — panel extent
  (143 px) or distance from the screen edge (155 px). Phrase such criteria as "with the
  relief basemap loaded, its credit reachable on the panel" and "top of the topmost
  panel to the bottom of the lowest". Evidence: checker's results.json p390.hero.
- [wrong] "The legend overlaps zoom-out on 360 px with About open — pre-existing" is
  only partly true: HEAD's legend was ~288 px wide (title row), ~1 px of overlap; the
  fixed 296 px panel adds ~8 px. A phone legend's width should be bounded by the rail
  (W − 12 − 56), not the viewport (W − 24), if 320–360 px phones matter.
- [missing] Headless pick near the limb hits far-side columns that stick up past the
  horizon (a 1280 hero centred on 25° E returned a Florida cell, `8444a13ffffffff`).
  A "tap a populated cell" step should pick well inside the disc (distance < 0.8 r).
- [missing] `legendTicks.test.ts`' "no overlap" test is a floor check (overlap first
  appears below a 190 px ramp) and "spans the panel" restates constants — only the
  in-page measurement proves ramp width = panel inner width.
- [missing] Consequence of this tick, for the owner to see: on phones the basemap
  credit (ETOPO1 / GMTED2010 / Mapzen, or NASA Black Marble / GIBS) is inside "About
  the data", not on the closed footer. The data licence row (Kontur CC-BY) is always
  visible. The checker judged this adequate (public-domain sources; Mapzen asks for
  credit, not always-visible credit).

### 2026-12-02 · tick 28 · True cell width; search on Enter

- [missing] What the manifest's `approxKm` is was recorded nowhere: it is Kontur's
  product name, roughly the H3 edge length (22 / 8.5 / 3 / 1.2 / 0.4 km), not the width.
  Widths across flats are 45.21 / 17.09 / 6.459 / 2.441 / 0.9227 km (`hexWidthKm`).
  `src/lib/cellSize.ts` is the only place UI sizes are formatted.
- [wrong] The item's formatter rule "two significant figures" gives "≈ 0.92 km" for r8,
  not the required "≈ 0.9 km". The rule that yields every stated string is "2 s.f.,
  at most one decimal" — state it that way.
- [missing] The zoom ladder's labels sit in a 36 px (`w-9`) right-aligned column
  (`Controls.tsx` `ZoomLadder`); anything wider wraps at a space, which is why the
  ladder drops the "≈". Measured label widths 30–33 px at 1280×800.
- [missing] Headless interaction after a flight to r8 under SwiftShader: Playwright
  `press` / `click` time out at 30 s while r8 tiles stream on the main thread. Order
  UI steps before deep flights, or use `focus()` / `evaluate` with long timeouts
  (belongs in `knowledge/verification-limits.md`).

### 2026-12-02 · tick 29 · Gentle retry for a failed whole tier

- [missing] The ruling "one retry, then wait a few minutes or until the user moves the
  map" and the item's "at once when the plan key changes" do not say how often a move
  may restart a burst. Keyed on cull buckets (a sixth of the screen), a continuous pan
  gets one 2-attempt burst per bucket: 571 attempts in 10 min at instant failure, 100
  (≈ 3.1 GB) at 5 s late failures, 29 at 20 s — more than the old policy (~35) for a
  panning user. The still-view case went 51 → 4. Needs an owner decision: one burst per
  gesture, a minimum gap since the burst was spent, or accept. Evidence: checker's
  scratch `attack.test.ts`; `src/data/wholeTiers.ts` `want`.
- [missing] Wheel and +/- zoom do not stop auto-rotate (only a drag and `flyTo` do —
  `Globe.tsx`, store `zoomBy`), so any rule keyed on "not under auto-rotate" ignores
  those zooms: a user zooming on a rotating globe never counts as having moved the map.
  A settled canvas resize, conversely, changes the key and counts as a move.
- [missing] There was no named "the user moved the map" signal outside the render cull.
  `planMoveKey` (`src/lib/tierPlan.ts`) is now it: the cull bucket of the planned view
  (a flight's destination), null under auto-rotate.
- [wrong] The item quoted UI copy with a nominal size ("3 km detail"), which tick 28's
  scan test rejects. Queue items that quote copy should write `${label}` or the
  true-width label.

### 2026-12-03 · owner rulings after Sprint 11's close (form answers)

- [owner] 2026-12-03, form answers, verbatim (question → chosen option). Context: the
  open subjects listed at Sprint 11's close (`specs/TODO.md` Backlog; `PROJECT_STATE.md`
  addendum 2026-12-02).
  (1) "All the work is on the branch claude/vibrant-cori-r9sfg2, not on main … How should
  it get to main?" → "Open a pull request (Recommended)".
  (2) "How often may moving the map trigger a retry?" → "Once per 60 s (Recommended)" —
  at most one move-triggered retry burst a minute.
  (3) "Should zooming [wheel / +/- buttons] stop [auto-rotation] too?" → "Yes, stop it
  (Recommended)" — and a zoom then counts as a map move for retries.
  (4) "How should the sparse end look?" → "Greyer low end (Recommended)" — start the ramp
  from a lighter, less saturated tone so the bottom steps separate again; still never
  darker than the land; measure and show before/after.
  (5) "What should Escape do [to the search field after a dismissed search]?" → "Clear the
  field (Recommended)".
  (6) The 120 k cell cap → "I'll measure on my PC (Recommended)" — the factory prepares a
  one-command benchmark (120 k / 200 k / 300 k cells); the owner runs it on a real GPU
  and the numbers decide the cap.
  (7) "Which improvement groups should I queue next?" → all four, in this order: "Globe
  realism, Smoother tier changes, Phone and keyboard fixes, Housekeeping".
  (8) Thresholds that know the longitude → "Not now (Recommended)" — revisit after the
  GPU numbers.
  Not asked, so not ruled: whether a window resize counts as a map move (left as it is:
  it does not).

### 2026-12-03 · tick 30 · Move-triggered retry gap; zoom stops auto-rotate

- [wrong] The owner entry above says of a window resize "(left as it is: it does not)
  [count as a map move]". At that commit it DID count: `planMoveKey` went through
  `bucketKey`, which starts with `${width}x${height}`. Tick 30 made the move key
  canvas-free (fixed 1280×800 bucket in `tierPlan.ts`), so it no longer counts. The owner
  was told in session; not ruled. check: `src/lib/tierPlan.test.ts`.
- [wrong] "~100 attempts in 10 min under a continuous pan" (tick 29, Backlog): the cost
  depends on key cadence and failure latency — 300 with a key every 2 s and instant
  failures, 86 at 5 s late. Quote both. check: `scripts/eval/core.test.mjs` (`NoMoveGap`).
- [missing] deck.gl controller interaction flags: wheel → `isZooming` (+ `isPanning`),
  drag → `isDragging`, pinch → `isDragging + isZooming`, inertia → `isPanning` alone
  (`@deck.gl/core` `controller.js` `_onWheel`, `_onPinchStart`, `_onPanEnd`).
  check: `src/lib/autoRotate.test.ts`.
- [missing] GlobeView quirk: the auto-rotate rAF writes controlled `viewState` every
  frame and so overrides a controller transition — a wheel zoom on a spinning globe did
  not change the zoom at all (1.657 → 1.657) until the spin was stopped on `isZooming`.
- [missing] A +/- button flight raises no controller interaction state, so it stops the
  spin in the store (`zoomNudge`), as `flyTo` does; gestures all go through Globe's one
  `onInteractionStateChange`.

### 2026-12-03 · tick 31 · Greyer low end for the ramp

- [wrong] "Luminance monotonic non-decreasing over [0,1]" cannot hold exactly for an 8-bit
  ramp: HEAD dipped up to 0.0002 (one blue level), the greyer low end up to 0.00124 (one
  green level). Write the constraint as "L* before 8-bit rounding rises; drawn luminance
  dips by at most one 8-bit level". check: `src/lib/colorRamp.test.ts`.
- [stale] The "20.4" quoted for the bottom decade was plain, un-floored Inferno; the
  floored ramp measured 8.17.
- [missing] `src/lib/colorRamp.ts` now exports `cielab`, `deltaE76`, `densityLab`; there
  was no CIELAB helper in `src/` before (`ui.mjs` has OKLab only).
- [missing] `densityColor` runs once per cell on every re-cull; a per-call colour-space
  conversion costs ~13× (0.7 µs vs 55 ns). Ramp variants belong in a table built at load.
- [missing] The tier at a zoom depends on latitude (z5.9 → r5 at 13.5° N, mid at 52° N):
  a headless capture for a named tier must check `wantedIndex` or wait for `activeLod`.
- [missing] `scripts/qa/out/` is gitignored — an item that asks for owner-facing captures
  must say how they reach the owner.
- [missing] A `*/` inside JSDoc (e.g. "dL*/dt") ends the comment; Node's type stripping
  reports it as a TypeScript syntax error far from the cause.

### 2026-12-03 · tick 32 · GPU benchmark for the owner's machine

- [missing] Vite 8 / rolldown: a lazy chunk that statically imports modules already in
  the `Globe` chunk makes the bundler split them into a new shared chunk on EVERY load
  (Globe 949 → 717 kB + a 232 kB `tiles-*.js`), which also moves the eval's Globe-chunk
  measure. Lazy features reach Globe-chunk code by injection (`src/bench/deps.ts`).
  check: `npm run bench:gpu -- --chunks-only`; `src/bench/plan.test.ts`.
- [missing] `__globe` / `__deck` handles are DEV-only, so every headless tool drives the
  dev server; a production-build harness must run in-page code (the `?bench=gpu` pattern).
- [stale] `knowledge/verification-limits.md`, "Only a real machine can settle these":
  frame times at 120 / 200 / 300 k now have a one-command harness (`npm run bench:gpu`);
  point the row at it once the owner has run it.
- [missing] `npm run x -- --flag` under PowerShell passes `--` only because npm ≥ ~9's
  `npm.ps1` re-parses the command line; checked by reading the shim, never run on Windows.

### 2026-12-04 · tick 33 · sharper relief at city zoom

- [missing] AWS Terrain Tiles do not carry one surface across zooms: over the Greenland ice
  sheet zoom 6 is ETOPO1-only and ETOPO1 there is the *bed* model (bedrock), while zoom 4
  carries GMTED's ice surface. Same credit, different ground. Never take land/sea or tone
  from a finer zoom without holding it to the shipped `relief-4096.jpg`.
  check: `encode_relief.py --check` (`check_detail`: class on 1° blocks, cell mean, worst
  block, edge step); source per tile: the `x-amz-meta-x-imagery-sources` header.
- [missing] A check that derives its expectation from the same mask as the output is
  vacuous (the first `--check --detail-tiles` passed on sea-coloured ice). A new encoder
  check must be shown to FAIL on a known-bad output before it counts.
- [missing] Sharper relief shades mountains darker locally: per-cell mean offsets are small
  (p95 0.92, max 3.60 levels) while 0.25° blocks reach −17 (Alps) and per-1° edge segments
  12.55 — so never claim "no tone jump" from cell means.
- [missing] `cellsInView` is tested against deck.gl's own `GlobeViewport.unproject` (8 views
  incl. the antimeridian and a pole on screen) — the pattern for any new view-footprint logic.
- [missing] The permission classifier refuses makers `npm run gate -- --skip-render`; a
  maker runs eslint / vitest / tsc / vite build one by one and the orchestrator runs the gate.
- [wrong] The maker's first report: "GMTED2010 + ETOPO1 only, same as zoom 4" — right about
  the credit, wrong about the data.

### 2026-12-04 · tick 34 · limb shading

- [missing] deck.gl 9.3 fragment hooks carry no position (`FragmentGeometry` is `{uv}`;
  the `project` uniforms are vertex-only): a per-fragment effect on the globe passes
  varyings from `vs:DECKGL_FILTER_GL_POSITION`. In GLOBE mode `project.commonOrigin` is 0
  and `project.cameraPosition` is absolute common space — a deck upgrade changing either
  silently changes the shading. check: `src/lib/limbShade.test.ts` ("agrees with deck.gl
  GlobeViewport"); `node scripts/qa/limb_qa.mjs`.
- [missing] At the hero, land in the outer tenth of the disc is 11–14 % brighter than the
  centre's before any shading (Sahara centre vs rim lands), so a ring-vs-centre target
  includes the land itself; ask for shaded ÷ unshaded on the same pixels too.
- [missing] The relief's land/sea luminance split (land ≥ 0.0145) stops classifying once
  anything darkens the basemap — classify on an unshaded capture of the same view.
- [missing] `lighting_qa.mjs` measures column tops only at zoom 5, so it cannot catch a
  hero-zoom effect leaking onto the columns; the guarantee is that `population` carries no
  extension (checker: population-only frames identical with the shading on and off).

### 2026-12-04 · tick 35 · warm the next tier in idle time

- [wrong] The item's Accept (b) at r7: a first r7 entry cannot be warmed without a request
  ahead of its band (`lod.ts` `streamWanted`, "no early entry"; the swap happens on the
  render the tiles publish), and a re-entry leaves ~40 ms of JS that is deck.gl attribute
  fills, not cull or boundaries. A tiled-tier warming item must name first entry and
  re-entry separately. check: `node scripts/qa/tier_warm.mjs --runs 5`.
- [missing] On SwiftShader the long task that first draws a tier (~1 s) is nearly all
  `(program)` (raster), and the swap's JavaScript is a separate long task; raw longtask
  durations cannot measure a JS saving — profile the JS inside the long task
  (`tier_warm.mjs`).
- [missing] The dev server runs under React StrictMode, so `useMemo` work in the layer
  hook runs twice per render in every headless run on it.
- [missing] A function passed to `page.evaluate` more than once is inlined by V8 into
  Playwright's frame and vanishes from CDP CPU profiles; give it a fresh name per call.
- [stale] The item's "~230 ms of JS" at mid entry: 336–390 ms headless at Delhi (dev).
- [stale] `evals/scorecard.json` delivery baselines: HEAD already exceeds them after ticks
  30–34 (entry 76.2 vs 75.4 kB gz, Globe 286–288 vs 283.5), so `npm run eval -- --check`
  exits 1 on any diff until rebaselined. And `render.tier_entry_mid_ms` times the cold
  one-shot path, so it cannot show warming; its level-up text still recommends it.

### 2026-12-04 · tick 36 · a coarse whole tier at take-off

- [missing] A headless search flight's landing time is a threshold effect: the take-off
  frame is one software-raster task of ~1.55–1.95 s against the 1.6 s tween, so the flight
  lands on frame 1 if that task runs past ~1.62 s, else one frame (~650 ms) later — a
  SLOWER take-off frame lands EARLIER. Medians over a handful of runs swing ~450 ms on
  identical work. Compare the take-off frame's duration or JS self time, never the median
  landing time alone. check: `node scripts/qa/takeoff_tier.mjs --runs 7`.
- [missing] On SwiftShader a frame that gives the population layer new data costs 1.4–2.4 s
  of native `(program)` time (JS 66 of 2050 ms), so any extra tier swap delays everything
  queued behind it, including tile requests (posted after index.json parses on the main
  thread). A change that adds a swap reads as a time-to-detail regression headless
  whatever its JS costs; profile with CDP `Profiler` around the step.
- [missing] A dedicated worker's requests are not on the page's CDP `Network` domain;
  attach to the worker target (`Target.attachToTarget`) to read `initialPriority`
  (`takeoff_tier.mjs` `watchPriorities`).
- [stale] `scripts/bench/flight_sim.mjs` header and the eval's tiling measure: the loader
  now also requests `takeoffTier` per search flight; neither models it. `PROJECT_STATE.md`
  (Tiling item 4) and `evals/judgments.json` / scorecard still list this item as a level-up.
- [missing] `cellSize.test.ts` rejects "≈ 17 km cells"-style text even in comments; write
  true widths with decimals.

### 2026-12-04 · tick 37 · phone and search leftovers

- [missing] The HUD's layout now depends on pointer type as well as width and height
  (`desk` = ≥ 40rem and `(pointer: fine)`, `cramped` = sm and ≤ 56rem tall, `roomy` =
  ≥ 640×576). Shapes that fall between the variants still fail: touch at 640×900 and
  740×360. check: `node scripts/qa/hud_layout.mjs` — six canvases only, not in the gate.
- [missing] Headless touch: a Playwright context with `hasTouch: true` makes Chromium match
  `(pointer: coarse)`; `isMobile` is not needed; `launchBrowser` in `browser.mjs` cannot
  pass it.
- [missing] No script asserted HUD geometry before this tick: a 3 px readout/Help overlap
  at 1280×800 (About open + readout) sat unseen at HEAD. A layout script written by the
  maker asserts what it built — the checker's own sweep (26 viewports) found the gaps.
- [missing] The Search button is a focus target but handles no Escape, and `submit()`
  opens the list whether or not the field has focus (stuck list). Backlog.
- [stale] `legendTicks.ts` `LEGEND_PANEL_PX` comment: the panel is no longer fixed "at
  every viewport" (narrower under 376 px — `hudLayout.ts`).

### 2026-12-04 · tick 38 · keyboard route to a cell's value

- [wrong] The item's premise "looked up by H3 index of the view centre — no GPU picking
  needed". On `_GlobeView` the drawn columns sit ~0.5 km on the ground from JS
  `viewport.project()` (px offset doubles per zoom level, sign varies by place, unchanged
  with `elevationScale` 0; our geometry equals the stock tesselator), so from ~z9 the
  geographic cell is usually a neighbour of the drawn one. Anything "under the pointer /
  reticle" that must match the picture comes from a pick. Measured on SwiftShader only.
  check: `node scripts/qa/keyboard_cell.mjs` (keyboard vs real hover at 13 places).
- [missing] A maker's headless check that tests one deep-zoom place can pass by luck
  (Delhi z8.4 agreed); the checker's 16-views-per-zoom agreement table found the defect.
- [missing] deck.gl's event root is a Tab stop: mjolnir.js `KeyInput` sets `tabIndex = 0`
  on `.deck-events-root`, and the controller's `keyboard` defaults to true. The globe's
  Tab stop is `Globe.tsx`'s application wrapper; deck's root is set to −1 in `onLoad`.
- [missing] The "keeps no per-cell JS object" container test counts every object reachable
  from the container, so even a back-reference to its LodData breaks it; side data goes in
  a WeakMap keyed by the container.
- [missing] Whole-tier H3 columns are not sorted (overview, mid unsorted; tiles in load
  order): a lookup by H3 is a linear scan, 10–17 ms for a full miss on mid in Node.
- [missing] Headless limits: the 120 k cap cannot be reached from the UI with the
  committed data (only with `cap` lowered, as the GPU bench does); key-repeat / debounce
  timing cannot be tested on SwiftShader (a key press blocks > 1 s at mid / r8); a
  zoomed-in view's corner is globe, so "park the mouse in a corner" leaves a hover.
- [missing] Node-imported `src` modules need `.ts` import extensions all the way down.
- [wrong] Item wording "true cell width" for the readout: the tooltip shows exact area.

### 2026-12-04 · tick 39 · Globe chunk split; small fixes

- [wrong] Item part 3 (lighting_qa OCEAN capture on the flat basemap) was already done at
  HEAD (bf7e71ec). A queue part should be checked against the tree before it is queued.
- [stale] Unit-suite target "≤ 15 s" (tick 13) predates 300+ tests. ~70 s of test time
  over 3 workers on this 4-CPU box; the slowest tests are each the sole test of an
  invariant. Suggest ~25 s. `tierBands` LRU (4 canvases) thrashes when a test loops
  canvas-innermost — loop canvas outermost.
- [missing] DuckDB write order: a LEFT JOIN does not keep row order; `row_number() OVER ()`
  follows scan order (matched `file_row_number` on 3 M rows / 150 row groups / 4 threads,
  duckdb 2.0.1); a PARTITION_BY COPY keeps incoming order only if ordered by (partition
  key, row) AND `threads = 1`.
- [missing] Committed Parquet footers carry mixed duckdb versions (1.5.3 r8, 2.0.0 r5/r7,
  2.0.1 overview/mid) and 269 r8 tiles hold two descending h3 runs: no rebuild is
  byte-identical; verify by sums and cell sets, not bytes.
- [wrong] `delivery.hero_total_mb` followed the Globe chunk's dynamic imports and so
  counted gpuBench, which first paint never fetches.
- [wrong] `data.tooltip_area_ratio` compared one call with itself — always 1 — until this
  tick. Another vacuous check; a measure needs a case that makes it fail.
- [missing] React.lazy with no error boundary: a rejected chunk import unmounts the app
  and the rejection is cached. Lazy features use `lib/lazyChunk` + `useChunk`. Chromium
  does refetch a failed dynamic `import()` (measured).
- [missing] Under SwiftShader the Search field's 150 ms blur timer can fire seconds late;
  a headless "closes on outside click" check must poll. `first_use.mjs`' help-retry check
  is flaky for an unexplained reason (2 of 3 full runs) and waits on wall-clock.
- [wrong] `limbShadeExtension.ts` comment: in GLOBE mode `project_position` is absolute
  and `getOffsetOrigin` turns offset mode off, so `commonOrigin` is always 0 — both
  vectors are absolute; nothing is "right if that changes".

### 2026-12-04 · tick 40 · Curate the knowledge inbox (BLOCKED, second FAIL)

- [wrong] tick-38 inbox entry "whole-tier H3 columns are not sorted" — false. overview / mid
  are strictly descending by H3, r5 strictly ascending, r8 tiles descending (269 in two
  runs), r7 tiles mostly ascending. evidence: hyparquet scans of `public/data/*.parquet`
  and `tiles/**` by the maker and two checkers, 2026-12-04. A binary search works per
  tier; merged tile sets are in load order.
- [wrong] deck controller interaction flags, as curated twice: wheel `isZooming` +
  `isPanning`; pan `isDragging` + `isPanning`; `_onPanStart` / `_onPinchStart` `isDragging`
  alone; `_onPinch` `isDragging` + `isPanning` / `isZooming` (= `touchZoom`); drag inertia
  `isPanning` alone, but PINCH inertia `isPanning` + `isZooming` (`_onPinchEnd`);
  `globe-controller.js:139-140` forces `dragRotate` / `touchRotate` off, so no
  `isRotating` on the globe. evidence: `node_modules/@deck.gl/core/dist/controllers/`.
  A curator paraphrasing a handler got it wrong twice — quote the handler.
- [wrong] "Misplaced cells are dropped only in mid and in tiled sets": r5 (393,791 cells)
  is over the cap and is culled too (`src/lib/lod.ts` `cullForView`).
- [stale] Owner-ruling pointers: `docs/architecture.md`, `docs/evals.md`,
  `PROJECT_STATE.md` and four `src` / `scripts` comments cite `knowledge/INBOX.md`;
  a curation pass that moves rulings must leave a pointer or update them.
- [stale] `evals/judgments.json` and `PROJECT_STATE.md` still list "request a small
  covering whole tier (r5) at take-off" as a level-up; tick 36 did it.
- [missing] `pipeline/requirements.txt` says r8 tiles carry DuckDB 1.5.3; 2 of 12,761
  carry 2.0.1.
- [missing] A curation pass of 172 entries had 2 false sentences in ~63 spot-checks:
  the item-level FAIL for one entry stashes all of it. Accept (b) already says a wrong
  entry is withdrawn — the loop contract and the item disagree on what a FAIL means here.

### Owner rulings recorded before this file existed (not verbatim unless marked)

- [owner] 2026-08, verbatim from the session: "this site needs to be the best in the world,
  a cartographic benchmark … aim for a smooth rendering experience in all zoom levels …
  SOTA UX\UI … solid updated data" — context: the request that started the continuous
  factory; `PROJECT_STATE.md`, Sprint 7, paraphrases it as the "User brief". It is the
  standing answer to "is this good enough to ship".
- [owner] 2026-11-18 Option A — band the LOD tiers by on-screen cell size (a tier starts
  where its hexagon is ~3 px across), not Option B (keep the bands, patch the symptoms) —
  context: `specs/TODO.md` Backlog, "DECIDED 2026-11-18"; commit `cd75a71a`.
- [owner] 2026-11-23 permitted downloading the NASA Black Marble texture for the
  night-lights basemap — context: commit `36ca4bd5`.
- [owner] open — the 120 k cell cap against large canvases. Not ruled on: it needs frame
  times at 120 k, 200 k and 300 k extruded cells on a real GPU first — context:
  `specs/TODO.md` Backlog, "OWNER DECISION".
- [owner] by 2026-08-30 — a scheduled factory run never pushes to `main`; it works on a
  branch and merging stays with the owner — context: commit `eb353753`; `PROJECT_STATE.md`,
  "Iteration loop".
- [owner] 2026-11-30, verbatim from the session: "Let the software engineering team to
  perform a thorough code review and see if they can get better results in rendering and
  tiling, so that the globe would, that the information would appear more smoothly. In
  addition, let the data team to verify the information presented, and so it is up to date
  and accurate. Let the design, Carto, UI UX team align with the concurrent cartographic
  design of the factory, and last but not least, I want the globe to look better. Now it's
  like shiny. I want it to look more real, to have maybe a shape that is more authentic.
  meaning that it will be on an abstract level similar or mimicking a DTM or DEM model. try
  to add to the local factory evaluation eval status to each state or each category of the
  app. So you can have benchmarks, you can improve. So when you perform the review, grade
  each of the parameters and see at the end how you can level up those parameters." —
  context: the request that started Sprint 11. Two rulings in it: (1) the globe must not
  look shiny — it should read as real terrain, an abstract DEM/DTM; (2) the factory gets a
  graded evaluation per category of the app, kept as a benchmark to improve against.
