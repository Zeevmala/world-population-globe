#!/usr/bin/env node
/**
 * render_qa — headless render/perf QA for the population globe.
 *
 * Why this exists: every sprint in PROJECT_STATE.md ends with the same caveat —
 * "preview_screenshot still hangs on the WebGL canvas, so all visual asserts went
 * through eval oracles, not pixels". Structural oracles cannot tell you that a
 * frame took two seconds, that a tier crossing froze the main thread, or that the
 * canvas came back blank. This harness measures those directly:
 *
 *   · a zoom sweep across every LOD band in the manifest over dense and sparse regions
 *   · real rAF frame timing during scripted pans and zoom ramps
 *   · long-task / stall detection, with every tier crossing instrumented (cold)
 *   · console + page errors, verbatim, failing the run
 *   · the 120k rendered-cells/frame invariant, read off the live deck.gl layer
 *   · a screenshot per sampled state, each decoded and scored so a blank one fails
 *
 * Usage:
 *   node scripts/qa/render_qa.mjs [options]
 *
 *   --url <baseUrl>       drive an already-running server or a deployed site
 *                         (a production build has no __globe/__deck, so the run
 *                         degrades to hash-driven navigation — see LIMITATIONS)
 *   --root <dir>          repo root to start the dev server from (default: this repo)
 *   --port <n>            dev-server port (default 5199)
 *   --json <path>         write the JSON report here (default scripts/qa/out/render-qa.json)
 *   --baseline <path>     compare against a previous report; regressions fail the run
 *   --quick               6-step plan (one region, every crossing, every tier reached)
 *   --out <dir>           screenshot directory (default scripts/qa/out)
 *   --no-screenshots      skip PNG capture
 *   --max-stall-ms <n>    also fail if a steady-state frame exceeds this (default: off,
 *                         because absolute frame times under SwiftShader are not a
 *                         hardware-comparable number)
 *   --regress-factor <n>  how many times slower than the baseline counts as a regression
 *                         (default 3 — same-code noise here reaches ~2.2x; tighten on
 *                         a quiet machine or a real GPU)
 *   --budget-ms <n>       stop sampling after this much wall clock (default 1800000)
 *   --width / --height    viewport (default 900x560; DPR is pinned to 1)
 *   --frames / --anim-ms  per-sample animation length (default 24 frames, 1200 ms cap)
 *   --settle-timeout <n>  per-sample settle cap (default 60000)
 *
 * The bands, crossings and sample zooms are derived from public/data/manifest.json — moved
 * for the canvas and each region's latitude by the app's own tier selection
 * (`src/lib/tierBands.ts`, imported, not re-derived) — and the deepest zoom from the app itself. With the four-tier manifest a full run samples 11
 * camera states plus the three cold tier crossings (the run prints its plan's counts). On a GPU that is quick; under SwiftShader on a contended box expect 10-20
 * minutes, so --quick (the gate's plan) exists and --budget-ms bounds the worst case.
 *
 * Exit: 0 pass · 1 regression/defect · 2 harness error.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { launchBrowser, probeWebgl, GL_FLAGS } from './browser.mjs'
import { ensureDevServer, verifyServedRoot } from './server.mjs'
import { scorePngFile } from './png.mjs'
import {
  PROBE_INIT,
  appReady,
  collectLongtasks,
  markPhase,
  quietFrames,
  readAppState,
  readGl,
  readbackCanvas,
  runAnimation,
  setCamera,
} from './page-probe.mjs'
import {
  MAX_RENDERED_CELLS,
  FREEZE_MS,
  animationStats,
  compareToBaseline,
  printSummary,
  worstStall,
} from './report.mjs'
import { MAX_ZOOM as APP_MAX_ZOOM } from '../../src/lib/camera.ts'
// The app's own tier selection (pure, Node-importable): which tier a view wants on a canvas.
import { tierEntry, wantedIndex } from '../../src/lib/tierBands.ts'
// The app's hero framing (pure, Node-importable): the zoom the app opens at on a canvas.
import { heroZoom } from '../../src/lib/hero.ts'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')

/** Camera targets. Two dense metros (different tiles, different hemispheres) and
 *  one empty ocean cell, where the r8 pyramid has nothing to stream. */
const REGIONS = {
  tokyo: { label: 'Tokyo', longitude: 139.7, latitude: 35.68, density: 'dense' },
  cairo: { label: 'Cairo', longitude: 31.24, latitude: 30.04, density: 'dense' },
  ocean: { label: 'S-Pacific', longitude: -140, latitude: -30, density: 'sparse' },
}

/**
 * Tier bands, read from the committed manifest (`public/data/manifest.json`, written by
 * `pipeline/tiers.py`) — never typed here, so the plan follows a re-band. Set in `main`.
 * @type {{ lod: string, h3Res: number, approxKm: number, minZoom: number, maxZoom: number, tiled: boolean }[]}
 */
let BANDS = []

/**
 * The deepest zoom the camera allows: read from the running app (the store's
 * `viewState.maxZoom`, which is `src/lib/camera.ts` MAX_ZOOM) once it has booted, and
 * from that module itself when the target has no `__globe` handle. Set in `main`.
 */
let MAX_ZOOM = APP_MAX_ZOOM
/**
 * The app's hero zoom on the harness canvas (`src/lib/hero.ts`, imported — the store opens on
 * it): the limb sized to the canvas, so it is a function of {@link CANVAS}, not a constant.
 * Rounded like every sample zoom, so the sample id names the zoom the app opens at.
 */
const heroZoomHere = () => round2(heroZoom(CANVAS))

/**
 * The first-run cue (`src/components/FirstRunCue.tsx`) covers the middle of every shot.
 * It is left to mount on boot — a fresh browser profile has never dismissed it — and is
 * closed through its own Dismiss button before the first capture ({@link dismissCue}),
 * so the gate renders it once and an error in it reaches the gate. `App` then remembers
 * the dismissal in localStorage under `INTRO_KEY`, so it stays closed for the run.
 *
 * When it mounts (`App.tsx`): `introOpen` — localStorage[INTRO_KEY] !== 'seen' when App
 * first rendered — AND the store's `status === 'ready'` (the overview has loaded); then
 * the lazy `FirstRunCue` chunk is imported under a `Suspense` with no fallback. No timer
 * is involved. The key is read from the source, so a bump of it (v1 → v2) is followed.
 */
function introKey(root) {
  const src = readFileSync(join(root, 'src', 'App.tsx'), 'utf8')
  const m = src.match(/const INTRO_KEY = '([^']+)'/)
  if (!m) throw new Error('INTRO_KEY not found in src/App.tsx — update render_qa.mjs introKey()')
  return m[1]
}

/** The cue's landmark (`FirstRunCue.tsx`). */
const CUE_SELECTOR = 'section[aria-label="How to read this globe"]'
/** The cue's lazy chunk: `/src/components/FirstRunCue.tsx` in dev, `assets/FirstRunCue-<hash>.js` built. */
const CUE_CHUNK = /FirstRunCue/
/**
 * How long the cue may take to appear (and then to close) once it is due, counted only
 * while the page is answering: SwiftShader blocks the main thread for 8–13 s per
 * overview frame, and a poll that cannot run then is not the cue's fault. Both bounds
 * must be exceeded to fail — 3 min of wall clock AND 60 polls the page answered.
 */
const CUE_WAIT_MS = 180_000
const CUE_WAIT_POLLS = 60
/** Set once the cue was seen to close and its dismissal was recorded (see `capture`). */
let cueDismissed = false

function loadBands(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'public', 'data', 'manifest.json'), 'utf8'))
  return manifest.lods.map(({ lod, h3Res, approxKm, minZoom, maxZoom, tiled }) => ({ lod, h3Res, approxKm, minZoom, maxZoom, tiled: !!tiled }))
}

/**
 * The canvas the harness drives (`--width` × `--height`, 900×560 by default; DPR 1). Tier
 * selection depends on it and on the view's latitude (`src/lib/tierBands.ts`), so every
 * expectation below asks the app's own function for this canvas and the region's
 * latitude — on 900×560 the cap rule starts every tier 0.46–0.64 zoom later than the manifest's
 * equator bands, and Tokyo's 35.68° N moves them about 0.27 zoom earlier again. Set in `main`.
 */
let CANVAS = { width: 900, height: 560 }

/** The tier the app wants for a region at this zoom, on the harness canvas (no hysteresis). */
function expectedTier(zoom, region) {
  return BANDS[wantedIndex({ latitude: REGIONS[region].latitude, zoom }, CANVAS, BANDS)].lod
}

/** Where tier `lod` starts for a region on the harness canvas (the app's `tierEntry`). */
function entryAt(lod, region) {
  return tierEntry(BANDS, BANDS.findIndex((b) => b.lod === lod), REGIONS[region].latitude, CANVAS)
}

/** A zoom-scaled angular step — the old cull's `min(60, 180/2^zoom)` half-span, kept as it
 *  was only so pan magnitudes stay comparable with recorded baselines — used to size a pan
 *  step so every zoom level gets a comparable amount of camera motion. */
const halfSpanDeg = (zoom) => Math.min(60, 180 / Math.pow(2, zoom))

const round2 = (z) => Math.round(z * 100) / 100

/** A cold crossing of each tier threshold, where it lies for this region: from just below it to just past it. */
function crossingsFor(region) {
  return BANDS.slice(1).map((b) => {
    const at = entryAt(b.lod, region)
    return {
      type: 'crossing',
      id: `cross-${b.lod}@${round2(at)}`,
      region,
      from: round2(at - 0.18),
      to: round2(at + 0.17),
      frames: 4,
      lod: b.lod,
    }
  })
}

/** A zoom inside a tier's band for this region where that tier is unambiguously the wanted one. */
function bandMiddle(lod, region) {
  const i = BANDS.findIndex((x) => x.lod === lod)
  const from = Math.max(entryAt(lod, region), -1)
  const to = Math.min(i + 1 < BANDS.length ? entryAt(BANDS[i + 1].lod, region) : Infinity, MAX_ZOOM)
  return round2((from + to) / 2)
}

/**
 * The run plan, ordered so each tier crossing is measured COLD — before any
 * sample has warmed that tier's data. Crossing into r5 pays the 6 MB r5 parse, into
 * mid the 31 MB mid parse, into r7 the first r2-tile burst, into r8 the first r3-tile
 * burst while r7 is on screen. Sampling those zooms first would hide exactly the stall
 * we are hunting.
 *
 * --quick (the gate's plan) is one cold crossing per tier threshold (whose settled far
 * side is checked against the cell cap — the widest, most cell-heavy window each tier
 * gets) plus the hero and a sample inside each of the two finest bands: with today's
 * five tiers, seven steps — hero, → r5, → mid, → r7, r7 sample, → r8, r8 sample. Every
 * tier is reached once. The full plan adds a sample in every band, the deep end of the
 * zoom range, a second metro and an empty ocean.
 */
function buildPlan(quick) {
  const tokyo = crossingsFor('tokyo')
  const at = (lod) => tokyo.find((c) => c.lod === lod)
  const sample = (region, zoom) => ({ type: 'sample', region, zoom })
  const finest = BANDS[BANDS.length - 1].lod
  if (quick) {
    return [
      sample('tokyo', heroZoomHere()),
      ...tokyo.filter((c) => c.lod !== finest),
      sample('tokyo', bandMiddle(BANDS[BANDS.length - 2].lod, 'tokyo')),
      at(finest),
      sample('tokyo', bandMiddle(finest, 'tokyo')),
    ]
  }
  const steps = [sample('tokyo', 0.5), sample('tokyo', heroZoomHere())]
  for (const b of BANDS.slice(1)) {
    steps.push(at(b.lod))
    steps.push(sample('tokyo', bandMiddle(b.lod, 'tokyo')))
  }
  steps.push(sample('tokyo', MAX_ZOOM))
  for (const lod of BANDS.slice(1).map((b) => b.lod)) steps.push(sample('cairo', bandMiddle(lod, 'cairo')))
  steps.push(sample('ocean', heroZoomHere()), sample('ocean', bandMiddle(finest, 'ocean')))
  return steps
}

function parseArgs(argv) {
  const opts = {
    url: null,
    root: REPO_ROOT,
    port: 5199,
    json: null,
    baseline: null,
    quick: false,
    out: join(REPO_ROOT, 'scripts', 'qa', 'out'),
    screenshots: true,
    maxStallMs: 0,
    regressFactor: 3,
    budgetMs: 1_800_000,
    width: 900,
    height: 560,
    settleTimeoutMs: 60_000,
    animFrames: 24,
    animMaxMs: 1200,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    switch (a) {
      case '--url': opts.url = next(); break
      case '--root': opts.root = resolve(next()); break
      case '--port': opts.port = Number(next()); break
      case '--json': opts.json = resolve(next()); break
      case '--baseline': opts.baseline = resolve(next()); break
      case '--out': opts.out = resolve(next()); break
      case '--quick': opts.quick = true; break
      case '--no-screenshots': opts.screenshots = false; break
      case '--max-stall-ms': opts.maxStallMs = Number(next()); break
      case '--regress-factor': opts.regressFactor = Number(next()); break
      case '--budget-ms': opts.budgetMs = Number(next()); break
      case '--width': opts.width = Number(next()); break
      case '--height': opts.height = Number(next()); break
      case '--settle-timeout': opts.settleTimeoutMs = Number(next()); break
      case '--frames': opts.animFrames = Number(next()); break
      case '--anim-ms': opts.animMaxMs = Number(next()); break
      case '--help': case '-h': printHelp(); process.exit(0); break
      default:
        if (a.startsWith('--')) throw new Error(`unknown flag ${a}`)
    }
  }
  if (!opts.json) opts.json = join(opts.out, 'render-qa.json')
  return opts
}

function printHelp() {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#![^\n]*\n/, ''))
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (msg) => console.log(msg)

// Held at module scope so a mid-run failure still tears down the browser and any
// dev server this process started — a leaked headless Chromium or a stray server on
// the port would poison the next run (and every other agent sharing the box).
let activeBrowser = null
let activeServer = null

async function cleanup() {
  try {
    if (activeBrowser) await activeBrowser.close()
  } catch {
    /* already gone */
  }
  activeBrowser = null
  try {
    if (activeServer) await activeServer.stop()
  } catch {
    /* already gone */
  }
  activeServer = null
}

function gitInfo(root) {
  const run = (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  try {
    return { commit: run(['rev-parse', '--short', 'HEAD']), dirty: run(['status', '--porcelain']).length > 0 }
  } catch {
    return { commit: null, dirty: null }
  }
}

/** Has the tier we expect at this zoom actually got data behind it? */
function tierAvailable(state, tier) {
  if (!state || state.error) return false
  if (BANDS.find((b) => b.lod === tier)?.tiled) return ((state.tiledCells || {})[tier] || 0) > 0
  return (state.loadedLods || []).includes(tier)
}

/**
 * Wait for the app to stop working: the expected tier's data arrives, or the
 * network and the frame loop both go quiet (the sparse-ocean case, where the r8
 * pyramid legitimately has no tiles to stream and the tier never arrives).
 */
async function settleAt(page, ctx, { tier, timeoutMs, quietMs = 5000 }) {
  const t0 = Date.now()
  let tierReached = false
  let lastBusyAt = t0
  let last = null
  while (Date.now() - t0 < timeoutMs) {
    // A round trip into the page can only complete when the main thread is free, so
    // its latency IS a main-thread-busy probe. This matters: a 31 MB parquet fetch
    // finishes on the network in a second and then blocks the thread for another
    // thirty parsing, and a network-idle-only settle would call that "done".
    const rtt0 = Date.now()
    last = await page.evaluate(readAppState)
    if (Date.now() - rtt0 > 400) lastBusyAt = Date.now()
    if (last.status === 'error') break
    if (tierAvailable(last, tier)) { tierReached = true; break }
    const idleFor = Date.now() - Math.max(ctx.lastNetworkAt, lastBusyAt, t0)
    if (ctx.inFlight === 0 && idleFor > quietMs) break
    await sleep(200)
  }
  const quiet = await page.evaluate(quietFrames, 3000)
  const longtasks = await page.evaluate(collectLongtasks)
  const state = await page.evaluate(readAppState)
  return {
    ms: Date.now() - t0,
    tierReached,
    quiet: quiet.quiet,
    worstStallMs: worstStall([quiet.worstFrameMs], longtasks.entries),
    longtasks: longtasks.entries,
    state: state.error ? last : state,
  }
}

/**
 * Mount the first-run cue once and close it as a visitor does, deterministically: wait
 * for the condition that makes it due (see {@link introKey}), then for the cue itself,
 * click its own Dismiss button, and confirm it detached and `App` recorded the dismissal.
 * Every probe is a `page.evaluate`, which runs only when the page's main thread is free —
 * so a long software-rasterized frame stretches the wait instead of failing it.
 *
 * Outcomes:
 *  - its chunk request failed or returned an error status → FAIL (lazy chunk broken);
 *  - a page error while it was due, and it never mounted → FAIL (it threw while
 *    rendering — `React.lazy` / the component — and took the tree down with it);
 *  - due, the page answering, and still not mounted past both bounds → FAIL (it no longer
 *    mounts on a fresh profile);
 *  - its Dismiss button did not detach it, or the dismissal was not stored → FAIL;
 *  - the app never reached `ready` (or reported `error`) → not judged here: the cue is not
 *    due, and the boot failure is the run's own failure;
 *  - storage blocked (the cue then reopens every visit by design) → WARN, closed anyway.
 */
async function dismissCue(page, findings, { key, pageErrors, cueNet }) {
  const probe = () =>
    page.evaluate(
      ({ sel, key }) => {
        const store = window.__globe
        const status = store ? store.getState().status : 'ready' // built target: no handle; due on load
        let seen
        try {
          seen = localStorage.getItem(key)
        } catch {
          seen = 'blocked'
        }
        return { status, seen, mounted: !!document.querySelector(sel) }
      },
      { sel: CUE_SELECTOR, key },
    )
  const errorsBefore = pageErrors.length
  /** Poll until `done(state)`; null when both bounds ran out (or the app failed). */
  const until = async (done) => {
    const t0 = Date.now()
    let polls = 0
    for (;;) {
      const st = await probe().catch(() => null)
      if (st) {
        polls++
        if (done(st)) return st
        if (st.status === 'error') return st
      }
      if (cueNet.failed.length) return null
      if (Date.now() - t0 > CUE_WAIT_MS && polls >= CUE_WAIT_POLLS) return null
      await new Promise((r) => setTimeout(r, 250))
    }
  }

  const due = await until((st) => st.status === 'ready')
  if (!due || due.status !== 'ready') {
    if (cueNet.failed.length) findings.failures.push(`the first-run cue's chunk failed to load: ${cueNet.failed.join(' | ')}`)
    else log(`first-run cue not judged: the app did not reach ready (status=${due ? due.status : 'unknown'})`)
    return
  }
  if (due.seen === 'seen') {
    findings.failures.push('the first-run cue was already marked seen on a fresh profile — it was never shown')
    return
  }
  const shown = await until((st) => st.mounted)
  if (!shown || !shown.mounted) {
    const thrown = pageErrors.slice(errorsBefore).map((e) => e.text)
    if (cueNet.failed.length) findings.failures.push(`the first-run cue's chunk failed to load: ${cueNet.failed.join(' | ')}`)
    else if (thrown.length) findings.failures.push(`the first-run cue never mounted — page error while it was due: ${thrown.join(' | ')}`)
    else findings.failures.push(`the first-run cue never mounted although it was due (status ready, not seen; chunk requested ${cueNet.requested}×)`)
    return
  }
  // Actionability waits on the page too, so the click gets the same ceiling.
  await page
    .locator(CUE_SELECTOR)
    .getByRole('button', { name: 'Dismiss' })
    .click({ timeout: CUE_WAIT_MS })
    .catch((err) => findings.failures.push(`the first-run cue's Dismiss button could not be clicked: ${err.message.split('\n')[0]}`))
  const closed = await until((st) => !st.mounted && st.seen !== null)
  if (!closed || closed.mounted) {
    findings.failures.push('the first-run cue did not close through its Dismiss button')
  } else if (closed.seen === 'blocked') {
    findings.warnings.push('first-run cue: localStorage is blocked, so its dismissal cannot be remembered')
  } else if (closed.seen !== 'seen') {
    findings.failures.push(`the first-run cue closed but its dismissal was not stored (localStorage[${key}] = ${closed.seen})`)
  } else {
    cueDismissed = true
    log('first-run cue mounted, dismissed through its own button, dismissal stored')
  }
}

/** Screenshot + decode + score. A PNG that scores blank is a failure, not a file. */
async function capture(page, opts, id, findings) {
  if (!opts.screenshots) return null
  // Unreachable in a healthy run: `dismissCue` closed the cue and saw its dismissal stored.
  // A cue on screen after that means `App` ignored its own stored dismissal — a real bug,
  // so a FAILURE. If `dismissCue` already failed (it never saw the cue close), that is the
  // failure on record; the cue is only closed here so it does not spoil the shot.
  const cue = page.locator(CUE_SELECTOR)
  if (await cue.count()) {
    if (cueDismissed) findings.failures.push(`${id}: the first-run cue reappeared after its dismissal was stored`)
    else findings.warnings.push(`${id}: the first-run cue was on screen (its boot-time dismissal failed — see that failure) — closed before capture`)
    await cue.getByRole('button', { name: 'Dismiss' }).click().catch(() => {})
    await page.waitForSelector(CUE_SELECTOR, { state: 'detached', timeout: 5000 }).catch(() => {})
  }
  const path = join(opts.out, `${id.replace(/[^a-z0-9._-]+/gi, '-')}.png`)
  await page.screenshot({ path })
  const score = await scorePngFile(path)
  if (!score.ok) {
    findings.failures.push(
      `screenshot ${id} is blank or undecodable (stdev=${score.stdev ?? '—'}, distinctColors=${score.distinctColors ?? '—'}${score.error ? `, ${score.error}` : ''})`,
    )
  }
  return { path: path.replace(`${REPO_ROOT}/`, ''), ...score }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  BANDS = loadBands(opts.url ? REPO_ROOT : opts.root)
  CANVAS = { width: opts.width, height: opts.height }
  log(`bands (manifest): ${BANDS.map((b) => `${b.lod} ${b.minZoom}–${b.maxZoom}`).join(' · ')}`)
  for (const region of Object.keys(REGIONS)) {
    log(`bands (app, ${CANVAS.width}×${CANVAS.height} over ${REGIONS[region].label}): ${BANDS.slice(1).map((b) => `${b.lod} ${round2(entryAt(b.lod, region))}`).join(' · ')}`)
  }
  mkdirSync(opts.out, { recursive: true })
  mkdirSync(dirname(opts.json), { recursive: true })

  const startedAt = Date.now()
  const findings = { failures: [], warnings: [] }
  const freezes = []
  const loadStart = loadavg().map((n) => Math.round(n * 100) / 100)

  // ---- target -------------------------------------------------------------
  let server = { url: opts.url, started: false, stop: async () => {} }
  if (!opts.url) server = await ensureDevServer({ root: opts.root, port: opts.port, log })
  activeServer = server
  const baseUrl = server.url.replace(/\/+$/, '') + '/'
  const git = gitInfo(opts.url ? REPO_ROOT : opts.root)

  // Attaching to a port someone else opened is the one way this harness can lie:
  // it would report `--root`'s commit while measuring a different checkout. Check
  // the served sources against that root before believing anything.
  let servedRoot = null
  if (!opts.url && !server.started) {
    servedRoot = await verifyServedRoot({ url: baseUrl, root: opts.root })
    if (!servedRoot.match) {
      findings.warnings.push(
        `the server already on port ${opts.port} does not appear to be serving ${opts.root} (${JSON.stringify(servedRoot.files)}) — the commit in this report may not be the code that was measured. Stop that server, or pass --port.`,
      )
      log(`WARNING: port ${opts.port} is serving a different checkout than --root`)
    } else {
      log(`verified: the server on port ${opts.port} is serving ${opts.root}`)
    }
  }

  // ---- browser ------------------------------------------------------------
  const { browser, page, executablePath, version } = await launchBrowser({ width: opts.width, height: opts.height })
  activeBrowser = browser
  const preflight = await probeWebgl(page)
  log(`chromium ${version} at ${executablePath}`)
  log(`WebGL2 preflight: ${preflight.ok ? 'OK' : 'FAILED'} — ${preflight.renderer}`)
  if (!preflight.ok) findings.failures.push(`headless WebGL2 preflight failed: ${preflight.reason || 'cleared pixel mismatch'}`)

  await page.addInitScript(PROBE_INIT)

  const ctx = { phase: 'boot', inFlight: 0, lastNetworkAt: Date.now() }
  const consoleErrors = []
  const consoleWarnings = []
  const pageErrors = []
  const requestLog = []

  page.on('console', (msg) => {
    const entry = { phase: ctx.phase, text: msg.text(), location: msg.location()?.url || null }
    if (msg.type() === 'error') consoleErrors.push(entry)
    else if (msg.type() === 'warning') consoleWarnings.push(entry)
  })
  page.on('pageerror', (err) => pageErrors.push({ phase: ctx.phase, text: err.message }))
  // The cue's lazy chunk, watched from the first request (it is fetched as soon as the app is ready).
  const cueNet = { requested: 0, failed: [] }
  page.on('request', (req) => {
    if (CUE_CHUNK.test(req.url())) cueNet.requested++
  })
  page.on('response', (res) => {
    if (CUE_CHUNK.test(res.url()) && res.status() >= 400) cueNet.failed.push(`${res.status()} ${res.url()}`)
  })
  page.on('request', (req) => {
    if (/\.(parquet|json|geojson)(\?|$)/.test(req.url())) {
      ctx.inFlight += 1
      requestLog.push({ phase: ctx.phase, url: req.url().replace(baseUrl, ''), at: Date.now() - startedAt })
    }
  })
  const settleRequest = (req) => {
    if (/\.(parquet|json|geojson)(\?|$)/.test(req.url())) {
      ctx.inFlight = Math.max(0, ctx.inFlight - 1)
      ctx.lastNetworkAt = Date.now()
    }
  }
  page.on('requestfinished', settleRequest)
  page.on('requestfailed', (req) => {
    settleRequest(req)
    if (CUE_CHUNK.test(req.url())) cueNet.failed.push(`${req.failure()?.errorText} ${req.url()}`)
    findings.warnings.push(`request failed (${ctx.phase}): ${req.url()} — ${req.failure()?.errorText}`)
  })

  // ---- boot ---------------------------------------------------------------
  ctx.phase = 'boot'
  const bootAt = Date.now()
  await page.goto(baseUrl, { waitUntil: 'load', timeout: 120_000 })
  let driveable = true
  try {
    await page.waitForFunction(appReady, null, { timeout: 120_000, polling: 300 })
  } catch {
    driveable = false
  }
  const hasHandles = await page.evaluate(() => !!(window.__globe && window.__deck))
  if (!hasHandles) {
    driveable = false
    findings.warnings.push(
      'window.__globe / window.__deck are absent — this is a production build, so tier/cell oracles and camera driving are unavailable (see LIMITATIONS).',
    )
  }
  if (hasHandles) {
    const appMax = await page.evaluate(() => window.__globe.getState().viewState.maxZoom)
    if (Number.isFinite(appMax)) MAX_ZOOM = appMax
  }
  log(`max zoom: ${MAX_ZOOM} (${hasHandles ? 'from the running app' : 'from src/lib/camera.ts'})`)
  const bootMs = Date.now() - bootAt
  const bootLongtasks = await page.evaluate(collectLongtasks)
  log(`boot: ${bootMs} ms, handles=${hasHandles}, longtask support=${bootLongtasks.supported}`)

  // ---- WebGL, live in the app --------------------------------------------
  const inAppGl = hasHandles ? await page.evaluate(readGl) : { ok: false, reason: 'no __deck handle' }
  const readback = hasHandles ? await page.evaluate(readbackCanvas, 37) : { ok: false, reason: 'no __deck handle' }
  if (hasHandles && !inAppGl.ok) findings.failures.push(`deck.gl WebGL context is not live: ${inAppGl.reason || 'context lost'}`)
  if (hasHandles && !readback.ok) {
    findings.failures.push(
      `canvas readback is blank (stdev=${readback.stdev}, distinctColors=${readback.distinctColors}) — nothing is being rasterised`,
    )
  }

  // ---- the first-run cue: mounted once, closed by its own button -----------
  ctx.phase = 'first-run-cue'
  await dismissCue(page, findings, { key: introKey(opts.url ? REPO_ROOT : opts.root), pageErrors, cueNet })

  // ---- the relief basemap: fetched after the overview paints; the samples show it -------
  // Waits on the app's own texture state (ready | failed), polled, bounded; a relief that never
  // arrives is a warning here (the flat basemap is its designed fallback) — basemap_qa.mjs
  // asserts the relief itself.
  if (hasHandles) {
    ctx.phase = 'relief'
    const reliefAt = Date.now()
    let relief = null
    for (let polls = 0; Date.now() - reliefAt < 120_000 || polls < 20; polls++) {
      relief = await page.evaluate(() => window.__globe.getState().basemap?.relief ?? null)
      if (relief !== 'idle' && relief !== 'loading') break
      await sleep(300)
    }
    log(`relief basemap: ${relief} after ${Date.now() - reliefAt} ms`)
    if (relief !== 'ready') findings.warnings.push(`relief basemap not on screen for the samples (texture ${relief}) — they show the flat basemap`)
  }

  // ---- run the plan -------------------------------------------------------
  const plan = buildPlan(opts.quick)
  log(
    `plan: ${plan.filter((st) => st.type === 'sample').length} sampled state(s) + ${plan.filter((st) => st.type === 'crossing').length} tier crossing(s)`,
  )
  const samples = []
  const crossings = []
  let truncated = null

  for (const step of plan) {
    if (Date.now() - startedAt > opts.budgetMs) {
      truncated = `wall-clock budget ${opts.budgetMs} ms exhausted; ${plan.length - samples.length - crossings.length} step(s) skipped`
      findings.warnings.push(truncated)
      break
    }
    const region = REGIONS[step.region]
    if (step.type === 'sample') {
      const id = `${step.region}@z${step.zoom.toFixed(2)}`
      ctx.phase = id
      log(`· ${id} (${region.label}, ${region.density}, expect ${expectedTier(step.zoom, step.region)})`)
      const errorsBefore = consoleErrors.length + pageErrors.length

      await page.evaluate(markPhase)
      if (driveable) {
        await page.evaluate(setCamera, { longitude: region.longitude, latitude: region.latitude, zoom: step.zoom })
      } else {
        await page.goto(`${baseUrl}#${region.longitude}/${region.latitude}/${step.zoom}`, { waitUntil: 'load', timeout: 120_000 })
        await page.waitForFunction(() => document.querySelector('canvas') !== null, null, { timeout: 60_000 }).catch(() => {})
      }

      const timeoutMs = region.density === 'sparse' ? Math.min(opts.settleTimeoutMs, 20_000) : opts.settleTimeoutMs
      const settle = driveable
        ? await settleAt(page, ctx, { tier: expectedTier(step.zoom, step.region), timeoutMs })
        : { ms: 0, tierReached: null, quiet: null, worstStallMs: 0, longtasks: [], state: {} }

      const state = driveable ? settle.state : await page.evaluate(readAppState).catch(() => ({}))
      const screenshot = await capture(page, opts, id, findings)

      await page.evaluate(markPhase)
      const anim = await page.evaluate(runAnimation, {
        mode: driveable ? 'pan' : 'passive',
        lngStep: halfSpanDeg(step.zoom) / 40,
        frames: opts.animFrames,
        maxMs: opts.animMaxMs,
      })
      const frame = animationStats(anim)
      const stall = worstStall(anim.deltas, anim.longtasks)

      const tier = state.tier ?? null
      const renderedCells = state.renderedCells ?? null
      const capExceeded = renderedCells != null && renderedCells > MAX_RENDERED_CELLS
      if (capExceeded) {
        findings.failures.push(
          `P0 invariant: ${id} rendered ${renderedCells} cells/frame, over the ${MAX_RENDERED_CELLS} cap (tier ${tier})`,
        )
      }
      if (driveable && tier !== expectedTier(step.zoom, step.region)) {
        const note = `${id}: active tier is "${tier}", expected "${expectedTier(step.zoom, step.region)}"${region.density === 'sparse' ? ' (sparse region — r8 pyramid has no tile here, so the fallback is correct)' : ''}`
        if (region.density === 'sparse') findings.warnings.push(note)
        else findings.failures.push(note)
      }
      if (opts.maxStallMs > 0 && stall > opts.maxStallMs) {
        findings.failures.push(`${id}: steady-state frame/stall of ${stall} ms exceeds --max-stall-ms ${opts.maxStallMs}`)
      }
      if (stall >= FREEZE_MS) freezes.push({ phase: id, ms: stall, where: 'steady-state pan' })
      if (settle.worstStallMs >= FREEZE_MS) {
        freezes.push({ phase: id, ms: settle.worstStallMs, where: 'settle after camera move' })
      }

      samples.push({
        id,
        region: step.region,
        regionLabel: region.label,
        density: region.density,
        longitude: region.longitude,
        latitude: region.latitude,
        zoom: step.zoom,
        expectedTier: expectedTier(step.zoom, step.region),
        tier,
        tierCells: state.tierCells ?? null,
        renderedCells,
        capExceeded,
        loadedLods: state.loadedLods ?? null,
        settle: {
          ms: settle.ms,
          tierReached: settle.tierReached,
          quiet: settle.quiet,
          worstStallMs: settle.worstStallMs,
          longtasks: settle.longtasks,
        },
        frame,
        worstStallMs: stall,
        longtasks: anim.longtasks,
        animElapsedMs: Math.round(anim.elapsed),
        deckMetrics: state.metrics ?? null,
        screenshot,
        consoleErrors: consoleErrors.filter((e) => e.phase === id),
        pageErrors: pageErrors.filter((e) => e.phase === id),
        newErrors: consoleErrors.length + pageErrors.length - errorsBefore,
      })
      log(
        `    tier=${tier} cells=${renderedCells} settle=${settle.ms}ms(worst ${settle.worstStallMs}ms) frames=${frame.frames} p50=${frame.p50}ms p95=${frame.p95}ms max=${frame.max}ms png=${screenshot ? (screenshot.ok ? 'ok' : 'BLANK') : 'skipped'}`,
      )
    } else {
      if (!driveable) {
        findings.warnings.push(`${step.id}: skipped — tier crossings need the dev-build camera handle`)
        continue
      }
      ctx.phase = step.id
      log(`· ${step.id} (${region.label}: zoom ${step.from} → ${step.to}, cold)`)
      await page.evaluate(markPhase)
      await page.evaluate(setCamera, { longitude: region.longitude, latitude: region.latitude, zoom: step.from })
      const before = await settleAt(page, ctx, { tier: expectedTier(step.from, step.region), timeoutMs: opts.settleTimeoutMs })

      await page.evaluate(markPhase)
      // A ramp frame can cost seconds here, and the wall-clock cap is only checked
      // between frames, so a short cap would stop the ramp *before* it reached the
      // threshold — measuring a crossing that never happened. Give the ramp room,
      // then pin the camera on the far side regardless, so the cold-load cost after
      // the boundary is always measured. `rampReachedZoom` records how far the
      // animated part actually got.
      const anim = await page.evaluate(runAnimation, {
        mode: 'zoom',
        zoomFrom: step.from,
        zoomTo: step.to,
        frames: step.frames,
        maxMs: 30_000,
      })
      const rampReachedZoom = anim.endView ? Math.round(anim.endView.zoom * 1000) / 1000 : null
      await page.evaluate(setCamera, { longitude: region.longitude, latitude: region.latitude, zoom: step.to })
      const after = await settleAt(page, ctx, { tier: expectedTier(step.to, step.region), timeoutMs: opts.settleTimeoutMs })
      const frame = animationStats(anim)
      const stall = Math.max(worstStall(anim.deltas, anim.longtasks), after.worstStallMs)
      const shot = await capture(page, opts, step.id, findings)

      if (after.state.renderedCells != null && after.state.renderedCells > MAX_RENDERED_CELLS) {
        findings.failures.push(
          `P0 invariant: ${step.id} rendered ${after.state.renderedCells} cells/frame after the crossing, over the ${MAX_RENDERED_CELLS} cap`,
        )
      }
      if (stall >= FREEZE_MS) freezes.push({ phase: step.id, ms: stall, where: `zoom ramp ${step.from} → ${step.to} + settle` })
      // A dense metro has data in every tier, so a tier that never arrives after the
      // camera has crossed its threshold is a defect, not a slow machine. It is
      // reported rather than failed because it is a standing bug, not a regression —
      // see the note in the report's `findings`.
      if (!after.tierReached && after.state.tier !== expectedTier(step.to, step.region)) {
        findings.warnings.push(
          `${step.id}: the "${expectedTier(step.to, step.region)}" tier never became active after the crossing (still "${after.state.tier}" after ${Math.round(after.ms)} ms). Check the request log for this phase: no tile fetch means the streaming effect short-circuited.`,
        )
      }

      crossings.push({
        id: step.id,
        region: region.label,
        from: step.from,
        to: step.to,
        rampReachedZoom,
        tierBefore: before.state.tier ?? null,
        tierAfter: after.state.tier ?? null,
        cellsBefore: before.state.renderedCells ?? null,
        cellsAfter: after.state.renderedCells ?? null,
        frame,
        elapsedMs: Math.round(anim.elapsed),
        worstStallMs: stall,
        longtasks: [...anim.longtasks, ...after.longtasks],
        settle: { ms: after.ms, worstStallMs: after.worstStallMs, tierReached: after.tierReached },
        screenshot: shot,
        consoleErrors: consoleErrors.filter((e) => e.phase === step.id),
      })
      log(
        `    ${before.state.tier} → ${after.state.tier}, ramp reached z${rampReachedZoom}, frames=${frame.frames} max=${frame.max}ms worst stall=${stall}ms settle=${after.ms}ms(tier reached: ${after.tierReached})`,
      )
    }
  }

  // Every tier the plan sends a dense region into must actually have been on screen at
  // least once (a sample's settled tier or a crossing's far side). A tier that never
  // shows up anywhere in the run is a band the app cannot reach, not a slow machine — and
  // a run that ran out of --budget-ms before reaching it has not shown it either, so a
  // truncated run fails here too rather than passing on the steps it happened to finish.
  if (driveable) {
    const planned = new Set(
      plan
        .filter((st) => REGIONS[st.region].density === 'dense')
        .map((st) => expectedTier(st.type === 'sample' ? st.zoom : st.to, st.region)),
    )
    const reached = new Set([...samples.map((x) => x.tier), ...crossings.map((c) => c.tierAfter)])
    for (const t of planned) {
      if (!reached.has(t)) {
        findings.failures.push(
          `plan coverage: the "${t}" tier was never active in any step of the run${truncated ? ` (${truncated})` : ''}`,
        )
      }
    }
    log(`tiers reached: ${[...planned].map((t) => `${t} ${reached.has(t) ? 'yes' : 'NO'}`).join(' · ')}`)
  }

  ctx.phase = 'teardown'
  const finalGl = hasHandles ? await page.evaluate(readGl) : inAppGl
  if (hasHandles && !finalGl.ok) findings.failures.push('deck.gl WebGL context was lost during the run')

  await cleanup()

  // ---- verdict ------------------------------------------------------------
  if (consoleErrors.length) {
    for (const e of consoleErrors) findings.failures.push(`console.error (${e.phase}): ${e.text}`)
  }
  for (const e of pageErrors) findings.failures.push(`uncaught page error (${e.phase}): ${e.text}`)

  const report = {
    schema: 'render-qa/1',
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    target: {
      url: baseUrl,
      mode: opts.url ? 'external url' : `vite dev server (root ${opts.root})`,
      root: opts.url ? null : opts.root,
      commit: git.commit,
      dirty: git.dirty,
      attachedToExistingServer: !opts.url && !server.started,
      servedRootVerified: servedRoot ? servedRoot.match : null,
      servedRootCheck: servedRoot,
      driveable,
    },
    browser: { executable: executablePath, version, flags: GL_FLAGS },
    viewport: { width: opts.width, height: opts.height, deviceScaleFactor: 1 },
    host: {
      cpus: cpus().length,
      cpuModel: cpus()[0] ? cpus()[0].model : null,
      loadStart,
      loadEnd: loadavg().map((n) => Math.round(n * 100) / 100),
    },
    config: {
      quick: opts.quick,
      animFrames: opts.animFrames,
      animMaxMs: opts.animMaxMs,
      settleTimeoutMs: opts.settleTimeoutMs,
      maxStallMs: opts.maxStallMs,
      regressFactor: opts.regressFactor,
      maxRenderedCells: MAX_RENDERED_CELLS,
    },
    webgl: { preflight, inApp: inAppGl, readback, final: finalGl },
    boot: { ms: bootMs, longtaskSupported: bootLongtasks.supported, longtasks: bootLongtasks.entries },
    limitations: [
      `Rendering runs on SwiftShader (${inAppGl.renderer || preflight.renderer || 'software rasterizer'}), a CPU rasterizer — absolute FPS is NOT comparable to a real GPU. Use these numbers two ways only: relative (run vs baseline on the same machine) and stall detection (a ${FREEZE_MS} ms+ frame is a freeze on any hardware).`,
      'Frame deltas come from in-page requestAnimationFrame timestamps; the wall-clock cap on an animation can only be checked between frames, so a single multi-second frame overshoots it. `animElapsedMs` records the truth.',
      'p50/p95 with fewer than 10 frames are flagged `lowConfidence` — at deep zoom a single frame can exceed the whole animation budget, so there is little to take percentiles of.',
      'Long tasks come from PerformanceObserver `longtask`, which reports duration but attributes work only coarsely; a stall is located in time, not blamed on a specific call stack.',
      `Measured on a ${cpus().length}-CPU box at load average ${loadStart[0]} — CPU contention from anything else running inflates every timing here. Compare runs taken under similar load, and treat the load figures in the report as part of the result.`,
      'deck.gl coalesces redraws, so a camera write does not render on the next animation frame. Raw rAF percentiles therefore include idle ticks; the `redraw` series (ticks where deck.gl\'s Redraw Count advanced) is the cost of an actual rendered frame.',
      'Run-to-run noise on identical code was measured at up to 2.2x on a single sample (few frames + a contended CPU), so the baseline comparison only fails above 3x by default (--regress-factor). It catches order-of-magnitude regressions; the exact checks — rendered-cell count, console errors, active tier, blank canvas — carry no tolerance.',
      'The dev server is unminified and unbundled (Vite serves ES modules) and the data is uncompressed on localhost, so load-side timings are not the deployed experience — `npm run verify:live` covers the CDN path.',
      ...(driveable ? [] : ['No __globe/__deck handles on this target: tier, rendered-cell and camera-driven measurements are unavailable; frame timing is a passive sample of the app\'s own animation.']),
    ],
    samples,
    crossings,
    freezes,
    consoleErrors,
    consoleWarnings,
    pageErrors,
    requests: requestLog,
    truncated,
    verdict: { pass: true, failures: findings.failures, warnings: findings.warnings },
  }

  if (opts.baseline) {
    try {
      const baseline = JSON.parse(readFileSync(opts.baseline, 'utf8'))
      const comparison = compareToBaseline(report, baseline, opts.baseline, opts.regressFactor)
      report.comparison = comparison
      findings.failures.push(...comparison.failures)
      findings.warnings.push(...comparison.warnings)
    } catch (err) {
      findings.warnings.push(`baseline ${opts.baseline} could not be read: ${err.message}`)
    }
  }

  if (freezes.length) {
    const worst = freezes.reduce((a, b) => (b.ms > a.ms ? b : a))
    findings.warnings.push(
      `${freezes.length} main-thread block(s) over ${FREEZE_MS} ms; worst ${worst.ms} ms at ${worst.phase} (${worst.where}) — see the FREEZES section`,
    )
  }
  report.verdict = { pass: findings.failures.length === 0, failures: findings.failures, warnings: findings.warnings }
  writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`)

  printSummary(report)
  log(`report: ${opts.json}`)
  log(`screenshots: ${opts.out}`)
  log(`total: ${(report.durationMs / 1000).toFixed(1)} s`)
  process.exit(report.verdict.pass ? 0 : 1)
}

main().catch(async (err) => {
  console.error('\nrender_qa harness error:', err && err.stack ? err.stack : err)
  await cleanup()
  process.exit(2)
})
