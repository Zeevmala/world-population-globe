# Driving the app headlessly — Playwright, CDP and SwiftShader

Read this before writing or changing a script under `scripts/qa/**`, or an Accept criterion
that a headless run must prove. What each gate can and cannot see is in
[verification-limits.md](verification-limits.md); this note is how to get a headless step to
measure what you meant. Every entry was paid for in a tick. Format: [README.md](README.md).

## Handles and setup

### The `__globe` / `__deck` handles exist only on the dev server — a production-build harness must run in-page code
- kind: measured
- evidence: `src/store/useGlobeStore.ts` and `src/components/Globe.tsx` (`if (import.meta.env.DEV)`);
  the production pattern is `?bench=gpu` (`src/bench/flag.ts`, `scripts/bench/gpu_bench.mjs`)
- check: none
- verified: 2026-12-04

### The dev server renders under React StrictMode — `useMemo` work in the layer hook runs twice per render in every headless run on it
- kind: measured
- evidence: `src/main.tsx` (`<StrictMode>`); `scripts/qa/tier_warm.mjs` header
- check: none
- verified: 2026-12-04

### Headless touch: a context created with `hasTouch: true` makes Chromium match `(pointer: coarse)` — `launchBrowser` cannot pass it
- kind: measured
- evidence: `scripts/qa/hud_layout.mjs` header (touch layouts via `hasTouch`; `isMobile` is not
  needed); `scripts/qa/browser.mjs` `launchBrowser({ width, height })` builds a fixed context
- check: none
- verified: 2026-12-04

### Put a headless check on the flat basemap by marking the relief failed, then restore it
- kind: measured
- evidence: `scripts/qa/lighting_qa.mjs` (`store.setState({ basemap: { ...was, relief: 'failed' } })`);
  `src/data/useBasemapTexture.ts` (a texture is fetched only while its status is `loading`)
- check: none
- verified: 2026-12-04

No blocked request is needed, so no browser-owned console error is logged.

### Never put a backslash in a Playwright init-script template literal — the template eats it
- kind: measured
- evidence: tick 18: `/\/basemap\//` became `//basemap//` — a comment — and the only symptom was
  a page error "Unexpected token 'return'"
- check: none
- verified: 2026-12-04

Use `includes` instead of a regex, and read the page-error list after adding an init script.

### A function passed to `page.evaluate` more than once is inlined into Playwright's frame and vanishes from CDP CPU profiles — give it a fresh name per call
- kind: measured
- evidence: tick 35 (`scripts/qa/tier_warm.mjs`, which profiles inside the long task)
- check: none
- verified: 2026-12-04

### A dedicated worker's requests are not on the page's CDP `Network` domain — attach to the worker target
- kind: measured
- evidence: `scripts/qa/takeoff_tier.mjs` `watchPriorities` (`Target.attachToTarget`, then
  `initialPriority`)
- check: none
- verified: 2026-12-04

## Captures

### Capture the default view only once the relief is `ready`, and never expect two full-page shots to be byte-identical
- kind: measured
- evidence: `src/lib/basemap.ts` `TextureStatus` (`'idle' | 'loading' | 'ready' | 'failed'`);
  tick 19: a shot taken as soon as the population layer had cells caught the surface
  mid-change (745 spurious in-disc pixels); the CSS star twinkle (`src/components/Starfield.tsx`)
- check: none
- verified: 2026-12-04

Wait for `basemap.relief === 'ready'` (the status; `'loaded'` is the event), and compare
regions inside the disc, not whole pages.

### Stop auto-rotate before any capture, and raise Playwright's default timeout
- kind: measured
- evidence: tick 24: "page.screenshot: Timeout 30000ms exceeded" under SwiftShader while the
  globe spun; `__globe.getState().toggleAutoRotate()` (`src/store/useGlobeStore.ts`)
- check: none
- verified: 2026-12-04

## SwiftShader timing

### Interaction after a flight to r8 times out — order UI steps before deep flights, or use `focus()` / `evaluate` with long timeouts
- kind: measured
- evidence: tick 28: Playwright `press` / `click` timed out at 30 s while r8 tiles streamed on
  the main thread; tick 38: a key press blocks > 1 s at mid / r8, so key-repeat and debounce
  timing cannot be tested headless
- check: none
- verified: 2026-12-04

### Timers fire seconds late — retry spacing and per-burst error counts are reliable only in Node, under a fake clock
- kind: measured
- evidence: tick 25's checker (`mid_fail.mjs`): at boot the 2 s / 4 s retry timers fired 10–30 s
  late, and a burst delayed past the 30 s cool-down was booked as a new burst with one extra
  `console.error`; tick 39: the Search field's 150 ms blur timer fired seconds late
- check: `src/data/wholeTiers.test.ts`, `scripts/eval/core.test.mjs` (the Node side)
- verified: 2026-12-04

A headless "closes on outside click" check must poll. `scripts/qa/first_use.mjs`' help-retry
check is flaky for a reason not yet found (2 of 3 full runs, `specs/TODO.md` Done note of tick
39) and waits on wall clock.

### A frame that gives the population layer new data costs seconds of native raster — profile the JavaScript inside the long task, never raw durations
- kind: measured
- evidence: tick 35: the long task that first draws a tier (~1 s) is nearly all `(program)`
  (raster) and the swap's JS is a separate long task; tick 36: 1.4–2.4 s of `(program)` per new-
  data frame (JS 66 of 2050 ms); `scripts/qa/tier_warm.mjs` (CDP `Profiler`
  around the step)
- check: none
- verified: 2026-12-04

Any extra tier swap delays everything queued behind it, tile requests included, so a change
that adds a swap reads as a time-to-detail regression headless whatever its JS costs.

### A headless search flight's landing time is a threshold effect — compare the take-off frame, never the median landing time alone
- kind: measured
- evidence: tick 36: the take-off frame is one raster task of ~1.55–1.95 s against the 1.6 s
  tween, so the flight lands on frame 1 if that task runs past ~1.62 s, else one frame (~650 ms)
  later — a slower take-off lands earlier; medians over a handful of runs swing ~450 ms on
  identical work
- check: `node scripts/qa/takeoff_tier.mjs --runs 7`
- verified: 2026-12-04

### Some things cannot be reached headlessly at all
- kind: measured
- evidence: tick 38: the 120 k cap cannot be reached from the UI with the committed data (only
  with `cap` lowered, as `src/bench/gpuBench.ts` does — `src/lib/lod.ts` `cullForView`'s `cap`);
  a zoomed-in view's corner is globe, so "park the mouse in a corner" still leaves a hover
- check: none
- verified: 2026-12-04
