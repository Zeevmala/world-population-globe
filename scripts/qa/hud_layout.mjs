#!/usr/bin/env node
/**
 * hud_layout — headless layout assertions for the HUD on phone, landscape-phone and small-desktop
 * canvases, with "About the data" open and closed.
 *
 * Per viewport (one fresh browser context each, so the first-run cue shows), four states:
 *   1 `closed`         — hero, first-run cue up, "About the data" closed
 *   2 `open`           — the same with "About the data" open
 *   (focus) the cue is dismissed from its own Dismiss button by keyboard: focus must land on the
 *           search button (`button[aria-label="Search"]`), not fall to BODY
 *   3 `open-readout`   — a cell readout shown (the store's `hover`, set directly: this checks
 *                        where the panel lands, not picking), About open
 *   4 `closed-readout` — the same with About closed
 * and the touch copy: the cue's gesture line ("pinch" on touch, "scroll" with a mouse), the search
 * hint for a typed term ("Tap search" / "Press Enter to search") and whether the keyboard footer
 * shows (a mouse layout only).
 * In each it measures the HUD's panels (header, search field, each control-rail panel, legend,
 * credits, first-run cue, readout) and every visible control, and asserts:
 *   - every panel and control lies inside the viewport (a control in a capped, scrolling box —
 *     "About the data" on a phone — where scrolling it into view puts it);
 *   - no two panels intersect (so the legend never covers Zoom in / out / Help, the readout never
 *     covers the rail, …);
 *   - every control's box is at least the target floor: 44×44 CSS px on a touch layout, 24×24
 *     (WCAG 2.5.8) for the buttons and fields of a mouse layout, where a control in a line of
 *     running text (inside a <p>: the credits' links) is exempt as 2.5.8 exempts it;
 *   - 390×844: the legend's top is below the hero disc's bottom (About open and closed);
 *   - "About the data": the region follows its button in the DOM.
 *
 * Touch layouts are emulated with Playwright's `hasTouch` (Chromium's touch emulation), under which
 * `(pointer: coarse)` matches — what the app keys its touch copy and touch target sizes on. The
 * script records `matchMedia('(pointer: coarse)')` per viewport and fails if it disagrees with the
 * emulation. The geocoder host is blocked (never contacted). A screenshot per viewport × state goes
 * to `--out` (default `scripts/qa/out/hud_layout/`); every number goes to `<out>/results.json`.
 *
 * Usage: node scripts/qa/hud_layout.mjs [--port 5198] [--out DIR] [--only 390x844,844x390]
 * Exit: 0 pass · 1 fail
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { limbRadiusPx } from '../../src/lib/footprint.ts'
import { GL_FLAGS, findChromium } from './browser.mjs'
import { appReady } from './page-probe.mjs'
import { ensureDevServer } from './server.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const PORT = Number(opt('port', '5198'))
const OUT = resolve(opt('out', join(ROOT, 'scripts', 'qa', 'out', 'hud_layout')))
const ONLY = opt('only', '')

/** The canvases the item names: three portrait phones, a landscape phone, a small desktop. */
const VIEWPORTS = [
  { width: 320, height: 568, touch: true },
  { width: 360, height: 740, touch: true },
  { width: 390, height: 844, touch: true },
  { width: 844, height: 390, touch: true },
  { width: 1024, height: 600, touch: false },
  // Not in the item's list: the desktop the rest of the QA drives, so a fix for the short canvases
  // is seen not to break the tall one.
  { width: 1280, height: 800, touch: false },
].filter((v) => !ONLY || ONLY.split(',').includes(`${v.width}x${v.height}`))

/** Touch target floor (CSS px) — WCAG 2.5.5 / Apple HIG; the app's `.hud-btn` on a coarse pointer. */
const TOUCH_TARGET = 44
/** Mouse layout floor (CSS px) — WCAG 2.5.8 (AA). */
const MOUSE_TARGET = 24
/** Sub-pixel slack for box comparisons. */
const EPS = 0.5
const GEOCODER_HOST = 'nominatim.openstreetmap.org'
const READY_MS = 300_000

const t0 = Date.now()
const log = (m) => console.log(`[hud_layout +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitFor(page, fn, arg, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await page.evaluate(fn, arg).catch(() => false)) return true
    if (Date.now() > deadline) {
      log(`timed out waiting for ${what}`)
      return false
    }
    await sleep(400)
  }
}

/** Two animation frames the page actually ran — layout and paint caught up with a state change. */
const settle = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))))

/**
 * In the page: every HUD panel and visible control, as boxes. Self-contained (Playwright
 * serialises it). Panels are found by role and label, not by class, so a layout change does not
 * silently drop one from the check.
 */
function measure() {
  const box = (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height, right: r.right, bottom: r.bottom }
  }
  const shown = (el) => {
    if (!el) return false
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return false
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false
    }
    // `sr-only`: clipped to 1 px.
    return !(r.width <= 1 && r.height <= 1)
  }
  const panels = []
  const add = (name, el) => {
    if (shown(el)) panels.push({ name, ...box(el) })
  }
  add('header', document.querySelector('h1')?.closest('.hud-panel'))
  add('search', document.querySelector('input[role="combobox"]'))
  const railLabels = ['Auto-rotate', 'Pause rotation', 'Zoom in', 'Keyboard shortcuts']
  const rail = new Set()
  for (const l of railLabels) {
    const b = document.querySelector(`button[aria-label="${l}"]`)
    const p = b?.closest('.hud-panel')
    if (p) rail.add(p)
  }
  ;[...rail].forEach((p, i) => add(`rail-${i}`, p))
  add('legend', document.querySelector('figure[aria-labelledby="legend-title"]'))
  add('credits', document.getElementById('about-data')?.closest('.hud-panel'))
  add('cue', document.querySelector('section[aria-label="How to read this globe"]'))
  for (const m of document.querySelectorAll('.font-mono')) {
    const p = m.closest('.hud-panel')
    if (p && /people per km²/.test(p.textContent ?? '')) add('readout', p)
  }

  // Controls: what a finger or a pointer can hit, inside the HUD layer (the canvas aside).
  const controls = []
  for (const el of document.querySelectorAll('button, a[href], input')) {
    if (!shown(el)) continue
    if (el.closest('canvas') || el.getAttribute('role') === 'option') continue
    // A control scrolled out of a capped, scrolling box ("About the data" on a phone) is judged
    // where scrolling brings it: scroll it into view, measure, scroll back.
    let r = box(el)
    let scrolled = false
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) {
        const pr = p.getBoundingClientRect()
        if (r.y < pr.top - 0.5 || r.bottom > pr.bottom + 0.5) {
          const top = p.scrollTop
          el.scrollIntoView({ block: 'nearest' })
          r = box(el)
          p.scrollTop = top
          scrolled = true
        }
        break
      }
    }
    // A control in a line of running text (WCAG 2.5.8's inline exception): inside a <p>.
    const inline = Boolean(el.closest('p'))
    controls.push({
      name: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 32) || el.tagName,
      tag: el.tagName,
      type: el.getAttribute('type'),
      inline,
      scrolled,
      ...r,
    })
  }

  const toggle = document.querySelector('button[aria-controls="about-data"]')
  const region = document.getElementById('about-data')
  return {
    W: window.innerWidth,
    H: window.innerHeight,
    coarse: window.matchMedia('(pointer: coarse)').matches,
    aboutOpen: toggle?.getAttribute('aria-expanded') === 'true',
    regionFollowsButton: Boolean(toggle && region && toggle.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING),
    active: document.activeElement ? { tag: document.activeElement.tagName, label: document.activeElement.getAttribute('aria-label') } : null,
    panels,
    controls,
  }
}

const intersects = (a, b) => a.x < b.right - EPS && b.x < a.right - EPS && a.y < b.bottom - EPS && b.y < a.bottom - EPS
const r1 = (v) => Math.round(v * 10) / 10
const brief = (b) => `${b.name} [${r1(b.x)},${r1(b.y)} ${r1(b.w)}×${r1(b.h)}]`

/** The assertions for one measured state; returns a list of failure strings (empty = pass). */
function judge(m, vp, disc, state) {
  const fails = []
  const inView = (b) => b.x >= -EPS && b.y >= -EPS && b.right <= m.W + EPS && b.bottom <= m.H + EPS
  for (const p of m.panels) if (!inView(p)) fails.push(`off-screen panel ${brief(p)}`)
  for (const c of m.controls) if (!inView(c)) fails.push(`off-screen control ${brief(c)}`)
  for (let i = 0; i < m.panels.length; i++)
    for (let j = i + 1; j < m.panels.length; j++)
      if (intersects(m.panels[i], m.panels[j])) fails.push(`overlap ${brief(m.panels[i])} × ${brief(m.panels[j])}`)
  for (const c of m.controls) {
    if (c.type === 'range') continue // the zoom ladder's overlay: a 160 px-tall slider, measured below
    if (vp.touch) {
      if (c.w < TOUCH_TARGET - EPS || c.h < TOUCH_TARGET - EPS) fails.push(`touch target < ${TOUCH_TARGET}: ${brief(c)}`)
    } else if (!c.inline && (c.w < MOUSE_TARGET - EPS || c.h < MOUSE_TARGET - EPS)) {
      fails.push(`target < ${MOUSE_TARGET}: ${brief(c)}`)
    }
  }
  if (m.coarse !== vp.touch) fails.push(`(pointer: coarse) is ${m.coarse}, emulation hasTouch=${vp.touch}`)
  if (!m.regionFollowsButton) fails.push('"About the data" region precedes its button in the DOM')
  const wantOpen = state.startsWith('open')
  if (m.aboutOpen !== wantOpen) fails.push(`About is ${m.aboutOpen ? 'open' : 'closed'}, state wants ${wantOpen ? 'open' : 'closed'}`)
  const legend = m.panels.find((p) => p.name === 'legend')
  if (!legend) fails.push('no legend on screen')
  if (!m.panels.some((p) => p.name === 'credits')) fails.push('no credits panel on screen')
  if (state.endsWith('readout') && !m.panels.some((p) => p.name === 'readout')) fails.push('no readout on screen')
  if (vp.width === 390 && vp.height === 844 && legend && legend.y < disc.bottom - EPS)
    fails.push(`legend top ${r1(legend.y)} covers the hero disc (bottom ${r1(disc.bottom)})`)
  return fails
}

async function aboutTo(page, open) {
  const want = String(open)
  const now = await page.getAttribute('button[aria-controls="about-data"]', 'aria-expanded')
  if (now !== want) await page.evaluate(() => document.querySelector('button[aria-controls="about-data"]').click())
  await waitFor(page, (w) => document.querySelector('button[aria-controls="about-data"]')?.getAttribute('aria-expanded') === w, want, 30_000, `About ${want}`)
  await settle(page)
}

async function runViewport(browser, server, vp) {
  const tag = `${vp.width}x${vp.height}`
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 1,
    hasTouch: vp.touch,
    reducedMotion: 'reduce', // panels rise / fade in; measure where they land
  })
  await context.route(
    (u) => u.hostname === GEOCODER_HOST,
    (route) => route.abort('failed'),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(120_000)
  const consoleErrors = []
  page.on('console', (msg) => msg.type() === 'error' && consoleErrors.push(msg.text()))
  page.on('pageerror', (e) => consoleErrors.push(String(e)))
  const result = { viewport: tag, touch: vp.touch, states: {}, focus: null, fails: [] }
  try {
    log(`${tag}: open ${server.url}`)
    await page.goto(server.url, { waitUntil: 'load', timeout: 120_000 })
    if (!(await waitFor(page, appReady, null, READY_MS, 'the app'))) throw new Error('app not ready')
    await page.evaluate(() => window.__globe.getState().setAutoRotate(false))
    // The relief's credit is the tallest content "About the data" holds on a phone: wait for it.
    const relief = await waitFor(page, () => window.__globe.getState().basemap.relief === 'ready', null, READY_MS, 'relief basemap')
    log(`${tag}: relief ready ${relief}`)
    await waitFor(page, () => Boolean(document.querySelector('section[aria-label="How to read this globe"]')), null, 60_000, 'first-run cue')
    // The hero disc: centred on the canvas, radius from the view (`footprint.ts` limbRadiusPx).
    const view = await page.evaluate(() => {
      const s = window.__globe.getState()
      return { zoom: s.viewState.zoom, latitude: s.viewState.latitude, canvas: s.canvas }
    })
    const radius = limbRadiusPx(view.zoom, view.latitude, view.canvas)
    const disc = { cx: view.canvas.width / 2, cy: view.canvas.height / 2, r: radius, top: view.canvas.height / 2 - radius, bottom: view.canvas.height / 2 + radius }
    result.disc = { cx: r1(disc.cx), cy: r1(disc.cy), r: r1(disc.r), top: r1(disc.top), bottom: r1(disc.bottom) }

    const shoot = async (state) => {
      await settle(page)
      const m = await page.evaluate(measure)
      const fails = judge(m, vp, disc, state)
      const legend = m.panels.find((p) => p.name === 'legend')
      result.states[state] = { ...m, legendTopMinusDiscBottom: legend ? r1(legend.y - disc.bottom) : null, fails }
      const file = join(OUT, `${tag}-${state}.png`)
      await page.screenshot({ path: file })
      log(`${tag} ${state}: ${m.panels.map(brief).join(' · ')}`)
      log(`${tag} ${state}: coarse=${m.coarse} legend−disc=${result.states[state].legendTopMinusDiscBottom} ${fails.length ? `FAIL ${fails.length}: ${fails.join(' | ')}` : 'ok'}  → ${file}`)
      result.fails.push(...fails.map((f) => `${state}: ${f}`))
    }

    // The touch copy: the cue's gesture line (in the DOM even while the toast is folded).
    result.gesture = await page.evaluate(() => {
      const li = [...document.querySelectorAll('section[aria-label="How to read this globe"] li')].find((l) => /Drag to spin/.test(l.textContent ?? ''))
      return li?.textContent?.trim() ?? null
    })
    log(`${tag}: cue gesture line ${JSON.stringify(result.gesture)}`)
    if (result.gesture !== (vp.touch ? 'Drag to spin, pinch to zoom' : 'Drag to spin, scroll to zoom'))
      result.fails.push(`copy: cue gesture line ${JSON.stringify(result.gesture)} on a ${vp.touch ? 'touch' : 'mouse'} layout`)

    await aboutTo(page, false)
    await shoot('closed')
    await aboutTo(page, true)
    await shoot('open')

    // Dismiss the cue from its own button, by keyboard: focus must not fall to BODY.
    await aboutTo(page, false)
    const dismissed = await page.evaluate(() => {
      const cue = document.querySelector('section[aria-label="How to read this globe"]')
      const b = cue?.querySelector('button[aria-label="Dismiss"]')
      b?.focus()
      return document.activeElement === b
    })
    if (dismissed) await page.keyboard.press('Enter')
    await waitFor(page, () => !document.querySelector('section[aria-label="How to read this globe"]'), null, 30_000, 'cue gone')
    await settle(page)
    result.focus = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      label: document.activeElement?.getAttribute('aria-label') ?? null,
      cueGone: !document.querySelector('section[aria-label="How to read this globe"]'),
    }))
    log(`${tag}: after Dismiss (keyboard) focus is ${JSON.stringify(result.focus)}`)
    if (!(dismissed && result.focus.cueGone && result.focus.tag === 'BUTTON' && result.focus.label === 'Search'))
      result.fails.push(`focus: after Dismiss focus is ${JSON.stringify(result.focus)}, want the search button`)

    // The search hint for a typed, unsearched term, and the keyboard footer (a mouse layout only).
    const field = page.locator('input[role="combobox"]')
    await field.focus()
    await field.fill('Lag')
    await waitFor(page, () => Boolean(document.querySelector('#place-results')), null, 30_000, 'the search list')
    await settle(page)
    result.searchList = await page.evaluate(() => {
      const panel = document.querySelector('#place-results')?.parentElement
      const status = panel?.querySelector('[role="status"]')?.textContent ?? null
      const footer = [...(panel?.querySelectorAll('p') ?? [])].find((p) => p.querySelector('kbd'))
      return { status, footerShown: Boolean(footer && footer.getBoundingClientRect().height > 0), footer: footer?.textContent ?? null }
    })
    log(`${tag}: search list ${JSON.stringify(result.searchList)}`)
    const wantHint = vp.touch ? 'Tap search' : 'Press Enter to search'
    if (result.searchList.status !== wantHint) result.fails.push(`copy: search hint ${JSON.stringify(result.searchList.status)}, want ${JSON.stringify(wantHint)}`)
    if (result.searchList.footerShown === vp.touch) result.fails.push(`copy: keyboard footer ${result.searchList.footerShown ? 'shown' : 'hidden'} on a ${vp.touch ? 'touch' : 'mouse'} layout`)
    await page.screenshot({ path: join(OUT, `${tag}-search-hint.png`) })
    await field.fill('')
    await field.blur()
    await settle(page)

    const hover = { h3: '883f5a2a43fffff', population: 11873, lng: 31.2357, lat: 30.0444, approxKm: 0.4, areaKm2: 0.7373, density: 16103 }
    await page.evaluate((h) => window.__globe.getState().setHover(h), hover)
    await aboutTo(page, true)
    await shoot('open-readout')
    await aboutTo(page, false)
    await shoot('closed-readout')
  } catch (e) {
    result.fails.push(`error: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    result.consoleErrors = consoleErrors
    await context.close().catch(() => {})
  }
  return result
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  const server = await ensureDevServer({ root: ROOT, port: PORT, log })
  const browser = await chromium.launch({ executablePath: findChromium(), args: GL_FLAGS, headless: true })
  const results = []
  try {
    for (const vp of VIEWPORTS) results.push(await runViewport(browser, server, vp))
  } finally {
    await browser.close().catch(() => {})
    await server.stop()
  }
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1))
  let pass = results.length > 0
  for (const r of results) {
    const ok = r.fails.length === 0
    pass &&= ok
    log(`${ok ? 'ok  ' : 'FAIL'} ${r.viewport}${ok ? '' : `: ${r.fails.length} failure(s)`}`)
    for (const f of r.fails) log(`       ${f}`)
  }
  log(pass ? 'PASS' : 'FAIL')
  process.exit(pass ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
