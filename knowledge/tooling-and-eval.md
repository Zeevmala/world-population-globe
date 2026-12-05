# Node, the bundler, the unit suite and the eval

Read this before importing app code from a script, adding a lazy chunk, writing a test or
an eval measure, or quoting a size or a time. The eval itself is described in
[`docs/evals.md`](../docs/evals.md). Format: [README.md](README.md).

## App code in plain Node

### `src/` imports from plain Node only where every relative import down the chain says `.ts` — or through the eval's resolve hook
- kind: measured
- evidence: `src/lib/lod.ts` imports `./footprint.ts`, `./tierBands.ts`; `src/lib/tierPlan.ts`
  imports `./camera`, `./footprint`, `./tierBands` (extensionless, which Vite resolves);
  `scripts/eval/ts-hooks.mjs` (`resolve` retries a failed relative specifier with `.ts`)
- check: none
- verified: 2026-12-04

A script that imports `src/**` either keeps to `.ts`-extension chains or registers the hook
(`register('…/scripts/eval/ts-hooks.mjs')`, as `scripts/eval/eval.mjs` does).

### To measure a hook's decision from Node, put it in a module that does not import the store
- kind: measured
- evidence: `src/store/useGlobeStore.ts` reads `window.innerWidth` / `innerHeight` at module load
  (`HERO_ZOOM`, `canvas`), so importing it from Node throws; Node's type stripping handles the rest
- check: none
- verified: 2026-12-04

This is the "keep hooks thin" convention in `CLAUDE.md` seen from the test's side.

### A `*/` inside a JSDoc comment (e.g. "dL*/dt") ends the comment — Node reports a TypeScript syntax error far from the cause
- kind: measured
- evidence: tick 31
- check: `npx tsc -b` / the unit suite fail, at the wrong line
- verified: 2026-12-04

### `scripts/**/*.test.mjs` run in the unit suite
- kind: measured
- evidence: `vitest.config.ts` `include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs']`
- check: none
- verified: 2026-12-04

## The bundle

### A lazy chunk that statically imports modules already in the `Globe` chunk makes rolldown split them into a new shared chunk on every load — pass them in instead
- kind: measured
- evidence: tick 32 (Globe 949 → 717 kB plus a 232 kB `tiles-*.js`, which also moved the
  eval's Globe-chunk measure); `src/bench/deps.ts` header (injection); `src/bench/plan.test.ts`
- check: `npm run bench:gpu -- --chunks-only`
- verified: 2026-12-04

### Lazy features load through `lib/lazyChunk` + `useChunk`, not `React.lazy` — a rejected `React.lazy` import with no error boundary unmounts the app and is cached
- kind: measured
- evidence: `src/lib/lazyChunk.ts` `chunkLoader`, `src/lib/useChunk.ts`; `specs/TODO.md`, Done
  note of tick 39 ("a failed one is forgotten and refetched"); Chromium does refetch a failed
  dynamic `import()` (tick 39, measured)
- check: `src/lib/lazyChunk.test.ts`; `scripts/qa/first_use.mjs` (headless, not in the gate)
- verified: 2026-12-04

### A gzip size depends on the tool — say which one measured it
- kind: measured
- evidence: 2026-12-04: the gzip column `npx vite build` prints for the index and Globe chunks
  is larger than Node `zlib.gzipSync` gives for the same `dist/assets` files at level 6 or 9
  (`node -e "const z=require('zlib'),fs=require('fs');for(const f of fs.readdirSync('dist/assets').filter(f=>/^(index|Globe)-.*\.js$/.test(f)))console.log(f,z.gzipSync(fs.readFileSync('dist/assets/'+f),{level:9}).length)"`);
  `scripts/eval/measures/delivery.mjs` uses Node zlib
- check: none
- verified: 2026-12-04

`VISION.md`'s "~70 KB" and every Done note quoting a chunk size should name the tool.

## The unit suite

### The unit-suite target is 20 s (`factory.unit_seconds`); tick 13's "≤ 15 s" cannot be met without cutting the sole test of an invariant
- kind: measured
- evidence: `scripts/eval/registry.mjs` `factory.unit_seconds` (`target: 20`); `specs/TODO.md`,
  Done note of tick 39, part (8) (33.8 → 27.2 s median; "the ≤ 15 s target is NOT met and the
  checker agrees it cannot be without cutting the sole test of an invariant")
- check: `npm run eval -- --only=factory`
- verified: 2026-12-04

### `tierBands`' threshold cache keeps 4 canvases — a test that loops canvas-innermost thrashes it; loop canvas outermost
- kind: measured
- evidence: `src/lib/tierBands.ts` `CACHED_CANVASES = 4` and the LRU in `bandsOf`
- check: none
- verified: 2026-12-04

### The "keeps no per-cell JS object" test counts every object reachable from a layer's data container — side data goes in a WeakMap keyed by the container
- kind: measured
- evidence: `src/layers/populationLayer.test.ts`, "keeps no per-cell JS object: a container is a
  fixed handful of objects at any size" (`countObjects`); `src/layers/populationLayer.ts`
  `sourceOf` (a `WeakMap<DataContainer, …>`)
- check: that test
- verified: 2026-12-04

Even a back-reference from the container to its `LodData` breaks it.

## The eval (`npm run eval`)

### `evals/scorecard.json` is rebaselined only at a sprint's close — between rebaselines `--check` can fail on HEAD itself
- kind: measured
- evidence: `git log -1 -- evals/scorecard.json` (2026-12-02, the sprint-close re-grade); ticks 20
  and 35 found the delivery byte sizes of HEAD already past the committed baselines
- check: `npm run eval -- --check` (run it on the base commit first)
- verified: 2026-12-04

Before blaming your change for a `--check` failure, run `--check` against the commit the tick
started from.

### `render.tier_entry_mid_ms` times the cold one-shot entry path — it cannot show warming
- kind: measured
- evidence: `scripts/eval/registry.mjs` (title: "first cull + cold boundaries, worst place");
  `src/layers/useTierWarm.ts` (the warming runs in idle time before the switch); tick 35
- check: none
- verified: 2026-12-04

Its level-up text still suggests warming ([known-gaps.md](known-gaps.md)).

### `npm run x -- --flag` passes the `--` under PowerShell only because npm's `npm.ps1` shim re-parses the command line
- kind: sourced
- evidence: tick 32 read the shim (`$(npm prefix -g)/lib/node_modules/npm/bin/npm.ps1` on a
  Unix install); never run on Windows
- check: none
- verified: 2026-12-04
