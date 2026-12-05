# What each check can and cannot see

Read this before writing an Accept criterion, claiming something is verified, or adding a
step to a headless script. Every entry was paid for at least once. How to drive the app in a
headless browser, and what SwiftShader does to timings, is in
[headless-harness.md](headless-harness.md). Format and rules: [README.md](README.md).

## The render gate (`npm run qa:render`, `scripts/qa/render_qa.mjs`)

### Its frame times and stalls say nothing about a real GPU, in either direction
- kind: measured
- evidence: `PROJECT_STATE.md`, "What the render harness could NOT show — and why" (an idle
  box at 360×280 still blocked ~29 s at a tier crossing while the JavaScript accounted for
  ~0.3 s of it); `scripts/qa/render_qa.mjs` `parseArgs` (`maxStallMs: 0`, "default: off")
- check: none
- verified: 2026-12-04

Headless Chromium here rasterizes on the CPU (SwiftShader). Its cost is dominated by the
software vertex pipeline, so shrinking the viewport does not help and a slow frame is not
a regression. For a performance claim, time the JavaScript in Node against the committed
data (`scripts/bench/`) before and after, and say the GPU side is unmeasured. Stalls never
fail the gate: `--max-stall-ms` is off by default and long frames are reported as
warnings; and `npm run gate` passes no `--baseline`, so the gate compares against nothing.
Two texts say otherwise and are wrong: `CLAUDE.md`'s Commands table ("stall + console-error
gate") and the report's own `limitations` line ("a … ms+ frame is a freeze on any hardware")
— see [known-gaps.md](known-gaps.md).

### A failure the app logs with `console.warn` is invisible to it; only `console.error` and uncaught page errors turn it red
- kind: measured
- evidence: `scripts/qa/render_qa.mjs` — the `page.on('console', …)` handler sorts messages
  into `consoleErrors` and `consoleWarnings`, and only the errors and `pageErrors` are
  pushed to `findings.failures`; `src/data/decodePool.ts` header comment ("the render gate
  fails on console errors, not warnings"); `specs/TODO.md`, Done note "Decode-worker
  failure must fall back, not hang" ("Sent back once")
- check: none
- verified: 2026-11-24

A fault the user would see must be reported as `console.error`, once, or a broken build
passes the gate. Tick 2's first cut logged a dead decode worker as a warning.

### What fails it is exactly the `findings.failures.push(…)` calls in `main()` — read them; do not copy a list of them anywhere
- kind: measured
- evidence: `grep -n "findings.failures.push" scripts/qa/render_qa.mjs`; a list drafted in the
  first curation pass was withdrawn because it left out `--max-stall-ms`, which fails a run
  only when the flag is passed
- check: none
- verified: 2026-12-04

### A headless step waits on app state, never on a fixed time
- kind: measured
- evidence: commit `1856cbe5` and `specs/TODO.md`, Done note "Tile streaming for any tiled
  tier" ("a wall-clock wait that the software rasterizer outlasted"); the `CUE_WAIT_MS` /
  `CUE_WAIT_POLLS` comment in `scripts/qa/render_qa.mjs`
- check: none
- verified: 2026-11-24

The software rasterizer blocks the main thread for seconds per frame, so any fixed
timeout is eventually outlasted and the gate goes red on a change that is fine. Wait on
the state that makes the thing due, and bound the wait by polls the page answered as well
as by wall clock. A worked example: headless, the first basemap fetch comes ~20 s after the
population layer first draws (tick 18's `basemap_qa` cold load), because the rasterizer keeps
the thread from idling and `whenIdle`'s 2 s `requestIdleCallback` timeout
(`src/components/Globe.tsx`) is not what fires.

### Nothing may edit the working tree while it runs, and two must never run at once
- kind: measured
- evidence: commit `e2bc4e5f`, body (a run that died with "execution context destroyed"
  because `package.json` was edited mid-run and Vite reloaded the page); the header comment
  of `scripts/factory/gate.mjs` (the frame timings are CPU-sensitive). The rule itself is in
  `CLAUDE.md`, "Conventions"; this entry is only the why
- check: none
- verified: 2026-11-24

Which failed network requests turn the gate red is **not** settled here: two independent
reviews of this note disagreed with each other and with its drafts, and the question is an
open entry in [INBOX.md](INBOX.md) until a committed probe answers it. Until then, do not
rely on the gate for a loading failure either way — prove it with `scripts/qa/tile_fail.mjs`.
What is known: for a main-thread request the browser itself logs one "Failed to load
resource" `console.error`, which `scripts/qa/basemap_qa.mjs` filters out by text before it
counts the app's own errors (its "console errors: … (the browser's own …)" log line).

### `npm run gate` runs the render gate only for paths the browser loads — not for `.github/workflows/**` or `scripts/verify_live.mjs`
- kind: measured
- evidence: `scripts/factory/gate.mjs` `RENDER_PATHS` (`src/`, `public/`, `index.html`,
  `vite.config.ts`, `package(-lock).json`, `scripts/qa/`); `npm run gate -- --skip-render --dry-run`
- check: none
- verified: 2026-12-04

An item that changes how CI runs the render gate needs its own headless run.

### The harness finds its browser through `CHROME_PATH` / `QA_CHROMIUM_PATH`; its Playwright-pool branch never matches here
- kind: measured
- evidence: `scripts/qa/browser.mjs` `findChromium` looks for `chromium-*/chrome-linux/chrome`;
  `ls /opt/pw-browsers/chromium-*` → `chrome-linux64`; `node -e "import('./scripts/qa/browser.mjs').then(m=>console.log(m.findChromium()))"`
  → `/usr/bin/google-chrome` (this container sets `CHROME_PATH`); CI sets `QA_CHROMIUM_PATH`
  (`.github/workflows/ci.yml`)
- check: none
- verified: 2026-12-04

The binary a run used is the one its report's `browser.executable` names.

### The dev server is bound to and driven at `DEV_HOST`, a literal IP — a green headless run here proves nothing about name resolution or IPv6
- kind: measured
- evidence: `scripts/qa/server.mjs` `DEV_HOST`, `devServerArgs` (`--host`); tick 15: with no
  `--host`, Vite binds whatever `localhost` resolves to first, and a preload resolving it to
  127.0.0.2 made every harness die at boot after 90 s; this sandbox maps `localhost` to
  127.0.0.1 only and has no IPv6 (`node -e "require('net').createServer().listen(0,'::1')"` →
  `EAFNOSUPPORT`)
- check: `scripts/qa/server.test.mjs`
- verified: 2026-12-04

That an Ubuntu runner resolves `localhost` to `::1` first is unmeasured.

## The checker and the maker (`.claude/agents/`)

### It is handed the item text only, so it cannot see the orchestrator's gate or headless runs unless it is given their output
- kind: measured
- evidence: `.claude/commands/factory.md`, "One tick" step 4 ("with the item text only");
  `.claude/agents/factory-reviewer.md`, "Rules" (it may not run `npm run gate` or
  `npm run qa:render` itself); `specs/TODO.md`, Done note "Re-band on on-screen cell size"
  (a FAIL "for one reason only — it could not see those three headless runs")
- check: none
- verified: 2026-12-04

The checker may re-run a measurement the item calls for, and other headless scripts are
not forbidden to it — but only one headless run can be in progress at a time. When an
item's Accept criteria include a headless run the orchestrator has already made, give the
checker that run's output, or expect a FAIL with no code finding. Whether the contract
should say so is an open flag in [INBOX.md](INBOX.md).

### A check proves something only once it has been seen to fail on a known-bad input
- kind: measured
- evidence: four vacuous checks so far — `data.tooltip_area_ratio` compared `cellArea` with
  itself and was 1 by construction until tick 39 (`scripts/eval/measures/data.mjs` header);
  tick 33's first `encode_relief.py --check --detail-tiles` derived its expectation from the
  output's own mask and passed on sea-coloured ice; tick 16's HUD-contrast measure could not
  move when the panels were made denser; tick 27's legend "spans the panel" test restates
  constants ([hud-and-copy.md](hud-and-copy.md))
- check: none
- verified: 2026-12-04

A new check or measure ships with a case that makes it fail (an edited input, a broken
fixture), shown failing before the fix and passing after.

### A layout or agreement script written by the maker asserts what the maker built — the checker's own sweep is what finds the gaps
- kind: measured
- evidence: tick 37 (a 3 px readout/Help overlap at 1280×800 sat unseen at HEAD; the maker's
  `scripts/qa/hud_layout.mjs` passed; the checker's 26-viewport sweep found the gaps); tick 38
  (the maker's one deep-zoom place agreed by luck — [globe-and-deck.md](globe-and-deck.md))
- check: none
- verified: 2026-12-04

### HEAD can move while a maker works — the orchestrator may commit a queue correction mid-tick
- kind: measured
- evidence: commits `6c1fddb3` → `4b9dd5a7` on 2026-11-30 (the centroid item's count corrected
  while tick 16 was in progress)
- check: none
- verified: 2026-12-04

Anything a maker keys on HEAD (a scorecard's commit, a report's currency) can shift under it;
diff against the base the tick started from, not `HEAD`.

### A scratch "copy" of the repo built from directory symlinks writes into the real tree
- kind: measured
- evidence: tick 22's checker: `scratchpad/repo/public` pointed at the real `public/`, and a
  write there replaced `public/data/manifest.json` for a moment
- check: none
- verified: 2026-12-04

Scratch copies are real directories (symlink files, never directories, for read-only
inputs); a checker never reuses a scratch tree it did not create.

### `(cd dir && server &); echo $!` records the wrong pid — start the server in the same shell and check `pgrep` after the kill
- kind: measured
- evidence: tick 15: a probe `python3 -m http.server` outlived its `kill` and kept serving a
  deleted directory, so a later control failed on a 404 page (`pgrep -af http.server`)
- check: none
- verified: 2026-12-04

Use `python3 -m http.server PORT --directory DIR &` in the same shell.

## The data gates

### `verify:data` holds stored lng/lat to the H3 cell centre — every cell of the whole tiers, r8 in part
- kind: measured
- evidence: `scripts/verify_data.mjs` `centroidScan` / `checkCentroids`, the checks named
  "stored lng/lat within one cell edge of its H3 centre"; its header (r8: every cell of each
  tile whose r3 parent reaches |lng| > 169°, every 16th cell elsewhere); tick 23 ran it on a copy
  of the pre-repair data → 3 FAILs
- check: `npm run verify:data`
- verified: 2026-12-04

A systematic lng/lat swap is now caught at any longitude except near lat ≈ lng. The gap is
r8's stride; the all-cell scan is the eval's `data.centroid_off_edge` (`npm run eval --
--only=data`). `always_xy := true` in `pipeline/kontur_common.py` remains the real guard for a
reprojection change.

### A `--sample` run of `verify:data` is never a release gate
- kind: sourced
- evidence: `docs/data.md`, "Verify" (a sampled run skips the all-tile Σ-population
  assertions and the r7 ↔ r8 roll-up, and prints its mode on line 2)
- check: none
- verified: 2026-11-24

### `verify:live` asserts that the deployed tier set equals the checkout's manifest — run it from the commit that was deployed
- kind: measured
- evidence: `scripts/verify_live.mjs` `tierSetProblems` (lod, order, h3Res, tiled, cellCount
  against the checkout's `public/data/manifest.json`); tick 15: a manifest without r8 exits 1
  with `missing tier "r8"`
- check: `scripts/verify_live.test.mjs`
- verified: 2026-12-04

Run from a checkout whose manifest differs from the deployment, it fails by design.

### No local check sees what the CDN does to the files; only a check against the deployment does
- kind: measured
- evidence: `PROJECT_STATE.md`, "Postmortem — 2026-06-08" (the CDN gzips `.parquet`; local
  dev and `curl` both masked it) and "QA & verification loop" ("Open gap → closed");
  `docs/data.md`, "Verify", last paragraph (`verify:data` and `verify:live` are both
  needed); the dev-server line in `report.limitations` (`scripts/qa/render_qa.mjs`)
- check: none
- verified: 2026-11-24

`verify:data` proves the committed files and the render gate drives the uncompressed dev
server; neither goes through the CDN. A change to how files are fetched is not verified
until `verify:live` (the `verify-live` job in `.github/workflows/deploy.yml`) has passed
against a deployment and the live page has been looked at.

## This container

### An agent here cannot run `verify:live` or the Kontur-sourced pipeline — say so instead of claiming either
- kind: measured
- evidence: 2026-12-04: `curl -sS https://zeevmala.github.io/world-population-globe/data/manifest.json`
  → `CONNECT tunnel failed, response 403` (the proxy refuses the Pages host; same on tick 15);
  `python3 -c "import duckdb"` → `ModuleNotFoundError`. On 2026-12-01 duckdb was installed and
  `build_parents.py` ran (~98 s), but the `spatial` / `h3` extension downloads were blocked, so
  `build_lods.py` / `build_tiles.py` could not run (tick 22; tick 39's Done note: "THE DATA
  REBUILD WAS NOT RUN")
- check: the two commands above — run them before planning work that needs either
- verified: 2026-12-04

From an agent box, only the deploy workflow's `verify-live` job runs `verify:live`.

## Only a real machine can settle these

None of the following has been measured on a GPU or in a real browser session. They are
the owner's to look at; an agent here cannot close them, and should not word a Done note
as if it had.

| Open question | Where it is recorded |
|---|---|
| Frame times at 120 k, 200 k and 300 k extruded cells — the input to the cell-cap decision; the harness is `npm run bench:gpu` (the owner runs it on their own PC) | `specs/TODO.md` Backlog, "OWNER DECISION — the 120 k cell cap"; Done note of tick 32 |
| Whether decoding off the main thread is felt at a tier crossing | `PROJECT_STATE.md`, "What the render harness could NOT show — and why" |
| Retry timing for a failed tile, and the second burst after a cool-down, in a real browser | `specs/TODO.md`, Done note "Tolerate a failed r8 tile" |
| The frame-time saving of the boundary cache and of not re-tessellating on zoom, in ms | Done notes "Cache H3 cell boundaries across re-culls", "Stop re-tessellating the columns on every zoom frame" |
| How the 1 km floor looks; frame cost of the extra on-screen cells; pan smoothness across tiled tiers | Done notes "Re-band on on-screen cell size", "Cull window from the real footprint", "Tile streaming for any tiled tier" |
| Per-view tier selection and the window-resize hold in a real browser drag | Done notes "Tier selection that follows latitude and canvas size", "Win back the detail the cap rule gives away"; Backlog "(to look at on a real machine) While a window is being resized" |
| Night lights at r8 zoom (the magnified texture reads as grey blur over water), and the hitch when the toggle re-uploads its texture | Backlog "(to look at on a real machine) Night lights at r8 zoom"; Backlog, tick 14's review, item (3) |
| The relief texture magnified at r8 zoom; the land outline against the relief mesh; the hitch of switching relief ↔ night (a second 4096² upload) | tick 18's maker and checker; Done note of tick 18 ("Shaded-relief basemap, default on") |
