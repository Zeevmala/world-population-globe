#!/usr/bin/env node
/**
 * tier_warm — the long task at a tier's entry, with and without the idle-time warming of the
 * next tier (`src/lib/tierWarm.ts`, `src/layers/useTierWarm.ts`).
 *
 * Each run is a fresh page at a place (Delhi by default) on the dev server, alternating the two
 * modes run by run so drift in the machine's load lands on both: `warm` (the app as shipped) and
 * `off` (the same page with `window.__noTierWarm = true` set before the app loads — the dev-only
 * switch in `useTierWarm.ts`). Per run:
 *   1. mid entry — the first: open 0.3 zoom below mid's threshold for this latitude and canvas
 *      (r5 on screen, mid loading — `tierPlan.ts` fetches it 0.5 zoom ahead); wait for mid's
 *      data, the relief texture and, in `warm`, the warm slot holding mid `ready`; then one camera
 *      write to 0.002 above the threshold, and the longest task until mid is on screen and the
 *      frames are quiet.
 *   2. r7 entry — a re-entry: warming needs the tier's data decoded, and a tiled tier's tiles are
 *      only fetched once its band is reached (no request is made for warming), so the first r7
 *      entry cannot be warmed and is not timed. Enter r7 at 0.002 above its threshold and wait for
 *      its tiles; go back 0.3 below it (mid on screen; the stream stops, its published tiles are
 *      kept); wait as in 1 (slot holding r7 `ready` in `warm`); then the same camera write up and
 *      the longest task until r7 is on screen.
 * Every wait is on app state (and bounded); the long tasks come from the page's
 * `PerformanceObserver('longtask')` (`page-probe.mjs` `PROBE_INIT`).
 *
 * Headless Chromium here is SwiftShader: the frame that first draws a tier is a ~1 s task in
 * both modes, nearly all of it the browser's own work (`(program)` in a CPU profile — waiting on
 * the CPU rasterizer), not JavaScript, and the same draw either way. So each entry is also run
 * under a V8 CPU profile (CDP `Profiler`, 0.2 ms samples, aligned to the page clock by a named
 * busy-wait), and each long task is read for the JavaScript in it: the most JavaScript in one
 * long task is the "JS long task" this script compares. Both numbers are printed, as medians over
 * `--runs` per mode (the timings are noisy; the profiler's sampling adds the same overhead to
 * both). Nothing here says anything about a real GPU (knowledge/verification-limits.md).
 * The dev server renders under React StrictMode, which runs the layer hook's render-phase work
 * twice in development: in `off` the second pass re-culls and rebuilds the container with a warm
 * boundary cache (a few tens of ms of the `off` number that a production build does not pay).
 *
 * Usage: node scripts/qa/tier_warm.mjs [--runs 5] [--width 1280 --height 800] [--port 5199]
 *        [--place delhi|tokyo|lagos] [--json FILE]
 * Exit: 0 when every run reached both tiers (and, in `warm`, drew the warmed result) · 1 otherwise.
 * It asserts no drop: it prints the medians and the drop for the reader to judge.
 */
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tierEntry } from '../../src/lib/tierBands.ts'
import { launchBrowser } from './browser.mjs'
import { PROBE_INIT, appReady, markPhase, quietFrames, setCamera } from './page-probe.mjs'
import { ensureDevServer } from './server.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const RUNS = Number(opt('runs', '5'))
const PORT = Number(opt('port', '5199'))
const VIEWPORT = { width: Number(opt('width', '1280')), height: Number(opt('height', '800')) }
const PLACES = {
  delhi: { longitude: 77.209, latitude: 28.6139 },
  tokyo: { longitude: 139.6917, latitude: 35.6895 },
  lagos: { longitude: 3.3792, latitude: 6.5244 },
}
const PLACE = PLACES[opt('place', 'delhi')]
if (!PLACE) throw new Error(`unknown --place (one of ${Object.keys(PLACES).join(', ')})`)
const JSON_OUT = opt('json', '')
/** Below a threshold before the entry; above it (a hair, so the entry's cull key is the threshold's). */
const BELOW = 0.3
const ABOVE = 0.002
/** Bound on every wait on app state (SwiftShader can block the page for seconds per frame). */
const WAIT_MS = 6 * 60_000

const t0 = Date.now()
const log = (m) => console.log(`[tier_warm +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

async function waitFor(page, fn, arg, what) {
  const deadline = Date.now() + WAIT_MS
  for (;;) {
    if (await page.evaluate(fn, arg).catch(() => false)) return
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(250)
  }
}

/** What the page shows: tier on screen, mid loaded, r7 tiles, relief, the warm slot. */
function probe() {
  const s = window.__globe.getState()
  const w = window.__globeWarm ? window.__globeWarm.state : null
  return {
    active: s.activeLod,
    zoom: s.viewState.zoom,
    midLoaded: !!s.data.mid,
    r7: s.tiles.r7 ? { status: s.tiles.r7.status, cells: s.tiles.r7.data ? s.tiles.r7.data.h3.length : 0 } : null,
    relief: s.basemap.relief,
    canvas: s.selectionCanvas,
    warm: w,
  }
}

/**
 * Busy-wait ~3 ms in a function the CPU profile can find by name, and return the page clock at
 * its start: the profile's clock (µs ticks) is aligned to `performance.now()` on it. A new
 * function (and name) every call: a function `page.evaluate` runs twice gets inlined into
 * Playwright's own `evaluate` frame and its name leaves the profile.
 */
let syncCalls = 0
const SYNC_NAME = 'tierWarmClockSync'
const clockSync = (page) =>
  page.evaluate(`(function ${SYNC_NAME}${++syncCalls}() {
    const t = performance.now()
    let x = 0
    while (performance.now() < t + 3) x += Math.sqrt(x + 1)
    window.__tierWarmSink = x
    return t
  })()`)

/** Long tasks since `markPhase`, on the page clock. */
const readLongtasks = () => (window.__qa ? window.__qa.longtasks.map((t) => ({ start: t.start, duration: t.duration })) : [])

/** Profile nodes that are not JavaScript: the browser's own work, and no work. */
const NOT_JS = new Set(['(program)', '(idle)'])

/**
 * For each long task, the JavaScript time in it, from a V8 CPU profile of the same window
 * (samples every 0.2 ms; garbage collection counts as JS — the JS allocated it). On
 * SwiftShader the frame that first draws a tier is a ~1 s task that is nearly all `(program)`
 * — the browser waiting on the CPU rasterizer — the same in both modes; the JavaScript of the
 * swap (cull, boundaries, container, deck's attribute fills) is what warming moves.
 */
function jsPerTask(profile, syncAt, tasks) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const times = []
  let t = profile.startTime
  for (const d of profile.timeDeltas) times.push((t += d))
  const syncIdx = profile.samples.findIndex((id) => byId.get(id).callFrame.functionName.startsWith(SYNC_NAME))
  if (syncIdx < 0) throw new Error('clock-sync function not found in the CPU profile')
  const offset = times[syncIdx] / 1000 - syncAt // profile ms − page ms (≤ one sample late)
  return tasks.map((task) => {
    const end = task.start + task.duration
    let js = 0
    for (let i = 0; i < profile.samples.length - 1; i++) {
      const at = times[i] / 1000 - offset
      if (at < task.start || at >= end) continue
      if (!NOT_JS.has(byId.get(profile.samples[i]).callFrame.functionName)) js += (times[i + 1] - times[i]) / 1000
    }
    return { duration: Math.round(task.duration), js: Math.round(js) }
  })
}

/**
 * One timed entry: write the camera above `zoom`'s threshold, wait for `lod`, and read the long
 * tasks under a CPU profile: the longest task whole, and the most JavaScript in one long task.
 */
async function timeEntry(page, cdp, lod, zoom) {
  await page.evaluate(quietFrames, 4000)
  await page.evaluate(markPhase)
  const usedBefore = (await page.evaluate(probe)).warm?.used ?? 0
  await cdp.send('Profiler.start')
  const syncAt = await clockSync(page)
  await page.evaluate(setCamera, { ...PLACE, zoom })
  await waitFor(page, (l) => window.__globe.getState().activeLod === l, lod, `${lod} on screen`)
  await page.evaluate(quietFrames, 8000)
  const { profile } = await cdp.send('Profiler.stop')
  // The sync function's own busy-wait is a short task before the entry, not part of it.
  const tasks = jsPerTask(profile, syncAt, (await page.evaluate(readLongtasks)).filter((t) => t.start >= syncAt + 3))
  const after = await page.evaluate(probe)
  return {
    longestMs: tasks.length ? Math.max(...tasks.map((t) => t.duration)) : 0,
    jsMs: tasks.length ? Math.max(...tasks.map((t) => t.js)) : 0,
    tasks,
    usedWarm: (after.warm?.used ?? 0) > usedBefore,
  }
}

const fmt = (e) => e.tasks.map((t) => `${t.duration}/${t.js}`).join(', ') || 'none'

async function oneRun(browser, url, mode, run) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.addInitScript(PROBE_INIT)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
  if (mode === 'off') await page.addInitScript('window.__noTierWarm = true')
  try {
    // Thresholds for this latitude and the page's own selection canvas, from the app's module.
    const manifest = await (await fetch(`${url}data/manifest.json`)).json()
    const lods = manifest.lods
    const iMid = lods.findIndex((l) => l.lod === 'mid')
    const iR7 = lods.findIndex((l) => l.lod === 'r7')
    const tMid = tierEntry(lods, iMid, PLACE.latitude, VIEWPORT)
    const tR7 = tierEntry(lods, iR7, PLACE.latitude, VIEWPORT)
    const hash = (z) => `#${PLACE.longitude.toFixed(4)}/${PLACE.latitude.toFixed(4)}/${z.toFixed(3)}`
    await page.goto(`${url}${hash(tMid - BELOW)}`, { waitUntil: 'load', timeout: 180_000 })
    await waitFor(page, appReady, undefined, 'the app')
    const c = (await page.evaluate(probe)).canvas
    if (c.width !== VIEWPORT.width || c.height !== VIEWPORT.height) throw new Error(`selection canvas ${c.width}×${c.height} ≠ the viewport`)
    log(`${mode} #${run}: thresholds mid ${tMid.toFixed(3)} · r7 ${tR7.toFixed(3)}`)

    // 1. mid entry (its first).
    await waitFor(page, () => {
      const s = window.__globe.getState()
      return !!s.data.mid && s.activeLod === 'r5' && (s.basemap.relief === 'ready' || s.basemap.relief === 'failed')
    }, undefined, 'mid loaded, r5 on screen, relief settled')
    if (mode === 'warm') await waitFor(page, () => window.__globeWarm?.state.lod === 'mid' && window.__globeWarm.state.status === 'ready', undefined, 'mid warmed')
    const mid = await timeEntry(page, cdp, 'mid', tMid + ABOVE)
    log(`${mode} #${run}: mid entry — JS long task ${mid.jsMs} ms, longest task ${mid.longestMs} ms (tasks whole/JS: ${fmt(mid)}; warmed result drawn: ${mid.usedWarm})`)

    // 2. r7: a first entry (untimed — its tiles are fetched only now), back to mid, the timed re-entry.
    await page.evaluate(setCamera, { ...PLACE, zoom: tR7 + ABOVE })
    await waitFor(page, () => {
      const s = window.__globe.getState()
      return s.activeLod === 'r7' && s.tiles.r7?.status === 'ready'
    }, undefined, 'r7 on screen, its tiles settled')
    await page.evaluate(quietFrames, 8000)
    await page.evaluate(setCamera, { ...PLACE, zoom: tR7 - BELOW })
    await waitFor(page, () => window.__globe.getState().activeLod === 'mid', undefined, 'back to mid')
    if (mode === 'warm') await waitFor(page, () => window.__globeWarm?.state.lod === 'r7' && window.__globeWarm.state.status === 'ready', undefined, 'r7 warmed')
    const r7 = await timeEntry(page, cdp, 'r7', tR7 + ABOVE)
    const r7Cells = (await page.evaluate(probe)).r7?.cells ?? 0
    log(`${mode} #${run}: r7 re-entry — JS long task ${r7.jsMs} ms, longest task ${r7.longestMs} ms (tasks whole/JS: ${fmt(r7)}; warmed result drawn: ${r7.usedWarm}; ${r7Cells} merged r7 cells)`)
    if (errors.length) log(`${mode} #${run}: page errors: ${errors.slice(0, 3).join(' | ')}`)
    return { mode, run, mid, r7, r7Cells, errors }
  } finally {
    await context.close()
  }
}

const server = await ensureDevServer({ root: ROOT, port: PORT, log })
const { browser } = await launchBrowser(VIEWPORT)
const results = []
let failed = false
try {
  for (let run = 1; run <= RUNS; run++) {
    for (const mode of run % 2 ? ['warm', 'off'] : ['off', 'warm']) {
      try {
        results.push(await oneRun(browser, server.url, mode, run))
      } catch (e) {
        failed = true
        log(`${mode} #${run} FAILED: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }
} finally {
  await browser.close()
  await server.stop()
}

const of = (mode, k, f) => results.filter((r) => r.mode === mode).map((r) => r[k][f])
console.log('')
console.log(`tier entry (ms) — ${VIEWPORT.width}×${VIEWPORT.height}, ${RUNS} runs per mode, SwiftShader (not a GPU measurement)`)
console.log('  JS long task = the most JavaScript in one long task (V8 CPU profile); longest task = the whole task, the browser\'s own work included')
for (const k of ['mid', 'r7']) {
  for (const [f, label] of [['jsMs', 'JS long task'], ['longestMs', 'longest task']]) {
    const off = of('off', k, f)
    const warm = of('warm', k, f)
    const mOff = median(off)
    const mWarm = median(warm)
    console.log(`  ${k.padEnd(3)} ${label.padEnd(12)} without warming [${off.join(', ')}] median ${mOff} · with warming [${warm.join(', ')}] median ${mWarm} · drop ${mOff ? (100 * (1 - mWarm / mOff)).toFixed(0) : '–'} %`)
  }
}
const unused = results.filter((r) => r.mode === 'warm' && !(r.mid.usedWarm && r.r7.usedWarm))
if (unused.length) {
  failed = true
  console.log(`  ${unused.length} warm run(s) did not draw the warmed result at both entries`)
}
if (results.some((r) => r.errors.length)) {
  failed = true
  console.log('  page errors were logged (see above)')
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ viewport: VIEWPORT, place: PLACE, results }, null, 2))
process.exit(failed ? 1 : 0)
