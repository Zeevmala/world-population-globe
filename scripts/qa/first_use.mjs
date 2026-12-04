#!/usr/bin/env node
/**
 * first_use — headless check of the code-split chunks on the PRODUCTION build (the dev server
 * does not chunk): what JavaScript the first paint downloads, that the lazy chunks stay lazy,
 * and that search and help work on first use — before any preload — and survive a chunk that
 * fails to load.
 *
 * It builds the app (Vite, the repo's own config) into a temporary directory — or `--root DIR`
 * builds another checkout of the repo, to measure a baseline the same way — and serves it under
 * the Pages base path with `public/` beside it (`scripts/bench/gpu/serve.mjs`). The geocoder is
 * never contacted: requests to it are answered with one canned place.
 *
 * "First paint" here is the first relief-texture request: the app makes it only after a frame
 * with the population layer has been drawn and the browser has gone idle once (`basemap.ts`,
 * `painted`), so every script requested before it is JavaScript the first paint waited for or
 * raced with. Its gzip size is Node's zlib (level 6), as `npm run eval`'s delivery measures.
 *
 * Phases (each a fresh browser context — empty cache, first visit):
 *   measure      load; list the JS requested before first paint and its gzip bytes; assert no
 *                lazy chunk (help, Parquet fallback, GPU bench) among it; then that the help
 *                chunk IS fetched — after first paint (idle preload) — and no console error.
 *   early        before the data has painted: `?` opens the help dialog (its chunk fetched by
 *                that press), Escape closes it; `/` focuses the search field, every typed key
 *                lands, Enter sends one geocoder request and lists the answer, Enter flies.
 *   early-click  before the data has painted: the Help button opens the dialog.
 *   help-blocked the help chunk's request fails: `?` shows no dialog and logs one error, the
 *                search field still works; with the chunk reachable again, `?` opens it.
 *   globe-blocked the Globe chunk's request fails: an alert says so, and the HUD still works
 *                (search field, `?` help).
 *   worker-blocked the decode worker's request fails: the Parquet fallback chunk is fetched and
 *                the overview still loads.
 *
 * Usage: node scripts/qa/first_use.mjs [--root DIR [--baseline]] [--only measure,early,…] [--port 0]
 * Exit: 0 pass · 1 fail
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { GL_FLAGS, findChromium } from './browser.mjs'
import { startBenchServer } from '../bench/gpu/serve.mjs'

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const ROOT = resolve(opt('root', HERE))
const ONLY = opt('only', 'measure,early,early-click,help-blocked,globe-blocked,worker-blocked').split(',')
const PORT = Number(opt('port', '0'))
/** Measuring a build from before the help preload existed: report its preload, do not fail on it. */
const BASELINE = args.includes('--baseline')
const BASE = '/world-population-globe/'
const VIEWPORT = { width: 1280, height: 800 }
const PAINT_TIMEOUT_MS = 240_000

const t0 = Date.now()
const log = (m) => console.log(`[first_use +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const check = (ok, what) => {
  log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

async function waitUntil(fn, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await fn().catch(() => false)) return true
    if (Date.now() > deadline) return false
    await sleep(250)
  }
}

const outDir = mkdtempSync(join(tmpdir(), 'wpg-first-use-'))
const { build } = await import(join(ROOT, 'node_modules', 'vite', 'dist', 'node', 'index.js'))
log(`building ${ROOT} into ${outDir}`)
await build({
  root: ROOT,
  configFile: join(ROOT, 'vite.config.ts'),
  logLevel: 'warn',
  build: { outDir, emptyOutDir: true, copyPublicDir: false },
})
const server = await startBenchServer({ port: PORT, base: BASE, roots: [outDir, join(ROOT, 'public')], onResult: () => {} })
const browser = await chromium.launch({ executablePath: findChromium(), args: GL_FLAGS, headless: true })

const assetOf = (url) => {
  const m = /\/assets\/([^/?#]+)$/.exec(new URL(url).pathname)
  return m ? m[1] : null
}
const gz = (asset) => gzipSync(readFileSync(join(outDir, 'assets', asset))).byteLength
const isChunk = (asset, name) => asset !== null && asset.startsWith(`${name}-`) && asset.endsWith('.js')

/** A fresh first-visit page: requests logged with times, geocoder stubbed, `block` aborted. */
async function openPage({ block = null } = {}) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
  const requests = []
  const errors = []
  const geocoder = []
  await context.route('https://nominatim.openstreetmap.org/**', (route) => {
    geocoder.push(route.request().url())
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify([{ display_name: 'Cairo, Cairo Governorate, Egypt', lat: '30.04', lon: '31.24' }]),
    })
  })
  const blocked = { on: Boolean(block) }
  if (block) {
    await context.route(`**/assets/${block}-*.js`, (route) => (blocked.on ? route.abort('failed') : route.continue()))
  }
  const page = await context.newPage()
  page.on('request', (r) => requests.push({ url: r.url(), at: Date.now() }))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  await page.goto(server.url, { waitUntil: 'domcontentloaded' })
  return { context, page, requests, errors, geocoder, blocked }
}

const firstRelief = (requests) => requests.find((r) => /\/basemap\/relief-\d+\.jpg$/.test(new URL(r.url).pathname))
const chunkRequests = (requests, name) => requests.filter((r) => isChunk(assetOf(r.url), name))
const dialogShown = (page) => page.locator('[role="dialog"][aria-labelledby="shortcuts-title"]').isVisible()

async function phaseMeasure() {
  const { context, page, requests, errors } = await openPage()
  const painted = await waitUntil(async () => Boolean(firstRelief(requests)), PAINT_TIMEOUT_MS)
  check(painted, 'measure: the overview painted (relief requested) within the timeout')
  const paintAt = firstRelief(requests)?.at ?? Infinity
  const js = [...new Set(requests.filter((r) => r.at <= paintAt).map((r) => assetOf(r.url)).filter((a) => a?.endsWith('.js')))]
  let total = 0
  for (const a of js) {
    const g = gz(a)
    total += g
    log(`  first-paint JS  ${a.padEnd(36)} ${(g / 1000).toFixed(2).padStart(7)} kB gzip`)
  }
  log(`  first-paint JS total: ${js.length} files, ${(total / 1000).toFixed(2)} kB gzip (${total} B)`)
  for (const lazy of ['ShortcutsDialog', 'parquet', 'gpuBench']) {
    check(!js.some((a) => isChunk(a, lazy)), `measure: no ${lazy} chunk before first paint`)
  }
  // The help chunk's idle preload (absent from a build before it: reported, not failed, under --baseline).
  const helped = await waitUntil(async () => chunkRequests(requests, 'ShortcutsDialog').length > 0, 30_000)
  const helpAt = chunkRequests(requests, 'ShortcutsDialog')[0]?.at
  if (!BASELINE) check(helped && helpAt >= paintAt, 'measure: the help chunk is preloaded, after first paint')
  else log(`  help chunk preloaded: ${helped ? `yes, ${helpAt - paintAt} ms after first paint` : 'no'}`)
  check(chunkRequests(requests, 'parquet').length === 0 && chunkRequests(requests, 'gpuBench').length === 0, 'measure: the Parquet fallback and bench chunks are never fetched')
  check(errors.length === 0, `measure: no console error (${errors.length}: ${errors.slice(0, 3).join(' | ')})`)
  await context.close()
  return { js, total }
}

async function phaseEarly() {
  const { context, page, requests, errors, geocoder } = await openPage()
  await page.waitForSelector('input[aria-label="Search for a place"]')
  const pressAt = Date.now()
  await page.keyboard.press('?')
  const opened = await waitUntil(() => dialogShown(page), 30_000)
  check(opened, 'early: `?` opens the help dialog on first use')
  const helpReq = chunkRequests(requests, 'ShortcutsDialog')[0]
  check(Boolean(helpReq) && helpReq.at >= pressAt, 'early: …with its chunk fetched by that press (no preload yet)')
  const paint = firstRelief(requests)
  check(!paint || paint.at > pressAt, 'early: …pressed before the overview had painted')
  await page.keyboard.press('Escape')
  check(await waitUntil(async () => !(await dialogShown(page)), 10_000), 'early: Escape closes it')
  await page.keyboard.press('/')
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  check(focused === 'Search for a place', `early: \`/\` focuses the search field (focus: ${focused})`)
  await page.keyboard.type('Cairo')
  const value = await page.inputValue('input[aria-label="Search for a place"]')
  check(value === 'Cairo', `early: every typed key lands (field: "${value}")`)
  await page.keyboard.press('Enter')
  const listed = await waitUntil(
    () => page.evaluate(() => (document.querySelector('#place-results')?.textContent ?? '').includes('Cairo Governorate')),
    30_000,
  )
  check(geocoder.length === 1 && listed, `early: Enter sends one geocoder request (${geocoder.length}) and lists its answer`)
  await page.keyboard.press('Enter')
  const closed = await waitUntil(() => page.evaluate(() => !document.querySelector('#place-results')), 10_000)
  check(closed, 'early: Enter on the answer flies there (list closed)')
  check(errors.length === 0, `early: no console error (${errors.length}: ${errors.slice(0, 3).join(' | ')})`)
  await context.close()
}

async function phaseEarlyClick() {
  const { context, page, errors } = await openPage()
  await page.locator('button[aria-label="Keyboard shortcuts"]').click()
  check(await waitUntil(() => dialogShown(page), 30_000), 'early-click: the Help button opens the dialog on first use')
  check(errors.length === 0, `early-click: no console error (${errors.length})`)
  await context.close()
}

async function phaseHelpBlocked() {
  const { context, page, errors, blocked } = await openPage({ block: 'ShortcutsDialog' })
  await page.waitForSelector('input[aria-label="Search for a place"]')
  await page.keyboard.press('?')
  const logged = await waitUntil(async () => errors.some((e) => e.includes('could not load the help dialog')), 30_000)
  check(logged && !(await dialogShown(page)), 'help-blocked: `?` shows no dialog and logs the failure')
  await page.keyboard.press('/')
  await page.keyboard.type('Lagos')
  check((await page.inputValue('input[aria-label="Search for a place"]')) === 'Lagos', 'help-blocked: the search field still works')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.locator('body').click({ position: { x: 5, y: 400 } }).catch(() => {})
  blocked.on = false
  await page.keyboard.press('?')
  check(await waitUntil(() => dialogShown(page), 30_000), 'help-blocked: with the chunk reachable again, `?` opens the dialog')
  await context.close()
}

async function phaseGlobeBlocked() {
  const { context, page, errors } = await openPage({ block: 'Globe' })
  const alerted = await waitUntil(() => page.getByText('Couldn’t load the globe').isVisible(), 30_000)
  check(alerted, 'globe-blocked: an alert says the globe could not be loaded')
  check(errors.some((e) => e.includes('could not load the globe')), 'globe-blocked: the failure is logged')
  check(await page.locator('input[aria-label="Search for a place"]').isVisible(), 'globe-blocked: the search field is still there')
  await page.keyboard.press('?')
  check(await waitUntil(() => dialogShown(page), 30_000), 'globe-blocked: `?` still opens help')
  await context.close()
}

async function phaseWorkerBlocked() {
  const { context, page, requests } = await openPage({ block: 'decode.worker' })
  const painted = await waitUntil(async () => Boolean(firstRelief(requests)), PAINT_TIMEOUT_MS)
  const workers = requests.filter((r) => isChunk(assetOf(r.url), 'decode.worker')).length
  const parquet = chunkRequests(requests, 'parquet').length
  check(workers > 0 && parquet === 1 && painted, `worker-blocked: worker requested (${workers}), the Parquet fallback chunk fetched once (${parquet}), the overview painted (${painted})`)
  await context.close()
}

const phases = {
  measure: phaseMeasure,
  early: phaseEarly,
  'early-click': phaseEarlyClick,
  'help-blocked': phaseHelpBlocked,
  'globe-blocked': phaseGlobeBlocked,
  'worker-blocked': phaseWorkerBlocked,
}
try {
  for (const name of ONLY) {
    if (!phases[name]) throw new Error(`unknown phase ${name}`)
    log(`phase ${name}`)
    await phases[name]()
  }
} finally {
  await browser.close()
  await server.close()
  rmSync(outDir, { recursive: true, force: true })
}
log(failures.length ? `FAIL (${failures.length}): ${failures.join('; ')}` : 'PASS')
process.exit(failures.length ? 1 : 0)
