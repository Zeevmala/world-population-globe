#!/usr/bin/env node
/**
 * takeoff_tier — what a search flight lands on, with the destination's tiles on time and with
 * them 10 s late, and when it lands (`src/lib/tierPlan.ts` `takeoffTier`, `src/data/wholeTiers.ts`).
 *
 * Each run is a fresh browser context (cold HTTP cache, nothing decoded) on the dev server: open
 * the hero, wait for the overview and the relief to settle, stop the spin, then one search flight
 * (`flyTo(lng, lat)` — what `Search` calls; default arrival zoom) to a city, cycling through
 * `CITIES` run by run. Two network modes, alternated run by run so drift in the machine's load
 * lands on both:
 *   - `healthy`: nothing is touched.
 *   - `late`: every tile request (`data/tiles/<tier>/parent=…`) made after take-off is held for
 *     `--delay-ms` (10 s) before it goes through (Playwright `context.route`, so the decode
 *     worker's fetches are caught too).
 * Per run it records, on the page clock from the `flyTo` call: the landing (`flyTarget` cleared),
 * the tier the landing frame draws (`activeLod` read in a task queued at the landing: the layer
 * hook publishes the tier of the render the landing caused in that render's effects), the first
 * time the destination's own tier (`wantedIndex` there — r8 on 1280×800) is on screen, every
 * whole-tier file and tile requested after take-off (with its time), and every `activeLod` change.
 * Printed: per mode, each run and the medians of the landing and of the destination tier on
 * screen. SwiftShader timings say nothing about a real GPU (knowledge/verification-limits.md);
 * compare medians of the same script on two trees, not single runs. The landing is the first
 * frame at or past the tween's 1.6 s, and a SwiftShader frame here is ~0.6–1.7 s, so it falls
 * on the first or the second flight frame — a bimodal number; read medians over many runs.
 *
 * `--priorities` also records the priority Chromium gives each data request (CDP
 * `Network.requestWillBeSent` `initialPriority`, on the page and on each decode worker — the
 * worker targets are attached once the app is up). Off by default: it adds DevTools traffic to
 * the timed runs.
 *
 * Usage: node scripts/qa/takeoff_tier.mjs [--runs 5] [--modes healthy,late] [--delay-ms 10000]
 *        [--priorities] [--width 1280 --height 800] [--port 5199] [--json FILE]
 * Exit: 0 when every run landed and showed its destination tier · 1 otherwise. It asserts nothing
 * about which tier the landing drew: it prints it, for the reader to judge against the item.
 */
import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './browser.mjs'
import { appReady, quietFrames } from './page-probe.mjs'
import { ensureDevServer } from './server.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const RUNS = Number(opt('runs', '5'))
const MODES = opt('modes', 'healthy,late').split(',')
const DELAY_MS = Number(opt('delay-ms', '10000'))
const PORT = Number(opt('port', '5199'))
const VIEWPORT = { width: Number(opt('width', '1280')), height: Number(opt('height', '800')) }
const JSON_OUT = opt('json', '')
const PRIORITIES = args.includes('--priorities')
const CITIES = [
  { name: 'Tokyo', longitude: 139.6917, latitude: 35.6895 },
  { name: 'Delhi', longitude: 77.209, latitude: 28.6139 },
  { name: 'São Paulo', longitude: -46.6333, latitude: -23.5505 },
  { name: 'Cairo', longitude: 31.2357, latitude: 30.0444 },
  { name: 'Lagos', longitude: 3.3792, latitude: 6.5244 },
]
/** Bound on every wait on app state (SwiftShader can block the page for seconds per frame). */
const WAIT_MS = 6 * 60_000

const t0 = Date.now()
const log = (m) => console.log(`[takeoff_tier +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b)
  if (!s.length) return null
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

/** In the page: record the flight's events on the page clock, then take off. Returns the take-off time. */
function takeOff(city) {
  const store = window.__globe
  const rec = { events: [], landedAt: null, landingTier: null, flyAt: null, target: null, destTier: null }
  window.__takeoff = rec
  store.subscribe((s, p) => {
    const t = performance.now()
    if (s.activeLod !== p.activeLod) rec.events.push({ t, kind: 'active', lod: s.activeLod, zoom: s.viewState.zoom, flying: !!s.flyTarget })
    if (Object.keys(s.data).length !== Object.keys(p.data).length) rec.events.push({ t, kind: 'data', lods: Object.keys(s.data), flying: !!s.flyTarget })
    if (p.flyTarget && !s.flyTarget && rec.landedAt === null) {
      rec.landedAt = t
      rec.events.push({ t, kind: 'landed', active: s.activeLod })
      // The render the landing causes is flushed (with its effects, which publish `activeLod`)
      // before a task queued now runs.
      setTimeout(() => {
        rec.landingTier = store.getState().activeLod
        rec.events.push({ t: performance.now(), kind: 'landing-frame', lod: rec.landingTier })
      }, 0)
    }
  })
  const s = store.getState()
  s.setAutoRotate(false)
  rec.flyAt = performance.now()
  s.flyTo(city.longitude, city.latitude)
  const target = store.getState().flyTarget
  rec.target = { longitude: target.longitude, latitude: target.latitude, zoom: target.zoom }
  const lods = s.manifest.lods
  rec.destTier = lods[window.__globeTiers.wantedIndex(rec.target, s.selectionCanvas, lods)].lod
  return { flyAt: rec.flyAt, target: rec.target, destTier: rec.destTier, wallAt: Date.now() }
}

/**
 * Record Chromium's priority for every data request from now on — the page's and each decode
 * worker's (a dedicated worker's requests are reported on its own target). Returns the record.
 */
async function watchPriorities(browser, context, page) {
  const seen = []
  const note = (p) => {
    if (p.request.url.includes('/data/')) seen.push({ path: p.request.url.replace(/^.*\/data\//, 'data/'), priority: p.request.initialPriority })
  }
  const pcdp = await context.newCDPSession(page)
  await pcdp.send('Network.enable')
  pcdp.on('Network.requestWillBeSent', note)
  const bcdp = await browser.newBrowserCDPSession()
  bcdp.on('Target.receivedMessageFromTarget', (e) => {
    const m = JSON.parse(e.message)
    if (m.method === 'Network.requestWillBeSent') note(m.params)
  })
  const { targetInfos } = await bcdp.send('Target.getTargets')
  for (const t of targetInfos.filter((t) => t.type === 'worker' && t.url.includes('decode.worker'))) {
    const { sessionId } = await bcdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: false })
    await bcdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: 1, method: 'Network.enable', params: {} }) })
  }
  return seen
}

async function oneRun(browser, url, mode, run) {
  const city = CITIES[(run - 1) % CITIES.length]
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'no-preference' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  // Every data request after take-off, on the wall clock (converted to the page's below).
  let armedAt = null
  const requests = []
  await context.route(
    (u) => u.pathname.includes('/data/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^.*\/data\//, 'data/')
      if (armedAt === null) return route.continue()
      const tile = /^data\/tiles\/[^/]+\/parent=/.test(path)
      requests.push({ at: Date.now() - armedAt, path, tile })
      if (tile && mode === 'late') await sleep(DELAY_MS)
      return route.continue().catch(() => {})
    },
  )
  try {
    await page.goto(url, { waitUntil: 'load', timeout: 180_000 })
    await waitFor(page, appReady, undefined, 'the app')
    await waitFor(page, () => {
      const s = window.__globe.getState()
      return s.activeLod === 'overview' && (s.basemap.relief === 'ready' || s.basemap.relief === 'failed')
    }, undefined, 'overview on screen, relief settled')
    await page.evaluate(() => window.__globe.getState().setAutoRotate(false))
    await page.evaluate(quietFrames, 8000)
    const priorities = PRIORITIES ? await watchPriorities(browser, context, page) : null
    armedAt = Date.now()
    const off = await page.evaluate(takeOff, city)
    const wallToPage = (ms) => Math.round(ms + (armedAt - off.wallAt)) // request times are from `armedAt`
    // Done when the flight has landed and its destination tier is on screen.
    await waitFor(page, (lod) => {
      const r = window.__takeoff
      return r.landingTier !== null && window.__globe.getState().activeLod === lod
    }, off.destTier, `${off.destTier} on screen after landing`)
    await page.evaluate(quietFrames, 4000)
    const rec = await page.evaluate(() => window.__takeoff)
    const rel = (t) => (t === null || t === undefined ? null : Math.round(t - rec.flyAt))
    const detail = rec.events.find((e) => e.kind === 'active' && e.lod === off.destTier)
    const whole = requests.filter((r) => !r.tile && r.path.endsWith('.parquet'))
    const tiles = requests.filter((r) => r.tile)
    const result = {
      mode,
      run,
      city: city.name,
      target: off.target,
      destTier: off.destTier,
      landedMs: rel(rec.landedAt),
      landingTier: rec.landingTier,
      destTierMs: rel(detail?.t),
      wholeRequests: whole.map((r) => ({ path: r.path, atMs: wallToPage(r.at) })),
      tileRequests: tiles.length,
      firstTileMs: tiles.length ? wallToPage(tiles[0].at) : null,
      otherRequests: requests.filter((r) => !r.tile && !r.path.endsWith('.parquet')).map((r) => r.path),
      priorities,
      events: rec.events.map((e) => ({ ...e, t: rel(e.t) })),
      errors,
    }
    log(
      `${mode} #${run} ${city.name} → z${off.target.zoom.toFixed(2)} (${off.destTier}): landed +${result.landedMs} ms on ${result.landingTier}; ` +
        `${off.destTier} on screen +${result.destTierMs} ms; whole-tier requests ${JSON.stringify(result.wholeRequests)}; ` +
        `${tiles.length} tile requests (first +${result.firstTileMs} ms); other ${JSON.stringify(result.otherRequests)}`,
    )
    log(`${mode} #${run} tier changes: ${result.events.filter((e) => e.kind !== 'data').map((e) => `${e.t}:${e.kind}${e.lod ? '=' + e.lod : ''}${e.flying ? '(flying)' : ''}`).join(' ')}`)
    log(`${mode} #${run} data arrivals: ${result.events.filter((e) => e.kind === 'data').map((e) => `${e.t}:${e.lods.at(-1)}${e.flying ? '(flying)' : ''}`).join(' ')}`)
    if (priorities) {
      const by = {}
      for (const p of priorities) {
        const kind = /parent=/.test(p.path) ? 'tile' : p.path
        by[kind] = [...new Set([...(by[kind] ?? []), p.priority])]
      }
      log(`${mode} #${run} request priorities (Chromium initialPriority): ${JSON.stringify(by)}`)
    }
    if (errors.length) log(`${mode} #${run} console errors / page errors: ${errors.slice(0, 3).join(' | ')}`)
    return result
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
    for (const mode of run % 2 ? MODES : [...MODES].reverse()) {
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

console.log('')
console.log(`search flights from the hero — ${VIEWPORT.width}×${VIEWPORT.height}, SwiftShader (not a GPU measurement); times from flyTo, ms`)
for (const mode of MODES) {
  const rs = results.filter((r) => r.mode === mode)
  const landed = rs.map((r) => r.landedMs)
  const dest = rs.map((r) => r.destTierMs)
  const tiers = rs.map((r) => r.landingTier)
  const whole = rs.map((r) => r.wholeRequests.map((w) => w.path.replace(/^data\//, '')).join('+') || 'none')
  console.log(`  ${mode.padEnd(7)} landed [${landed.join(', ')}] median ${median(landed)} · destination tier on screen [${dest.join(', ')}] median ${median(dest)}`)
  console.log(`  ${mode.padEnd(7)} landing frame tier [${tiers.join(', ')}] · whole-tier files requested per flight [${whole.join(', ')}]`)
}
if (results.some((r) => r.errors.length)) {
  failed = true
  console.log('  console / page errors were logged (see above)')
}
if (results.length < RUNS * MODES.length) failed = true
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ viewport: VIEWPORT, delayMs: DELAY_MS, results }, null, 2))
process.exit(failed ? 1 : 0)
