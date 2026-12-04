#!/usr/bin/env node
/**
 * search_enter — headless check that place search reaches the geocoder on Enter only.
 *
 * The geocoder host (nominatim.openstreetmap.org) is never contacted: every request to it is
 * routed (Playwright `context.route`), counted, and either aborted (`blocked`, the state of a
 * sandbox or an offline visitor) or answered with one canned place (`stubbed`).
 *
 * Steps, on one page: type a term key by key → after a wait longer than the old 350 ms
 * debounce, ZERO requests and the hint, never "No places match"; Enter → exactly ONE request,
 * and (blocked) the error copy; a new term → still one; Enter → two in all (stubbed) and the
 * canned result listed; Escape → the field cleared and the list closed in one press; a search held
 * in flight → the keyboard footer offers no Enter, and Escape clears it too. It also measures the legend's title row with each tier's cell-size
 * label and the zoom ladder's labels (overflow, wrapping), and writes a screenshot per step to
 * `--out` (default `scripts/qa/out/search_enter/`).
 *
 * Usage: node scripts/qa/search_enter.mjs [--width 1280 --height 800] [--port 5199] [--out DIR]
 * Exit: 0 pass · 1 fail
 */
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cellWidthLabel } from '../../src/lib/cellSize.ts'
import { SEARCH_ERROR, SEARCH_HINT } from '../../src/lib/searchState.ts'
import { launchBrowser } from './browser.mjs'
import { appReady } from './page-probe.mjs'
import { ensureDevServer } from './server.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const PORT = Number(opt('port', '5199'))
const VIEWPORT = { width: Number(opt('width', '1280')), height: Number(opt('height', '800')) }
const OUT = resolve(opt('out', join(ROOT, 'scripts', 'qa', 'out', 'search_enter')))
const TAG = `${VIEWPORT.width}x${VIEWPORT.height}`
const GEOCODER_HOST = 'nominatim.openstreetmap.org'
/** Longer than the 350 ms debounce the field used to request on, with SwiftShader's frame stalls on top. */
const SETTLE_MS = 3000

const t0 = Date.now()
const log = (m) => console.log(`[search_enter ${TAG} +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitFor(page, fn, arg, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await page.evaluate(fn, arg).catch(() => false)) return true
    if (Date.now() > deadline) {
      log(`timed out waiting for ${what}`)
      return false
    }
    await sleep(500)
  }
}

const listText = (page) => page.evaluate(() => document.querySelector('#place-results')?.parentElement?.innerText ?? '')

async function main() {
  mkdirSync(OUT, { recursive: true })
  const server = await ensureDevServer({ root: ROOT, port: PORT, log })
  const { browser, context, page } = await launchBrowser(VIEWPORT)
  page.setDefaultTimeout(120_000)
  const checks = {}
  const requests = []
  /** Requests left unanswered (`held`): a search in flight for as long as the step needs it. */
  const held = []
  let mode = 'blocked'
  try {
    await context.route(
      (u) => u.hostname === GEOCODER_HOST,
      (route) => {
        requests.push(route.request().url())
        log(`geocoder request #${requests.length} (${mode}): ${route.request().url()}`)
        if (mode === 'blocked') return route.abort('failed')
        if (mode === 'held') {
          held.push(route)
          return undefined
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify([{ display_name: 'Lagos, Lagos State, Nigeria', lat: '6.45', lon: '3.39' }]),
        })
      },
    )
    log(`open ${server.url}`)
    await page.goto(server.url, { waitUntil: 'load', timeout: 120_000 })
    await waitFor(page, appReady, null, 240_000, 'the app')
    await page.evaluate(() => window.__globe.getState().setAutoRotate(false))
    const relief = await waitFor(page, () => window.__globe.getState().basemap.relief === 'ready', null, 240_000, 'relief basemap')
    log(`relief basemap ready: ${relief}`)
    await page.screenshot({ path: join(OUT, `${TAG}-0-hud.png`) })

    // The legend's title row with every tier's label: no overflow of the 296 px panel, no wrap.
    const labels = [4, 5, 6, 7, 8].map((r) => `${cellWidthLabel(r)} cells`)
    const legend = await page.evaluate((texts) => {
      const fig = document.querySelector('figure[aria-labelledby="legend-title"]')
      if (!fig) return null
      const span = fig.querySelector('[title^="Width of a cell"]')
      const row = span?.parentElement
      const before = span?.textContent
      const out = []
      for (const t of texts) {
        span.textContent = t
        const s = span.getBoundingClientRect()
        const cap = row.querySelector('figcaption').getBoundingClientRect()
        const f = fig.getBoundingClientRect()
        out.push({ text: t, spanW: Math.round(s.width * 10) / 10, spanH: Math.round(s.height), capH: Math.round(cap.height), gap: Math.round((s.left - cap.right) * 10) / 10, rightInset: Math.round((f.right - s.right) * 10) / 10, figW: Math.round(f.width), rowOverflow: row.scrollWidth > row.clientWidth })
      }
      span.textContent = before
      return out
    }, labels)
    log(`legend title row: ${JSON.stringify(legend)}`)
    checks.legendFits =
      Array.isArray(legend) &&
      legend.every((l) => l.figW === 296 && !l.rowOverflow && l.gap >= 12 && l.rightInset >= 12 && l.spanH <= 18 && l.capH <= 18)

    // The zoom ladder (desktop only, `sm:flex`): one line per label, apart from each other and the rail.
    const ladder = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('.h-40 > div[aria-hidden="true"] > span')]
      if (!spans.length) return null
      const rail = document.querySelector('.h-40 > div.w-1\\.5')?.getBoundingClientRect()
      const panel = document.querySelector('.h-40')?.closest('.hud-panel')?.getBoundingClientRect()
      return spans.map((s) => {
        const r = s.getBoundingClientRect()
        return { text: s.textContent, w: Math.round(r.width * 10) / 10, h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), railLeft: rail ? Math.round(rail.left) : null, panelLeft: panel ? Math.round(panel.left) : null }
      })
    })
    log(`ladder labels: ${JSON.stringify(ladder)}`)
    if (VIEWPORT.width >= 640) {
      const sorted = (ladder ?? []).slice().sort((a, b) => a.top - b.top)
      checks.ladderFits =
        Array.isArray(ladder) &&
        ladder.length === 5 &&
        ladder.every((l) => l.h <= 14 && l.right <= l.railLeft && l.left >= l.panelLeft) &&
        sorted.every((l, i) => i === 0 || l.top >= sorted[i - 1].bottom)
    }

    // Type a term key by key: no request, the hint, never "No places match".
    const field = page.getByRole('combobox', { name: 'Search for a place' })
    await field.click()
    await field.pressSequentially('Lagos', { delay: 150 })
    await sleep(SETTLE_MS)
    const typed = await listText(page)
    log(`typed "Lagos": ${requests.length} geocoder requests; list: ${JSON.stringify(typed)}`)
    checks.typingSendsNothing = requests.length === 0
    checks.typingShowsHint = typed.includes(SEARCH_HINT) && !typed.includes('No places match')
    await page.screenshot({ path: join(OUT, `${TAG}-1-typed.png`) })

    // Enter: one request (aborted) → the error copy.
    await field.press('Enter')
    await waitFor(page, (e) => document.body.innerText.includes(e), SEARCH_ERROR, 60_000, 'the error copy')
    await sleep(SETTLE_MS)
    const failed = await listText(page)
    log(`Enter (blocked): ${requests.length} geocoder requests; list: ${JSON.stringify(failed)}`)
    checks.enterSendsOne = requests.length === 1
    checks.blockedShowsError = failed.includes(SEARCH_ERROR) && !failed.includes('No places match')
    await page.screenshot({ path: join(OUT, `${TAG}-2-blocked.png`) })

    // A new term: idle again, nothing sent; Enter → the second request, answered.
    mode = 'stubbed'
    await field.fill('Lagos, Nigeria')
    await sleep(SETTLE_MS)
    const retyped = await listText(page)
    checks.newTermIsIdle = requests.length === 1 && retyped.includes(SEARCH_HINT)
    await field.press('Enter')
    await waitFor(page, () => document.querySelectorAll('#place-results [role="option"]').length > 0 && document.body.innerText.includes('Lagos State'), null, 60_000, 'the stubbed result')
    await sleep(SETTLE_MS)
    const answered = await listText(page)
    log(`Enter (stubbed): ${requests.length} geocoder requests; list: ${JSON.stringify(answered)}`)
    checks.secondEnterSendsOne = requests.length === 2
    checks.resultListed = answered.includes('Lagos, Lagos State, Nigeria')
    await page.screenshot({ path: join(OUT, `${TAG}-3-results.png`) })

    // Escape after a submitted search clears the field in one press, and closes the list (owner
    // 2026-12-03, "Clear the field"; `searchState.ts` `escapeAction`).
    const fieldState = () =>
      page.evaluate(() => {
        const f = document.querySelector('input[role="combobox"]')
        return { value: f?.value, expanded: f?.getAttribute('aria-expanded'), focused: document.activeElement === f }
      })
    await field.press('Escape')
    await sleep(500)
    const afterEsc = await fieldState()
    log(`Escape after results: ${JSON.stringify(afterEsc)}`)
    checks.escapeClearsSubmitted = afterEsc.value === '' && afterEsc.expanded === 'false' && afterEsc.focused

    // While a search is in flight the keyboard footer does not offer Enter ("↵ to fly" was shown);
    // Escape clears the field then too.
    mode = 'held'
    await field.fill('Accra')
    await field.press('Enter')
    await waitFor(page, () => document.body.innerText.includes('Searching…'), null, 60_000, 'the pending search')
    await sleep(500)
    const pending = await listText(page)
    log(`pending search: ${requests.length} geocoder requests; list: ${JSON.stringify(pending)}`)
    checks.pendingFooterOffersNoEnter = pending.includes('Searching…') && !pending.includes('to fly') && !pending.includes('↵') && pending.includes('Esc')
    await page.screenshot({ path: join(OUT, `${TAG}-4-pending.png`) })
    await field.press('Escape')
    await sleep(500)
    const afterPendingEsc = await fieldState()
    log(`Escape while pending: ${JSON.stringify(afterPendingEsc)}`)
    checks.escapeClearsPending = afterPendingEsc.value === '' && afterPendingEsc.expanded === 'false'
  } finally {
    for (const r of held) await r.abort('failed').catch(() => {})
    await browser.close().catch(() => {})
    await server.stop()
  }
  for (const [k, v] of Object.entries(checks)) log(`  ${v ? 'ok  ' : 'FAIL'} ${k}`)
  const pass = Object.values(checks).length > 0 && Object.values(checks).every(Boolean)
  log(pass ? 'PASS' : 'FAIL')
  process.exit(pass ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
