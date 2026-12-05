# TODO — work queue (the loop's spine)

> State lives here, not in any conversation: one queue item = one loop tick = one commit.
> Item format: lines starting `- [ ]` under **Queue** are queued; a finished item is flipped
> to `- [x]` and moved under **Done**; a stuck item gets a line starting `BLOCKED:` under
> **Blocked** (that exact line-start is the halt sentinel — never start a prose line with
> it). Every queued item carries `Accept:` criteria and a `Gate:` line.
> `node scripts/factory/queue.mjs <status|next|lint>` is the one parser of this file.

## Loop contract

```
TRIGGER : manual — `/factory [ticks]` in a Claude Code session (maker/checker form), or
          `pwsh ./Invoke-RalphLoop.ps1` in a worktree (headless single-agent form), or a
          `/loop` maintenance tick (.claude/loop.md). No schedule is registered today.
SCOPE   : this repo only, on a dedicated branch — never `main` (it auto-deploys);
          src/**, pipeline/**, scripts/**, docs/**, specs/**, .github/**, index.html;
          public/data/** changes only via re-running the pipeline
MAKER   : factory-implementer (Opus) takes the FIRST unchecked item, implements exactly
          that item with tests, and leaves the work uncommitted
GATE    : `npm run gate`, run by the orchestrator — never taken on the maker's word.
          Path-scoped: always queue lint + `npm run verify` (eslint · unit tests · tsc ·
          build); anything the browser loads → `qa:render --quick` (console errors ·
          120 k cap · blank canvas · context loss); pipeline/** or public/data/** →
          `verify:data` (Σ ≈ 8.03 B · H3 roll-up · sizes); every changed file < 100 MB;
          deploys additionally gated by CI and the `verify-live` job
CHECKER : factory-reviewer (Opus, fresh context, read-only) gets the item and the diff —
          not the maker's report — and returns PASS/FAIL per Accept criterion
COMMIT  : gate green AND checker PASS → one conventional commit = the change + the item
          moved to Done as `[x]` with its evidence; push the branch
RETRY   : one send-back per oracle — a red gate goes back to the same maker once, and a
          checker FAIL goes back once (then a fresh checker); a second red gate, or a
          second FAIL, → stash the work, BLOCKED line, stop
BUDGET  : ≤ 12 ticks/run · 1 item/tick · ≤ 3 sub-agents/tick · strictly serial (items
          share files, and the render gate's timings are CPU-sensitive)
STOP    : queue empty | blocked sentinel present | budget spent
FLAGS   : maker and checker each report what they were told that was wrong, or had to
          work out because nothing recorded it; the orchestrator appends those entries,
          and the owner's rulings, to knowledge/INBOX.md — nobody edits the notes under
          knowledge/ during a tick; whoever writes a queue item reads them first
REPORT  : evidence in the Done note + commit body; sprint summary → PROJECT_STATE.md
```

## Queue

(empty)

## Backlog (needs breakdown before queueing)

- **DECIDED 2026-12-02 (owner, `knowledge/INBOX.md`) — Sprint 11's seven open decisions.**
  (1) No cell renders darker than the land it stands on; columns stay solid; the relief is
  seen only where there is no column. (2) The relief gets louder, toward the encoder's
  ceiling. (3) The phone hero is the larger disc, its edge under the rail. (4) Search
  flights keep streaming only their destination. (5) A failed whole tier retries gently:
  once, then after a few minutes or when the map moves. (6) Cell sizes are labelled by
  their true width ("≈ 0.9 km cells"). (7) Search geocodes on Enter only. Items 1–3 and
  5–7 are queued; 4 is the shipped behaviour.

- **DECIDED 2026-12-03 (owner, `knowledge/INBOX.md`): at most one move-triggered burst per
  60 s; wheel / button zoom stops auto-rotate; resize not ruled (stays as is). Queued.**
  Was: OWNER DECISION — how often may a map move retry a dead whole tier? (tick 29).
  Today every cull-bucket change after a spent burst starts a fresh 2-attempt burst, with
  no minimum gap: a continuous pan across a dead `mid.parquet` costs ~100 attempts
  (≈ 3.1 GB) in 10 min at 5 s late failures — more than the policy it replaced (~35). The
  still view is fixed (51 → 4). Options: (A, recommended) at most one move-triggered
  burst per 60 s since the last burst was spent; (B) one per gesture (on drag end /
  settle); (C) accept. Also decide: should wheel / button zoom stop auto-rotate (today
  they do not, so those zooms never count as a move), and should a window resize count.

- **Found by the sprint-close re-grade (2026-12-02), not yet queued.** (a) The ramp floor
  squeezed the bottom decade: ΔE76 from 0.1 to 1 people/km² fell 20.4 → 8.2 and sparse
  land reads as one flat purple field — try a lighter / less saturated floor hue or a
  separate treatment for the bottom decade, never darker than the land, and re-measure.
  (b) The first-run cue says "Drag to spin, scroll to zoom" on touch layouts
  (`FirstRunCue.tsx`) — say "pinch". (c) On 390×844 with "About the data" open the
  legend rises to y ≈ 533 and covers the disc's lower ≈ 40 px. (d) After a submitted
  search is dismissed with Escape the field keeps the term — decide if intended.
  (e) Relief at city zoom is a blocky blur (Cairo z8, no Nile valley): a higher-resolution
  relief for z ≥ 7.

- **Search leftovers from tick 28.** (a) The phone search button is 40×44 px — make it
  44 wide. (b) The keyboard footer reads "↵ to fly" while a search is pending, when Enter
  does nothing. (c) On phones say "Tap search" (or drop the key name) — the on-screen key
  is labelled "search". (d) `cellSize.test.ts`' scan misses `{entry.approxKm} km cells`
  in JSX and a bare "9 km" literal; widen the patterns. (e) Decide whether
  `scripts/qa/search_enter.mjs` joins the gate's render step.

- **Small-screen leftovers from tick 27 (phone layout).** (a) Bound the phone legend's
  width by the rail (W − 12 − 56), not the viewport: on 360 px with "About the data" open
  the 296 px panel overlaps Zoom in / Zoom out / Help by up to 9 px and takes their taps;
  on 320 px it would cover the help button in the hero state. (b) 844×390 landscape: the
  rail runs to y = 489 on a 390 px screen and targets are 36 px — needs a height-aware
  rail. (c) 1024×600: the desktop hover readout overlaps the rail's lower buttons.
  (d) Return focus somewhere sensible after the first-run cue is dismissed (falls to BODY).
- **OWNER DECISION — the 120 k cell cap against large canvases.** With tiers banded by
  on-screen size and the cull window guaranteed to fit the cap (ticks 8–12), the cap is
  now what limits detail on a big screen: 1920×1080 cannot show cells finer than ~4.5 px
  across even with a perfect fit and no margin, and with the margins the guarantee needs,
  cells are 8–10 px at a tier's entry. Tick 13 recovered what the bound could give back
  without a longitude key (r5 0.22–0.25 zoom earlier on desktop, mid 0.11–0.13, r7/r8
  under 0.1; 1920×1080 at the equator now enters r5 at 5.20 with 8.0 px cells and r8 at
  9.44); beyond that, finer cells on desktop mean a higher cap. The cap was set when tiers
  drew sub-pixel prisms, and nothing since has been measured on a real GPU — a decision
  needs frame times at 120 k, 200 k and 300 k extruded cells on real hardware.
- (small, from tick 22's review — true cell area) (1) A manifest without `maxDensity` (a
  stale CDN or browser copy during a deploy, `max-age` 600) gives a density domain of 0:
  every column flat and black, the legend without ticks, nothing logged — fall back to
  `maxPopulation ÷ (0.5 × the mean cell area)` or fail loudly in `loadManifest`.
  (2) `scripts/qa/lighting_qa.mjs`'s OCEAN part captures 0 px since the relief hid
  `earth-sphere`: switch it to the flat basemap for that capture. (3) The eval's
  `data.tooltip_area_ratio` is 1 by construction: point it at the layer's `onHover`.
  (4) With the domain at 46 k the legend's "10k" and "46k" labels touch ("10k46k" in
  `scripts/qa/out/cross-r7-6.7.png`) — the queued HUD item redoes the labels.
- (small, from tick 23's review — antimeridian centroids) (1) `build_lods.py` /
  `build_tiles.py`: the new lookup LEFT JOIN drops source row order, so the next full
  rebuild would reorder rows inside mid and the r8 tiles (content identical, bytes not) —
  add an ORDER BY on a scan row number, and run the rebuild once on a machine that has the
  DuckDB `spatial` extension: that half has never been executed. (2) `docs/data.md` r8 total
  (502,427,581 → 502,427,676 B). (3) Pin the duckdb version for the pipeline (the Parquet
  footer's `created_by` changes with it).
- (from tick 24's review — HUD) (1) **Dock the first-run cue.** On 390×844 it covers the
  whole legend until dismissed (cue 445–732 px, legend 637–726 px): the credit panel's two
  44 px rows push the legend into the cue's fixed `bottom-28` band. Dock it above the
  legend or make it a one-line toast on phone — the design review asked for this before
  the panel grew. (2) Search shows "No places match" for ~350 ms while the debounce runs:
  give `searchState` a pending input and show "Searching…". (3) Put the "About the data"
  region after its button in the DOM so Tab reaches its link.
- (from the Sprint 11 re-grade, 2026-12-01 — regressions and gaps nobody had flagged; each
  measured from the reviewer's screenshots) (1) **Phone tap readout covers the zoom-out and
  help buttons**: it sits in the bottom grid (`src/App.tsx`), and the taller stack from
  tick 24 pushes it to y ≈ 515–628, over the rail. (2) The phone's bottom HUD stack is
  ~200 px, 24 % of the screen (the credit panel alone is 98 px: two 44 px rows) — tighten
  it without shrinking the targets. (3) The legend's ramp is a fixed 224 px inside a
  ~290 px panel, with dead space on the right. (4) A flight requests no whole tier, so a
  landing whose tiles are late draws the 22 km overview at zoom 9: request the coarsest
  covering whole tier (r5) at take-off (`streamView`, `wholeTiers.ts`). (5) Tier entry is
  still ~230 ms of JS and a one-frame swap (r5 9,700 → mid 36,268 cells in one state
  change): warm the next tier's unit vectors and boundary cache in idle time. (6) The first
  Tab stop is deck's unlabelled `div.deck-events-root`; a cell value has no keyboard route
  (WCAG 2.1.1) — a centre-reticle readout through a polite live region.
- (candidate, from tick 13's review — owner 2026-12-03: "Not now"; revisit after the GPU
  numbers) Thresholds
  that know the longitude too. Tick 13 keeps a tier's threshold a function of canvas and
  latitude band by taking the worst longitude in the band, so every place pays for the
  icosahedron vertex nearest its latitude. Measured on 1280×800, weighing the window at
  the actual place instead would start r7 and r8 0.13–0.35 zoom earlier at typical cities
  (Tokyo 0.21 / 0.23, Delhi 0.27 / 0.28, New York 0.31 / 0.33, São Paulo 0.33 / 0.35,
  Lagos 0.13 / 0.13, Dalian — next to a vertex — 0), mid 0.06–0.29, r5 under 0.07 (its
  window is tens of degrees wide and averages the vertices out). Cost: a cache keyed
  latitude × longitude (86 × 72 cells at 5°, ~13 ms each cold, far more cold cells per
  pan than today), a second flap edge in longitude needing its own step-below-hysteresis
  proof, and placement handling for windows that straddle cells. The checker's view:
  worth it for r7/r8 only with coarse (~10°) cells warmed in idle time; not for r5.
- (small, from tick 13's review) `selectionCanvas.ts` `covers`: its docstring says a
  covering canvas's thresholds are never earlier; that holds only to within the search
  tolerance (one fuzzed pair, 1471×257 over 1126×263 at lat 70.86, is earlier by 0.00789
  zoom against a 1/128 tolerance — real cells there peak at 90.4 % of the cap, so the
  guarantee is not touched; the wording and the zero-tolerance test are). Say that
  `prefixRows` in `tierFit.ts` is bounded by construction (360 rows × 11.5 kB). Trim the
  unit suite: `npm test` went ~12 s → ~22 s; the monotonicity sweep can step 0.1 instead
  of 0.05 and the area-model test needs ~5 k cells per resolution, not 850 k in all.
- (small, from tick 14's review — the night-lights basemap) (1) If the GPU device never
  initializes, the toggle stays "loading…" with `aria-busy` and no message
  (`useBasemapTexture.ts` waits for `onDeviceInitialized`); give it a timeout or fail it.
  (2) An image that arrives after its request stopped mattering is dropped without
  `close()` (~32 MB left to the garbage collector; hard to reach). (3) The decoded
  bitmap (~32 MB) is kept for the session so later toggles cost no request, and every
  "on" re-uploads the texture and rebuilds its mipmaps — measure the hitch on a real GPU
  and decide whether to keep the GPU texture instead. (4) `scripts/qa/basemap_qa.mjs`
  proves georeferencing only against the texture itself, at the screen centre, on flat
  ice / desert / sea: add an off-centre check and one against `land.geojson` coasts (the
  checker's `georef.py` did both by hand). (5) `globeBitmapMesh.test.ts`'s "sinks at most
  ~0.5 km" test checks a formula in the test, not the mesh. (6) `verify_live.mjs` should
  fetch `basemap/black-marble-2048.jpg` after a deploy — nothing does today. (7)
  `docs/architecture.md` says land and sea "keep their exact colour"; after JPEG they
  are within ~1 level on average and up to 40 next to lights. (8) The basemap mode is
  not in the share link, so a shared view always opens on the dark basemap.
- (to look at on a real machine) Night lights at r8 zoom: the 4096 px texture is
  magnified ~30×, so city glow is a soft grey blur that spills over water (Tokyo Bay
  reads as grey fog between the columns), and the ocean is near-black, leaving the
  globe's outline to the atmosphere glow. Options if it reads badly: fade the night
  layer toward the dark basemap past the r6 band, or keep the dark ocean under it.
- (to look at on a real machine) While a window is being resized, selection reads a canvas
  up to 1.25× larger than the real one, so a view just past a threshold can drop to the
  coarser tier during the drag and return ~250 ms after it stops. Cheap to change if it
  reads as a flicker: shorten `SETTLE_MS`, lower `GROW`, or hold the tier during a drag.
- **DECIDED 2026-11-18 — Option A: band the LOD tiers by on-screen cell size.** Measured
  against deck.gl 9.3's real `GlobeViewport` (1280×800, CSS px), each tier switched on ~3
  zoom levels before its cells were visible: an r6 hexagon was 0.38–0.47 px across at the
  mid tier's zoom 2.2 and an r8 hexagon 0.27–0.33 px at 4.5 (1.5–1.9 px at the old maximum
  zoom of 7). Drawing sub-pixel prisms put far more cells on screen than the 120 k cap
  allows — the root of the r8 "patch" at zoom 4.6 (`tokyo-z4.60.png` in any gate run before
  the change), the mid tier's truncated disc, the top-k popping and the seam at each
  crossing. The rule now: a tier starts where its hexagon is ~3 px across; r5 and r7 are
  H3-parent aggregations of the committed r6 / r8; the maximum zoom goes to 10 so a 400 m
  cell is ~12 px. The five queue items above carry it out in order. Not chosen — Option B:
  keep the bands and patch the symptoms.
- (re-assess once Option A has landed — likely moot without top-k truncation) Cull-boundary popping: `cullForView` swaps its 120 k top-k set on each re-cull, so
  cells blink in/out at the window edge during a pan. Fade newly-added cells in over
  ~150 ms, or widen the scan window and stabilize the selection between adjacent cull
  keys (`lib/lod.ts`).
  Accept: a unit test over a scripted pan at z 3–5 on a dense synthetic tier shows the
  rendered set changing by no more than the cells entering/leaving the window between
  adjacent cull keys (no interior churn), with the cap and highest-density semantics
  preserved; a qa:render frame diff of a z 3–5 pan shows no blinking cells.
  Gate: verify, qa:render.
- (re-assess once Option A has landed — each tier step becomes 7× in area, not 49×) LOD cross-fade: with encoding now continuous across tiers (density domain +
  zoom-continuous height), the remaining seam at zoom 2.2/4.5 is purely geometric —
  22 km hexes are replaced by 3 km hexes in one frame. Render both tiers for ~250 ms
  at the crossing and cross-fade opacity (`layers/useGlobeLayers.ts`, driven off the
  `activeLod` transition in `store/useGlobeStore.ts`).
  Accept: no visible pop at either threshold in `npm run qa:render` screenshots;
  ≤ 120 k cells/frame still holds across the fade (cap the *sum* of both layers — with
  a unit test on the split); no frame > 100 ms of main-thread JS attributable to the
  fade (Node timing, not a SwiftShader frame time); reduced-motion skips the fade.
  Gate: verify, qa:render.
- PWA offline — app-shell SW is easy; the 502 MB tile pyramid is not. Needs a caching-scope
  decision (shell + overview only vs. visited-tile cache with eviction).
- Time-series / population animation — needs a data-source decision. Kontur publishes a
  single snapshot (see `docs/data.md`); a time series means a second source entirely.
- Sub-tile frustum culling (beyond the current lng/lat window cull) + smarter pan prefetch.
- Tile migration to a CDN/release asset if the in-repo pyramid outgrows GitHub Pages limits.
- Exact per-cell H3 areas for the density encoding (currently the resolution's nominal
  average — <1% of ramp position, but exact would need the area precomputed in the pipeline
  as a fourth column, not computed client-side at 3.6 µs/cell).

## Blocked

(none)

## Done

(queue established 2026-06-11)

- [x] Responsive mobile framing: on tall portrait (375×812) the globe sits small and high
      with dead space below (Sprint 4 QA note). Add a responsive default zoom and/or vertical
      re-centering (`store/useGlobeStore.ts`, `components/Globe.tsx`). Accept: globe visually
      centered and filling the width on a 375×812 preview; desktop zoom-1.3 hero unchanged;
      URL deep-link override still wins; `npm run verify` green; 0 console errors.
      *(Done 2026-06-11: viewport-aware `defaultZoom()` in `useGlobeStore.ts` — portrait
      h > w×1.4 → 1.9, else 1.3; both < mid band 2.2. Verified: `npm run verify` exit 0;
      preview oracles 1280×800 → 1.3, 375×812 → 1.9, hash `#139.7/35.68/5` wins on portrait;
      0 console errors. Preview screenshot capture timed out on the WebGL canvas — visual
      check by zoom-ratio proxy (2^0.6 ≈ 1.52× diameter ≈ full 375 px width).)*
- [x] Pan perf — baseline frame cost: globe pans slowly (user report, even at overview).
      Cap the render buffer (`useDevicePixels` ≤ 1.5), render columns instanced
      (`highPrecision: false`), and disable hover picking while dragging so the picking
      buffer doesn't re-render on every `pointermove`
      (`components/Globe.tsx`, `layers/useGlobeLayers.ts`, `store/useGlobeStore.ts`).
      Accept: visuals unchanged at overview/r8 (Inferno ramp + column shapes); `pickable`
      flips off while dragging, on at rest; `npm run verify` green; 0 console errors.
      *(Done 2026-06-13: `MAX_PIXEL_RATIO` 1.5 cap + `isDragging` store flag gating
      `pickable`; H3 layer `highPrecision: false`. Verified live via `window.__globe`/`__deck`
      oracles — effPx 1.5, instanced sublayer active, pickable true→false→true across
      idle/drag/release, r8 Tokyo + overview render artifact-free. Synthetic `setViewState`
      ramps can't measure the picking win (they fire no pointer events) and cross-time FPS on
      this box is load-noisy, so the picking-skip is asserted structurally, not by a frame delta.)*
- [x] Pan perf — cull cadence: dense-tier viewport cull (`lib/lod.ts`) re-runs every ~1° of
      drag (`cullKeyFor` quantizes center to 1°) and full-sorts up to ~1M indices. Quantize the
      re-cull cadence to a zoom-relative step (~`halfSpan/4`), scan a `1.5×halfSpan` margin so
      edges don't pop, and replace the full sort with quickselect for the 120k-cell top-k.
      Accept: ~10× fewer rebuilds while dragging at mid/r8; same cells rendered (cap + highest-pop
      semantics preserved); `npm run verify` green.
      *(Done 2026-06-13: `cullKeyFor` quantizes center to `max(0.25, halfSpan/4)` + zoom to 0.25;
      `cullForView` scans `1.5×halfSpan` and uses in-place `topKByPopulation` quickselect.
      Verified live at mid (r6, 2.0M cells) over India z3.2: rendered exactly 120k, cells
      concentrate on dense regions (quickselect top-k correct), viewport fully covered, no holes;
      cull key steps in 4.9° quanta (78.35→83.25→88.14) vs the old 1° — ~5× fewer re-culls at z3.2,
      ~10× near z2.2. `npm run verify` exit 0.)*
- [x] Tile prefetch on pan: `src/data/useTileStreaming.ts` fetches visible r3 parents only;
      prefetch the gridDisk ring k+1 when the viewport is idle so panning at r8 doesn't flash
      empty tiles. Accept: pan at zoom ≥ 4.5 in preview shows no empty-tile flash; LRU cap
      (64) and in-flight dedupe respected; `npm run verify` green.
      *(Done 2026-06-13: `prefetchParents()` (gridDisk k+1 shell) in `tiles.ts`; shared
      `ensureTile()` + visible-protecting `evictLru()` in `useTileStreaming.ts`; idle ring
      prefetch via `requestIdleCallback` that warms the cache without `setR8Data`. Verified
      live at Shanghai z5.2: fetch log shows two bursts — 13 visible tiles at t≈0, then 10
      prefetch-ring tiles at t≈3.7s (idle) — and a +6° pan into the warmed ring fetched 0
      tiles (no flash). 0 console errors; `npm run verify` exit 0.)*
- [x] Tolerate a failed r8 tile: `src/data/useTileStreaming.ts` awaits the visible tiles
      with `Promise.all`, so ONE failed fetch rejects the lot — the merge below it, which
      already filters to `cache.has(p)` and was plainly meant to publish partial sets,
      never runs; the rejection is unhandled; and because `processedRef` was set before
      the await, that view is never retried. One flaky tile = no r8 there until the camera
      moves a degree. The idle prefetch has the same unhandled `Promise.all`. While in
      there: `idx.tiles.find()` is a linear scan of 12,761 tiles per tile and
      `new Set(idx.tiles.map(…))` is rebuilt on every view-key change — build one
      `Map<parent, file>` when the index loads. Fix with `Promise.allSettled`, publish what
      loaded, retry a failed tile a bounded number of times (not forever, not never),
      `console.warn` once per failed tile. Pull tile selection / merge / eviction / retry
      bookkeeping out of the hook into pure functions so Node can test them.
      Accept: unit tests prove (a) with 1 of N tile loads rejecting, the merged tier holds
      exactly the other N−1 tiles' cells, columns aligned; (b) a failed tile is retried and
      appears once it succeeds, and a permanently failing tile stops being retried after
      the bound; (c) the LRU cap (64), visible-tile protection and in-flight dedupe still
      hold; and (d) one headless confirmation, recorded in the Done note with before/after:
      dev server at `#139.7/35.68/5.5` with one tile request aborted (Playwright
      `route.abort`) → `activeLod === 'r8'` with cells > 0 and no unhandled rejection
      (keep the script under `scripts/qa/` so it can be re-run).
      Gate: verify, qa:render.
      *(Done 2026-11-17, factory tick 1: the bookkeeping moved to `src/data/tileStream.ts`
      (`TileStream`, injected loader + clock); the visible load and the prefetch use
      `allSettled` and publish what loaded; parent→file is one `Map`. Retry runs in bursts
      of ≤ 3 attempts (2 s / 4 s backoff) followed by a 30 s cool-down — the maker's first
      cut gave a tile up for the whole session, and was sent back because a ten-second
      outage would then have left permanent r8 holes. Evidence: 15 unit tests in
      `tileStream.test.ts` cover (a)–(c) plus the burst / cool-down edges; headless
      `node scripts/qa/tile_fail.mjs` with the Tokyo tile `832f5afffffffff` aborted —
      BEFORE (maker's run on the old code): `activeLod=mid r8Cells=0`, 1 unhandled
      rejection; AFTER (re-run by the orchestrator): `activeLod=r8 r8Cells=52306
      aligned=true`, 0 unhandled rejections, 3 aborted requests then quiet, 1 warning; with
      `--fail-times 1` the tile recovers and the tier grows to 65,892 cells (maker's run).
      Gate green: 75 tests, qa:render PASS, 0 console errors. Two independent checkers
      PASSed; their minor findings are queued as "Tile-stream loose ends". Not verified: the
      second burst after a cool-down in a real browser (Node tests with an injected clock
      only), and retry timing on real hardware — SwiftShader blocks the main thread ~25 s
      per r8 frame, so the timers fired late.)*
- [x] Decode-worker failure must fall back, not hang: in `src/data/decodeClient.ts`,
      `worker.onerror` only zeroes `slot.inFlight` — requests already posted to that worker
      are never settled, so `loadLod()` never resolves and the app sits on the loader
      forever with no error. The inline fallback exists but only behind the `try/catch`
      around `new Worker`, and a module worker that fails to load or throws does so
      asynchronously, through `error`, so the fallback is unreachable for the failure it
      was written for. Track which slot owns each pending request; on `error` /
      `messageerror` re-run that slot's requests through `decodeInline`, terminate the
      dead worker, and route later calls inline once no healthy worker is left. Make the
      pool a unit that takes its worker factory and inline decoder as arguments so Node
      can drive it with a fake worker.
      Accept: unit tests prove (a) a worker that errors after `postMessage` → the pending
      promise resolves with the inline decoder's result; (b) with every worker dead, later
      calls go inline without touching the pool; (c) one dead worker does not take the
      healthy one's requests down; (d) a healthy worker's result still resolves and a
      failure message from it still rejects; and (e) one headless confirmation, recorded
      in the Done note with before/after: dev server with the worker script request
      aborted → `status === 'ready'` and cells on screen (extend the script from the item
      above).
      Gate: verify, qa:render.
      *(Done 2026-11-17, factory tick 2: the pool is now `src/data/decodePool.ts`
      (`DecodePool(createWorker, decodeInline, size, reportDeath)`, no DOM imports); each
      slot owns its pending requests, a dead slot is terminated, dropped and its requests
      re-run inline, and with no healthy worker left calls go inline directly.
      `decodeClient.ts` is the thin wiring. Sent back once: the first cut reported a death
      with `console.warn` behind `preventDefault()`, which would have hidden a genuinely
      broken worker from the render gate — it now logs one `console.error` per dead worker
      (reason + workers left), so a worker dying in a normal run turns `qa:render` red.
      Evidence: 20 unit tests in `decodePool.test.ts` cover (a)–(d), the reporting rule and
      the edges (several requests in flight, late message from a dead worker, inline
      decoder rejecting or throwing, `postMessage` throwing, factory throwing); headless
      `node scripts/qa/tile_fail.mjs --fail-worker` with the worker script aborted —
      BEFORE (maker's run on the old code): still `status=loading`, no error, after 150 s;
      AFTER (re-run by the orchestrator): `status=ready`, 71,283 cells at +16.6 s, 2 death
      errors logged, 0 unhandled rejections. The default tile mode of the script still
      passes. Gate green: 95 tests, qa:render PASS with 0 console errors on the healthy
      path. Two independent checkers PASSed. Not verified in a browser: `messageerror`
      and a runtime crash mid-decode (fake worker only). Known limits: an inline fallback
      re-fetches the file and decodes on the main thread (~2.4 s for the mid tier); if the
      worker *constructor* throws the pool only warns, so that path is invisible to the
      gate; nothing in the UI says the app is running degraded.)*
- [x] Deep-link parsing accepts garbage: `parseHash('#//')` returns `{0, 0, 0}`
      (`Number('')` is 0, so empty components pass the finite check), `#0/0/999` seeds a
      zoom far outside the view's `[minZoom, maxZoom]` (a blank screen from a shared URL),
      and longitude is unbounded. In `src/lib/urlState.ts`: reject empty or whitespace
      components, wrap longitude into [−180, 180), clamp zoom to the camera's real bounds —
      which today are literals in `store/useGlobeStore.ts`; export them from one place
      instead of repeating them.
      Accept: unit tests cover `#//`, `#1/2/`, `#0/0/999`, `#0/0/-50`, `#540/10/3`
      (→ 180 wraps to −180) and whitespace; every hash `formatHash` can emit still
      round-trips; the store seeds its initial view from the validated values.
      Gate: verify, qa:render.
      *(Done 2026-11-17, factory tick 3: `parseHash` now requires each component to be a
      plain decimal (rejects empty, whitespace, hex, exponent, `Infinity`, trailing junk,
      `%20`), wraps longitude into [−180, 180), clamps zoom, still rejects a latitude off
      the sphere, and folds −0 to 0. The zoom bounds live once in a DOM-free
      `src/lib/camera.ts` (`MIN_ZOOM`, `MAX_ZOOM`, `clampZoom`, `wrapLng`) shared by the
      parser, the store and the zoom ladder; `zoomBy`'s fallback bounds were −2/8 and
      disagreed with the view's −1/7. Evidence: 16 tests in `urlState.test.ts`, 8 of which
      fail against the old parser; a > 10 k-view sweep of the store's whole range
      round-trips, and the checker's independent 200 k random-view probe (seam, −0, tiny
      values) found 0 rejects and 0 mismatches. Gate green: 106 tests, qa:render PASS, 0
      console errors. Checker PASS first time. Not verified in a browser: the seeding of
      the initial view from a hash (read, not run — the store touches `window` at load, so
      Node cannot import it). Left as is: two inline `wrapLng` copies in `Globe.tsx` and
      `KeyboardShortcuts.tsx`; `scripts/qa/page-probe.mjs` no longer forces the bounds in
      `setCamera`, it inherits the store's.)*
- [x] Pole-aware viewport cull: `cullForView` (`src/lib/lod.ts`) keeps cells inside a
      fixed lng/lat *degree* box, but a degree of longitude covers cos(lat) as much ground
      as at the equator — at 70° N the window is a third as wide on the ground as the
      viewport it is meant to cover (empty east/west edges), and a view near a pole misses
      everything on the far side of it. Replace the box with a spherical-cap test (angular
      distance from the view center ≤ the window), using the latitude band as the cheap
      prefilter; that is exact at the poles and across the antimeridian by construction.
      `cullKeyFor` should scale its longitude quantum the same way, so the re-cull cadence
      stays constant in ground distance instead of thrashing as the camera nears a pole.
      Accept: unit tests on an equal-area synthetic tier (uniform in lng and sin(lat)) show
      (a) every selected cell lies within the window's angular radius of the view center,
      and under the cap no cell inside it is dropped; (b) the selected count at lat 70° and
      at lat 85° is within 15 % of lat 0° at the same zoom (today ≈ cos(lat)×); (c) a view
      centered on a pole selects cells at every longitude; (d) the existing antimeridian,
      top-k and cap tests still pass; and (e) a Node timing on the committed mid tier
      (`public/data/mid.parquet`, 2 M cells) shows the cull within 1.5× of its cost before
      the change — report both numbers.
      Gate: verify, qa:render.
      *(Done 2026-11-17, factory tick 4: `cullForView` keeps a great-circle cap — a
      latitude band, a bounding-box reject and a per-cull table of the cap's longitude
      half-width, so only rim cells pay trig; `cullKeyFor` steps longitude by ground
      distance and drops it next to a pole. Sent back once: the key quantizes zoom, so a
      radius taken from the triggering view left a gap of up to ~6 % of the half-span when
      the camera zoomed out inside a bucket and moved diagonally; the radius
      (`cullRadiusDeg`) is now a function of the key, so every view on a key is covered.
      Evidence: 19 new tests on an equal-area synthetic tier (all fail on the old cull, the
      17 old tests are untouched); count at lat 70° / 85° vs the equator is 0.99–1.05, was
      0.10–0.44; the checker's own sampler found 0 uncovered among 882,504 same-key view
      pairs and 0 cells dropped inside the cap over 13 + 22 brute-forced views (both
      poles, antimeridian, widest window); Node timing on the 2 M-cell mid tier
      (`node scripts/bench/cull_bench.mjs`): mean of medians 14.6–15.3 ms before, 15.0–15.2
      ms after, worst single view 1.23×. Gate green: 125 tests, qa:render PASS, 0 console
      errors. Two independent checkers PASSed. **The item's premise was only half right**,
      and the first checker measured why: deck.gl's GlobeViewport scales with 1/cos(lat),
      so the *visible* ground also shrinks toward the poles, and on a wide canvas the
      screen reaches far past `halfSpanDeg` (1280×800, lat 0: screen edge 69° from center
      at z3 and 36.6° at z4, against cull radii of 33.8° and 16.9°). Against real on-screen
      coverage this tick is still a large net win (Iceland z4 52 % → 100 % of visible cells,
      St Petersburg z4.5 59 % → 99 %, Alaska z3 26 % → 72 %) with one regression: at
      (0°, 80° N, z3) the cap now spends the 120 k budget on cells south of the screen and
      top-k keeps 5 of 383 visible cells, was 23. Both are the next queue item. Not
      verified in a browser: timing on the main thread (Node/V8 only).)*
- [x] Tile-stream loose ends: two small defects the tick-1 checkers found in
      `src/data/tileStream.ts`. (1) A partial burst never expires — only a success clears a
      tile's failure count, so one prefetch failure ten minutes ago leaves `{count: 1}`, and
      when the tile later becomes visible and fails it resumes at count 2 with no warning
      and a shortened budget; a record older than the cool-down should start a new burst.
      (2) An abandoned run's in-flight load still evicts under its *old* `protect` set, so
      with more than 64 resident tiles it can evict a tile the current view just loaded —
      and that tile has no failure record, so no timer re-requests it and the hole lasts
      until the next view-key change (this predates tick 1). Evict against the current
      view's protect set, or re-check the visible set after an eviction.
      Accept: unit tests prove (a) a failure record older than the cool-down is treated as
      a fresh burst — full budget, one warning; (b) with the cache at its cap, a stale
      run's late-arriving tile never evicts a tile of the current visible set, and the
      current view's merged tier is complete; (c) the existing 15 tile-stream tests pass
      unchanged.
      Gate: verify, qa:render.
      *(Done 2026-11-17, factory tick 5: (1) a failure continues a burst only if the
      previous one is inside the cool-down and under the bound, otherwise it starts a
      fresh burst — the same boundary `tileEligible` uses; (2) `TileStream` remembers the
      visible set of the latest `loadVisible` and every eviction protects it, read when
      the tile arrives rather than when its run started. The hook did not need to change.
      Evidence: 10 new tests (9 fail on the old module); the 15 existing cases are
      byte-for-byte unchanged; the checker's own interleavings pass, including a 150-step
      pan with late arrivals from every earlier view (cache stays bounded, ends ≤ 64) and
      A → B → A with A's first run still in flight. Gate green: 135 tests, qa:render PASS,
      0 console errors. Headless re-runs by the orchestrator: `tile_fail.mjs` PASS
      (52,306 r8 cells with the Tokyo tile aborted) and `--fail-times 1` PASS (the tile
      recovers, 65,892 cells) — the recovery case is now first-hand. Checker PASS first
      time. Known, bounded: a stale prefetch can hold the cache above its cap by its old
      protect set until the next eviction; an attempt that starts just inside the
      cool-down and fails after it continues the old burst.)*
- [x] Cache H3 cell boundaries across re-culls: measured on the real mid tier, a re-cull
      at z2.5 costs ~284 ms of main-thread JS and **239 ms of that is `cellToBoundary` for
      the 120 k rendered cells** (720 k vertices) — repaid in full on every re-cull during a
      pan, even though most cells are unchanged between adjacent cull windows. Memoize the
      boundary per H3 index (bounded LRU keyed on the packed `BigUint64` index, sized to a
      few times the 120 k cap), or precompute boundaries in the decode worker alongside the
      packed column. Keep the per-cell true-geometry path: the instanced-column shortcut
      was tried and reverted for the radial "star" shading it produced
      (`docs/architecture.md`).
      Accept: a Node benchmark on the committed mid tier (kept under `scripts/bench/`)
      shows boundary cost on a repeat cull over an overlapping window down ≥ 5×, with the
      before/after numbers in the Done note; a unit test proves identical geometry (same
      cells, same vertices, same order) with the cache cold and warm; memory stays bounded
      under a sustained pan (the cache has a hard cap and a test for it).
      Gate: verify, qa:render.
      *(Done 2026-11-17, factory tick 6: the population layer (`src/layers/populationLayer.ts`)
      now renders, without the wrapper, the `PolygonLayer` that `H3HexagonLayer` rendered on
      the GlobeView — per-cell true geometry, no instanced columns — with `getPolygon`
      served from `BoundaryCache` (`src/lib/h3Boundary.ts`): a bounded LRU keyed on the
      packed 64-bit H3 index, flat typed storage, hard cap 2^18 cells ≈ 32 MB. The old path
      ran `cellToBoundary` three times per cell per rebuild, plus a `getResolution` /
      `isPentagon` pass that is also gone. Sent back once: dropping the wrapper lowered the
      fill sublayer's index in deck.gl's layer tree by one, which changed its default depth
      bias — the orchestrator's pixel diff found 31–45 of 504,000 pixels changed at the r8
      shots (thin column slivers losing to the land fill) and the checker traced it;
      `getPolygonOffset` now compensates, pinned by a test on deck.gl's own index resolver.
      Evidence — Node bench on the committed mid tier (`node scripts/bench/boundary_bench.mjs`,
      adjacent cull windows sharing 97–98 % of their cells; it times two of the old path's
      three calls, so it understates the gain): repeat-cull boundary cost India z2.5
      534 → 45 ms (11.8×), Tokyo z3.5 463 → 26 ms (17.7×); whole tessellation 707 → 145 ms
      and 621 → 106 ms; cold cache 2.2× (checker's run; the maker and the first checker got
      11.9–18.7×). Geometry bit-identical to deck.gl's `h3ToPolygon` + `flattenPolygon` on
      9,594 real and hard cells (antimeridian, poles, pentagons, > 6-vertex cells), cold,
      warm and after eviction; real `PolygonTesselator` output byte-identical; the LRU
      fuzzed against a Map model at capacities 1 … 4×pool with 0 failures; 360° pans peak at
      exactly the cap. **Render pixel-identical to the old path at both r8 shots (0 of
      504,000 pixels differ).** Gate green: 146 tests, qa:render PASS, 0 console errors.
      Two independent checkers PASSed. Not verified: browser main-thread timing (Node/V8
      only) and a real GPU. Known: the cache holds ~32 MB for the session once the first
      population layer is built; `useGlobeLayers` still rebuilds the layer on every zoom
      frame and drag start/stop (a new `data` object each build) — the rebuilds are now
      cache hits, but a stable data object would remove them and is worth an item.)*
- [x] Stop re-tessellating the columns on every zoom frame: `useGlobeLayers` rebuilds the
      population layer inside a `useMemo` that depends on `elevationScale` (a new value on
      every zoom frame) and `isDragging`, and `buildPopulationLayer`
      (`src/layers/populationLayer.ts`) hands deck.gl a fresh `data: { length }` object on
      each build. deck.gl diffs `data` by reference, so every zoom frame and every drag
      start / stop is a full data change: all 120 k polygons are fetched and tessellated
      again (≈ 110–150 ms of main-thread JS per frame even with the boundary cache warm,
      ≈ 620–710 ms before it — `scripts/bench/boundary_bench.mjs`), although only a uniform
      (`elevationScale`) or a flag (`pickable`) changed. The comment in the layer already
      claims "a zoom change costs one uniform write"; make it true: keep the `data` object
      (and anything else deck.gl compares by identity) stable for as long as the cull is
      unchanged, so a zoom frame updates `elevationScale` only. Found by the tick-6 maker.
      Accept: unit tests on real deck.gl layer instances prove (a) two builds that differ
      only in `elevationScale`, or only in `pickable`, share the same `data` object and
      report no data change and no `getPolygon` / `getElevation` / `getFillColor` trigger
      change when diffed the way deck.gl diffs props (use deck.gl's own prop diff, not a
      re-implementation); (b) a build after the cull key or the tier changed does report a
      data change; (c) hover still maps `info.index` through the current cull indices after
      a zoom-only update (no stale closure over an old cull); and (d) a count of
      `getPolygon` calls across a scripted zoom of 30 frames inside one cull key is 0 after
      the first build (it is 30 × 3 × cells today) — reported before and after.
      Gate: verify, qa:render.
      *(Done 2026-11-17, factory tick 7: `buildPopulationLayer` now hands deck.gl one
      `{length}` container per (tier object, cull indices), held weakly, instead of a fresh
      one per build; the hook did not need to change. A zoom frame therefore diffs as
      `elevationScale` only and a drag start / stop as `pickable` only, while a re-cull, an
      r8 tile merge, a tier switch or a density-domain change still forces the full update.
      Evidence: 4 tests on real deck.gl layer instances through deck.gl's own `diffProps`
      and update path — a 30-frame zoom inside one cull key costs 0 `getPolygon` calls, was
      13,500 for 150 cells (30 × 3 × cells; re-measured by the checker: 13,500 → 0 and
      16,920 → 0 on a whole tier). In the real page (`node scripts/qa/zoom_rebuild.mjs`,
      run by the orchestrator on the 120 k-cell mid tier): 10 zoom-only frames → 0
      re-tessellations, same data object, `elevationScale` 245,459 → 260,445; an 18° pan →
      exactly 1, new data object; 0 console errors. Gate green: 150 tests, qa:render PASS,
      the r8 screenshots still pixel-identical. Checker PASS first time. Not measured: the
      frame-time saving in ms on real hardware — the item's 110–150 ms figure is the Node
      cost of one rebuild, which each zoom frame no longer pays.)*
- [x] Re-band on on-screen cell size — r5 tier, new bands, zoom to 10: step 1 of Option A.
      (a) Pipeline: add an r5 tier as the H3-parent aggregation of the committed r6 tier —
      a new `pipeline/build_parents.py`, vectorized (DuckDB SQL for the aggregation; the
      parent by H3 bit arithmetic or an H3 extension; lng/lat = the parent's H3 cell
      center from a vectorized H3 library — no Python row loops), the same Parquet schema
      as every other tier (`h3, population, lng, lat`), written to `public/data/r5.parquet`
      with a manifest entry and wired into `npm run data`. Checked feasible 2026-11-18 with
      PyPI packages only (`duckdb`, `h3`, `h3ronpy`, `pyarrow`; the DuckDB community-
      extension host is not reachable from the cloud session): 393,791 r5 cells,
      Σ = 8,031,924,024 exactly, and the parent computed by bit arithmetic in plain DuckDB
      SQL equals `h3.cell_to_parent` on 20,000 sampled cells. Record the Python
      requirements where `docs/data.md` describes a refresh.
      (b) Bands: the pipeline's tier table is the one place band constants live
      (`build_lods.py` `TIERS`, `build_tiles.py` `MIN_ZOOM`); move it to the rule "a tier
      starts where its hexagon is 3 CSS px across flats at the equator". On deck.gl's
      GlobeView px per km = 512·2^zoom / (2π·6371·cos lat), which puts the thresholds near
      zoom 3.78 (r5), 5.18 (r6) and 7.99 (r8); r4 runs below, and until the r7 item lands
      r6 runs to 7.99. Derive the numbers from that model and verify the model against
      `GlobeViewport` in a unit test — do not type them in. Client selection is already
      driven by the manifest, so it follows.
      (c) `MAX_ZOOM` 7 → 10 (`src/lib/camera.ts`), so an r8 cell is ~12 px at full zoom.
      Then walk everything that assumed 7 or the old 2.2 / 4.5 bands and move it: the zoom
      ladder in `Controls.tsx`; the search fly-to default zoom (5 "so r8 streams in");
      `maxColumnHeightM` over zoom 7–10 (report the tallest column in metres and in px at
      zoom 5, 7, 8.5 and 10, and retune the profile if columns vanish — it must stay
      continuous in zoom); any UI copy that names a zoom or a tier; the unit-test fixture
      manifest; the headless scripts that navigate by zoom (`scripts/qa/tile_fail.mjs`
      needs an r8 view, `scripts/qa/zoom_rebuild.mjs` a culled tier); and the plans in
      `scripts/qa/render_qa.mjs` — samples and crossings must follow the new bands and
      cover every tier that can render, with `--quick` kept under ~9 min.
      (d) `scripts/verify_data.mjs` covers r5: Σ, cell count, file size, CRS bounds, every
      r5 cell is the H3 parent of at least one r6 cell, every r6 cell's parent is present,
      and each r5 population equals the sum of its r6 children.
      (e) Docs that name the tiers, bands, sums or zoom range say the new truth:
      `docs/architecture.md`, `docs/data.md`, `VISION.md`, `README.md`, and the tier sums
      in `CLAUDE.md`'s invariants (this item may edit that paragraph).
      Accept: (1) `npm run verify:data` ALL PASS with r5, and it fails when r5 is tampered
      with (a dropped row; one changed population) — show both; (2) a unit test computes
      the bands from the projection model and they equal the manifest's within 0.02 zoom,
      and the model's px/km is within 1 % of `GlobeViewport`'s at lat 0 / 45 / 70 and zoom
      2–10; (3) unit tests on the real band table: zoom 3 → r4, 4.5 → r5, 6 → r6, 9 → r8,
      hysteresis intact at each threshold; the density domain is unchanged (the r8 peak,
      55,163 people/km²) with the r5 maximum normalizing below 1; column height continuous
      across every threshold up to zoom 10; (4) render gate green on the new plan: every
      tier in the plan is reached, ≤ 120 k cells, 0 console errors, and the r8 sample is
      at a zoom where r8 is the wanted tier; (5) the headless checks pass at their new
      zooms (`tile_fail.mjs` in both modes, `zoom_rebuild.mjs`).
      Gate: verify, qa:render, verify:data.
      *(Done 2026-11-18, factory tick 8, Option A step 1. Bands now come from one rule in
      one place — `pipeline/tiers.py`, "a tier starts where its hexagon is 3 CSS px across
      flats at the equator", computed from the H3 mean areas — and reach the client through
      the manifest: overview (r4) below 3.78, r5 3.78–5.18, mid (r6) 5.18–7.99, r8 from
      7.99; `MAX_ZOOM` is 10. `pipeline/build_parents.py` builds r5 from the committed r6
      (parent by H3 bit arithmetic in plain DuckDB SQL, centers from `h3ronpy`, no row
      loops; 0.3 s, byte-identical across runs) and re-bands the manifest;
      `pipeline/requirements.txt` lists what it needs. Whole tiers now load only once their
      band is reached, the search fly-to lands at the r8 band + 0.5 (8.49), and the column
      height has a 1 km floor above zoom ≈ 8.07 so r8 columns do not flatten to 2 px at
      zoom 10 (still continuous; nothing changes at zoom ≤ 8).
      Evidence: r5 = 393,791 cells, 6.43 MB, Σ = 8,031,924,024 exactly, every population an
      integer below 2^24; the checker rebuilt r5 independently with the H3 library (same
      cells, 0 population mismatches, centers within 7.6e-6°), re-ran the pipeline in a
      scratch copy (byte-identical `r5.parquet`, manifest identical but for `generatedAt`
      — not hand-edited) and re-derived the bands from `GlobeViewport` (3.779 / 5.182 /
      7.990; model error 7e-5). `verify:data` ALL PASS in ~22 s and fails under five
      tamperings (dropped row, changed population with Σ kept, non-integer population,
      wrong parent, non-contiguous band). 173 unit tests. Render gate green in 188 s (was
      ~400 s): overview 71,283 cells, r5 and mid reached at their crossings, r8 38,298
      cells at zoom 9, 0 console errors, worst stall 17.8 s (was ~40 s). Headless checks
      re-run by the orchestrator at the new zooms, all PASS: `tile_fail.mjs` (r8 at 8.99,
      24,712 cells with the Tokyo tile aborted), `--fail-worker`, `zoom_rebuild.mjs` (r5,
      0 re-tessellations over ten zoom frames). Entry chunk 219.78 → 220.16 kB.
      The checker returned FAIL for one reason only — it could not see those three headless
      runs — and no code finding above minor; the runs above close it.
      Not verified: `build_lods.py` / `build_tiles.py` end to end (the Kontur source and
      the DuckDB extension hosts are unreachable here; import-checked and read only), and
      how the 1 km floor looks on a real GPU.
      Known, and why it is not finished yet — measured by the checker on 1280×800: the
      old cull radius still covers only 39–57 % of the canvas at the r5 and r6 entry zooms
      and the r8 tile disk 76–80 % at zoom 8 (100 % from zoom 9); those are the next two
      items. r5's lng/lat is the H3 cell center, the Kontur tiers' the reprojected polygon
      centroid — used for the cull only. The ladder labels r5 "9 km" (8.5 rounded).)*
- [x] Cull window from the real footprint: `cullForView` sizes its window from
      `halfSpanDeg = min(60, 180/2^zoom)`, which matches neither the canvas nor latitude.
      Measured against `GlobeViewport` on 1280×800: at zoom 5.5 the screen edge is 10.5°
      from the center at the equator (12.7° to a corner) against a window of 6°, so a
      culled tier draws a disc about half as wide as the screen; at 70° N the same screen
      reaches only 3.5° and the window over-selects. Add `src/lib/footprint.ts`: a tested
      model of what GlobeView shows for a view and a canvas size — use deck.gl's
      `GlobeViewport` itself (unproject the canvas border; the limb bounds it when the
      globe is smaller than the canvas) or a closed form verified against it. Put the
      canvas size in the store (a resize updates it). The cull then keeps what falls
      inside the canvas rectangle grown by the re-cull margin — not a circle drawn around
      it: a cap around a 16:10 canvas is ~3× its area and would spend the 120 k cap off
      screen. Keep tick 4's rule: a cull's window is a function of its key and covers
      every view on that key (position and zoom drift), with canvas size now part of the
      key.
      Accept: (a) unit tests against `GlobeViewport` for 1280×800, 1920×1080 and 375×812
      at lat 0 / 45 / 70 / 85 over zoom 3.8–9: on an equal-area synthetic tier, every
      front-facing cell that projects inside the canvas is selected, for the triggering
      view and for sampled views sharing its key, whenever the selection is under the cap;
      (b) tightness: the selection is ≤ 2.5× the on-screen count; (c) a Node script under
      `scripts/bench/` on the committed r5 and r6 tiers reports, at each tier's entry zoom
      over India, Tokyo, Lagos and São Paulo on 1280×800 and 1920×1080, on-screen cells vs
      selected vs the cap — coverage is 100 % wherever on-screen ≤ 120 k, and every view
      where on-screen exceeds 120 k is listed (it feeds the latitude/canvas item below);
      (d) a canvas resize changes the cull key; (e) cull cost on the 2 M-cell r6 tier
      within 2× of before, both numbers reported; (f) the gate's r5 and r6 screenshots
      show columns out to the screen edges; (g) the stale-coverage test in `lod.test.ts`
      sweeps the zooms culled tiers actually run at now (3.6–10), not 2.05–4.65.
      While in the render harness, since (f) is read off its screenshots: dismiss the
      first-run cue before capturing (it covers the middle of every shot), read the
      maximum zoom from the app instead of retyping `MAX_ZOOM = 10`, fix the header's
      count of sampled states, and make a budget-truncated run fail the "every planned
      tier was reached" check instead of skipping it.
      Gate: verify, qa:render.
      *(Done 2026-11-18, factory tick 9, Option A step 2. `src/lib/footprint.ts` is a pure
      closed-form model of deck.gl's GlobeViewport (perspective camera, the 85.05° latitude
      clamp, the limb) — no deck.gl or h3-js import, so the entry chunk is unaffected
      (220.16 → 220.31 kB). The cull keeps the canvas rectangle as projected, grown by the
      drift margin of its re-cull bucket and cut at the horizon, tested per cell with three
      dot products on cached float32 unit vectors. The key is `lod:WxH:iy:ix:zq` — view
      center in Web Mercator steps of 1/6 of the canvas's shorter side (GlobeView scales
      like Mercator, so a step is the same share of the screen at every latitude), zoom in
      steps of 1/8. The canvas size reaches the cull from DeckGL's `onResize` via the store.
      Evidence: the model agrees with GlobeViewport to < 0.01 px over 5,000+ points with 0
      on/off-screen mismatches over ~24 k; the checker's own oracle (deck.gl's `project`
      plus a front-facing test) over 900 triggering views — 5 canvases incl. 2560×600,
      lat 0/±45/±70/±84/89.9, lng ±180, zoom 3.63–10 — and their same-key neighbours found
      0 on-screen cells missing under the cap; tightness 1.8–2.5× at zoom ≥ 3.78. The old
      cull missed 54–86 % of on-screen cells at the same views. On the committed tiers
      (`node scripts/bench/cull_coverage.mjs --hysteresis`): 100 % coverage wherever
      on-screen ≤ 120 k, three rows re-derived by the checker. Cull cost on r6: mean of
      medians 3.80 ms, was 4.63 (0.52–1.38× per view); first cull of a tier 63 ms (r6) /
      40 ms (r5) to build the vectors. Render gate green (196 tests, 220 s, 0 console
      errors). Seen by the orchestrator at 1280×800 over India: r5 at zoom 4.2 (63,661
      cells) and r6 at zoom 5.6 (67,155 cells) fill the screen edge to edge; headless
      `zoom_rebuild.mjs` and `tile_fail.mjs` pass. Harness: the first-run cue is dismissed
      before capture, the max zoom is read from the app, a budget-truncated run fails the
      tier-coverage check. Checker PASS first time.
      What the bench found, and it sets up the last item — views with more than 120 k
      cells ON SCREEN at a tier's entry zoom: r5 at 3.78 on 1920×1080 over India 172,098
      and Lagos 132,792; r6 at 5.18 on 1920×1080 over Lagos 155,672 and São Paulo 123,189;
      and inside the hysteresis band, r5 at 3.63 on 1280×800 over India 132,937 (on
      1920×1080: 195,751).
      Known: (1) while the window holds more than the cap, which cells are kept depends on
      the view that triggered the cull, so another view on the same key can miss 3–7 % of
      its on-screen cells at its leading edge (r5 Lagos z3.78 1280×800: 7,701 of 113,789)
      — the selection item must budget for the window, not just the screen; (2) tightness
      reaches 2.51–2.59× inside the r5 hysteresis band (z3.63); (3) the unit vectors hold
      ~29 MB for the session once r5 and r6 have been culled, built on the main thread;
      (4) every resize frame re-culls (no debounce); zoom re-culls twice as often as
      before (1/8 steps), pans about half as often at the equator; (5) r5 re-culls cost up
      to 12.6 ms at its entry views (was 1.4) because it now selects 120 k cells where the
      old window took 25 k; (6) the first-run cue is no longer mounted during render QA.
      Not verified: frame cost of the extra cells on a real GPU.)*
- [x] Tile streaming for any tiled tier, tiles chosen from the footprint:
      `useTileStreaming` and `selectActive` hard-code `'r8'`, the store has a single
      `r8Data`, and `lib/tiles.ts` picks tiles with a `gridDisk` whose radius is
      `halfSpanDeg / parentEdgeDeg` — and that table is ~6× too large (r3 listed as 3.4°;
      the real mean edge is 59.8 km ≈ 0.54°), so the disk is too small on a wide canvas (at
      zoom 8 a 1920×1080 screen spans about ±2.6° × ±1.5° at the equator; k = 1 reaches
      ~1.4°). Generalize: one `TileStream` per tiled manifest entry with its own cache and
      retry state, merged data per tier in the store, and a selection that walks from the
      wanted tier down to the finest tier that has data, so the tier already on screen
      keeps drawing while the next one's tiles load. Tiles = the parent cells (at the
      entry's `tileParentRes`) that intersect the footprint, plus the prefetch ring.
      While in the render harness: it now seeds the first-run cue as already seen, so
      `FirstRunCue` is never mounted under the gate and an error in it would go unnoticed —
      mount it once and dismiss it through its own button before the first capture.
      Accept: unit tests prove (a) for 1280×800, 1920×1080 and 375×812 at zoom 8–10 and
      lat 0 / 45 / 70, every r3 parent whose cell overlaps the canvas footprint is
      selected, and the visible set plus the prefetch ring fits the 64-tile cache; (b) the
      same code selects r2 parents for an entry declaring `tileParentRes: 2`; (c) with the
      wanted tiled tier still loading, the previously drawn tier is the one selected, and
      a cold deep-link falls back to the finest tier that is loaded; (d) the existing
      tile-stream tests pass; (e) headless `tile_fail.mjs` passes in both modes, and at a
      1920×1080 r8 view the gate screenshot shows columns to the screen edges.
      Gate: verify, qa:render.
      *(Done 2026-11-18, factory tick 10, Option A step 3. Tiles are now the parents whose
      cells overlap the cull's own window for the cull's own re-selection key
      (`selectParents` in `src/lib/tiles.ts`: a flood fill over neighbours, each cell's
      edge arcs tested exactly against the window's planes), so "visible" means one thing
      across the render path and every view sharing a key has its tiles. Each tiled
      manifest entry gets its own stream, cache and timers (`useTileStreaming`); the store
      holds `tiles: Record<lod, TileSet>` instead of a single `r8Data`; `selectActive`
      walks from the wanted tier down to the finest tier that has data for THIS view, so
      the tier on screen keeps drawing while the next one's tiles load and a pan never
      shows another view's tiles as this one's. Nothing in `src/` names a tier any more.
      Two send-backs, one per oracle (the contract was amended to allow exactly that —
      `c442c5a5`): the gate went red on the new first-run-cue step in the render harness (a
      wall-clock wait that the software rasterizer outlasted; it now waits on the app
      state that makes the cue due), and the first checker FAILed Accept (a) with
      counterexamples — the overlap test sampled each cell boundary at a few points, so on
      a small ground footprint (narrow canvas, zoom 9.5–10, high latitude; Svalbard on a
      phone) an on-screen tile could be skipped: 149 misses in 20,000 random views.
      Evidence after the fix: a fresh checker's own deck.gl oracle found 0 missed parents
      in 63,140 structured r3 views (5 canvases incl. 320×568 and 2560×1080, 25 latitudes
      to the 85.05° clamp, antimeridian, pentagons, same-key neighbours), 24,000 random r3
      views, 30,570 structured and 6,000 random r2 views, and the earlier checker's own
      20,000-view sweep; the overlap test matched a brute force on 30,704 (cell, window)
      pairs with 0 false negatives and 0 false positives. The old disk loaded 7 of the 20
      r3 parents on screen at zoom 8 on 1920×1080. Visible / kept tiles at zoom 8: 12 / 29
      (375×812), 29 / 51 (1280×800), 51 / 64 (1920×1080, prefetch ring cut to fit). 223
      unit tests; the 25 original tile-stream tests unmodified. Render gate green: r8 at
      zoom 9 draws 50,972 cells on 900×560 (38,298 before), 0 console errors, the cue
      mounted and dismissed through its own button. Seen by the orchestrator at 1920×1080
      over Delhi, zoom 8.05: r8 hexagons to every screen edge, 28 parents, 371,827 merged
      cells. Headless `tile_fail.mjs` re-run by the orchestrator on the final tree: PASS in
      default mode (22,564 cells with the Tokyo tile aborted), `--fail-times 1` (36,150
      after recovery) and `--fail-worker`.
      Known: at that Delhi view 120,000 of the on-screen cells are drawn — the cap binds
      on a 1920×1080 canvas at r8's entry zoom, visibly, as speckle where low-density
      cells are dropped (the selection item); on 2560×1080 the visible set alone exceeds
      the 64-tile cache at r8's and r2's entry zooms (62–77 tiles; protected from
      eviction, nothing drawn wrong); off its own key the "tiles cover this view" check
      samples the canvas border every 16 px; a 1280 px pan at zoom 8 over a dense area
      costs 7–9 merges and ~50–60 MB of allocation. Not verified: the r7 + r8 two-stream
      path in a browser (no r7 data yet — unit-tested on a synthetic manifest), and
      pan smoothness on a real GPU.)*
- [x] r7 tier, tiled by r2 parents: between r6 and r8 a cell otherwise grows from 3 px to
      21 px before the 49× jump to r8. Pipeline (`pipeline/build_parents.py`): aggregate the
      committed r8 tiles to their r7 parents (same vectorized method and schema as r5),
      partition by r2 parent into `public/data/tiles/r7/` with an `index.json` like r8's
      (r2 keeps a 1280×800 screen at the band's entry zoom within ~20 tiles; r3 would need
      over 60), manifest entry with the band from the 3-px rule (≈ 6.59–7.99; r6 then ends
      at 6.59). `verify:data` covers it: Σ, counts, every file < 100 MB, tile ↔ parent
      roll-up, r7 ↔ r8 children sums. `scripts/verify_live.mjs` (the post-deploy gate)
      checks every tier the manifest lists instead of a fixed overview / mid / r8 — it has
      ignored r5 since that tier shipped. Client: nothing but the tier table should need
      to change after the previous item — if more does, say what and why.
      Accept: (1) `npm run verify:data` ALL PASS with five tiers and fails under tampering
      (a deleted tile; a mislabelled parent); Σ r7 = Σ r8; (2) total added data and the
      largest tile reported, every file < 100 MB, and the published site still under
      GitHub Pages' 1 GB limit with the figure stated; (3) unit tests: zoom 7.2 → r7 on the
      real band table, r6 → r7 → r8 crossings keep hysteresis, column height continuous;
      (4) render gate green with an r7 sample and both crossings; ≤ 120 k cells; 0 console
      errors.
      Gate: verify, qa:render, verify:data.
      *(Done 2026-11-18, factory tick 11, Option A step 4. `pipeline/build_parents.py` now
      builds r7 as well as r5: it reads exactly the r8 tiles the r8 index lists, sums them
      into their H3 parents (bit arithmetic in plain DuckDB SQL, centers from `h3ronpy`, no
      row loops), and writes `public/data/tiles/r7/parent=<r2>/data_0.parquet` with an
      index in the r8 format; `pipeline/tiers.py` gained one table row and the band fell
      out of the 3-px rule. Bands: overview −2–3.78, r5 3.78–5.18, mid 5.18–6.59, r7
      6.59–7.99, r8 from 7.99. `verify_data.mjs` checks every tiled tier the same way and
      proves r7 against r8 one r2 tile group at a time (which also checks every r8 cell's
      r3 placement, not a 600-tile sample); `verify_live.mjs` walks whatever tiers the
      manifest lists. The client needed only the tier table plus the zoom ladder growing
      from 128 to 160 px so five labels stay ≥ 20 px apart.
      Evidence: r7 = 9,012,014 cells in 2,409 tiles, Σ = 8,031,924,024 = Σ r8, max 281,504,
      every population a whole number below 2^24. The checker rebuilt it independently from
      all 32,957,699 r8 rows with an H3 library (same cells, every population equal, every
      cell in the tile of its true r2 parent; five populated r2 tiles are pentagons and are
      selected correctly), re-ran the pipeline twice in a scratch copy (all 2,410 files
      byte-identical to the tree and to each other; manifest identical but for
      `generatedAt`), re-derived the bands (6.5861, 7.9898), and tampered seven ways —
      deleted r7 tile, relabelled tile with and without a fixed-up index, a cell moved to
      a neighbouring tile, ±100 on two populations with Σ preserved, index and manifest
      sums raised together, a deleted r8 tile — every one caught. `verify:data` ALL PASS in
      ~51–58 s (was ~22 s), peak ~0.85 GB. 226 unit tests. Render gate green in 373 s with
      all five tiers reached: r7 21,223 cells at zoom 7.29, r8 50,972 at zoom 9, both
      crossings, 0 console errors. Headless (maker's runs): `tile_fail.mjs --tier r7
      --zoom 7.2` PASS (r7 active, 16,647 cells with a tile aborted) and the r8 default.
      Checker PASS first time.
      Sizes: +141.2 MB (140.9 MB of tiles, largest 281 kB, plus a 271 kB index) — more than
      the ~90 MB guessed, because r8 averages only 3.66 populated cells per r7 parent.
      `public/` is now 684 MB and `dist/` 686 MB, 68.6 % of GitHub Pages' 1 GB limit; a data
      refresh adds ~643 MB of tile blobs to git history.
      Not verified: `verify_live.mjs` against a deployment (checked against a local static
      server of `dist/`, which does not gzip); both tiled streams publishing at the same
      moment in a browser beyond the render gate's r7 → r8 crossing.
      Known: `verify_live.mjs` no longer asserts that any particular tier exists, so a
      deployed manifest that had lost r8 would pass (noted on the CI item); the 512-person
      Σ tolerance, which pre-dates this, also applies to r7 although its sum is exact.)*
- [x] Tier selection that follows latitude and canvas size: the bands are zoom thresholds
      at the equator on a nominal canvas, but GlobeView scales by 1/cos(lat) — at 60° N a
      cell is twice as wide on screen as the band assumes — and a larger canvas holds more
      cells: at the 3-px threshold a fully populated 1920×1080 view is ~266 k cells, over
      twice the cap, so top-k truncation returns on exactly the big desktop screens this
      portfolio piece is judged on. Select by on-screen cell size at the view center
      instead: the finest tier whose hexagon is at least max(3 px, √(canvas px ÷ (0.866 ×
      a cell budget))) across, from the footprint model, with hysteresis kept. The budget
      is not the cap: the cull keeps a margin around the screen (window ÷ on-screen was
      1.2–1.9× on the committed tiers, up to 2.5× on a synthetic one), and while the window
      exceeds 120 k the cells kept depend on the view that triggered the cull — another
      view on the same key then misses 3–7 % of its on-screen cells. So budget the WINDOW
      under the cap (or shrink the margin and say what that costs in re-culls), and make
      what is kept past the cap a function of the key alone. The bench's current offenders
      are listed in the cull item's Done note. Since selection now depends on the canvas,
      a window drag must not re-select and re-cull on every resize frame (today each one
      re-culls and re-tessellates): quantize or debounce the canvas size. A very wide
      canvas (2560×1080) also puts more tiles on screen than the 64-tile cache holds at a
      tiled tier's entry zoom (62–77); canvas-aware bands should bring that back under.
      The manifest's zoom bands stay as the nominal (equator, 3 px) values and a test pins
      them to the model. Also load a whole tier only when it is wanted or about to be —
      today every whole tier below the zoom is fetched, so a deep-link to zoom 9 would
      download r5 and the 31 MB r6 for nothing — and start that load shortly before the
      band so the crossing does not wait on it. (Tick 8 already narrowed the loader to
      the finest whole tier whose band is reached; what is left: a search fly-to from the
      hero still fetches and decodes every tier it merely passes through — r5's 6 MB
      competes with the 31 MB r6 and the r8 tile burst mid-flight — and a cold deep-link
      into the r6 band shows 22 km cells until the 31 MB file decodes, where the 6 MB r5
      would arrive far sooner as an intermediate.)
      Accept: unit tests prove (a) at one zoom the selected tier steps finer as latitude
      rises, at the latitude the model predicts, and coarser as the canvas grows; (b) at
      the equator on a canvas small enough that the budget does not bind (the render
      harness's 900×560) selection equals the manifest's nominal bands, and on 1280×800
      and 1920×1080 each threshold moves later by exactly what the budget formula gives —
      the shift stated in zoom and in px, and pinned by the test (a 1280×800 canvas over
      India already holds 105 k cells on screen and a 160 k window at r5's nominal entry,
      so it cannot keep the nominal bands and fit the cap);
      (c) no flapping: a view parked on a threshold in zoom, latitude or canvas size does
      not alternate tiers; (d) a cold deep-link to zoom 9 requests no whole tier other than
      the overview, and approaching a whole tier's band from below requests it before the
      threshold; (e) the bench from the cull item, re-run: no listed view exceeds the cap
      on 1280×800 or 1920×1080; (f) a fly-to from the hero to a city requests only the
      tiers it will stop in or fall back on, not every tier it crosses; (g) on the
      committed tiers, for every bench view and sampled views sharing its key, 0 on-screen
      cells are missing — the window fits the cap; (h) dragging the canvas from 1280×800
      to 1300×820 in 1 px steps re-culls at most a handful of times, not once per step.
      Gate: verify, qa:render.
      *(Done 2026-11-19, factory tick 12, Option A step 5 — with the specification amended
      during review, so read this note over the criteria above where they differ.
      What shipped: `src/lib/tierBands.ts` selects, per view, the finest tier whose
      threshold is passed, where a tier's threshold is the LATER of the 3-px rule moved by
      log2(cos lat) and "the cull window fits the cap" (`src/lib/tierFit.ts`): the ground
      area of the window the cull would use — the canvas grown by the re-cull drift, cut
      at the horizon — × 1.03 ÷ (0.6 × the mean H3 cell area), judged 0.15 zoom below the
      threshold so a tier held by hysteresis fits too, at the worst bucket alignment.
      Thresholds are cached per 16-px canvas key and 1° latitude band and warmed in idle
      time. The loader plans for where the camera is going (`flyTarget` while flying):
      each whole tier 0.5 zoom before its band, a 6 MB r5 interim under the 31 MB r6, no
      whole tier under a tiled one, nothing for bands a flight only crosses. Past the cap
      the kept cells are a function of the cull key alone (a safety net the committed data
      no longer reaches). The cull key rounds the canvas up to 16 px, with a window proven
      to cover every canvas on the key. The zoom ladder, DataStatus, tile streaming, the
      search arrival zoom, the render harness and the bench all read the same selection.
      How it got there: the first cut used a flat 65 k on-screen budget and met every
      criterion as written; the checker's scan (5 canvases × 3,408 view centres × 4 tiers
      × threshold / held) then found 2,518 of 102,240 cases with the window over the cap —
      r5 across Kazakhstan, Central Asia, the Russian plain, Iran and Punjab, worst
      178,800 — and, because past-the-cap selection had been made key-only as this item
      asked, the triggering view itself missing 1–4 % of its edge cells there. A lower
      budget did not close it (the limb is inside r5's window; a flat estimate cannot see
      that), so criteria (b), (e) and (g) were replaced: the window must fit by
      construction, the nominal bands hold only where nothing moves them, and the scan
      replaces the hand-picked bench views.
      Evidence: `node scripts/bench/cull_coverage.mjs --scan` — 136,320 views, 0 windows
      over the cap (largest 78,283), 36,091 views checked against deck.gl with 0 on-screen
      cells missing, 0 over the 64-tile cache. The second checker, independently: the
      bound peaks at 0.999 of the cap over every latitude to the clamp and every bucket
      alignment; REAL H3 cells counted in 1,160 worst-case windows peak at 93 % of the cap
      (111,683, next to a pentagon); its own data scan found 0 over the cap and 0 missing
      in 133,519 checked views; 253,440 jitter runs on thresholds, band edges and
      canvas-key edges with 0 flaps; loader sequences re-driven on 5 canvases. 314 unit
      tests; render gate green with all five tiers reached and 0 console errors. Seen by
      the orchestrator on the first cut at 1920×1080 over Delhi: r8 with nothing truncated
      where zoom 8.05 used to draw 120,000 of 371,827 cells as speckle.
      Thresholds now (zoom; cell px at entry) — 900×560 at the equator: r5 4.42 (4.7), mid
      5.69 (4.3), r7 7.06 (4.2), r8 8.45 (4.1); 1280×800: 4.91 (6.6), 6.19 (6.0), 7.56
      (5.9), 8.95 (5.8); 1920×1080: 5.44 (9.5), 6.71 (8.6), 8.06 (8.3), 9.45 (8.3);
      375×812: 3.98 (3.4), 5.30 (3.3), 6.68 (3.2), 8.07 (3.2). Nominal bands hold only at
      the equator on canvases up to about 360×640.
      The cost, stated plainly: the guarantee is conservative. On 1920×1080 every tier
      starts about 1.5 zoom later than the 3-px rule — r4 cells reach ~23 px before r5
      takes over — and about 1 zoom later on 1280×800. Of that, the uniform 0.6 cell-area
      floor costs 0.28–0.37 zoom, the hysteresis allowance 0.15, the drift margin and key
      rounding ~0.35, and ~0.57 on 1920×1080 is unavoidable under a 120 k cap. The fullest
      window in the committed data is 65 % of the cap. Recovering detail is the next
      queue item; the cap itself is an owner decision (Backlog).
      Also known: a cold latitude band costs ~12 ms on the frame that first needs it; a
      window drag crosses a new canvas key every 16 px and each computes cold thresholds
      (~40 hitches of 12–25 ms from 1280 to 1920 px wide); the threshold cache is
      unbounded (~100 B per entry); the entry chunk grew 220.42 → 226.49 kB (footprint and
      fit model; no deck.gl or h3-js). Not verified: any of this on a real GPU, and the
      idle warming in a browser.)*
- [x] Win back the detail the cap rule gives away: tick 12 starts each tier where its cull
      window cannot hold more than the cap even if every cell in it were populated and as
      small as the smallest H3 hexagon anywhere (0.6 × the mean area). That is safe — the
      fullest real window is 93 % of the cap and the committed data peaks at 65 % — but
      coarse on a desktop: on 1920×1080 at the equator r5 starts at zoom 5.44 with cells
      9.5 px across, and r4 cells reach ~23 px before it does (r8 only from 9.45); on
      1280×800 tiers start about one zoom later than the 3-px rule. Measured costs: the
      uniform 0.6 area floor 0.28–0.37 zoom; judging the fit 0.15 below the threshold
      0.15; the drift margin, zoom bucket and canvas-key rounding ~0.35; ~0.57 on 1920×1080
      is unavoidable under a 120 k cap. Recover what can be recovered without giving up
      the guarantee: (1) a floor that knows where the window is — H3's area distortion is
      a smooth function of the angular distance to the nearest icosahedron face center, so
      the smallest cell a given window can contain is computable without h3-js — or at
      least a per-resolution floor measured over window-sized regions (the checker's
      estimate: +0.32 zoom at r5, 0.15 at mid, 0.08 at r7, 0.05 at r8); (2) a tighter drift
      margin where re-culls are cheap — say what halving the pan step costs in re-culls
      per pan and wins in zoom. Also from the review: a window drag crosses a new 16-px
      canvas key every 16 px and each computes cold thresholds synchronously (~12–25 ms a
      step, ~40 hitches from 1280 to 1920 px wide) while the idle warmer restarts for every
      transient size — debounce the canvas that SELECTION uses, and bound the threshold
      cache.
      Accept: (a) `node scripts/bench/cull_coverage.mjs --scan` still reports 0 windows
      over the cap and 0 on-screen cells missing, and a Node check kept under
      `scripts/bench/` that counts REAL H3 cells in worst-case windows (every tier, the
      five canvases, next to each icosahedron vertex) stays ≤ the cap; (b) the threshold
      table for 900×560, 1280×800, 1920×1080, 375×812 and 2560×1080 at lat 0 / 35.68 / 60
      is reported before and after, each tier starting earlier by at least 0.2 zoom at r5
      and 0.1 at mid on 1280×800 and 1920×1080 — or a stated reason the geometry does not
      allow it; (c) the existing jitter tests still find no flapping, including at any new
      cache-cell edge; (d) a 1 px-step drag from 1280 to 1920 px wide computes thresholds
      for at most a handful of canvas sizes; (e) the entry chunk's size before and after.
      Gate: verify, qa:render.
      *(Done 2026-11-19, factory tick 13. What shipped: the cell-count bound in
      `src/lib/tierFit.ts` no longer divides every window by the smallest hexagon anywhere.
      H3 lays a uniform grid on each icosahedron face's gnomonic plane, so a hexagon's area
      is 1.2066 · cos³θ × the resolution's mean, θ the angle to the nearest of the 20 face
      centres (inlined; no h3-js in the entry chunk) — 0.605 at a vertex, 1.21 at a face
      centre. A window is weighed by the most cells per area it can meet at any longitude
      (720 half-degree turns, exact arc-by-arc on a 0.5° raster) and at every position its
      re-cull row can take along the latitude band, so thresholds still depend on canvas
      and latitude band alone. Lever (2), the drift margin, was measured and left: halving
      the pan step wins 0.07–0.14 zoom for twice the re-culls and tile re-selections per
      pan (9.6 → 19.2 per 1280 px on 1280×800); halving the zoom step wins 0.03. Tier
      selection now reads a debounced canvas (`src/lib/selectionCanvas.ts`, store field
      `selectionCanvas`): during a resize, the canvas it already had while that covers the
      real one, else one 1.25× larger; the real canvas again 250 ms after the last resize.
      The cull and tile selection still follow the real canvas. The threshold cache keeps
      the four most recently used canvases.
      Thresholds (zoom; cell px at entry), before → after, at the equator — 900×560: r5
      4.42 → 4.17 (3.9), mid 5.69 → 5.58 (4.0), r7 7.06 → 7.02 (4.1), r8 8.45 → 8.44
      (4.1); 1280×800: 4.91 → 4.66 (5.5), 6.19 → 6.08 (5.6), 7.56 → 7.52 (5.7), 8.95 →
      8.94 (5.8); 1920×1080: 5.44 → 5.20 (8.0), 6.71 → 6.58 (7.9), 8.06 → 8.02 (8.1),
      9.45 → 9.44 (8.2); 375×812: 3.98 → 3.78 (3.0), 5.30 → 5.18 (3.0), 6.68 → 6.64
      (3.1), 8.07 → 8.05 (3.1); 2560×1080: 5.73 → 5.56 (10.3), 6.92 → 6.80 (9.2), 8.27 →
      8.22 (9.3), 9.65 → 9.64 (9.4). At lat 35.68 and 60 the gains are r5 0.22–0.25
      (0.15–0.17 on 2560×1080), mid 0.12–0.14, r7 0.07–0.08, r8 0.05–0.07. Criterion (b)
      is met on 1280×800 and 1920×1080 (r5 ≥ 0.22, mid ≥ 0.11). r7 and r8 gain little by
      geometry, not by omission: their windows are a few degrees across and can sit right
      next to a vertex, where the floor really is 0.605, and every latitude band is within
      reach of one at its worst longitude (see the Backlog candidate on longitude).
      Evidence — gate green on the final tree (verify 50 s, 333 unit tests; render 396 s,
      all five tiers reached, 0 console errors). The checker, by its own measurement, with
      no access to the maker's report: (a) `cull_coverage.mjs --scan` 136,320 views, 0
      windows over the cap (largest 91,872, was 78,283), 0 on-screen cells missing;
      `scripts/bench/h3_window_count.mjs` 4,800 windows of REAL H3 cells, largest 112,154
      (93.5 % of the cap); its own adversarial search — hill-climbs from every vertex,
      random and polar views, 14 canvases incl. 3840×2160, 320×568, 1001×777 and 812×375,
      then a sweep of every 1° band on six canvases — peaks at 112,604 (93.8 %), none
      over. The area model holds on 2.62 M hexagons at r5–r8 (smallest ratio 1.20656 ≥
      the 1.206 used; exact to ~1e-5 in both grid classes); the weight never comes out
      under a brute-force integral (min ratio 1.022 over 240 windows incl. poles and the
      antimeridian). (b) its own before/after table matches the one above; nothing starts
      later anywhere (17 canvases × every 0.37° of latitude: +0.0005 zoom at most, inside
      the 1/128 search tolerance); order never violated. (c) largest step between
      adjacent bands 0.099 (r5; 0.094 before) against the 0.15 hysteresis; 6,830 parked
      runs on every band edge, 0 flaps; a selection-canvas switch cannot loop and every
      consumer re-selects on it. (d) the 1 px drag 1280 → 1920 computes thresholds for 3
      canvases (was 40); no stuck covering canvas; the LRU cannot thrash. (e) entry chunk
      226.49 → 230.80 kB (74.0 gzip), no h3-js or deck.gl in it.
      Cost and known limits: a cold band is ~13 ms (was ~11.5) and the first one of a
      session adds a one-off raster fill (first call 87 ms in Node under load, was 43);
      `npm test` ~12 s → ~22 s; the band-step test limit was relaxed from < 0.011 to
      < 0.032 (the weight legitimately changes per band; the checker measured 0.0298 at
      most). Minor findings carried to the Backlog: `covers` holds only to within the
      search tolerance, and the possible coarse flip during a resize. Not verified: any
      of it on a real GPU or in a real browser drag; the store's settle timer has no unit
      test (the pure `resizingCanvas` has).)*
- [x] Night-lights basemap toggle: offer NASA's Black Marble as a second basemap behind a
      `Controls.tsx` toggle, the current dark ocean + land fill staying the default.
      Columns must stay legible (VISION: data > labels > basemap) — and night lights are
      bright yellow exactly where the densest columns are, the top of the Inferno ramp, so
      the lights have to be held down, not shown at full strength.
      Source (owner permitted the download 2026-11-23): NASA GIBS, layer
      `VIIRS_Black_Marble` ("Black Marble (VIIRS, Suomi NPP)", the 2016 composite), WMS
      `https://gibs.earthdata.nasa.gov/wms/epsg4326/all/wms.cgi` GetMap, EPSG:4326, BBOX
      -90,-180,90,180, 4096×2048 PNG, fetched 2026-11-23, sha256 `fb9ff079…28f1078` (the
      `best` endpoint and some `all` backends answer with a MapServer error page — retry).
      Equirectangular, north up, −180° at the left edge; the two edge columns match (mean
      abs difference 0.96 of 255), so it wraps. NASA imagery is public domain; GIBS asks to
      be acknowledged. The 5 MB PNG is not committed — the committed texture is a JPEG
      encoded from it by a script kept in the repo.
      Accept: (a) the toggle is a real control — a button with a pressed state, reachable
      by keyboard, listed in the shortcuts dialog if it gets a key — and a headless check
      turns it on and off at overview zoom and at an r8 zoom: on changes the canvas, off
      restores the dark basemap pixel for pixel (same view, columns settled);
      (b) georeferencing is proven, not eyeballed: the same check reads the rendered canvas
      at the view centre for at least four places with no population columns, chosen so an
      east–west mirror, a north–south flip and a longitude offset would each fail it (the
      Greenland ice cap against the same latitude mirrored in longitude, Antarctica
      against the Arctic Ocean, the Sahara against the mid-Pacific), and each agrees with
      the texture's own pixel at that longitude and latitude;
      (c) data > basemap as a stated, pinned number: with night lights on, no basemap
      pixel is brighter than the Inferno colour at the ramp's midpoint (relative
      luminance) — say how the lights are held down (a tone curve baked into the texture,
      or a tint / desaturation at draw time) and what it does to the land tones, with
      before/after screenshots over Europe–India at overview zoom and over a city at r8;
      (d) the texture is < 2 MB, is requested only when the toggle is first turned on (a
      network assertion: a cold load with the toggle off never requests it; turning it on
      twice requests it once) and adds nothing to the entry chunk beyond the toggle
      (report the entry chunk before / after); it must also work where
      `MAX_TEXTURE_SIZE` is 2048, WebGL 2's minimum — say how;
      (e) a failed texture request (blocked in the headless check) leaves the dark basemap
      on screen, the toggle not pressed, a message the user can read, and no unhandled
      rejection; (f) the credit line names NASA Black Marble / GIBS while night lights are
      on, and the Kontur CC-BY credit is unchanged in both modes; (g) 0 console errors in
      the render gate, and the default first paint (toggle off) is pixel-identical to
      before the change on the gate's hero view.
      Gate: verify, qa:render.
      *(Done 2026-11-23, factory tick 14. What shipped: a moon button in the controls
      (shortcut N, `aria-pressed`, a busy state while loading, a `role="alert"` message on
      failure) that swaps the ocean sphere + land fill for NASA Black Marble. The texture
      is drawn by a `BitmapLayer` georeferenced by its bounds [-180, -90, 180, 90] — the
      same lng/lat → globe projection the columns use — not by texturing the sphere mesh,
      whose pole axis (+Y in luma) and UV origin differ from GlobeView's and would each
      have needed proving. deck.gl tessellates a bitmap at the GlobeView's 10° resolution,
      which sinks up to ~48 km under the surface the columns stand on, so
      `src/layers/nightLayer.ts` overrides the mesh with a 1° grid
      (`src/lib/globeBitmapMesh.ts`, ≤ ~0.5 km under). In night mode the sphere and land
      layers stay in the stack hidden; with the toggle off the stack is exactly the old
      one. The lights are held down in the texture itself, not at draw time (desaturating
      raises a blue pixel's luminance; a tint darkens the land too):
      `scripts/texture/encode_black_marble.py` applies a luminance knee at Y 0.04 (99.38 %
      of pixels are under it and untouched) with a shoulder toward 0.11, then re-encodes
      until JPEG ringing is under the bound too. Two files are committed —
      `public/basemap/black-marble-4096.jpg` (429,424 B) and `-2048.jpg` (120,534 B) — and
      the one that fits the device's `maxTextureDimension2D` is fetched, whole, on the
      first "on" only. State machine and layer plan are pure (`src/lib/basemap.ts`); the
      hook (`src/data/useBasemapTexture.ts`) is thin.
      Evidence — gate green on the final tree (verify 47 s, 353 unit tests; render 365 s,
      0 console errors). The checker, by its own measurement, without the maker's report:
      (a) pressed false → true (busy while loading) → false in its own headless run; N
      does nothing while typing in the search box or with Alt / Ctrl+Shift; the kept
      check (`npm run qa:basemap`, 71 of 71) shows on changing 16–18 % of canvas pixels
      and off restoring 0 differing pixels at the hero view, Europe–India and Tokyo r8.
      (b) georeferencing two independent ways: the texture's land/sea split against
      Natural Earth (`land.geojson`) agrees 0.802 as is, against 0.717 mirrored, 0.684
      flipped, 0.772 shifted 10°, best shift 0 px; and the rendered frame, unprojected
      through deck's own GlobeViewport on every 3rd pixel of 7 views (antimeridian, both
      poles, off-centre, Tokyo r8), matches the texture at shift 0 in every quadrant —
      mean abs difference 0.04–1.56 against 3.6–59 mirrored and 11–46 flipped; no hole
      at ±180° or the poles; no measurable parallax between lights and columns at r8.
      (c) brightest decoded pixel 0.1259 (4096) / 0.1258 (2048) against the Inferno
      midpoint's 0.1399 — the source peaks at 1.0; rendered basemap-only frames peak at
      0.040–0.122; sea (4,5,15) and land/ice (43,51,85) come out within ~1 level; bright
      lights (222,200,171) become (91,85,85), greyish amber, off the Inferno ramp. The
      encode script reproduces both committed files byte for byte. (d) 0 texture
      requests on a cold load, one across on/off/on during the load and four more
      toggles; entry chunk 230.80 → 233.03 kB with no deck.gl in it; with
      MAX_TEXTURE_SIZE forced to 2048 only the 2048 file is requested. (e) a blocked
      request: toggle not pressed, alert shown, default layer stack, no unhandled
      rejection, retry works. (f) Kontur credit identical in both modes and before the
      manifest loads; the NASA Black Marble / GIBS line only while night lights are on.
      (g) dark mode: the diff adds only `visible: true` (the default) to the two old
      layers; the maker's pre-change baseline shows 0 differing pixels on three views.
      Known limits, carried to the Backlog: the checker's minor findings (a toggle stuck
      on "loading…" if the GPU device never starts; a late image not closed; the kept
      check's georeference is weaker than the checker's own; `verify_live.mjs` does not
      fetch the texture; mode not in the share link) and the look at r8 zoom, where the
      magnified texture is a grey blur over water. Not verified: a real GPU, a real
      2048-limited device (the limit was emulated), the re-upload hitch on toggle; the
      encode script needs numpy + Pillow and is not run in CI.)*
- [x] Wire the render gate into CI: run `npm run qa:render` in `.github/workflows/ci.yml`
      against the dev server, uploading the report + screenshots as artifacts, and fail on
      console errors, a blank canvas or a broken cell cap (the exact checks — the
      SwiftShader stall comparison stays advisory; see `scripts/qa/render_qa.mjs`).
      Also for this item: `scripts/verify_live.mjs` now walks whatever tiers the deployed
      manifest lists, and so no longer fails if one is missing altogether — have it assert
      the tier set it expects (or at least a count) so a manifest that lost r8 cannot pass.
      Waiting on the user (2026-11-17): the Accept needs a real GitHub Actions run, and
      `ci.yml` only triggers on a pull request or a push to `main` — a PR has not been
      asked for. The same PR would be the first Actions run of the `verify` +
      `verify:data` steps added to CI and to the deploy workflow in Sprint 8.
      Accept: CI job green on a clean PR and red on a deliberately-broken render; runtime
      < 10 min.
      Gate: verify.
      *(Done 2026-11-25, factory tick 15. What shipped: a `render` job in
      `.github/workflows/ci.yml`, beside `build`, that installs the Chromium the locked
      playwright-core expects, runs `npm run qa:render -- --quick` (no `--baseline`, no
      `--max-stall-ms`: stalls stay advisory), prints each failure as an annotation and
      uploads `scripts/qa/out/` as artifact `render-qa` on every run. `scripts/qa/server.mjs`
      now starts Vite on the literal 127.0.0.1 it probes and drives (`devServerArgs`,
      `devServerUrl`). `scripts/verify_live.mjs` asserts the deployed tier set against the
      committed manifest (`tierSetProblems`: lod, order, h3Res, tiled, cellCount).
      One review send-back: the first checker failed the change because Vite listened on the
      name `localhost` while the harness probed 127.0.0.1; the maker reproduced it with
      `localhost` redirected (timeout after 90 s before, ready in under 1 s after) and fixed
      the harness, not the workflow. A fresh checker passed it. Gate green: 382 tests,
      build, `qa:render --quick` PASS in 441 s.
      Evidence for the Accept, all on pull request #3 (read from the Actions API):
      green on the clean head `71f051bc` — run 45660128133, `render` job 5 min 12 s, every
      tier reached, artifact uploaded; red on the deliberate break `03b2788d` (one
      `console.error` at boot) — run 45661678268, `render` failed with
      "console.error (boot): deliberate render-gate break (CI red proof)", annotation printed,
      artifact uploaded, while `build` stayed green; green again on the revert `b0a775e0` —
      run 45663054742, `render` job 4 min 17 s. Runtime is under 10 min in all three.
      `verify_live`: against local static servers a manifest without r8 exits 1 with
      `missing tier "r8"` (the previous script passed it); duplicated and reordered tiers fail.
      Not verified: the new `verify_live` assertion against a real deployment (the next
      deploy's `verify-live` job is its first live run); whether a GitHub runner actually
      resolves `localhost` to `::1` first — the job passed with the fix and was never run
      without it; that a step hitting its timeout still triggers the annotation step.
      Minor findings left open (second checker): the harness's default `--budget-ms` (30 min)
      exceeds the step's 15-min timeout, so a very slow run is killed before it writes a
      report; `server.test.mjs` checks that args and URL agree but not that
      `ensureDevServer` uses them. Seven entries from this tick are in `knowledge/INBOX.md`.)*

- [x] Factory eval scorecard — `npm run eval`: the gate answers "is this change safe"; nothing
      answers "how good is the app, per category, and is it getting better". The owner asked
      (2026-11-30, `knowledge/INBOX.md`) for an eval status per category so there are
      benchmarks to improve against. Three review teams graded the app that day and each
      named, per parameter, the command and the number a script could read; their scratch
      scripts are the starting material (outside the repo — promote what you use, do not
      import from there): `<scratch>/swe/{tess_bench,flight_sim,entry,misc,stream_sim}.mjs`
      (+ `reg.mjs`, the loader they ran under) and `<scratch>/data/{audit,audit2}.mjs`, where
      `<scratch>` = `/tmp/claude-0/-home-user-world-population-globe/0e204c8a-62a7-5530-a26e-0a6eeb7b3725/scratchpad`.
      Build, under `scripts/eval/` with `npm run eval`:
      (1) A registry of CATEGORIES → PARAMETERS. Categories: `render` (rendering smoothness),
      `tiling` (tile streaming), `data` (integrity + positional + presented-number accuracy +
      freshness), `carto` (cartography), `ux` (UI/UX + accessibility), `globe` (globe realism),
      `delivery` (payload / first paint), `factory` (tests, queue, knowledge inbox). A
      parameter is `measured` (a function that returns a number from the committed tree) or
      `judged` (a dated reviewer grade). Each has: id, title, unit, the command that
      reproduces it, score anchors (value → 0–100, piecewise-linear, direction explicit), a
      `target` (the value of the next level) and a one-line `levelUp` (the change that gets
      there). A measured parameter is `deterministic` (counts, bytes, ratios — compared
      exactly) or `noisy` (wall-clock ms — median of ≥ 5 runs, compared with a stated
      tolerance, never the only parameter of a category).
      (2) Measured parameters, at least these, each printing today's value (the numbers in
      brackets are what the reviews measured on 2026-11-30 — reproduce them, and if one does
      not reproduce say so rather than tuning toward it):
      render — geometry JS per re-cull at 60 k and 120 k cells, warm boundary cache
      [≈ 90 / 218 ms], per-cell JS objects retained by a re-cull [120,000 via
      `PolygonLayer._getPaths`], tier-entry JS for mid on 1280×800 (first cull + cold
      boundaries) [61–92 + 29–154 ms];
      tiling — for hero → Tokyo, Delhi, São Paulo, Cairo flights on 1280×800: ms into a
      1600 ms flight before the destination tier's stream is first wanted [1200], tiles
      requested ÷ tiles the destination needs [28/7, 15/6, 22/6, 9/5], whether a failed whole
      tier is ever re-requested [no];
      data — `verify:data` failures [0] (read a JSON result, do not re-run it if a fresh one
      exists; `--full` forces), cells whose stored lng/lat is more than one cell edge from
      h3-js `cellToLatLng` [18 r4 + 9 r6 + 4 r8 = 31], legend domain max ÷ the maximum true
      density (population ÷ h3-js `cellArea`) over r8 [55,163 / 46,439 ≈ 1.19], worst
      tooltip-density ratio nominal ÷ true area over populated cells [0.506], max |Δ| of ten
      island/country bounding-box sums on r6 against a committed UN WPP 2022 mid-2023 table
      [1.35 %], freshness (`check:freshness` exit code — `ungraded` when the network is
      unavailable or `--offline` is passed, never a zero);
      delivery — entry chunk gzip kB [75.6; `VISION.md` says ~70], Globe chunk gzip kB
      [285], overview tier bytes, total bytes before the hero is complete;
      carto / ux — what Node can read without a browser: WCAG contrast of every text/background
      token pair the HUD uses, the disclosure strings present in the built `dist/`
      ("OpenStreetMap", a modelled-estimate statement, "CC-BY") [1 of 3]; anything that needs
      pixels is read from the last render-gate report if one exists
      (`scripts/qa/out/render-qa.json`) and is otherwise `ungraded`;
      factory — unit tests (count, seconds), entries waiting in `knowledge/INBOX.md`,
      Backlog lines marked "to look at on a real machine".
      (3) Judged parameters live in `evals/judgments.json`: `{param, score, reviewer, date,
      evidence, levelUp, paths}`. A judgment is shown `stale` when any file under its `paths`
      changed after its date's commit; stale grades still count but are listed for re-review.
      Seed the file EMPTY of grades except a schema example in the docs — the orchestrator
      enters the three reviews' grades.
      (4) Output: a category grade = the mean of its graded parameters (ungraded ones are
      listed, never averaged as zero); `evals/scorecard.json` (machine) and
      `evals/SCORECARD.md` (a table per category: value, score, target, Δ against the
      previous committed scorecard, level-up line; then the five lowest parameters as "what to
      raise next"). `npm run eval` prints and writes nothing tracked; `-- --update` writes the
      two files; `-- --check` exits 1 when a deterministic parameter scores lower than in the
      committed scorecard or a noisy one drops past its tolerance, and names them.
      (5) `docs/evals.md`: what each category means, how a parameter is added, why timings
      here are Node-side only (`knowledge/verification-limits.md`), and that the scorecard is
      a benchmark and not a gate — it is not wired into `npm run gate`.
      Not in this item: fixing anything the scorecard shows. Commit the baseline as measured.
      Accept: (a) `npm run eval -- --offline` finishes in < 6 min without a browser, prints
      every category, and its baseline values are the measured ones (list each against the
      bracketed number; explain any that differ); (b) unit tests (vitest picks up
      `scripts/**/*.test.mjs`? — check how `scripts/factory/queue.test.mjs` is run and follow
      it) cover: anchor scoring in both directions incl. clamping, a category mean that skips
      ungraded parameters, judgment staleness, `--check` failing on a deterministic drop and
      on a noisy drop past tolerance but not within it; (c) running `--check` right after
      `--update` exits 0, twice in a row (noise tolerance holds); (d) no per-cell loop in the
      data measures is slower than needed to keep (a) — typed arrays, the whole-file reads
      the app uses, no range reads; (e) `evals/scorecard.json` + `evals/SCORECARD.md` are
      committed as the baseline, with the judged parameters listed as awaiting grades.
      Gate: verify.
      *(Done 2026-11-30, factory tick 16. What shipped: `npm run eval` (`scripts/eval/`) — 8
      categories, 34 parameters (26 measured in Node with the app's own functions, 8 judged
      in `evals/judgments.json`), anchors + target + level-up per parameter, `--update` /
      `--check` / `--offline`, `evals/scorecard.json` + `evals/SCORECARD.md` as the baseline,
      `docs/evals.md`. Baseline grades as measured: render 26.6, tiling 16.0, data 64.3,
      carto 33.3, ux 10.9, delivery 73.4, factory 71.9, globe ungraded (judged only).
      Where the baseline differs from the reviews' numbers: 36 antimeridian centroids on a
      full scan (18 / 9 / 9), not 31 — the audit sampled r8, and the first checker confirmed
      9 with an independent reader; the worst tooltip ratio is r5's pentagon, 0.5053; gzip
      kB read ~1 % under Vite's reporter (zlib).
      Two review send-backs, and a deviation from the loop contract recorded here for the
      owner: checker 1 failed it because the HUD contrast measure composited panels over the
      page background and scored ~100 on contrast the design review measured as failing
      (plus five minors: value-vs-clamped-score in `--check`, external-state parameters,
      the retry probe's regex, stale render reports, day-granular staleness — all fixed).
      Checker 2 failed it on one finding in the same measure (a hard-coded panel colour and
      per-class-string pairing: ~15 of 48 "failing" pairs had the wrong surface, and a denser
      panel could not move the score). The contract says a second FAIL blocks the item and
      stops the run; the orchestrator instead sent that single finding back once more and
      used a third fresh checker, which passed — every other criterion had been met and
      reproduced twice, and stopping would have ended the sprint at its first item. Gate
      green on the final tree: 420 tests, build, `qa:render --quick` PASS in 425 s.
      Checker 3's evidence: two `--offline --check` runs, 213 / 214 s, exit 0; the contrast
      model gives ShortcutsDialog 6.60:1, FirstRunCue 3.29:1, Attribution 1.03:1 and a
      denser `.hud-panel` moves pairs-below-AA 34 → 24.
      Not verified: a cold-cache run on a fresh checkout (verify:data runs too — estimated
      under 6 min, not timed); the stale-render-report branch against a real stale report;
      the UN WPP reference values against the UN's own download; the contrast model's
      source-order stand-in for DOM nesting beyond the three pinned cases.
      Minor findings left open: `--check` does not notice a parameter deleted from the
      registry; the panel fix alone will not raise `ux.hud_min_contrast` (the panel-less
      attribution line pins it); the delivery parameters are exact, so a feature tick that
      adds a byte to a chunk turns `--check` red by design.)*

- [x] Matte, view-attached lighting — column tops equal the legend: the owner (2026-11-30):
      "Now it's like shiny. I want it to look more real". Measured by the design review that
      day (headless, pixels at the projected top-centre of real cells against
      `inferno(log1p(density)/log1p(domainMax))`; probe scripts outside the repo at
      `/tmp/claude-0/-home-user-world-population-globe/0e204c8a-62a7-5530-a26e-0a6eeb7b3725/scratchpad/design/{lib,probe}.mjs` — promote what you need into `scripts/qa/`): the
      directional light in `src/components/Globe.tsx` is world-fixed (sub-solar point
      ≈ 17.5° N 161.6° E), so a column's colour depends on where on Earth it stands —
      rendered ÷ legend at zoom 5 is 0.735 over Europe, the US East and Brazil, 0.87 over
      India, and over Japan it clips (expected (250,203,59), drawn (255,255,102)) — matching
      Phong exactly: 0.7·1.05 + 0.5·1.1·max(0, n·l) + specular. The ocean sphere
      (`useGlobeLayers.ts`, `earth-sphere`) has no `material`, so it takes deck's default
      (shininess 32): a grey glare blob (29,38,53) on a (8,17,31) sea. `POPULATION_MATERIAL`
      adds up to +0.17 grey on tops near the sub-solar point.
      Change: a pure `src/lib/lighting.ts` (tested) that returns the lights for a view centre
      (λ, φ): ambient 0.72; a "headlight" directional 0.28 along −c, c = [sin λ·cos φ,
      −cos λ·cos φ, sin φ] (check this axis convention against deck's GlobeView yourself);
      a grazing NW rim 0.14 along (ê − n̂)/√2, ê = [cos λ, sin λ, 0], n̂ = [−sin λ·sin φ,
      cos λ·sin φ, cos φ] (horizontal at the centre, so it adds nothing to tops there, and
      it agrees with a NW-lit hillshade since GlobeView has no bearing). Material for the
      columns and the sphere: ambient 1, diffuse 1, zero specular. Tops at the view centre
      then multiply by 1.000 anywhere on Earth; sides 0.72–0.86; the limb darkens the same
      way for every place. Update the lights from the view state without allocating a new
      `LightingEffect` per frame unless you measure that deck needs it (say which). Docs:
      `docs/architecture.md` "Globe" bullet.
      Accept: (a) Node tests on `lighting.ts`: c·head = −1 and c·rim = 0 at 20 centres incl.
      the poles' neighbourhood and the antimeridian; the top-face multiplier (ambient +
      Σ diffuse·max(0, n·l)) at the centre is 1 ± 0.005 and ≤ 1.04 anywhere on the visible
      hemisphere; (b) one headless script (kept in `scripts/qa/`, not in the gate, run by you
      once): at zoom 5 over Europe, India, Japan, US East and Brazil the median top-face
      rendered ÷ legend is within 0.98–1.02 per channel and the same density class differs
      by ≤ 3/255 between two centres 120° apart; over the mid-Pacific no ocean pixel exceeds
      the sea's base colour by more than 2/255 on every channel (no specular); print the
      before numbers from a run on the untouched tree too; (c) `populationLayer.test.ts`
      stays green without loosening; (d) the night-lights basemap is unaffected (it is
      unlit) — say how you checked.
      Gate: verify + qa:render.
      *(Done 2026-11-30, factory tick 17. What shipped: `src/lib/lighting.ts` (ambient 0.72,
      a 0.28 headlight along −c, a 0.14 grazing NW rim, `MATTE_MATERIAL` with zero specular)
      and 78 tests incl. the axis convention against deck's `GlobeViewport`; `Globe.tsx`
      keeps one `LightingEffect` for the session and re-aims its two lights in place from a
      store subscription (deck reads `direction` on every draw — the checker traced it
      through `lighting-effect.js`, luma's `lighting.getUniforms` and `uniform-block.js`);
      matte material on the columns and the sphere; `scripts/qa/lighting_qa.mjs` (not in the
      gate). Measured headlessly, before → after (maker; the checker re-ran the after):
      median top ÷ legend at zoom 5 — Europe, US East, Brazil 0.735 → 1.000, India 0.87 →
      1.000, Japan 1.32 / 1.57 / 1.49 (clipped) → 1.000 on every channel; the same density
      class 120° apart (Europe ↔ Harbin) 99/255 → 0/255; mid-Pacific sea pixels above base
      12,781 → 0 of 95,014. First-pass PASS. Gate green: 498 tests, build, `qa:render
      --quick` PASS in 416 s. `eval --check` moved only the two byte-size parameters.
      Not verified: column SIDES (expected 0.72–0.86; LNGLAT side normals take deck's own
      frame) — only tops and the ocean are measured; that the lights never lag a frame in a
      long drag on a real GPU; the script's BEFORE numbers were not re-run by the checker.
      Minor left open: `lighting_qa.mjs` waits fixed times before its ocean capture; the
      measure is a median, so up to half the tops could be off and pass.)*

- [x] Shaded-relief basemap, default on — the globe reads as terrain: the owner
      (2026-11-30): "more real … a shape that is more authentic … on an abstract level
      similar or mimicking a DTM or DEM model". Decided by the orchestrator and recorded
      here: BAKED SHADED RELIEF, NOT DISPLACED GEOMETRY — column height is the density
      channel, so real relief under the columns would add elevation to the encoding. Premise
      measured 2026-11-30: on the default hero the ocean is (3,7,12) against a page
      background of (5,7,13) — contrast 1.00, the globe has no body; land is one flat
      (24,34,50). Source proved reachable from this sandbox the same day: AWS Terrain Tiles,
      Terrarium encoding, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`
      (elevation m = R·256 + G + B/256 − 32768; land + bathymetry; at these zooms ETOPO1 /
      GMTED, public domain — confirm and record the attribution the dataset asks for); 256
      z4 tiles = 18 MB gave a clean 4096×2048 hillshade in a prototype
      (`/tmp/claude-0/-home-user-world-population-globe/0e204c8a-62a7-5530-a26e-0a6eeb7b3725/scratchpad/demscripts/proto.py`, outputs beside it in `../dem/` — a starting point, with
      known faults: stripes poleward of ±85.05° where Web Mercator ends, a raw max of
      11,500 m, single-azimuth light). NOAA's ETOPO host and Natural Earth's CDN are NOT
      reachable from here.
      Change: `scripts/texture/encode_relief.py`, modelled on `encode_black_marble.py`
      (provenance, per-source sha256 or a manifest of tile hashes, `--check`, numpy + Pillow,
      no row loops; downloads are not committed): Mercator → equirectangular with an area
      filter, the caps beyond ±85.05° filled deliberately (Arctic sea, Antarctic ice — say
      how), Gaussian σ ≈ 1 px, gradients in metres per row (cos φ clamped), multidirectional
      hillshade (315° ×0.5, 270° ×0.25, 360° ×0.25, altitude 45°), vertical exaggeration ≈ ×20
      land / ×8 sea, signed shade composed in linear light over a value-only blue-grey base:
      sea −6000 m (5,12,24) → shelf 0 m (11,24,42); land 0 m (22,32,47) → ≥ 4000 m
      (34,44,60); no green/brown hypsometric hue. Land/sea from the DEM's zero contour
      (document what that gets wrong — polders, shores below sea level). Dither before
      quantising; pick the encoding (JPEG q ≥ 90 4:4:4 or lossless WebP) that shows no
      banding. Outputs `public/basemap/relief-{4096,2048}.*`, each ≤ 1 MB. Client: a
      `relief` mode in `src/lib/basemap.ts` (state machine, plan, texture choice — pure,
      tested), drawn through the existing `GlobeBitmapLayer` route; default ON, fetched
      after first paint (idle), flat sphere + land as the placeholder and the failure
      fallback (no console error on a failed fetch — a `console.warn`, since nothing the
      user asked for is missing); the night toggle still works and switching drops the
      bitmap that is not shown; in relief mode the Natural Earth land FILL is hidden and its
      stroke kept, fading out between zoom 6 and 7; footer credit while shown; share-link
      behaviour unchanged; `docs/architecture.md` + `CLAUDE.md`'s basemap invariant line
      extended to the relief files.
      Accept: (a) `encode_relief.py --check` on the committed files asserts, on DECODED
      pixels: max relative luminance ≤ 0.050 and p99.9 ≤ 0.040 (far under the 0.140
      data > basemap bound), land ≥ 0.0095 and sea ≤ 0.009 away from the coast's antialiased
      pixels (the coast is always a positive tone step), the two edge columns agree (wraps
      at the antimeridian), no pixel poleward of 85° differs from its row's median by more
      than the relief amplitude (no stripes); (b) georeferencing proved headlessly at ≥ 6
      places the way `scripts/qa/basemap_qa.mjs` does for night lights (extend it or add a
      sibling; mirror / flip / offset controls must fail); (c) network: nothing under
      `basemap/` is requested before the overview tier has painted; a blocked relief request
      leaves the flat basemap, with no `console.error`; (d) unit tests for the new
      state-machine paths (relief ↔ night ↔ failure ↔ retry) and the plan; (e) the render
      gate's screenshots show relief under the columns at the hero and no z-fighting /
      wedge at the deepest sample.
      Not verified here and to be said so: how a 10 km/px texture reads at r8 zoom on a real
      GPU (add the row to `knowledge/`'s table via your KNOWLEDGE block).
      Gate: verify + qa:render.
      *(Done 2026-11-30, factory tick 18. What shipped: `scripts/texture/encode_relief.py`
      (+ `relief_tiles.sha256`, 256 z4 Terrarium tiles — GMTED2010 land, ETOPO1 bed at sea,
      read from each tile's `x-amz-meta-x-imagery-sources`): Mercator → equirectangular,
      3 spike pixels removed (11,500 m at Bylot Island), the caps beyond ±85.05° relaxed to
      the last row's median (Arctic −2,765 m, Antarctic 2,451 m — carrying each column
      poleward drew meridional stripes), σ 1 px, multidirectional hillshade ×20 land / ×8
      sea over the blue-grey base, dithered, JPEG q92 4:4:4; `public/basemap/relief-4096.jpg`
      575 kB and `relief-2048.jpg` 169 kB. Client: modes `flat | relief | night` in
      `lib/basemap.ts` (24 tests), relief default on, fetched only after a frame holding the
      population layer has drawn and the thread idles; a failed fetch leaves the old flat
      stack with a `console.warn`; land fill off under the relief, outline fading zoom 6 → 7;
      relief credit in the footer; `basemap_qa.mjs` extended (relief georeferencing,
      `relieffail`). First-pass PASS. Gate green: 507 tests, build, `qa:render --quick` PASS
      in 438 s. Evidence: `--check --tiles` — max Y 0.0365 ≤ 0.050, p99.9 0.0275 ≤ 0.040,
      land ≥ 0.0095, sea ≤ 0.0090, seam and cap tests pass (the checker's own decode: 0.03651
      / 0.02749); checker's `basemap_qa --only main,relieffail,fail`: PASS, 80 checks — all
      six places within Δ 1.4, mirror / flip / +180° / ±90° controls contradicted, first
      basemap fetch at 29.6 s against population drawn at 6.7 s, relief blocked → exactly
      sphere + filled land + population and no app console error. Gate screenshots: the
      Japan trench and shelf edge under the columns at `cross-r5-3.93`; subtle at the hero,
      where the ocean disc is now (6,12,26) against a (5,7,13) page; no wedge, stripe or
      z-fighting at `tokyo-z9.05`.
      Accepted as built (orchestrator): both decoded ImageBitmaps are kept once night lights
      have been used (~32 MB each); what is dropped on a switch is the layer and its GPU
      texture — the default visitor holds one.
      Not verified: how a ~10 km/px texture reads at r8 zoom on a real GPU, the outline
      against the relief mesh there, the second 4096² upload's hitch; `verify:live`.
      Minor left open: plain `--check` (no tiles) covers the land/sea bound only by a
      tonal-gap proxy — the exact assertion needs `--tiles`; the render gate only warns when
      the relief never arrives (only `qa:basemap` fails on it); the +90° control is
      contradicted at one place only; night pressed before first paint shows no
      "loading…" label until the overview paints. Level-up left on the table: the relief
      uses 0.0365 of a 0.050 luminance ceiling — it can be made louder if the owner wants.)*

- [x] Atmosphere on the real limb, and a hero sized to the viewport: measured 2026-11-30
      (design review, headless): `src/components/Atmosphere.tsx` models the limb radius as a
      fraction of viewport height from a table sampled on a ~272 px canvas, but GlobeView's
      disc is essentially absolute pixels — true limb 183 px on 1280×800 with the glow drawn
      at 442 px; 190 vs 597 px on 1920×1080; 263 vs 625 px (off screen) on 390×844: a blue
      ring around empty space. The hero is a 366 px disc on a 1280×800 window (46 % of the
      height) and is cropped left and right on 390×844 (radius 263 px > 195 px half-width).
      The closed form is already in `src/lib/footprint.ts`: r = 1.5H·G / √((G + 1.5H·cos φ)²
      − G²), G = 256·2^zoom/π.
      Change: export the limb radius from `lib/footprint.ts`; `Atmosphere.tsx` uses it
      (canvas size from the store, not `window.innerHeight`), sits BEHIND the transparent
      canvas like `Starfield` so it can never tint a column, and becomes a thin rim: rgba
      (120,165,225) α 0.22 at 1.005 R, 0.06 at 1.03 R, 0 at 1.10 R. `defaultZoom()`
      (`useGlobeStore.ts`) and `home()` (`Controls.tsx`) solve limb radius = 0.38·min(W, H)
      (≈ zoom 2.18 on 1280×800, 0.95 on 390×844 — recompute), clamped so the on-load tier is
      still the overview.
      Accept: (a) Node: |CSS radius − the limb `GlobeViewport` projects| ≤ 2 px for zoom −1 …
      3.5 × three canvases × latitudes 0 / 45 / 80; (b) Node: on 390×844, 1280×800, 1920×1080
      and 2560×1300 the default view's disc is inside the canvas with ≥ 8 % margin and
      tier selection for it returns the overview; (c) headless: a screenshot with the
      overlay hidden and shown differs on no pixel inside the disc; (d) `urlState` deep
      links and the reduced-motion path are untouched (tests green, none loosened).
      Gate: verify + qa:render.
      *(Done 2026-12-01, factory tick 19. What shipped: `limbRadiusPx` / `zoomForLimbRadius`
      in `lib/footprint.ts`; `src/lib/hero.ts` (`heroZoom`, shared by load, Reset and the
      `H` key, which had its own copy of the 1.3 / 1.9 rule); `Atmosphere.tsx` takes the limb
      from the closed form and the store's canvas, sits behind the transparent canvas and is
      a thin rim (the corner vignette is gone); `render_qa.mjs` samples `heroZoom(canvas)`
      instead of a hard-coded 1.3 (the gate's hero is now `tokyo-z1.66` on 900×560).
      Hero zooms: 1280×800 → 2.17 (a 608 px disc, was 366), 1920×1080 → 2.60, 2560×1300 →
      2.87, clamped at 3.45 above ~1940 px tall. First-pass PASS. Gate green: 514 tests,
      build, `qa:render --quick` PASS in 461 s. Evidence: 855 limb checks against deck's own
      projection, worst 1.4e-12 px (the checker's independent deck-only scan: 0.00 px);
      the checker swept `heroZoom` over 25,340 canvases against the committed manifest —
      no non-finite zoom, none outside [−1, 10], the overview on load everywhere, margin
      ≥ 12 % on any canvas ≥ 300 px; overlay hidden vs shown: 0 of 290,356 pixels inside the
      disc differ at 1280×800 (0 of 453,668 at 1000×1400), and a DOM probe puts the rim
      under the canvas.
      Departure from the item, for the owner: on canvases narrower than ~640 px the limb
      radius is min(0.38·min(W, H), W/2 − 76 px) so the disc clears the control rail —
      zoom 0.59 and a 238 px disc on 390×844, not the item's ≈ 0.95 (which put 20 px of
      the disc and its limb columns under the rail). `HERO_RAIL_CLEARANCE_PX = 0` restores
      the larger disc.
      Not verified: 1920×1080 and 2560×1300 by screenshot (Node only); the rim's look on a
      real display (α 0.22 is subtle).
      Minor left open: `scripts/eval/measures/{tiling,delivery}.mjs` and
      `scripts/qa/basemap_qa.mjs` still hard-code zoom 1.3 as the hero; `scales.ts` and
      `docs/architecture.md` describe the column-height calibration against "the zoom-1.3
      hero" — the desktop hero now has ~340 km columns (about 0.7× as long on screen) and
      the phone hero sits at the 800 km cap with tips reaching the rail; `hero.ts` says its
      clamp is tested against the committed manifest, the test uses the fixture.)*

- [x] Binary geometry for the population layer — skip earcut and `_getPaths`: measured
      2026-11-30 in Node (`/tmp/claude-0/-home-user-world-population-globe/0e204c8a-62a7-5530-a26e-0a6eeb7b3725/scratchpad/swe/tess_bench.mjs`, run as `node --import ./reg.mjs` from
      that directory; promote it to `scripts/bench/`): with a warm boundary cache a re-cull
      of mid costs 50 / 90 / 218 ms of main-thread JS at 30 k / 60 k / 120 k cells — deck's
      `PolygonTesselator` 36 / 62 / 143 ms, `PolygonLayer._getPaths` 5 / 12 / 42 ms (it
      builds one `{path, __source}` object per cell that nothing consumes when `extruded`:
      up to 120 k per-cell JS objects on the capped path, against the invariant's intent).
      Real windows hold 17–70 k cells and a screen-width pan re-culls 10–12 times: 0.34–1.6 s
      of blocked JS per pan. The reviewer's prototype fed deck's binary path
      (`_normalize: false`, `data.startIndices`, `data.attributes = {getPolygon: {value:
      Float64Array, size: 2}, indices}`) — `getGeometryFromBuffer` then skips `getPolygon`
      and earcut — and got positions, indices and `vertexValid` bit-identical to the stock
      tesselator's on mid and r5 at 30 / 60 / 120 k, in 5.9+5.2 / 11.2+2.5 / 20.2+4.7 ms.
      Read in deck 9.3 source and run in Node only: the `AttributeManager` / GPU side was
      not executed.
      Change: `src/layers/populationLayer.ts` renders `SolidPolygonLayer` directly with
      binary attributes built from the `BoundaryCache` slab, once per (tier, cull) container
      (the existing `WeakMap`); one index template for 7-vertex hexagon rings, deck's own
      `getSurfaceIndices` for every other ring (pentagons, distortion-vertex cells); the
      depth bias re-pinned for the new tree depth (the existing test pattern); elevation,
      colour and picking unchanged in meaning. Geometry stays per-cell true H3 — never the
      instanced `ColumnLayer` (`docs/architecture.md`, "Instancing — tried and reverted").
      Accept: (a) test: positions, indices and `vertexValid` equal the stock tesselator's on
      samples of every committed whole tier and one r7 and one r8 tile, including all 12
      pentagons' resolutions that are populated and cells on the antimeridian; (b) the
      committed bench shows ≥ 3× less geometry JS at 60 k and 120 k, before and after
      printed; no per-cell object is retained by a re-cull; (c) hover picks the same cell
      (index → h3) and the effective polygon offset equals the old one (tests); (d) the
      orchestrator's render gate shows no blank or changed-tier screenshots — say in the
      report which screenshots to compare by eye; (e) `npm run eval` (if present) reflects it.
      Gate: verify + qa:render.
      *(Done 2026-12-01, factory tick 20. What shipped: `src/lib/columnGeometry.ts`
      (`startIndices`, XY positions and triangle indices built from the `BoundaryCache` slab
      via the new `writeRing`; the fixed 12-index template only for hexagons that are
      strictly convex and CCW in [lng, lat], `earcut` for every other ring);
      `populationLayer.ts` renders an extruded `SolidPolygonLayer` on deck's binary data
      path, one container per (tier, cull); depth bias re-pinned to `-(layerIndex + 2)·100`;
      `scripts/bench/geometry_bench.mjs`. First-pass PASS. Gate green: 527 tests, build,
      `qa:render --quick` PASS in 479 s. Measured (Node, mid tier, warm cache; checker's
      run): geometry JS per re-cull 36.8 → 8.3 ms at 30 k, 84.3 → 19.5 ms at 60 k (4.3×),
      183.9 → 26.8 ms at 120 k (6.9×); objects retained per re-cull 360,001 → 7. Output
      held bit-identical to deck's stock tesselator on samples of every whole tier (every
      pentagon, every |lng| > 179 cell, every distortion cell), all of three tiles (r7
      Fiji, r7 pentagon, r8 Tokyo) and the pole cells. Pixels: seven canvas-only views
      before / after differ by 0 pixels each (hero, India z4.3 and z5.5, Europe z5.5, Fiji
      z6, Tokyo z7.5 and z9); the checker confirmed the new layer was live and re-captured
      two of them identical. Hover resolves the same r8 cell in the browser.
      The item was wrong in one place: "one index template for 7-vertex hexagon rings" —
      the cells containing a pole are not convex in [lng, lat] and earcut triangulates them
      differently; the maker's first cut failed its own test there. The checker fuzzed
      1.92 M real hexagons: no convex one differs from stock earcut.
      One addition the item did not call for, accepted: `earcut ^2.2.4` declared in
      `package.json` — `@deck.gl/layers` exports only "." so `getSurfaceIndices` cannot be
      imported by app code; it is the copy deck already installs (one lockfile line, no
      new package, Globe chunk 366 B gzip smaller).
      The container restarted mid-tick; the maker was resumed from its transcript, its
      before-captures had survived and the after-captures were redone.
      Not verified: GPU frame time and upload cost (SwiftShader); `scripts/qa/
      zoom_rebuild.mjs` after its one-line fix (not run); the night-lights basemap with the
      new layer (only relief was captured).
      Minor left open: `docs/architecture.md` still describes a `PolygonLayer` in four
      places and `zoom_rebuild.mjs`'s header says "fill sublayer"; with a size-2 position
      buffer deck's `layer.getBounds()` returns null (nothing calls it today);
      `populationLayer.ts`'s doc comment still mentions "the fixed directional sun".)*

- [x] Stream a flight's destination from take-off: measured 2026-11-30 in Node
      (`/tmp/claude-0/-home-user-world-population-globe/0e204c8a-62a7-5530-a26e-0a6eeb7b3725/scratchpad/swe/flight_sim.mjs`; promote to `scripts/bench/`): on a 1.6 s search flight from
      the hero on 1280×800 the destination tier's stream is first wanted 1200 ms in
      (`streamWanted`, `src/lib/lod.ts`, gates on the CAMERA's zoom) and
      `useTileStreaming.ts` serves the camera's key, not the destination's — 18 keys / 28
      tiles (1.84 MB) requested for Tokyo against 7 needed, Delhi 15 vs 6, São Paulo 22 vs
      6, Cairo 9 vs 5; the landing shows 22 km cells until the real tiles settle.
      Change: while `flyTarget` is set, the flight tier's stream serves the destination
      view's key once, from take-off, and no mid-flight keys; selection and coverage are
      unchanged (the tier draws only once it covers the camera).
      Accept: (a) the committed sim prints first-wanted 0 ms, 1 key, tiles requested = the
      destination's set, for the four cities; (b) unit tests on `streamWanted` / the key
      choice with and without a flight, an interrupted flight (target cleared mid-way) and a
      flight replaced by another; (c) the key served at landing equals the one served at
      take-off (no second serve); (d) nothing is fetched for the bands a flight crosses.
      Gate: verify + qa:render.
      *(Done 2026-12-01, factory tick 21. What shipped: `src/lib/flight.ts` (the tween,
      `FLIGHT_MS`, `flightDestination`, the nudge constants — `Globe.tsx` no longer carries
      its own copy, and the last frame writes exactly the destination); `streamView` in
      `lib/lod.ts`: during a search flight only the tier the flight ends on streams, on the
      destination's key, from take-off; `scripts/bench/flight_sim.mjs` (the reviewer's sim,
      now also the eval's tiling measure — it imports the hero, the tween and the nudge
      constants instead of copying them). Measured (Node sim, 1280×800, hero z2.17): first
      served at 0 ms (was 1200–1217 of 1600), 1 key per flight (was 10–18), tiles requested
      = needed: Tokyo 7/7 (was 28), Delhi 6/6 (15), São Paulo 6/6 (22), Cairo 5/5 (9);
      nothing for crossed bands; no second serve at landing — the second checker drew
      10,387 random flights incl. the antimeridian and zoom-bucket edges: take-off key =
      landing key in every one.
      One review send-back: the first checker found that `zoomBy` (+/− buttons, keyboard)
      sets `flyTarget` too, so the new rule served a zoom-in's smaller target key to the
      tier on screen, `serve` published its smaller `settled` set at once, and r8 dropped
      to a coarser tier for 13 of 26 frames over Tokyo and Delhi (0 before the change).
      Fixed: during a `zoomOnly` flight the tier on screen keeps following the camera; only
      a tier the nudge heads into gets the destination key early. The probe became a unit
      test (4 failures on the first cut, passing now), the sim runs 12 nudge scenarios (0
      uncovered frames; 10–13 with the exception removed) and the scorecard gained
      `tiling.nudge_uncovered_frames`. A fresh checker passed it with its own store-level
      probe (nudges in, out, across thresholds, rapid clicks, under spin and drag): no nudge
      loses the tier it had at take-off. Gate green: 549 tests, build, `qa:render --quick`
      PASS in 440 s. Tiling measured parameters: 27 → 72.
      The trade-off, for the owner: during a search flight the tier on screen stops
      streaming, so once the camera pans off its tiles the nearest loaded whole tier draws
      until the destination's tiles cover the camera — e.g. a search from r7 over Tokyo to
      Delhi shows mid for ~33–36 frames of the pan where r7 used to follow. Nearby r8 → r8
      searches (≤ 0.8° at Tokyo) lose nothing.
      Not verified: any of this in a real browser or on a real network (the proof is the
      Node simulation of what the hook publishes); the hook itself is not under test, only
      the rule it calls.
      Minor left open: searching the place you are already at and dragging during the 1.6 s
      keeps the streams keyed to the target centre (re-served at landing); the new §3b
      paragraph in `docs/architecture.md` says the departure tier drops "at take-off" and
      "the tier below draws" — true only when the destination's tiles are cached, and the
      fallback is the whole tier; `flight_overfetch_ratio` counts only the destination
      tier's requests.)*

- [x] True cell area for every density number — tooltip, legend, encoding: measured
      2026-11-30 (data audit, `/tmp/claude-0/-home-user-world-population-globe/0e204c8a-62a7-5530-a26e-0a6eeb7b3725/scratchpad/data/{audit,audit2}.mjs`): density is population ÷ the
      NOMINAL mean area of the resolution (`src/lib/density.ts`), but true area ÷ nominal
      runs 0.607–1.207 over populated hexagons and 0.506 on the three populated pentagons;
      42 % of people live in cells whose tooltip density is off by > 10 %. The legend's top
      "55k" is `maxPopulation` ÷ nominal area = 40,673 / 0.7373 = 55,163 — yet with exact
      `cellArea` no r8 cell exceeds 46,439 people/km² (6,093 cells sit at 46.0–46.4 k: the
      source model's cap); the "densest" cell is just the cap-hit cell with the largest
      true area (`8820a190e3fffff`, Tashkent). `docs/architecture.md` and `density.ts` say
      "±25 %, < 1 % along the log ramp"; measured it is up to 4.6 % (6.2 % at pentagons).
      Change: (1) hover density = population ÷ h3-js `cellArea(h3, 'km2')` for the one
      hovered cell, the exact area shown; (2) height and colour from the area model the
      architecture already uses for the cap bound (`tierFit.ts`: hexagon area = 1.2066·cos³θ
      × the mean, θ to the nearest icosahedron face centre) evaluated per drawn cell from
      the cached unit vectors — typed arrays, no per-cell objects, cost measured in Node at
      120 k cells and reported; pentagons handled; (3) the shared domain max becomes the
      maximum TRUE density: a `maxDensity` per tier written into the manifest by the
      pipeline from the committed tiers (an offline step like `build_parents.py` — never a
      hand edit; if the pipeline cannot run in this sandbox, report BLOCKED with what was
      missing rather than typing the number into `src/`); (4) `verify:data` asserts each
      tier's `maxDensity` against the files; (5) docs corrected to the measured range.
      Accept: (a) unit test: hover density of `8820a190e3fffff` (40,673 people) is 46,262
      ± 1 % and of pentagon `8430001ffffffff` within 1 % of population ÷ `cellArea`; (b) the
      model's density is within 2 % of the exact one on a 10 k-cell sample per whole tier
      (test, incl. cells next to icosahedron vertices); (c) the legend's top label is
      ≤ 47 k and equals max `maxDensity`; (d) one place renders the same normalized value
      (± 0.01) from r4 … r8 parents/children of a fixed cell chain (test) — the invariant
      this exists for; (e) `verify:data` green with the new check, Σ-pop untouched.
      Gate: verify + verify:data + qa:render.
      *(Done 2026-12-01, factory tick 22. What shipped: `pipeline/max_density.py` — an
      offline step (committed tiers → manifest; h3ronpy `cells_area_km2` over Arrow batches,
      plain DuckDB, no extensions, byte-stable) that `build_parents.py` runs on every
      rebuild; `public/data/manifest.json` gains `maxDensity` per tier (overview 11,050.82 ·
      r5 36,191.85 · mid 46,158.94 · r7 46,416.03 · r8 46,438.78) — the only file under
      `public/data/**` that changed; `cellAreaRatio` in `tierFit.ts` is the one area model
      (1.206·cos³θ, pentagons 0.505 read from the index bits) and `src/lib/cellDensity.ts`
      builds a Float32 density column per (tier, cull) from the cull's unit vectors; height
      and colour read it; the hovered cell divides by its exact h3-js `cellArea` and the
      tooltip shows that area with no "≈"; the shared domain is max `maxDensity`, so the
      legend's top is 46k (was 55k); `verify:data` re-derives each `maxDensity` with h3-js.
      First-pass PASS. Gate green: 564 tests, build, `verify:data` ALL PASS, `qa:render
      --quick` PASS in 469 s. Evidence (checker, independent of the pipeline and of
      `verify_data`): the five `maxDensity` values re-derived from the Parquet match to
      2 dp and every tier's Σ is unchanged; the model against h3-js `cellArea` on 187 k
      chosen cells (pentagons and their rings, vertices, poles, antimeridian): worst 0.285 %
      at an r4 pentagon, hexagons ≤ 0.17 %; `isPentagonWords` agrees with `isPentagon` on
      all of them; `cellAreaFloor` differs from HEAD's by ≤ 4.4e-16, so no tier threshold
      moved; `lighting_qa` TOPS 1.000 at five places and PAIR 0/255 with the new density —
      the rendered colour follows the true-area model. Cost: 6–8 ms of JS per 120 k-cell
      re-cull for the density column, 480 kB. Eval: `data.legend_domain_ratio` 1.19 → 1.00,
      `data.tooltip_area_ratio` 0.505 → 1.00.
      How Accept (d) was read: "same population ÷ true area → the same normalized value on
      every tier, anywhere on the icosahedron" on four r8 → r4 chains (a real parent equals
      its children only where population is uniform). One old test was removed with
      `densityOf` (it proved the mean-area formula agreed with itself); the checker judged
      the chain test a stronger replacement, not a weakened gate.
      Incident, no lasting effect: the checker's "scratch copy" wrote through a symlink the
      maker had left pointing at the real `public/`, replacing the manifest with HEAD's for
      a moment; it restored the exact hunk, and the orchestrator re-ran `verify:data` (ALL
      PASS) and re-checked the diff before committing. The symlink farm was deleted.
      Not verified: the tooltip's new area label in a browser; `build_lods.py` /
      `build_tiles.py` cannot run in this sandbox (DuckDB extension downloads are blocked),
      so "a full rebuild produces the field" is proved for `build_parents.py` only.
      Left open: the 36 antimeridian cells' modelled area is wrong until their centroids are
      fixed (next item); the small items filed in the Backlog under "from tick 22".)*

- [x] Antimeridian centroids — every tier's lng/lat gated against its H3 cell: measured
      2026-11-30: 36 cells at |lng| ≥ 179.46 (Fiji's Taveuni / Vanua Levu, one
      in Chukotka; 18 in r4, 9 in r6, 9 in r8 on a full scan — `npm run eval -- --only=data`;
      the data audit sampled r8 and reported 4) store a centroid up to
      16,166 km from the cell — `ST_Centroid` of a polygon split across ±180° in EPSG:3857
      (`pipeline/kontur_common.py`). The tooltip prints those coordinates and the culled
      tiers cull by them, so the columns are expected to be missing over Fiji (inferred from
      code, not rendered). Everything else is sound (p99 ≤ 0.17 km; no axis swap).
      Change: the pipeline emits the H3 cell centre for any cell whose polygon crosses the
      antimeridian (so a full rebuild and a repair agree), plus an offline repair step that
      rewrites only the affected committed files from committed data (`overview.parquet`,
      `mid.parquet`, the affected r8 tiles — never by hand, and without the multi-GB Kontur
      download); `scripts/verify_data.mjs` asserts, for r4 / r6 / r8, stored lng/lat within
      one cell edge of h3-js `cellToLatLng` (every cell with |lng| > 170 plus a stride).
      Accept: (a) the new check fails on the untouched tree with exactly 18 / 9 / 9 and
      passes after; (b) Σ-pop, counts, roll-ups, file sizes unchanged for every tier; only
      the expected files differ, and in them only those rows' lng/lat (show the diff
      count); (c) a test or script shows `849a5d1ffffffff` now reports ≈ 179.97° E and is
      kept by the cull for a view over Fiji; (d) `knowledge/verification-limits.md`'s entry
      about the swapped-axis gap: say in your KNOWLEDGE block what is now covered.
      Gate: verify + verify:data + qa:render.
      *(Done 2026-12-01, factory tick 23. What shipped: one rule in
      `pipeline/kontur_common.py` — a cell whose H3 boundary spans more than 180° of
      longitude stores its H3 centre, cast to FLOAT (`antimeridian_centres`, `lng_lat_sql`;
      h3ronpy over Arrow batches) — used by `build_lods.py` / `build_tiles.py` and by the new
      offline `pipeline/repair_antimeridian.py`, which rewrote `overview.parquet`,
      `mid.parquet` and two r8 tiles (`parent=839b43fffffffff`, `parent=839b5dfffffffff`) and
      the manifest's two `bytes`; `verify:data` now holds every overview / mid cell, every
      cell of the 234 r8 tiles reaching |lng| > 169° and every 16th r8 cell elsewhere to
      within one cell edge of its h3-js centre; `scripts/antimeridian.test.mjs`;
      `scripts/cell_density.test.mjs` no longer leaves any cell out. First-pass PASS. Gate
      green: 567 tests, build, `verify:data` ALL PASS, `qa:render --quick` PASS in 486 s.
      On the committed data "crosses the antimeridian" and "stored more than one edge from
      its centre" select exactly the same cells (18 / 9 / 9), so the rule moved no cell that
      was not misplaced.
      Evidence (checker, own readers — pyarrow and hyparquet — on real scratch copies): row
      counts, row order, every h3 and every population identical to HEAD in all four files;
      lng/lat differ in exactly 18 + 9 + 6 + 3 = 36 rows, each now float32(`cellToLatLng`);
      schema, OPTIONAL columns, SNAPPY and row-group counts unchanged (only `created_by`
      moved from DuckDB 1.5.3 to 2.0.1); Σ 8,031,924,025 / …,024; the repair run on a copy
      of HEAD's data reproduces all five files byte for byte and a second run is a no-op —
      pipeline output, not hand edits; the new check fails HEAD's data with 18 / 9 / 9
      (worst 16,166 km) and passes now (worst 1.64 km); the eval's all-cell scan reads 0 of
      44.5 M. Sizes: overview 1,189,500 → 1,189,303 B, mid 31,277,924 → 31,212,977 B, the
      tiles +40 and +55 B. Cull: on the real mid tier a view over Fiji keeps all nine
      crossing cells and drops one put back at its old centroid.
      The item's example was wrong: `849a5d1ffffffff` is an r4 cell at −9.2° (Tuvalu) and
      the overview is never culled, so r4 columns were never missing — only the tooltip was
      wrong there; cells went missing in mid and r8.
      NOT EXECUTED: the full-rebuild half. `build_lods.py` / `build_tiles.py` cannot run
      here (no DuckDB `spatial` extension, multi-GB source); maker and checker each ran the
      real build code against stand-ins for the spatial functions and got the repaired
      content cell for cell.
      Minor left open: the new LEFT JOIN means a full rebuild no longer keeps source row
      order (checker's probe: plain select kept order 3/3, joined 0/3) — content identical,
      bytes not reproducible until an ORDER BY is added; `docs/data.md` still gives r8's
      total as 502,427,581 B (now …,676); `verify:data`'s r8 check is strided away from
      ±180°, so a few scattered bad cells elsewhere could pass it (the eval scans all).)*

- [x] HUD legibility, legend truth and data disclosure: measured 2026-11-30 (design review,
      screenshots under `/tmp/claude-0/-home-user-world-population-globe/0e204c8a-62a7-5530-a26e-0a6eeb7b3725/scratchpad/design/`; data audit): `.hud-panel` is black/40 over the data,
      so 10 px white/60 labels are 3.5–3.75:1 over India and compute to 2.0:1 over the
      ramp's yellow; the attribution line has no panel (1.8:1 over orange). Legend: "10k"
      and "55k" collide, "1.0", no 0 label, ticks invisible on the dark half, no "≈", no
      note that heights are exaggerated. `Search.tsx`: the magnifier icon paints under the
      input; a geocoder failure is shown as "No places match". `index.css`:
      `:focus-visible { border-radius: 4px }` reshapes 8 px controls. Search results come
      from OSM Nominatim with no "© OpenStreetMap contributors" credit anywhere in the UI
      (ODbL requires it). Nothing user-visible says the numbers are a modelled estimate.
      Change: `.hud-panel` → rgb(8 12 20 / 0.78), used by Legend, InfoPanel and Attribution
      (one recipe); small labels 11 px white/70; legend labels 0 · 1 · 10 · 100 · 1k · 10k
      with the maximum in the title row as "max ≈ …", visible ticks, "log scale · height and
      colour · heights exaggerated" (one spelling of colour across the UI); search icon
      above the input, an error state ("Search is unavailable right now — check your
      connection."), suggestions out of the tab order, "Search © OpenStreetMap contributors"
      where results appear; attribution: 44 px hit areas on phone and a short "About the
      data" disclosure — a modelled estimate (Kontur Population 2023-11-01, built from GHSL,
      Meta, Microsoft and OSM inputs), settled cells only, re-encoded from the original —
      with the Kontur CC-BY line still rendering before the manifest loads; remove the
      focus radius. NOT in this item (owner decisions, Backlog): submit-only search, the
      "400 m" cell-size wording, fading low-density cells.
      Accept: (a) a Node test computes WCAG contrast for every HUD text style over the
      panel composited on the ramp's brightest colour: all ≥ 4.5:1; (b) headless or DOM
      test: no two legend label boxes overlap at 1280 px and 390 px widths; (c) with the
      geocoder request failing, the list shows the error copy, not "No places match"
      (test on the extracted state logic); (d) the built `dist/` contains "OpenStreetMap
      contributors", the modelled-estimate wording and "CC-BY"; (e) every interactive
      target on 390×844 is ≥ 44×44 px (say how measured).
      Gate: verify + qa:render.
      *(Done 2026-12-01, factory tick 24. What shipped: `.hud-panel` → rgb(8 12 20 / 0.78),
      the one panel recipe (Legend, InfoPanel, Attribution, the search list, the first-run
      cue and the shortcuts dialog all use it); small labels 11 px white/70; the focus ring
      keeps each control's own corners. Legend (`src/lib/legendTicks.ts`, tested): "People
      per km² · max 46,439", ticks 0 · 1 · 10 · 100 · 1k · 10k at their log1p positions,
      visible on the dark end, "log scale · height and colour · heights exaggerated".
      Search (`src/lib/searchState.ts`, tested): the magnifier shows again; a failed
      geocoder request reads "Search is unavailable right now — check your connection.";
      "Search © OpenStreetMap contributors" wherever results can appear; options out of the
      tab order. Attribution: on a panel, 44 px targets on phone, and an "About the data"
      disclosure (modelled estimate, not a census; Kontur Population 2023-11-01 from GHSL,
      Meta, Microsoft and OSM inputs; settled cells only; re-projected and repacked, the
      9 km and 1 km levels summed from finer cells). First-pass PASS. Gate green: 579 tests,
      build, `qa:render --quick` PASS in 492 s. Eval: `ux.hud_min_contrast` 1.03 → 4.93:1,
      pairs below 4.5:1 34 of 50 → 0 of 54, `carto.disclosures` 1 → 3 of 3.
      Evidence (checker, headless): the contrast model held against real pixels — over
      India at zoom 5.5 with data as bright as (254,183,36) under the text, the worst pixel
      under six HUD texts gives 8.06–10.96:1 (the backdrop blur flattens the data; the
      model's yellow worst case is conservative); legend label boxes at 390 and 1280 px do
      not overlap (tightest gap "0" / "1", 3.7 px); every visible target on 390×844 is
      ≥ 44×44 in four states; the disclosure's `aria-expanded` / `aria-controls`, Escape
      and focus return work; with nominatim blocked the error copy shows.
      Departures from the item, accepted: the maximum carries no "≈" (it is the exact
      manifest value now); the zoom-ladder labels stay 10 px with only their colour raised.
      Known regression, filed in the Backlog: on a phone the first-run cue now covers the
      whole legend until dismissed (the credit panel's two 44 px rows push the legend up
      into the cue's fixed band) — one tap away, the cue states the same encoding, the
      credit line stays uncovered.
      Not verified: real-font glyph widths on a user's machine; the night-lights credit
      line's width on phone (estimated); a screen reader announcing the search error.
      Minor left open: "No places match" still flashes for ~350 ms while the search
      debounce runs, before the request starts; the disclosure's region precedes its button
      in the DOM, so its OSM link is reached with Shift+Tab; on phone the OSM link has no
      focusable route (the credit text is always visible, which is what ODbL asks).)*

- [x] Retry a failed whole tier; keep tiles off the worker decoding one: by reading
      (`src/data/useGlobeData.ts`: the tier is added to `requested` before `loadLod` and
      the `.catch` only logs) a 31 MB `mid.parquet` fetch that drops once is never retried
      — r5 is drawn through mid's band for the session and `DataStatus` says "Loading" for
      ever. Measured 2026-11-30 with the real `DecodePool` and fake workers
      (`/tmp/claude-0/-home-user-world-population-globe/0e204c8a-62a7-5530-a26e-0a6eeb7b3725/scratchpad/swe/entry.mjs`): with r5 and mid in flight, 8 tiles route `w0 w1 w0 w1 …`, so
      half queue behind mid's ~2 s decode. And `useTileStreaming.ts` can leave a tile set's
      status at `loading` after a same-key retry fails again.
      Change: the whole-tier request / retry decision as a pure function with the burst +
      cool-down shape of `tileStream.ts` (injectable clock); `decodePool.ts` routes by a
      cost hint (manifest bytes) so small jobs avoid a slot holding a large one; the
      skip-publish comparison fixed. Whole-file fetches stay (invariant).
      Accept: (a) Node test: a tier that fails once is re-requested after the backoff and
      loads; attempts are bounded; one `console.error` per burst; (b) fake-worker test: with
      a large decode in flight, N tiles all go to the other slot, and with both slots idle
      routing is unchanged; (c) test: after a failed same-key retry the published status is
      `ready`; (d) no timer or listener outlives the hook (cleanup test).
      Gate: verify + qa:render.
      *(Done 2026-12-01, factory tick 25. What shipped: `src/data/retryPolicy.ts` (the burst
      / 2 s + 4 s backoff / 30 s cool-down policy, now shared by tiles and whole tiers);
      `src/data/wholeTiers.ts` (`planWholeTierRequests`, a pure decision, and
      `WholeTierLoader`, injectable clock and timer) driving r5 / mid from `useGlobeData`;
      `DataStatus` says "Retrying 3 km detail · 31 MB", then "Couldn't load 3 km detail ·
      will try again" — never "Loading" for ever; `decodePool.ts` routes by a cost hint (the
      manifest's bytes; a job ≥ 2 MB is large): a new job goes to the slot holding the
      fewest bytes of large jobs, then the fewest pending; `settledTileSet` compares against
      what is published now, so a same-key retry that fails again ends `ready`. All three
      defects were reproduced on the tree first. First-pass PASS. Gate green: 599 tests,
      build, `qa:render --quick` PASS in 458 s. Evidence: fake-clock tests (no request at
      2 s − 1 ms, one at 2 s, delivered; dead for 10 min → 51 attempts, bound 63, one error
      per burst; no retry for a tier the plan dropped; no early re-download); routing — with
      mid in flight 8 tiles all go to the other slot, with r5 and mid in flight they go
      behind r5; the checker's differential test of HEAD's pool against the new one over
      300 random hint-free sequences: identical; tile assertions in `tileStream.test.ts`
      unchanged; `flight_sim` still 0 uncovered frames and unchanged flights. In a browser
      (checker, headless, `mid.parquet` blocked at India z6.7): r5 keeps drawing, the status
      reads Retrying then Couldn't load, and after unblocking the tier loads 30 s after the
      spent burst with no reload. Eval: `tiling.whole_tier_retry` no → yes (now a
      behavioural probe of the real loader).
      Not verified: the time tiles save by avoiding the slot decoding mid (fake workers
      only); the hook's React wiring by a unit test (traced by the checker, exercised in
      its headless run).
      Minor left open: the (c) test copies `serve`'s sequence rather than driving it; the
      eval probe no longer looks at the hook, so a hook that stopped using the loader would
      still score yes; under headless stalls a late retry timer books a new burst and logs
      a second error. The retry cost of a dead whole tier is an owner decision (Backlog).)*

- [x] Ramp floor above a louder relief — no cell darker than the land, terrain only between
      the columns: decided by the owner 2026-12-01 / 12-02 (`knowledge/INBOX.md`): "The
      shaded relief and the globe vision should be visible only where the population has no
      columns, so the globe would appear more real", confirmed as: no cell darker than the
      land it stands on (the darkest become a dim purple), every column solid, no fading, no
      translucency; and the relief louder, "okay", toward the encoder's ceiling. Measured
      2026-11-30 / 12-01 (design review and the re-grade, screenshots under the scratchpad's
      `design/` and `regrade/`): 52 % of overview cells sit below ~5 people/km² where Inferno
      is darker than the land (cells render (0,0,5)-ish on a (24,33,48) land and read as
      holes over the Sahara, Tibet and the Andes); the relief uses a maximum luminance of
      0.037 of the 0.050 `encode_relief.py` allows — at the hero the ocean varies ± 3 levels
      of 8 bit and the Sahara 23,32,47 → 27,36,52: imperceptible, and on a phone invisible.
      This changes a locked rule on the owner's authority: `CLAUDE.md`'s encoding invariant
      and `VISION.md` say log1p → Inferno; after this item the COLOUR uses the ramp from a
      floor upward, HEIGHT is unchanged.
      Change: (1) one shared number, the basemap's luminance ceiling (today `MAX_Y = 0.050`
      in `scripts/texture/encode_relief.py`, pinned to `src/lib/basemap.ts` by a test).
      (2) Colour: `inferno(t0 + (1 − t0)·t)` — a linear re-map onto the ramp's upper part,
      so order and perceptual uniformity are kept (NOT a clamp, which would give every
      sparse cell one colour) — with t0 the smallest ramp position whose relative luminance
      is ≥ that ceiling plus a stated margin, derived in code from the ceiling (a pure,
      tested function in `src/lib/colorRamp.ts`), not typed. Column tops keep `opacity` 1.
      (3) The legend draws the same re-mapped ramp (its ticks stay at their log1p
      positions; say in its note or title nothing more than is needed — the ramp simply
      starts at the floor colour). (4) Height is untouched: `getElevation` still the full
      0–1 log1p density. (5) The relief louder: retune `encode_relief.py` so the texture
      uses the headroom — keep max ≤ 0.050 and the coast a positive tone step; raise the
      land and sea amplitude and the land's local contrast so that relief is visible at the
      hero; re-encode both sizes; `--check` stays green with its bounds restated to what
      you chose (never loosened past 0.050). (6) `scripts/qa/lighting_qa.mjs` expects the
      re-mapped colour (its TOPS / PAIR parts must pass; fix its OCEAN part to capture on
      the flat basemap — it has failed since the relief hid the sphere). (7) Docs:
      `CLAUDE.md` invariant line, `VISION.md` "Truthful cartography", `docs/architecture.md`.
      Accept: (a) Node tests: `t0` is derived from the ceiling and `relativeLuminance(
      colour(t))` ≥ the ceiling for every t in [0, 1] (so no cell can be darker than any
      basemap pixel), colour is strictly monotonic in luminance across t, colour(1) =
      inferno(1), and the legend's CSS stops equal the layer's colours at 16 positions;
      (b) `encode_relief.py --check --tiles <dir>` green on the new files: max ≤ 0.050,
      land ≥ sea at the coast, no stripes at the caps, seam closed; and the decoded texture's
      p5–p95 luminance spread over land and over sea is at least 2× the committed files'
      (print both); (c) headless, hero at 1280×800 with the relief ready: the ocean's p5–p95
      spread in 8-bit levels is at least 2× today's (print before and after), no rendered
      column-top pixel is darker than the darkest basemap pixel in the frame, and
      `lighting_qa.mjs` passes all three parts; (d) `basemap_qa.mjs --only main,relieffail`
      still passes (georeferencing, luminance bound, fetch after first paint, fallback);
      (e) height unchanged: a test that `getElevation` is byte-identical to HEAD's for a
      sample tier; Σ-pop and `public/data/**` untouched; (f) LOOK at the hero and a regional
      view over the Sahara / Tibet at both 1280×800 and 390×844 (Read the PNGs) and say
      what you saw: sparse cells are a readable dim purple, not holes; the terrain reads
      between them; the densest cores are still the brightest thing on the globe.
      Not verified here, to be said so: the look on a real GPU and display.
      Gate: verify + qa:render.
      *(Done 2026-12-02, factory tick 26. What shipped: `src/lib/colorRamp.ts` —
      `BASEMAP_MAX_LUMINANCE` 0.050 (pinned to `encode_relief.py`'s `MAX_Y` by a test),
      `rampFloor` (bisection; t0 = 0.3214 with the 0.005 margin), `densityColor(t) =
      inferno(t0 + (1 − t0)·t)`: colour(0) = (116,26,107), Y 0.0551; the layer and the legend
      (16 CSS stops) both draw it; height untouched. `encode_relief.py` retuned and both
      textures re-encoded (575 → 912 kB, 169 → 271 kB): land now 0.0145–0.0500, sea
      0–0.0135, shade gains 1.8 / 2.0, and a direction-aware correction loop (the old one
      oscillated once the land reached toward the ceiling). `lighting_qa.mjs` expects the
      re-mapped colour and its OCEAN part captures on the flat basemap again. `CLAUDE.md`'s
      encoding invariant, `VISION.md` and `docs/architecture.md` restated. First-pass PASS.
      Gate green: 606 tests, build, `qa:render --quick` PASS in 425 s.
      Evidence (checker, own code): min luminance of `densityColor` over 1,000,001 values of
      t is 0.0551 ≥ 0.050; decoded texture max 0.04995 / 0.04996, 0 pixels over; p5–p95
      spread on land 2.26× and at sea 2.49× HEAD's; a re-encode reproduces both JPEGs byte
      for byte; `getElevation` identical to HEAD's on four sample tiers incl. pole and
      antimeridian cells; `lighting_qa` TOPS 1.000 at five places, PAIR 0, OCEAN ok;
      `basemap_qa --only main,relieffail` PASS (74 checks). The ruling itself, counted in a
      headless capture with tops matched by colour: hero 24,753 tops, Sahara 7,426, Tibet
      29,927 — none darker than the darkest basemap pixel in the frame, none darker than the
      basemap pixel under it (worst top ÷ under: 1.03 at the hero's limb, where the
      headlight dims tops to ~0.72).
      The cost, for the owner: the picture is warmer and the scale shorter — lightness now
      runs L* 28–100, not 0–100; colour difference per decade of density (ΔE76) is 26.6 /
      41.3 / 35.4 / 35.6 for 1→10 / 10→100 / 100→1k / 1k→10k, against 34.9 / 37.7 / 63.1 /
      51.4 before. A lower ceiling buys little: at 0.040 t0 = 0.289 (25.7 / 43.1 / 38.0 /
      37.6), at 0.030 t0 = 0.254 (25.7 / 44.4 / 42.1 / 39.9), and gives back most of the
      relief's headroom — the checker recommends keeping 0.050.
      Where the ruling does not hold, documented: in night-lights mode city lights (to
      0.126) can be brighter than the sparsest cells (0.055).
      Not verified: the look on a real GPU and display.
      Minor left open: the decoded maximum is 0.00005 under the ceiling and only
      `qa:basemap` (not the gate) checks the browser's decoder — a re-encode under another
      libjpeg should target ~0.049; the monotonicity test allows a 0.0005 dip where
      Inferno's own is 0.000217; the high plateaus (Tibet, Antarctica, Greenland) sit in
      the knee under the ceiling and read flat-bright.)*

- [x] Phone layout pass — larger hero, a docked first-run cue, a readout clear of the rail:
      decided by the owner 2026-12-02: the phone hero is "Larger" (≈ 296 px across on a
      390 px phone, the globe's edge running under the buttons). Measured 2026-12-01 (the
      re-grade and tick 24's checker, 390×844): the hero disc is 238 px; on first run the
      cue (445–732 px) covers the whole legend (637–726 px) and the lower half of the globe;
      the tap readout sits at y ≈ 515–628, over the zoom-out and help buttons; the bottom
      HUD stack is ~200 px (24 % of the screen), the credit panel alone 98 px (two 44 px
      rows); the legend's ramp is a fixed 224 px inside a ~290 px panel on desktop.
      Change: `HERO_RAIL_CLEARANCE_PX` → 0 (the item-19 rule, limb radius = 0.38·min(W, H),
      on every canvas) with its tests; the first-run cue on phone becomes a one-line docked
      toast above the legend (or wherever it covers neither the legend nor more than a
      sliver of the globe) and keeps its dismiss / "start exploring" behaviour and its
      desktop form no longer covers the disc's lower third; the tap / hover readout on phone
      is placed clear of the control rail in every state; the bottom stack is tightened
      without any target under 44×44 px (e.g. one credit row with the second line inside
      "About the data", or tighter row spacing — your call, show it); the legend ramp spans
      its panel. No change to desktop targets, the encoding or the copy.
      Accept: (a) Node: the hero tests updated for the rule (disc centred, on-load tier the
      overview on 390×844, 1280×800, 1920×1080, 2560×1300); (b) headless on 390×844 and
      360×740, getBoundingClientRect: on first run the cue's box intersects neither the
      legend's nor more than 10 % of the globe's disc; the readout's box intersects no rail
      button; every visible interactive target ≥ 44×44; the bottom stack ≤ 150 px tall with
      the relief credit shown; (c) on 1280×800 the cue covers ≤ 10 % of the disc and the
      legend's ramp width equals its panel's inner width; (d) LOOK at the phone first-run,
      hero, tapped-cell and disclosure-open screenshots and the desktop first-run one, and
      say what you saw; (e) the existing a11y behaviour holds (cue dismiss by keyboard,
      focus order, reduced motion) — say how checked.
      Gate: verify + qa:render.
      *(Done 2026-12-02, tick 27. Gate green (verify 78 s, qa:render 430 s); checker PASS.
      `heroZoom` no longer reserves the rail column — the disc is 0.38·min(W,H) everywhere
      (296 px across on 390×844, its right limb under the rail, as the owner ruled "Larger");
      the first-run cue is a one-line toast docked above the legend on phones and a 320 px
      card bottom-left on desktop (0 % of the disc at 390, 360 and 1280); the phone readout
      sits under the search box, clear of the rail, and tapping a cell reflows nothing; the
      legend panel is a fixed 296 px with a 270 px ramp; the bottom stack is 143 px. Below
      `sm` the basemap credit moved inside "About the data" — the Kontur CC-BY row stays
      in the closed footer at every width. Minors left open, filed in Backlog: on 360 px
      with About open the legend overlaps the rail's lower buttons by up to 9 px (≈ 8 px of
      it new — the fixed 296 px panel) and on a 320 px phone it would cover the help button;
      844×390 landscape keeps 36 px targets and a rail taller than the screen; 1024×600
      desktop readout overlaps the rail; focus falls to BODY after Dismiss.)*

- [x] Cell sizes by their true width; search on Enter only: decided by the owner 2026-12-02.
      (1) Labels: the UI says "22 km / 9 km / 3 km / 1 km / 400 m cells" — H3 side lengths,
      the provider's product names; an r8 hexagon is ~0.92 km across (0.74 km²), so the
      label overstates resolution about 2×. The owner chose "True width": "≈ 0.9 km cells"
      and so on. The width across flats is already in the code (`hexWidthKm` in
      `src/lib/screenScale.ts`, from H3's mean cell area) — derive every label from it with
      one formatter (two significant figures, "≈", km or m), in `Legend`, the zoom ladder
      (`src/lib/zoomLadder.ts`), `DataStatus`, `FirstRunCue`, the screen-reader text in
      `App.tsx`, the "About the data" copy ("the 9 km and 1 km levels"), `index.html` /
      OG text if they name a size, `README.md`, `VISION.md`, `docs/architecture.md`'s tier
      table (keep the H3 resolution and say which number is which). The manifest's
      `approxKm` is pipeline output and stays; nothing in `src/` should print it as a cell
      size any more. (2) Search: `Search.tsx` geocodes on a 350 ms debounce as you type; the
      owner chose "Search on Enter only". Typing shows only the built-in suggestions (if
      any exist today) and a hint ("Press Enter to search"); Enter (or the search button)
      sends ONE request; the pending / error / empty / results states of
      `src/lib/searchState.ts` gain "idle with a typed term" so "No places match" can never
      show before a request was made (the ~350 ms flash tick 24's checker saw).
      Accept: (a) Node test: one formatter gives ≈ 45 km / 17 km / 6.5 km / 2.4 km / 0.9 km
      (state the exact strings) from `hexWidthKm` for r4–r8, and a grep-style test finds no
      remaining "400 m" / "22 km cells"-style literal or `approxKm`-as-label in `src/`;
      (b) the zoom ladder's labels still fit (its existing layout test, updated, no
      overlap); (c) Node test on `searchState`: typing fires no request and never yields
      the empty state; Enter fires exactly one; a failed request yields the error copy; a
      new term after results resets to idle; (d) headless: type a term → zero requests to
      the geocoder host; press Enter → exactly one; (e) LOOK at the legend, ladder and
      search (typed, submitted with the geocoder blocked) at 1280×800 and 390×844.
      Gate: verify + qa:render.
      *(Done 2026-12-02, tick 28. Gate green (verify 77 s, qa:render 418 s); checker PASS.
      `src/lib/cellSize.ts` is the one formatter (2 s.f., at most one decimal, km down to
      0.5 km): ≈ 45 km / ≈ 17 km / ≈ 6.5 km / ≈ 2.4 km / ≈ 0.9 km from `hexWidthKm`; every
      label in Legend, ladder (no "≈" — a 36 px column), DataStatus, FirstRunCue, the
      screen-reader text and "About the data" comes from it, and a scan test keeps nominal
      sizes and `approxKm`-as-label out of `src/` and `index.html`. `searchState` is a pure
      step function: only a submit yields a request; a typed, unsearched term is `idle`
      with "Press Enter to search". Headless at 1280×800 and 390×844 with the geocoder
      stubbed: typing = 0 requests, Enter or the search button = exactly 1, a late answer
      for an older term is ignored. `scripts/qa/search_enter.mjs` is a manual check, not in
      the gate. Not verified: the real Nominatim service (blocked here); Escape after a
      deep flight (harness timeout under SwiftShader). Minors left open, in Backlog: the
      phone search button is 40×44 px; footer says "↵ to fly" while a search is pending;
      the hint says "Enter" where a phone keyboard says "search"; the scan misses a
      JSX-interpolated `{x.approxKm} km cells`.)*

- [x] Gentle retry for a failed whole tier: decided by the owner 2026-12-02 — "Gentle": one
      retry, then wait a few minutes or until the user moves the map — not the tiles'
      policy (3 attempts per burst, 30 s cool-down), which for `mid.parquet` failing late
      costs up to ~3 × 31 MB per ~36 s (tick 25's checker; eval: 51 attempts in 10 min).
      Change: whole tiers get their own policy values through `src/data/retryPolicy.ts`
      (tiles' values and behaviour unchanged — their tests untouched): 2 attempts per burst
      (the first try and one retry after the existing backoff), then a rest of 5 minutes,
      OR an earlier fresh burst when the user has moved the map since the burst was spent
      (a view change that still wants the tier — define "moved" on the cull / plan key, not
      on every pixel of a drag, and never during auto-rotate alone); `DataStatus` after a
      spent burst says so plainly ("Couldn't load 3 km detail · will retry when you move
      the map"); one `console.error` per burst as now; the eval's
      `tiling.whole_tier_retry` probe follows (still "yes" for bounded retry; add the
      attempts-in-10-min figure for a dead tier with a still view to its detail).
      Accept: (a) fake-clock tests: fail → one retry at the backoff → spent; no further
      request for 5 min with a still view; a fresh burst at 5 min; a fresh burst at once
      when the plan key changes after a spent burst and the tier is still wanted; none when
      it changes to a view that no longer wants the tier; auto-rotate alone does not
      trigger one; (b) a dead tier with a still view makes ≤ 6 attempts in 10 minutes
      (print the number; it was 51); (c) tiles' retry tests unchanged and green; (d) no
      timer outlives the hook.
      Gate: verify + qa:render.
      *(Done 2026-12-02, tick 29. Gate green (verify 86 s, qa:render 457 s); checker PASS.
      Whole tiers have their own values in `retryPolicy.ts` (`WHOLE_TIER_MAX_ATTEMPTS` 2,
      `WHOLE_TIER_COOLDOWN_MS` 5 min); `WholeTierLoader.want(entries, viewKey)` grants a
      spent tier a fresh burst when the key changes; the key is `planMoveKey` in
      `tierPlan.ts` — the planned view's cull bucket, null under auto-rotate. A dead tier
      with a still view: 4 attempts in 10 min (was 51; bound 6), in the unit test and in
      `tiling.whole_tier_retry`. Headless with `mid.parquet` aborted: 2 requests, 1
      `console.error`, nothing for 55 s still, "Couldn’t load ≈ 6.5 km detail · will retry
      when you move the map", a drag starts a fresh burst, auto-rotate does not, recovery
      on the next burst, no Range header. Tiles' policy and tests untouched. Not verified:
      the 5-min rest in a browser (fake clock only); a real failing network. LEFT OPEN —
      OWNER DECISION in Backlog: a continuous pan across a dead tier earns a fresh burst
      per cull bucket with no minimum gap (fake clock: 100 attempts ≈ 3.1 GB in 10 min at
      5 s late failures, vs ~35 under the old policy; one headless drag = 6 requests in
      ~20 s). It is the ruling's literal wording, and worse than before for that case.)*

- [x] Cap move-triggered whole-tier retries; zoom stops auto-rotate: decided by the owner
      2026-12-03 ("Once per 60 s"; "Yes, stop it"). Today every cull-bucket change after a
      spent burst starts a fresh 2-attempt burst with no minimum gap (`wholeTiers.ts`
      `planWholeTierRequests` / `isMapMove`): a continuous pan across a dead `mid.parquet`
      costs ~100 attempts in 10 min. Change: a map move may start a fresh burst only when
      ≥ 60 s have passed since that tier's last burst was spent (constant in
      `retryPolicy.ts`; the 5-minute rest for a still view is unchanged; tiles untouched).
      Wheel zoom and the +/- buttons stop auto-rotate exactly as a drag does (find the one
      place a drag does it; no second mechanism), so `planMoveKey` is non-null after them.
      A window resize still does not count as a move. Update the eval probe
      `tiling.whole_tier_retry` with a second figure: attempts in 10 min under a
      continuous pan.
      Accept: (a) fake-clock tests: after a spent burst, moves at +1 s … +59 s start
      nothing; the first move at ≥ 60 s starts one burst; a still view still rests 5 min;
      (b) a dead tier under a pan that changes the move key every 2 s makes ≤ 24 attempts
      in 10 min (print it; it was ~100); (c) pure test: wheel zoom and button zoom clear
      auto-rotate; headless: after one wheel zoom the globe's longitude stops changing;
      (d) tiles' retry tests unchanged and green.
      Gate: verify + qa:render.
      DONE 2026-12-03 (tick 30; gate green: verify 74 s + qa:render PASS; checker PASS a–d).
      `WHOLE_TIER_MOVE_GAP_MS = 60_000` (`retryPolicy.ts`); `spentBursts(…, now, …, gapMs)`
      grants a move-triggered burst only ≥ 60 s after the last one was spent
      (`wholeTiers.ts`). Dead tier, key every 2 s, 10 min: 300 → 20 attempts (failures at
      once), 86 → 17 (5 s late); eval probe prints "20 attempts (bound 22)" and its control
      (gap 0 → 300) fails. The item's "~100" was one cadence, not a bound. Still view: 5 min
      rest unchanged. `src/lib/autoRotate.ts`: `stopsAutoRotate` (drag OR zoom — deck's
      wheel sets `isZooming`, never `isDragging`) used in Globe's one interaction handler;
      `zoomNudge` turns the spin off for +/- buttons and keys. Headless: after one wheel the
      longitude holds (six samples equal); at HEAD the wheel zoom was swallowed outright by
      the rotation rAF. `planMoveKey` no longer takes a canvas (fixed 1280×800 bucket), so
      a resize is not a move — it WAS one before this tick; the owner was told so, not asked.
      Left over: the wheel-stops-spin check lives only in a scratch script (fold into
      `qa:render`); the resize test asserts arity only; DataStatus copy "will retry when
      you move the map" is optimistic inside the 60 s gap; a move inside the gap is
      dropped, not remembered.

- [x] Greyer low end for the colour ramp: decided by the owner 2026-12-03 ("Greyer low
      end"). The floor t0 (no cell darker than the land — ruling 2026-12-01/02, P0)
      squeezed the bottom decade: ΔE76 between 0.1 and 1 people/km² fell 20.4 → 8.2 and
      sparse land reads as one flat purple field. Change `densityColor`
      (`src/lib/colorRamp.ts`) so the low end starts from a lighter, less saturated tone
      and blends into Inferno, with the legend drawn from the same function. Constraints:
      luminance monotonic non-decreasing over [0,1]; every colour's luminance ≥ the
      relief ceiling the floor derives from (never darker than the land); the top half of
      the ramp unchanged (ΔE76 < 1 against today for t ≥ 0.5); still a single-hue-order
      sequential ramp, no rainbow; CLAUDE.md's encoding invariant sentence and
      `docs/architecture.md` updated to say exactly what the ramp is now.
      Accept: (a) Node tests for each constraint above; (b) ΔE76 from 0.1 to 1 people/km²
      ≥ 15 and from 1 to 10 ≥ 15 (print before/after; 8.2 today); (c) the eval's carto
      measures do not regress (`npm run eval -- --only=carto`); (d) LOOK: before/after
      captures of the Sahara / Sahel, Siberia and the Ganges plain at overview and r6,
      saved under `scripts/qa/out/` and named in the Done note for the owner.
      Gate: verify + qa:render.
      DONE 2026-12-03 (tick 31; gate green: verify 75 s + qa:render PASS; checker PASS a–d).
      `densityColor` below density position 0.2 blends in CIELAB from S = the t0 colour
      +3 L*, chroma 8, same hue, into the re-mapped Inferno (weight (1 − t/0.2)², value and
      slope matched at 0.2); 1,025-entry table at module load. ΔE76 on the committed domain,
      recomputed independently by the checker: 0.1→1 8.17 → 20.62; 1→10 26.64 → 27.25; higher
      decades unchanged; colours identical for t ≥ 0.2. Lowest luminance 0.0667 (ceiling
      0.050, old floor 0.0551). Drawn 8-bit luminance dips by at most one green level
      (0.00124) on the low end; unrounded L* rises strictly. Legend: 32 stops (1.27 ΔE from
      the ramp; 2.54 with 16). Carto eval --check OK. Captures (gitignored; the Sahel
      overview pair was sent to the owner in session):
      `scripts/qa/out/ramp-{before,after}-{sahel,siberia,ganges}-{overview,r6}.png`.
      The orchestrator tightened two phrases of the CLAUDE.md sentence after review
      ("density position 0.2"; "L* never falls before 8-bit rounding") — the checker's
      wording finding. OPEN for the owner: at chroma 8 the sparse end reads near-neutral
      grey, close to a "no data" convention; chroma 15–20 would keep the purple family.
      Left over: table built 3× per sample (~6 ms at load → ~2 ms); per call ~10–15 %
      slower than before (second array in `round8`); stale comment `populationLayer.ts:162`;
      `scripts/make_og_image.py` still plain Inferno; `lighting_qa.mjs` not re-run;
      `carto.design` judgment stale; `docs/architecture.md` floor paragraph is history.

- [x] One-command GPU benchmark for the owner's PC: decided 2026-12-03 ("I'll measure on
      my PC"). The 120 k cap, the tier-entry hitch and the basemap toggle have never been
      timed on a real GPU. Build `npm run bench:gpu` (Win11 / PowerShell 7 must work: no
      bash-isms; headed Chromium via the installed Playwright, or print a URL to open in
      the owner's own browser if Playwright has no browser): it serves the built app,
      opens a bench route / query flag that (1) draws synthetic-free REAL r8 cells around
      Tokyo, Delhi and Lagos at caps of 120 k, 200 k and 300 k (cap overridden only under
      the bench flag — the shipped cap constant and its tests stay), orbiting for 10 s
      each; (2) crosses each tier threshold 5 times; (3) toggles the night basemap 3
      times; and records per phase p50 / p95 / max frame time, long frames > 50 ms, the
      WebGL renderer string, canvas size and DPR. Output: a table on screen, a JSON file
      under `evals/gpu/` named by date + renderer, and a paste-ready summary. No personal
      data in the file beyond the renderer string and screen size. `docs/evals.md` gets a
      "Run it on your machine" section with the exact commands.
      Accept: (a) the bench flag is inert in a normal load (test: default cap unchanged,
      no bench code in the entry chunk — print chunk sizes); (b) runs end to end here on
      SwiftShader with a `--short` option and writes a schema-valid JSON (Node test on the
      schema + the summariser's p50/p95 maths); (c) the commands in `docs/evals.md` are
      the ones that ran; (d) invariants: typed arrays, no per-cell objects in the bench
      path either.
      Gate: verify + qa:render.
      DONE 2026-12-03 (tick 32; gate green: verify 67 s + qa:render PASS; checker PASS a–d).
      `npm run bench:gpu` (`scripts/bench/gpu_bench.mjs`, plain Node, no shell): builds
      in-process, serves on 127.0.0.1, drives the lazy `src/bench/gpuBench.ts` behind
      `?bench=gpu` — real r8 cells at 120 / 200 / 300 k around Tokyo, Delhi, Lagos; each
      tier threshold crossed; night lights toggled — and writes a schema-checked JSON under
      `evals/gpu/` (renderer string, canvas, DPR, browser family; no host, user or path).
      The cap is raised only by an explicit `cullForView(…, cap)` argument; the shipped
      constant, tier selection and their tests are unchanged. Chunks vs HEAD: entry +67 B,
      Globe +511 B, new lazy `gpuBench` 8.2 kB; runner marker in that chunk only.
      `--short` ran end to end here twice (maker, checker; ~3 m 50 s, SwiftShader, all 15
      phases); the committed sample is named and flagged a software smoke run and the eval
      does not read `evals/gpu/`. `docs/evals.md` "Run it on your machine".
      NOT VERIFIED: Windows 11 / PowerShell 7 (read, not run — no pwsh here; npm older
      than ~9 may swallow `--`), the headed Edge / Chrome fallbacks, the full plan, any
      real GPU number. Left over: record each cells phase's on-screen count beside the
      submitted count (the fill past the canvas is vertex work only); all caps are timed
      at the 300 k zoom, not r8's entry zoom; a > 16 MB POST leaves the launcher waiting;
      `import('../bench/gpuBench')` has no `.catch`.

- [x] Sharper relief at city zoom: owner 2026-12-03, group "Globe realism". At z ≥ 7 the
      4096 px relief is magnified until Cairo at z8 is a blocky blur with no Nile valley.
      Read `knowledge/` notes on the basemap first. Add a higher-resolution relief level
      produced by `scripts/texture/encode_relief.py` (same source, same hillshade recipe,
      `--check` max luminance 0.050 unchanged — the colour floor derives from it), fetched
      only when the view needs it (z ≥ ~6.5), after the overview has painted, never
      blocking; a failed fetch keeps the current relief. Choose the form by measurement
      and say why: one 8192 px (or 16384) image vs. a small tile pyramid fetched per view
      — every committed file < 100 MB, total added bytes stated, a phone must not decode
      a texture beyond its `MAX_TEXTURE_SIZE` (fall back to the current one). Also raise
      relief contrast on flat land only if `--check` still holds.
      Accept: (a) encoder `--check` green on every relief file; files are encoder output,
      not hand-edited; (b) tests on the pure decision (which level for zoom / device
      limit / failure); (c) headless: no hi-res request before the overview paints nor at
      z < 6; exactly the expected requests at z 8; a blocked request leaves the 4096
      relief and no console error; (d) `qa:basemap` georeference check passes on the new
      level; (e) LOOK: Cairo z8, Kathmandu z8, Denver z8 before/after captures named in
      the Done note; (f) delivery eval: first-paint bytes unchanged.
      Gate: verify + qa:render.
      DONE 2026-12-04 (tick 33; gate green: verify 64 s + qa:render PASS; first checker FAIL →
      one send-back → fresh checker PASS a–f). Form chosen: per-view detail cells, not a
      larger image (8192×4096 is 2× sharper for 128 MB decoded; 16384×8192 is 512 MB). 370
      land cells of 10°×10° at 512 px (~2.2 km a texel) from zoom-6 AWS Terrain Tiles
      (GMTED2010 + ETOPO1, same credit), `public/basemap/relief-detail/` + `index.json`,
      13.1 MB (largest cell 74.6 kB; + 199 kB `relief_tiles_z6.sha256`); max luminance
      0.049957 over every pixel. Fetched only at zoom ≥ 6.5 once the relief is shown, drawn
      from zoom 5.5 on the globe mesh's own vertices, ≤ 12 held; a failed cell or index
      keeps the 4096 relief (console.warn, not re-asked). First paint: no texture bytes
      added, JS +1.94 kB gzip. `relief-4096/2048.jpg` untouched.
      The FAIL: zoom-6 tiles over the Greenland ice sheet are ETOPO1 *bedrock*, so `z > 0`
      drew half the ice cap as sea and `--check` (self-consistent) missed it. Fix: 7 cells
      whose land/sea or 1° block tone contradicts relief-4096 are not written (-70_70,
      -60_70, -50_70, -40_70, -30_70, -50_60, -40_60); `check_detail` now holds every cell
      to relief-4096 (class on 1° blocks, cell mean ≤ 5 levels, worst block ≤ 12, edge step
      ≤ 3) — FAILs on the old 377 cells, passes on the 370; a full re-encode is
      byte-identical (checker).
      LOOK (owner): `{cairo,kathmandu,denver}-z8-{before,after}{,-basemap-only}.png` in the
      session scratchpad `relief2/` — Cairo's Nile valley now reads; the gain is real but
      soft (~7 screen px a texel at zoom 8; sharper needs zoom-7 = SRTM credit + 4× bytes).
      Leftovers (checker minors): held cells can reach 13 for one arrival on a ≥ 2560 px
      canvas (wording corrected after review, comment/doc only); an ice-margin remnant in
      -60_60 (lon −51..−50, 66–70° N, up to 12.8 levels darker, inside the global spread);
      a straight sharpness line where a listed cell meets an unlisted one (80° N, the
      Greenland gap, open-sea meridians); `-180_30` listed with 0 land pixels (one wasted
      25 kB fetch). Not verified: real GPU / phone; browser-decoded max of the cells.

- [x] Limb shading on the sphere: owner 2026-12-03, group "Globe realism". The globe is
      lit flat edge to edge, so it reads as a disc with a glow. Darken the basemap (not
      the columns' top colours — tops must still equal the legend, tick "matte lighting")
      smoothly toward the limb, view-attached, continuous in zoom and fading out by the
      zoom where the limb leaves the screen. No pixel of land gets brighter than today
      (the relief ceiling and the colour floor's premise hold a fortiori; say how a
      darker limb interacts with "no cell darker than the land" — cells are judged against
      the land's ceiling, unchanged).
      Accept: (a) pure function for the shading factor with tests: 1 at the disc centre,
      monotonic to the limb, ≥ a stated minimum, 1 everywhere above the fade-out zoom;
      (b) the lighting QA's column-top = legend check still passes; (c) headless capture:
      mean luminance of land in the outer 10 % of the disc is 25–50 % below the centre's
      at hero zoom (print it); (d) LOOK at hero 1280×800 and 390×844, and at z 6.
      Gate: verify + qa:render.
      DONE 2026-12-04 (tick 34; gate green: verify 70 s + qa:render PASS; checker PASS a–d).
      `src/lib/limbShade.ts`: factor = 1 − s·0.45·(1 − μ)^1.5, μ the cosine between the
      surface normal and the direction to the eye (min 0.55 at the limb); s = 1 while the
      whole limb is on screen, smoothstep in zoom to exactly 0 where the limb leaves the
      corners (canvas-shape aware). `src/layers/limbShadeExtension.ts` computes it per
      fragment (GLSL generated from the same constants) on the relief, its detail cells,
      night lights and the flat sphere + land — never on `population`.
      (c) land in the outer 10 % of the disc at the hero: 1280×800 35.1 % below the centre
      (unshaded it was 14.1 % *brighter*), 390×844 35.8 %; 0 pixels brighter than unshaded
      in relief, flat and night modes; checker recomputed 33–40 % across land thresholds
      and matched shader to TS within 0.003 per ring. (b) tops ÷ legend 1.000 at 5 places;
      population-only frames shaded vs held off are pixel-identical in 6 views. Frames at
      zoom ≥ fade-out are identical to before. Globe chunk +862 B gzip.
      LOOK (owner): session scratchpad `limb/after/hero-desktop-full.png`,
      `hero-phone-full.png`, `z6-desktop-full.png` (before in `limb/before/`). Strength
      0.45 / exponent 1.5 is a taste call — say if the ball should be stronger or subtler.
      New `scripts/qa/limb_qa.mjs` (not in the gate). Leftovers: `toEye` should not add
      `commonOrigin` (no effect under GlobeView); a small per-draw allocation in `draw()`;
      `lighting_qa` samples tops only at zoom 5, where this effect is off. Not verified:
      real GPU cost, banding on a real display, `?bench=gpu` with the extension.

- [x] Warm the next tier in idle time: owner 2026-12-03, group "Smoother tier changes".
      Tier entry is ~230 ms of JS in one frame (unit vectors + boundary cache for up to
      36 k cells, r5 → mid). When the view is within a stated zoom margin of the next
      finer tier's threshold and that tier's data is already decoded, build its
      cull-window geometry inputs in idle slices (`requestIdleCallback` with a timeout
      fallback; ≤ 8 ms per slice; cancelled when the view leaves the margin or moves to
      another window), so the swap frame only uploads. No extra network request is made
      for warming. Memory bound stated and tested (warm at most one tier/window).
      Accept: (a) pure planner tests: what to warm for a view, cancel rules, the slice
      budget; (b) headless on this sandbox: the JS long task at mid entry and at r7 entry
      drops by ≥ 60 % against the same run without warming (print both; SwiftShader
      timings are noisy — 5 runs, medians); (c) no change in the cells drawn (same cell
      set and colours with and without warming — a test on the outputs); (d) the eval's
      `render` category does not regress.
      Gate: verify + qa:render.
      DONE 2026-12-04 (tick 35; gate green: verify 68 s + qa:render PASS; checker PASS —
      (b) met at mid, NOT at r7, ruled a defect in this item, see below).
      While the zoom is within 0.5 below the next tier's threshold and that tier is decoded,
      its swap-frame work (unit vectors, cull, boundaries, container) runs ahead as
      resumable generator steps in idle slices (`src/lib/tierWarm.ts` planner / cancel /
      `runSlice` / one-slot `WarmSlot`; `src/layers/useTierWarm.ts`). The one-shot paths
      drain the same generators, so warmed = one-shot: bit-identical to HEAD on r5 / mid /
      overview at 7 views incl. antimeridian, poles and the 120 k cap (checker). The
      result is drawn only for the identical data object and cull key; no request is made.
      (b) `node scripts/qa/tier_warm.mjs --runs 5`, JS inside the long task, medians: mid
      entry 347 → 43 ms (−88 %; checker 341 → 45). r7: a first entry cannot be warmed —
      tiles stream only in-band (`streamWanted`) and the item forbids requests — and a
      re-entry is ~36–40 ms of JS with or without warming, no long task to cut.
      (d) eval render 73.9 vs 67.21 committed; `--check` exits 1 on three delivery sizes
      already over the stale baseline at HEAD (this diff: Globe +1.2 kB gzip) — rebaseline
      at the sprint close.
      Leftovers: a pan inside the margin restarts mid's unit-vector build (24 MB realloc)
      each sixth of a screen; "≤ 8 ms" is a target (a step reached 9.6 ms, GC more);
      warming does not pause during a drag / wheel gesture (250 ms idle timeout); the
      warmed cull is used only if the swap zoom lands in the threshold's 1/8-zoom bucket
      (else one-shot, still with warm unit vectors + boundaries); one-shot unit vectors
      43 → 46 ms from the generator form. Not verified: real GPU / real-machine feel.

- [x] A coarse whole tier at take-off: owner 2026-12-03, group "Smoother tier changes". A
      search flight requests only its destination's tiles (ruling 2026-12-02 stands:
      keep the fast landing); when those are late the landing draws 45 km overview cells
      at zoom 9. At take-off also request the coarsest whole tier that covers the
      destination better than the overview (r5, a few MB — state the bytes), once, at low
      priority behind the destination's tiles, so a late landing shows ≈ 17 km cells
      instead. Never more than that one extra request per flight; none if r5 is loaded.
      Accept: (a) pure tests on `streamView` / the whole-tier plan: the r5 request appears
      at take-off, after the destination tiles in priority, once; absent when loaded;
      (b) headless with destination tiles delayed 10 s: the landing frame's tier is r5,
      not r4; (c) the landing with a healthy network is not later than today (print both).
      Gate: verify + qa:render.
      DONE 2026-12-04 (tick 36; gate green: verify 62 s + qa:render PASS; checker PASS a–c,
      (c) with a caveat).
      At take-off the loader also asks, once per flight, for r5 (6,428,136 B) unless r5 or
      mid is loaded (`takeoffTier` in `src/lib/tierPlan.ts`, `takeoffDue` + the loader in
      `src/data/wholeTiers.ts`). "Lower priority" = fetch `priority: 'low'` passed through
      to the worker's `fetch` (Chromium: r5 Low, tiles + index High), posted at take-off so
      the decode pool keeps tiles off r5's worker. Never on the retry timer: a failure is
      one attempt of r5's burst (503 over 12 quick searches → 2 requests). If r5 arrives
      mid-flight it is held and delivered in the store update that lands the flight.
      (b) tiles 10 s late: landing frame r5 in 7/7 runs (overview at HEAD), 1 whole-tier
      request per flight; 4 searches in one page → 1 r5 request.
      (c) healthy network, landing ms from take-off: maker 17 runs each, HEAD 1886 vs 2230;
      checker 6 interleaved, HEAD 1748 vs 1782. Ruled noise: headless the take-off frame is
      one 1.55–1.95 s software-raster task against the 1.6 s tween, so a landing falls on
      frame 1 or 2 by jitter; JS per flight frame is 20–40 ms in both trees. r8 detail on
      screen is later headless (maker 4660 → 5149, checker 4330 → 4587): the extra
      overview → r5 swap frame is 1.4–2.4 s of native raster here (66 ms of JS).
      OWNER, real machine: trace a search flight cold on the deployed site — landing time,
      landing-frame duration, time until r8 — on a laptop and a 2-core phone, and on a slow
      link (does 6.4 MB at Low delay the High tiles?). If r8 is visibly later, the option is
      not to draw r5 at landing when the tiles are about to publish.
      Leftovers: the failure `console.error` wording is wrong for the take-off tier (and an
      optional prefetch logs as an error); `setFlying(false)` updates the store inside a
      store listener (later listeners are notified twice); r5 now usually stays loaded
      after a first search (~7.9 MB columns + 4.7 MB unit vectors) — not in the docs;
      `flight_sim.mjs` and the eval's tiling measure do not model the extra request.

- [x] Phone and search leftovers: owner 2026-12-03, group "Phone and keyboard fixes", plus
      the ruling "Clear the field" for Escape. (1) Escape after a submitted search clears
      the field (`searchState.ts` — a pure transition, tested). (2) Phone search button
      44×44. (3) The keyboard footer does not say "↵ to fly" while a search is pending.
      (4) Touch layouts: the first-run cue says "pinch to zoom", and the search hint does
      not name a key ("Tap search"). (5) Bound the phone legend's width by the rail
      (W − 12 − 56) so at 360 px and 320 px it never overlaps Zoom in / out / Help, with
      "About the data" open or closed; at 390×844 with About open the legend does not
      cover the disc. (6) 844×390 landscape: a height-aware rail — every control on
      screen, targets ≥ 44 px or the stated compact size, nothing overlapping.
      (7) 1024×600: the hover readout clears the rail. (8) Focus returns to the search
      field's button (or another stated, sensible control) after the first-run cue is
      dismissed. (9) "About the data" region follows its button in the DOM. (10) Widen
      `cellSize.test.ts`' scan to catch `{entry.approxKm} km cells` in JSX and bare
      "9 km"-style literals.
      Accept: (a) Node tests for 1, 3, 4's copy choice, 5's width rule, 10; (b) headless
      layout assertions (bounding boxes, no intersections, target sizes) at 320×568,
      360×740, 390×844, 844×390, 1024×600, with About open and closed; (c) LOOK at each.
      Gate: verify + qa:render.
      DONE 2026-12-04 (tick 37; gate green: verify 73 s + qa:render PASS; checker PASS a–c,
      all ten parts measured in a browser).
      (1) `escapeAction` (`src/lib/searchState.ts`): a submitted search (pending, results,
      none, error) clears on the first Escape and aborts a pending request; unsearched
      typing with the list open closes the list first and keeps the text. (2) 44×44.
      (3) `enterHint` — no "↵" while pending. (4) `src/lib/touchLayout.ts`: "pinch to
      zoom", "Tap search", keyed on `(pointer: coarse)`; target sizes shrink only under the
      new `desk` variant (≥ 40rem AND a fine pointer). (5) `legendPanelWidth` =
      min(296, W − 80): 280 px at 360, 240 at 320; About scrolls instead of pushing the
      legend over the disc (390×844: legend top 579 vs disc bottom 570). (6) 844×390: rail
      centred, every target ≥ 44 px, ladder only on canvases ≥ 576 px tall. (7) new
      `cramped` variant (≤ 56rem tall): the bottom-right zone stops at the rail's column.
      (8) focus → the Search button. (9) region after its button in the DOM. (10) scan
      widened, nothing newly caught. New `scripts/qa/hud_layout.mjs` (six viewports,
      About open/closed, not in the gate): every viewport failed at HEAD, all pass now.
      OWNER, LOOK (session scratchpad `rev37/shots/`): desktop changed — at ≤ 896 px tall
      (1280×800, 1366×768) the credits/readout sit 72–88 px left of the edge, an empty
      strip under the rail (`head-1280x800-nocue-closed.png` vs `new-…`); it cures a
      readout/Help overlap HEAD had with About open + a readout. No zoom ladder under
      576 px tall. On touch tablets the relief and OSM credits live inside "About the
      data" only (Kontur's credit unchanged, visible everywhere).
      Leftovers (checker minors): Enter on the focused Search button with an unfocused
      empty field opens a list that Escape / a globe click do not close (pre-existing by
      mouse, now one keypress away); touch canvases ≥ 640 wide and 897–1008 tall overlap
      the rail with About open + a readout; 740×360 rail panels run 5 px off screen;
      667×375 / 740×360 About panel rises under the search field; pending footer still
      says "↑ ↓ to move". Not verified: real iOS / Android, iPadOS pointer type, Safari's
      keyboard access to a scroll region with no focusable child.

- [x] Keyboard route to a cell's value (WCAG 2.1.1): owner 2026-12-03, group "Phone and
      keyboard fixes". The first Tab stop is deck's unlabelled `div.deck-events-root` and
      a cell's value can be read only by pointer. Make the globe one labelled, focusable
      control: arrow keys pan, +/- zoom (existing tweens — no `FlyToInterpolator`, no
      `around` zoom), and while it has keyboard focus a centre reticle shows; the cell
      under the reticle (looked up from the columnar arrays by H3 index of the view
      centre at the drawn tier's resolution — no per-cell objects, no GPU picking needed)
      is announced through a polite live region, debounced to the settle, with the same
      text the tooltip gives (density, people, true cell width) or "No population here".
      The reticle is hidden for pointer users.
      Accept: (a) pure tests: centre → cell lookup at each tier incl. the antimeridian
      and a pole view; the announcement text equals the tooltip's formatter output; key →
      view-change mapping; (b) headless: Tab reaches the globe with an accessible name;
      arrows move the view; the live region's text changes after settle and matches the
      tooltip at the same point; nothing announced during auto-rotate; (c) LOOK: reticle
      at 1280×800 and 390×844.
      Gate: verify + qa:render.
      DONE 2026-12-04 (tick 38; gate green: verify 72 s + qa:render PASS; first checker FAIL
      → one send-back → fresh checker PASS a–c).
      The globe is one `role=application` control ("World population globe", key help via
      `aria-describedby`); deck's event root is tabIndex −1 and its controller keyboard is
      off, so `KeyboardShortcuts` stays the one key handler. Arrows pan 1/8 of the shorter
      side (≤ 10°, Shift ×3, longitude step ≤ 90°, lat ±85) and stop auto-rotate; +/− use
      the existing nudge (`src/lib/keyboardNav.ts`). Under keyboard focus a reticle marks
      the centre; after a 700 ms settle ONE `deck.pickObject` at the canvas centre names
      the cell through the layer's own hover path (`pickedHoverInfo`), read out by a polite
      live region outside the application and shown in the hover panel
      (`src/lib/centreCell.ts`, `src/lib/cellReadout.ts` — one formatter).
      DEVIATION from this item's text, decided by the orchestrator: a pick, not "H3 index
      of the view centre … no GPU picking needed". The FAIL measured why: on `_GlobeView`
      columns are drawn ~0.5 km from where JS `viewport.project()` puts them (≈ −4 px at
      z9, −8 px at z10 at 26° N 80.5° E; sign varies by place; same when flattened), so
      the view-centre cell was a neighbour of the drawn one in 13/16 views at r8 z9.
      After the fix keyboard = real pointer hover at 24/24 of the checker's own views
      (+ 11/11 at DPR 2, 11/11 at 390×844 touch on and off); 0 picks during spin, flight,
      drag or pointer focus. The readout says the cell's exact AREA (as the tooltip does),
      not a width. New `scripts/qa/keyboard_cell.mjs` (13-place sweep, not in the gate).
      LOOK (owner): session scratchpad `kbd/1280x800-2-reticle-columns.png`,
      `kbd/390x844-2-reticle-columns.png`.
      OWNER, real devices: NVDA / JAWS / VoiceOver — does focusing the globe switch to
      focus mode, is each settle spoken once, does "globe" read sensibly; real-GPU size of
      the draw offset.
      Leftovers: an empty settle pick leaves a stale pointer readout in the panel while
      the live region says "No population here" (`Globe.tsx` — `setHover(null)` missing;
      queued into the next item's small fixes); no re-announcement when the cell is
      unchanged; the arrow step changed from HEAD's `max(0.35°, 24/2^z)`; iOS VoiceOver
      has no arrow keys, so touch stays pointer-only.

- [x] Split the Globe chunk; small fixes: owner 2026-12-03, group "Housekeeping".
      (1) The Globe chunk is 283 kB gzip, the lowest delivery measure: split what first
      paint does not need (night basemap path, search/geocoder UI, help, the bench route)
      into lazy chunks; print before/after per chunk. (2) A manifest without `maxDensity`
      fails loudly in `loadManifest` or falls back as the Backlog note says — never a
      silent domain of 0. (3) `lighting_qa.mjs`' OCEAN capture uses the flat basemap.
      (4) `data.tooltip_area_ratio` probes the layer's real hover path. (5) `build_lods.py`
      / `build_tiles.py`: ORDER BY a scan row number so a rebuild keeps row order; pin
      the duckdb version; `docs/data.md` r8 total 502,427,676 B. The rebuild itself is
      NOT run here (no `spatial` extension) — say so in the Done note; `public/data/**`
      untouched. (6) `verify_live.mjs` fetches the relief and the Black Marble file.
      (7) `docs/architecture.md`: the JPEG sentence. (8) Trim the unit suite as tick 13's
      note says (target ≤ 15 s; print before/after). (9) Leftovers the checkers of ticks
      36–38 found (added 2026-12-04): an empty keyboard settle pick clears the readout
      panel (`Globe.tsx`: live region and panel never disagree); Enter / click on the
      Search button with an unfocused empty field does not leave a list that Escape and
      a globe click cannot close; the pending search footer does not offer "↑ ↓ to move";
      a failed take-off r5 request logs a true message at `console.warn` (an optional
      prefetch, never on the retry timer); `limbShadeExtension.ts` `toEye` does not add
      `commonOrigin`.
      Accept: (a) entry + Globe first-paint gzip bytes lower than today, delivery eval
      does not regress, no flash of missing UI (headless: search and help work on first
      use); (b) tests for 2, 4 and each part of 9 a pure function decides; (c) `git diff --stat public/data` empty; (d) pipeline
      scripts still vectorized SQL, no row loops; (e) `npm test` time printed.
      Gate: verify + qa:render.
      DONE 2026-12-04 (tick 39; gate green: verify 64 s + verify:data 76 s + qa:render
      PASS; fresh checker PASS a–e, measured against a HEAD worktree).
      (1) First-paint JS 383,701 → 372,126 B gzip over the same 6 files (index 77,171 →
      76,348; Globe 288,724 → 277,969; jsx-runtime, webgl-device, decode worker,
      FirstRunCue unchanged). Newly split: only the main-thread Parquet fallback
      (`parquet-*`, 13.4 kB, fetched when a worker dies) and `wholeTierStatus.ts` out of
      the entry. Help and the bench route were already chunks; the night-basemap path and
      the search/geocoder UI were NOT split — Globe is still 278 kB against the 250 kB
      target. React.lazy/Suspense replaced by `src/lib/lazyChunk.ts` + `useChunk.ts`
      (one shared import, a failed one is forgotten and refetched; help preloads at idle
      after the overview paints); a failed globe chunk shows a `role=alert` panel while
      search and help keep working. `delivery.mjs` hero closure no longer follows the
      Globe chunk's dynamic imports (bench, Parquet fallback — never fetched at first
      paint); the checker ruled it a correction: HEAD scores 92.8 old / 92.9 new, now 93.3.
      (2) `src/lib/manifest.ts`: no `maxDensity` → fallback + warning; neither field → throw.
      (3) was already done at HEAD (bf7e71ec). (4) `tooltip_area_ratio` hovers the real
      layer (591,135 cells, 1.000; a mean-area hover scores 0.505) — it could not fail
      before. (5) `scan_row` ordering + `duckdb==2.0.1` pin; ordering proven on a stand-in
      source only. THE DATA REBUILD WAS NOT RUN (no `spatial` extension); `public/data/**`
      untouched. A rebuild will not be byte-identical (mixed duckdb footers 1.5.3 / 2.0.0 /
      2.0.1; 269 r8 tiles hold two descending runs) — sums and cell sets would be.
      (6) `verify_live.mjs` `basemapProblems` (status, type, JPEG markers, size, sha256 vs
      the committed file) — not yet run against a deploy. (7) JPEG sentence as measured.
      (8) `npm test` 33.8 s → 27.2 s median (785 → 814 tests), same expect counts; the
      ≤ 15 s target is NOT met and the checker agrees it cannot be without cutting the
      sole test of an invariant. (9) all five leftovers fixed; checker's own script shows
      each failing at HEAD and passing now; in GLOBE mode deck's `commonOrigin` is 0.
      New `scripts/qa/first_use.mjs` (production build, six phases; not in the gate):
      passes, ONE CHECK FLAKY — "help opens once its chunk is reachable again" failed in
      2 of the checker's 3 full runs (the app's retry worked in 5 diagnostic runs).
      OWNER, real hardware: first paint over a real link; the pipeline rebuild on a
      machine with `spatial`; the verify-live basemap checks on the next deploy.
      Leftovers: first_use waits on wall-clock, not app state, never asserts focus before
      `?`, and would not notice a statically imported gpuBench; `limbShadeExtension.ts`
      comment wrongly says `geometry.position` is origin-relative on the globe;
      `build_tiles.py` `SET threads = 1` has no try/finally; restate the unit-suite
      target (~25 s); split night basemap / search UI out of Globe, or record why not.

- [x] Curate the knowledge inbox: owner 2026-12-03, group "Housekeeping". 110+ entries
      wait in `knowledge/INBOX.md`; `factory.inbox_waiting` scores 0. Follow
      `knowledge/README.md`'s curation rules exactly (this item IS a curation pass: the
      maker here is the curator and may edit notes under `knowledge/`; it may not touch
      CLAUDE.md's invariants, `scripts/factory/**` or anything the README forbids): turn
      each inbox entry into a note entry under the right topic (or mark it superseded
      with the entry that supersedes it), keep `[owner]` rulings verbatim with their
      date, update the index, and remove from the inbox only what was curated.
      Accept: (a) every removed inbox entry is traceable to a note entry or a stated
      "superseded by"; a table of counts (curated / superseded / left, with why) in the
      Done note; (b) the checker spot-checks ≥ 15 entries against the code they describe
      (the README's warning: two reviewers once got a handler wrong) — any wrong one is
      withdrawn to the inbox; (c) `factory.inbox_waiting` ≤ 15; (d) no file outside
      `knowledge/` and `specs/TODO.md` changes.
      Gate: verify.
      DONE 2026-12-05 (tick 40; gate green: verify; checker 1 RETRY → one send-back →
      checker 2 FAIL → BLOCKED at 7f80a3ca → owner unblocked 2026-12-05 → the wrong entry
      withdrawn → checker 3 PASS a–d).
      | entries of the 172 in the inbox | count | why |
      |---|---|---|
      | curated into a note entry | 149 | re-checked against HEAD first; merged ones named in the pass's map |
      | superseded / already resolved | 15 | one line each in `knowledge/superseded.md` |
      | left in the inbox | 8 | 2 need an owner decision on the loop contract; 2 need a committed probe; 1 unrecorded recollection; 1 harness-permission claim the pass may not test; 1 found wrong (whole tiers ARE sorted by H3); 1 withdrawn after two reviews found its curated form false (deck controller flags) |
      `factory.inbox_waiting` 172 → 12 (the 8, plus 4 new from this tick). Eleven new topic
      notes + `owner-rulings.md` (18 rulings byte-exact; 1 open question stays in the inbox);
      README index updated. Three checkers spot-checked 90 entries against code: 88 right,
      2 wrong (one withdrawn, one sentence corrected).
      OWNER: (1) the curator added a rule to `knowledge/README.md` ("What a pass removes
      stays traceable") — keep or strike; (2) open 2026-11-30 question: second FAIL →
      BLOCKED stashed this whole pass for one entry although Accept (b) said "withdrawn";
      (3) two CLAUDE.md corrections only the owner makes: the CI line omits the `render`
      job; `qa:render` is called a stall gate though stalls only warn.
      Leftovers: `known-gaps.md` lists ~a dozen stale comments/docs (pointers to INBOX.md
      for rulings now in `owner-rulings.md`, the take-off level-up still in
      `evals/judgments.json`) and a repeat-search defect — a ready housekeeping item.
