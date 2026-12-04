# Evals — the scorecard (`npm run eval`)

The gate (`npm run gate`) answers *is this change safe*. Nothing there answers *how good is
the app, per category, and is it getting better*. The scorecard does: a registry of
categories and parameters, each with a number, a 0–100 score, the value of the next level
and the one change that gets there. The owner asked for it on 2026-11-30
(`knowledge/INBOX.md`, Sprint 11 brief); the three reviews of that day named the first
parameters.

**It is a benchmark, not a gate.** `npm run gate` does not run it and CI does not either. A
low score is a backlog, not a red build. `--check` exists so a tick that claims to raise a
parameter can show that it did not lower another one — the orchestrator decides whether to
run it.

## Running it

| Command | What it does |
|---|---|
| `npm run eval` | measure everything, print the tables; writes nothing tracked |
| `npm run eval -- --offline` | the same without the network: `data.freshness` is *ungraded*, never a zero |
| `npm run eval -- --update` | also write `evals/scorecard.json` (machine) and `evals/SCORECARD.md` (people) — commit both |
| `npm run eval -- --check` | exit 1 when a deterministic parameter scores lower than in `evals/scorecard.json`, or a noisy one is worse past its tolerance; names them |
| `npm run eval -- --only=render,data` | measure some categories (cannot be combined with `--update`) |
| `npm run eval -- --full` | re-run `verify:data` even if a result for this exact data is cached |

Everything runs in plain Node — no browser, no dev server — in about four minutes on an idle
4-CPU box. Where the time goes: five runs of the unit suite (~2.5 min), one pass over every
committed cell (~1 min, overlapping the `verify:data` child), one production build (~5 s)
and the render timings (~10 s). `verify:data`'s result is cached in
`scripts/eval/out/verify-data.json` (untracked), keyed by the committed `public/data` tree
and `scripts/verify_data.mjs`; it is re-run when either changes, when either has
uncommitted changes, or with `--full`.

## Categories

| id | Means | Measured here | Judged |
|---|---|---|---|
| `render` | Rendering smoothness | geometry JS per re-cull at 60 k / 120 k cells; per-cell objects a re-cull keeps; tier-entry JS for mid | smoothness on a real GPU |
| `tiling` | Tile streaming | a simulated search flight: when the destination tier starts streaming, tiles requested ÷ needed; whether a failed whole tier is retried | perceived streaming in a real browser |
| `data` | Integrity, position, presented numbers, freshness | `verify:data` failures; centroids off by more than a cell edge; legend domain ÷ true max density; worst tooltip density factor; box sums against UN WPP 2022; `check:freshness` | — |
| `carto` | Cartography | disclosure strings in the build; non-blank render-gate captures (from the last `render-qa.json`) | cartographic design |
| `ux` | UI/UX + accessibility | WCAG contrast of HUD text tokens on their surfaces over the brightest data; render-gate console errors (from the last `render-qa.json`) | interaction; accessibility beyond contrast |
| `globe` | Globe realism | — (nothing in Node can see it) | terrain realism (DEM look); matte material; atmosphere and space |
| `delivery` | Payload / first paint | entry and Globe chunk gzip; overview tier bytes; bytes before the hero is complete | — |
| `factory` | The loop's health | passing unit tests and suite seconds; queue lint; inbox entries waiting; Backlog items for a real machine | — |

The registry (`scripts/eval/registry.mjs`) holds each parameter's title, unit, anchors,
target, level-up line and the command that reproduces it. The measures live in
`scripts/eval/measures/`, one file per area; each header says what it models and what it
leaves out.

## Parameters and scores

- **measured, deterministic** — counts, bytes, ratios, simulated time. Same tree, same value.
  `--check` fails on any score drop, and on any move of the raw value in the wrong
  direction — so a parameter already at a clamped score (0 or 100) cannot get worse
  silently.
- **measured, noisy** — wall-clock milliseconds or seconds: the median of at least five runs,
  compared with a stated relative `tolerance` (0.75 = may be 75 % worse before `--check`
  fails). A noisy parameter is never a category's only measure (the registry test enforces
  it).
- **judged** — a dated reviewer grade, 0–100, from `evals/judgments.json`.
- **external state** (`external: true`) — a measured parameter that reads something outside
  the code: `factory.inbox_waiting` and `factory.real_machine_backlog` (the orchestrator
  edits those files every tick), `data.freshness` (an upstream release), and
  `carto.capture_nonblank` / `ux.render_gate_errors` (whichever render-gate report is on
  disk). It is graded and counted like any other, but `--check` prints its regressions as
  "moved, not a regression" and does not fail on them. A crashed measure still fails.

A measured value is scored on its **anchors**, `[value, score]` pairs with values ascending,
piecewise-linearly, **clamped** at both ends (better than the best anchor is still 100). The
parameter's `direction` (`higher` / `lower` is better) is stated and checked against the
anchors. A **category grade** is the mean of its graded parameters. Ungraded ones — a judged
parameter with no grade yet, a pixel measure with no render-gate report, freshness offline —
are listed and never averaged in as zeros. A measure that crashes is an `error`: listed,
not graded, and a `--check` failure.

### Why the timings are Node-side only

Headless Chromium here is SwiftShader, a CPU rasterizer; its frame times say nothing about a
real GPU in either direction (`knowledge/verification-limits.md`, "Its frame times and
stalls say nothing about a real GPU"). The scorecard therefore times only the JavaScript the
main thread runs — the cull, the H3 boundaries, deck.gl's path rows and tesselator, the
attribute fills — on the committed data, and leaves the GPU side to a judged parameter. Node
timings still move with machine load: compare runs taken under similar load, which is what
the tolerances allow for.

## Run it on your machine — the GPU benchmark (`npm run bench:gpu`)

The scorecard cannot time the GPU. `npm run bench:gpu` does, on the machine it runs on (the
owner's decision of 2026-12-03, "I'll measure on my PC"). It builds the app, serves the build
on `127.0.0.1` only, opens it with `?bench=gpu` in a browser window and drives it:

1. **cells** — real r8 cells from the committed tiles (no synthetic cells) around Tokyo, Delhi
   and Lagos, at 120 k, 200 k and 300 k cells per frame, orbiting for 10 s each. The cells are
   the app's own cull with the cap raised (`cullForView`'s `cap`, passed only by the bench) at
   the zoom where the window holds 300 k; the shipped 120 k cap is unchanged everywhere else.
2. **tiers** — the normal render path at Delhi, crossing each tier threshold up and back 5 times.
3. **basemap** — the night lights toggled on and off 3 times.

Per phase it records the frame interval's p50 / p95 / max, the frames over 50 ms, and the
cells drawn and zoom; once per run the WebGL renderer string, the canvas size (CSS px and
drawing buffer) and the DPR. It prints a table, writes
`evals/gpu/<date>-<renderer>.json` (schema and checks in `scripts/bench/gpu/summary.mjs`; the
schema refuses any key it does not name — no host name, user name, path or user agent; the
browser is recorded by family only) and prints a Markdown block to paste.

In PowerShell 7 (Windows 11), from the repo folder — the same commands work in any shell:

```powershell
git pull
npm ci
npm run bench:gpu -- --short
npm run bench:gpu
```

- `--short` (a few minutes) runs every phase, shrunk: 1.5 s orbits, one crossing trip, one
  toggle. Run it first to see the bench works on your machine, then run the full one.
- The browser is Playwright's Chromium if it is installed, else the installed Microsoft Edge,
  else Google Chrome. It opens maximised with its frame-rate limit lifted
  (`--disable-gpu-vsync --disable-frame-rate-limit`), so a frame's interval is its cost, not
  the display's refresh; `--vsync` keeps the limit. **Leave the window in front and do not
  touch it** until the terminal prints the table: a hidden or minimised window throttles
  `requestAnimationFrame` and the numbers mean nothing.
- `--manual` opens no browser and prints the URL to open yourself; the page sends the result
  back to the terminal (or, if it cannot, shows it in a box to copy).
- `--port <n>` if 4178 is taken; `--chunks-only` builds and prints the chunk sizes and the
  check that the bench runner is in no chunk a normal load fetches.
- Send back the block between `--- paste from here ---` and `--- to here ---`, or commit the
  JSON file it names.

What it can and cannot say: frame intervals in the browser, while the camera moves every
frame (deck.gl gets a new view each frame; a production build exposes no redraw counter, so
redraws are not counted). It does not separate CPU from GPU time inside a frame, and the
first night-lights "on" includes fetching the texture. Here (Linux, no display) the same
command runs headless on SwiftShader; such a result is named `…-software-smoke.json`, marked
`softwareRenderer: true` and says nothing about a GPU
(`knowledge/verification-limits.md`).

## Judged parameters

`evals/judgments.json` holds `{ "judgments": [ … ] }`. One entry per grade:

```json
{
  "param": "globe.surface_material",
  "score": 35,
  "reviewer": "design review",
  "date": "2026-11-30",
  "evidence": "hero and Europe z5 screenshots: specular highlight on every column top",
  "levelUp": "drop the specular term of POPULATION_MATERIAL and light from the camera",
  "paths": ["src/layers/populationLayer.ts", "src/components/Globe.tsx"]
}
```

- `score` 0–100; `date` `YYYY-MM-DD`; `paths` the files or directories whose change could
  invalidate the grade (may be empty); optional `commit`, the commit the reviewer graded
  (hex id).
- The latest date wins; several grades on that date are averaged.
- A grade is **stale** when any file under its `paths` changed (committed, uncommitted or
  untracked) after its base: its `commit` when it names one — exact — else the last commit
  made by the end of its `date`. The date has day granularity: a change committed later the
  same day is missed, so give `commit` whenever it is known. Stale grades still count; the
  scorecard lists them for re-review.
- The judgment's `levelUp` replaces the registry's line for that parameter.

## Adding a parameter

1. Add an entry to `PARAMS` in `scripts/eval/registry.mjs`: `id` (`<category>.<name>`),
   `title`, `unit`, `kind`, `target`, `levelUp`; for a measured one also `group`, `noise`
   (+ `tolerance` if noisy), `direction`, `anchors`, `format`, `command`. Anchor the score
   on values that mean something — today's value is not 100 by default.
2. Return its value from a measure function (`measures/*.mjs`) as
   `{ '<id>': { value, detail } }`, or `{ '<id>': { ungraded: '<why>' } }` when it cannot be
   measured here. A new group is wired into `scripts/eval/eval.mjs` — deterministic groups
   before the noisy ones, which run last and alone.
3. Read the committed files whole, as the app does (never range reads), with typed arrays;
   keep the whole run under six minutes.
4. `npm test` (the registry test checks anchors against direction), then
   `npm run eval -- --update` and commit the two scorecard files with the change.

## Choices a reader of the numbers should know

- **Centroids** are compared to h3-js `cellToLatLng` with h3-js v4's own average edge length
  (`getHexagonEdgeLengthAvg`) as "one cell edge", over every cell of every tier. The full
  scan of 2026-11-30 gives 18 r4 + 9 r6 + 9 r8 = 36; the review's 31 sampled r8 (only
  |lng| > 170, |lat| > 60 or every 23rd cell) and found 4 there.
- **Tooltip density factor** is scanned over every cell of the whole tiers (r4–r6) only:
  `cellArea` costs ~3–6 µs a call and r7 + r8 hold 42 M cells. Neither holds a pentagon,
  and pentagons set the worst factor.
- **Legend domain ÷ true maximum**: the r8 true-area maximum calls `cellArea` only for cells
  that could beat the running maximum (true area is never below half the nominal area).
- **UN WPP boxes** are in `evals/reference/un-wpp-2022-mid2023.json`, with the adjustments
  made to isolate an island stated per place.
- **Flight simulation** copies two constants that live inside components — the 1600 ms
  cubic tween (`Globe.tsx`) and the hero view (`useGlobeStore.ts`); `measures/tiling.mjs`
  names them.
- **Gzip** is Node's zlib at its default level; Vite's build report prints ~1 % more for the
  same files.
- **Contrast** is a static model of the class strings, taken over the data, not the page:
  the bottom layer is the ramp's brightest colour, `inferno(1)` (`src/lib/colorRamp.ts`),
  the worst case for light text. Per component file, in source order: a string with
  `inset-0` and a `bg-*` is a full-screen scrim, stacked over the data; a string with
  `hud-panel` (or `rounded…` with `bg-black…` / `bg-[#…]`) is a panel — `.hud-panel`'s
  background **as declared in `src/index.css`**, replaced by the string's own `bg-*`. A text
  is read on its own string's surface if it has one, else on the nearest panel before it in
  the file (the file's first panel when none precedes it), over the scrims, over the data; a
  component with no panel has its text on the data itself (none today; `Attribution.tsx` was, until it took the panel). Limits:
  surfaces nest in JSX and source order only stands in for that nesting; a component whose
  panel is drawn by another file (a parent) is read as bare; text shadows are not counted
  (WCAG does not). `scripts/eval/measures/ui.mjs` `resolvePairs` is the model;
  `core.test.mjs` pins it on fixtures of ShortcutsDialog (≈ 6.60:1), FirstRunCue (≈ 3.29:1) and
  Attribution (≈ 1.03:1) as they stood on 2026-11-30, and checks that a denser `.hud-panel`
  raises the score; `hud-contrast.test.mjs` holds the real tree to ≥ 4.5:1 for every pair.
- **Render-gate report** (`scripts/qa/out/render-qa.json`, untracked) is graded only when it
  describes a tree a checkout can have: never while a render path (the gate's own list —
  `src/`, `public/`, `index.html`, `vite.config.ts`, `package*.json`, `scripts/qa/`) has an
  uncommitted change; otherwise when it was taken on HEAD with a clean tree, or generated
  after the last commit touching those paths. Else both pixel parameters are *ungraded
  (stale report)*. So a baseline written in a tick that edits a render path carries them
  ungraded, as a clean checkout of that commit would.
- **Whole-tier retry** answers "yes" only when a failure handler in `useGlobeData.ts`
  (`.catch(` / `catch (`) itself calls `requested.current.delete(` within its next 600
  characters, comments stripped. The queued item "Retry a failed whole tier" moves the
  decision into a pure function; the probe should then call it.
