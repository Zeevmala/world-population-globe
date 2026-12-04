#!/usr/bin/env node
/**
 * keyboard_cell — headless check of the keyboard route to a cell's value (WCAG 2.1.1).
 *
 * On one page, with the idle spin on as a first visit has it:
 *  1. Tab reaches the globe first, as one control with a role and an accessible name, and deck's
 *     own event root is no longer a Tab stop; the reticle shows under that keyboard focus.
 *  2. While the globe spins, nothing is announced (the live region stays empty).
 *  3. Arrow keys move the view (and stop the spin).
 *  4. At a city on a whole tier, the same city on a tiled one (r7 / r8) and open ocean: after the
 *     view settles the live region's text changes, and equals the hover readout's words at the
 *     screen centre — the hover's HoverInfo run through the panel's formatter
 *     (`src/lib/cellReadout.ts`) — and the visible panel prints those words; over the ocean, no
 *     hover and "No population here".
 *  4b. A sweep of 13 places over every tier (overview … r8, z1.7–10, the antimeridian, high
 *     latitudes, ocean): the live region equals a REAL pointer hover at the canvas centre at
 *     every one — fails on any mismatch — and the readout panel shows the announced cell for a
 *     sighted keyboard user; that readout goes when focus leaves the globe.
 *  5. A pointer user: a click on the canvas takes focus off the control; the reticle hides, the
 *     live region empties, and a later arrow pan announces nothing.
 *  6. "/" still focuses the search field, and arrows typed there do not move the globe.
 *  7. Captures of the reticle over dark sea, relief and bright columns (`--out`), to LOOK at.
 *
 * Every wait is on app state, bounded by wall clock (SwiftShader frames take seconds).
 *
 * Usage: node scripts/qa/keyboard_cell.mjs [--width 1280 --height 800] [--port 5196] [--out DIR]
 * Exit: 0 pass · 1 fail
 */
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NO_POPULATION, cellAnnouncement, cellReadout } from '../../src/lib/cellReadout.ts'
import { launchBrowser } from './browser.mjs'
import { appReady } from './page-probe.mjs'
import { ensureDevServer } from './server.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const PORT = Number(opt('port', '5196'))
const VIEWPORT = { width: Number(opt('width', '1280')), height: Number(opt('height', '800')) }
const OUT = resolve(opt('out', join(ROOT, 'scripts', 'qa', 'out', 'keyboard_cell')))
const TAG = `${VIEWPORT.width}x${VIEWPORT.height}`
const NAME = 'World population globe'

const t0 = Date.now()
const log = (m) => console.log(`[keyboard_cell ${TAG} +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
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

const liveText = (page) => page.evaluate(() => document.querySelector('[data-globe-readout]')?.textContent ?? null)
const view = (page) =>
  page.evaluate(() => {
    const s = window.__globe.getState()
    return { ...s.viewState, autoRotate: s.autoRotate, activeLod: s.activeLod }
  })
const focusInfo = (page) =>
  page.evaluate(() => {
    const a = document.activeElement
    const reticle = document.querySelector('.globe-reticle')
    return {
      tag: a?.tagName,
      role: a?.getAttribute('role') ?? null,
      label: a?.getAttribute('aria-label') ?? null,
      reticle: reticle ? getComputedStyle(reticle).display : null,
      eventsTabIndex: document.querySelector('.deck-events-root')?.tabIndex ?? null,
    }
  })

/** The view has settled: no flight, no spin, and the drawn tier's data is in for this view. */
function settled() {
  const s = window.__globe.getState()
  if (s.flyTarget || s.autoRotate || !s.activeLod) return false
  const set = s.tiles[s.activeLod]
  return !set || set.status === 'ready'
}

/** Tab (or Shift+Tab) from wherever focus is until the globe control has it (≤ 40 presses); the presses taken. */
async function tabToGlobe(page, key = 'Tab') {
  for (let i = 1; i <= 40; i++) {
    await page.keyboard.press(key)
    if ((await focusInfo(page)).role === 'application') return i
  }
  return -1
}

/** Wait until the live region holds a non-empty text that differs from `before` and is stable over two polls. */
async function waitAnnouncement(page, before, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let last = null
  for (;;) {
    const ok = await page.evaluate(settled).catch(() => false)
    const text = await liveText(page)
    if (ok && text && (before === null || text !== before) && text === last) return text
    last = text
    if (Date.now() > deadline) return null
    await sleep(1500)
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  const server = await ensureDevServer({ root: ROOT, port: PORT, log })
  const { browser, page } = await launchBrowser(VIEWPORT)
  page.setDefaultTimeout(120_000)
  const checks = {}
  const C = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 }
  try {
    log(`open ${server.url}`)
    await page.goto(server.url, { waitUntil: 'load', timeout: 120_000 })
    await waitFor(page, appReady, null, 240_000, 'the app')
    await waitFor(page, () => window.__globe.getState().activeLod !== null, null, 120_000, 'the first tier drawn')

    // 1. The first Tab stop is the globe, named; deck's event root is out of the tab order.
    const tabs = await tabToGlobe(page)
    const named = await page.getByRole('application', { name: NAME }).evaluate((el) => el === document.activeElement).catch(() => false)
    const f1 = await focusInfo(page)
    log(`Tab presses to the globe: ${tabs}; focus ${JSON.stringify(f1)}; getByRole('application', { name: '${NAME}' }) focused: ${named}`)
    checks.tabReachesNamedGlobe = tabs === 1 && named && f1.label === NAME
    checks.deckRootNotATabStop = f1.eventsTabIndex === -1
    checks.reticleUnderKeyboardFocus = f1.reticle === 'block'

    // 2. Spinning: nothing announced, however long it spins.
    const spin0 = await view(page)
    const heard = new Set()
    const spinStart = Date.now()
    for (;;) {
      const t = await liveText(page)
      if (t) heard.add(t)
      const v = await view(page)
      const turned = Math.abs(((v.longitude - spin0.longitude + 540) % 360) - 180)
      if ((Date.now() - spinStart > 6000 && turned >= 2) || Date.now() - spinStart > 120_000) {
        log(`spinning: autoRotate ${spin0.autoRotate} → ${v.autoRotate}, turned ${turned.toFixed(1)}° in ${((Date.now() - spinStart) / 1000).toFixed(1)} s; heard ${JSON.stringify([...heard])}`)
        checks.silentWhileSpinning = spin0.autoRotate && v.autoRotate && turned >= 2 && heard.size === 0
        break
      }
      await sleep(250)
    }
    await page.screenshot({ path: join(OUT, `${TAG}-0-spinning.png`) })

    // 3. Arrows move the view, and stop the spin.
    const a0 = await view(page)
    await page.keyboard.press('ArrowRight')
    const a1 = await view(page)
    await page.keyboard.press('ArrowUp')
    const a2 = await view(page)
    log(`ArrowRight: lng ${a0.longitude.toFixed(3)} → ${a1.longitude.toFixed(3)} (autoRotate ${a1.autoRotate}); ArrowUp: lat ${a1.latitude.toFixed(3)} → ${a2.latitude.toFixed(3)}`)
    checks.arrowsMoveTheView = !a1.autoRotate && a2.latitude > a1.latitude && a1.longitude !== a0.longitude
    const first = await waitAnnouncement(page, '', 120_000)
    log(`announced after the arrows: ${JSON.stringify(first)}`)
    checks.announcesAfterSettle = Boolean(first)

    // 4. The announcement equals the hover readout at the screen centre.
    const places = [
      { name: 'delhi-whole', lng: 77.21, lat: 28.61, zoom: 5.9, tiled: false },
      { name: 'delhi-tiled', lng: 77.21, lat: 28.61, zoom: 8.4, tiled: true },
      { name: 'ocean', lng: -140, lat: 0, zoom: 5, tiled: null },
    ]
    let before = first
    for (const p of places) {
      await page.mouse.move(2, 2)
      await page.evaluate(({ lng, lat, zoom }) => {
        const s = window.__globe.getState()
        s.setHover(null)
        s.setViewState({ ...s.viewState, longitude: lng, latitude: lat, zoom })
      }, p)
      await page.keyboard.press('ArrowLeft') // a keyboard move to settle from
      const text = await waitAnnouncement(page, before, 240_000)
      const lod = (await view(page)).activeLod
      log(`${p.name}: tier ${lod}; announced ${JSON.stringify(text)}`)
      // The pointer's own readout, not the one the keyboard put in the panel.
      await page.evaluate(() => window.__globe.getState().setHover(null))
      await page.mouse.move(C.x + 3, C.y + 3)
      await page.mouse.move(C.x, C.y)
      if (p.tiled !== null) {
        await waitFor(page, () => window.__globe.getState().hover !== null, null, 60_000, 'the hover readout')
        const hover = await page.evaluate(() => window.__globe.getState().hover)
        const expected = hover ? cellAnnouncement(hover) : null
        const r = hover ? cellReadout(hover) : null
        const panel = await page.evaluate(() =>
          [...document.querySelectorAll('.hud-panel.w-56')].filter((e) => e.offsetParent !== null).map((e) => e.innerText).join('\n'),
        )
        const panelHasWords = Boolean(r) && [r.people, r.density, r.area, r.place].every((w) => panel.includes(w))
        log(`${p.name}: hover ${hover?.h3} → ${JSON.stringify(expected)}; panel ${JSON.stringify(panel)}`)
        checks[`${p.name}:tier`] = ['r7', 'r8'].includes(lod) === p.tiled
        checks[`${p.name}:changedAfterSettle`] = Boolean(text) && text !== before
        checks[`${p.name}:equalsHoverReadout`] = Boolean(text) && text === expected
        checks[`${p.name}:panelPrintsTheseWords`] = panelHasWords
      } else {
        await sleep(4000)
        const hover = await page.evaluate(() => window.__globe.getState().hover)
        log(`${p.name}: hover ${JSON.stringify(hover)}`)
        checks[`${p.name}:noPopulation`] = text === NO_POPULATION && hover === null
      }
      await page.screenshot({ path: join(OUT, `${TAG}-1-${p.name}.png`) })
      before = text ?? before
    }

    // 4b. Across every tier: at ≥ 12 places the live region equals a real pointer hover at the
    // canvas centre — the cell DRAWN under the reticle. On `_GlobeView` the drawn position differs
    // from the JS projection by several px from ~z9 (docs/architecture.md), so a geographic lookup
    // of the view centre names a neighbour there; this is the check that would have caught it.
    const SWEEP = [
      { name: 'tokyo-overview', lat: 35.68, lng: 139.7, zoom: 1.7 },
      { name: 'newyork-overview', lat: 40.71, lng: -74.0, zoom: 2.6 },
      { name: 'lagos-r5', lat: 6.45, lng: 3.39, zoom: 4.6 },
      { name: 'cairo-mid', lat: 30.05, lng: 31.25, zoom: 6.2 },
      { name: 'jakarta-r7', lat: -6.2, lng: 106.8, zoom: 7.6 },
      { name: 'delhi-r8-z9', lat: 28.6, lng: 77.2, zoom: 9 },
      { name: 'rural-up-r8-z9', lat: 26.0, lng: 80.5, zoom: 9 },
      { name: 'saopaulo-r8', lat: -23.55, lng: -46.63, zoom: 9.5 },
      { name: 'delhi-r8-z10', lat: 28.6, lng: 77.2, zoom: 10 },
      { name: 'fiji-antimeridian', lat: -16.8, lng: 179.95, zoom: 7.2 },
      { name: 'tromso-high-lat', lat: 69.65, lng: 18.96, zoom: 9 },
      { name: 'murmansk-high-lat', lat: 68.97, lng: 33.08, zoom: 6 },
      { name: 'pacific-ocean', lat: 0, lng: -140, zoom: 5.5 },
    ]
    const rows = []
    for (const p of SWEEP) {
      // Off to a corner, and drop whatever the pointer hovered there (zoomed in, the corner is globe too).
      await page.mouse.move(2, 2)
      await page.evaluate(({ lng, lat, zoom }) => {
        const s = window.__globe.getState()
        s.setHover(null)
        s.setViewState({ ...s.viewState, longitude: lng, latitude: lat, zoom })
      }, p)
      // A keyboard move there and back: the settle follows a key press.
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowRight')
      await sleep(2500) // let the tier selection and tile streams see the new view before polling for "settled"
      const text = await waitAnnouncement(page, null, 240_000)
      const lod = (await view(page)).activeLod
      // A sighted keyboard user's readout: the panel shows the announced cell.
      const kbd = await page.evaluate(() => {
        const hover = window.__globe.getState().hover
        const panel = [...document.querySelectorAll('.hud-panel.w-56')].filter((e) => e.offsetParent !== null).map((e) => e.innerText).join('\n')
        return { hover, panel }
      })
      const kr = kbd.hover ? cellReadout(kbd.hover) : null
      const panelOk = text === NO_POPULATION ? kbd.hover === null : Boolean(kr) && cellAnnouncement(kbd.hover) === text && [kr.people, kr.density, kr.area, kr.place].every((w) => kbd.panel.includes(w))
      // The pointer's own readout: clear the store's (the keyboard's may be shown), then hover the centre.
      await page.evaluate(() => window.__globe.getState().setHover(null))
      await page.mouse.move(C.x + 3, C.y + 3)
      await page.mouse.move(C.x, C.y)
      const got = await waitFor(page, () => window.__globe.getState().hover !== null, null, 8_000, `${p.name} hover (none over an empty cell)`)
      const hover = got ? await page.evaluate(() => window.__globe.getState().hover) : null
      const pointer = hover ? cellAnnouncement(hover) : NO_POPULATION
      const ok = Boolean(text) && text === pointer
      rows.push({ place: p.name, zoom: p.zoom, tier: lod, keyboard: text, pointer, hoverH3: hover?.h3 ?? null, ok, panelOk })
      log(`${ok ? 'same ' : 'DIFF '} ${p.name} z${p.zoom} ${lod}: live ${JSON.stringify(text)} · pointer ${hover?.h3 ?? '-'} ${JSON.stringify(pointer)} · keyboard panel ${panelOk ? 'shows it' : `WRONG ${JSON.stringify(kbd.panel)}`}`)
    }
    const agree = rows.filter((r) => r.ok).length
    log(`keyboard == pointer at the centre: ${agree}/${rows.length}; tiers ${JSON.stringify([...new Set(rows.map((r) => r.tier))])}`)
    checks.sweepCoversEveryTier = ['overview', 'r5', 'mid', 'r7', 'r8'].every((t) => rows.some((r) => r.tier === t))
    checks.sweepKeyboardEqualsPointer = rows.length >= 12 && agree === rows.length
    checks.sweepPanelShowsKeyboardCell = rows.every((r) => r.panelOk)
    await page.mouse.move(2, 2)

    // The keyboard's readout goes when focus leaves the globe (the pointer is off the globe here).
    await page.evaluate(() => {
      const s = window.__globe.getState()
      s.setHover(null)
      s.setViewState({ ...s.viewState, longitude: 31.25, latitude: 30.05, zoom: 6.2 })
    })
    await page.keyboard.press('ArrowUp')
    await sleep(2500)
    await waitAnnouncement(page, null, 240_000)
    const shownBefore = await page.evaluate(() => window.__globe.getState().hover?.h3 ?? null)
    await page.keyboard.press('/')
    await sleep(800)
    const shownAfter = await page.evaluate(() => window.__globe.getState().hover?.h3 ?? null)
    log(`keyboard readout ${shownBefore} → after focus leaves ${shownAfter}`)
    checks.readoutClearsOnBlur = shownBefore !== null && shownAfter === null
    await page.keyboard.press('Escape')
    await tabToGlobe(page, 'Shift+Tab')

    // 5. A pointer user: a click focuses deck's event root, not the control.
    await page.mouse.click(C.x, C.y)
    await sleep(500)
    const f5 = await focusInfo(page)
    const cleared = await waitFor(page, () => document.querySelector('[data-globe-readout]')?.textContent === '', null, 10_000, 'the live region to empty')
    const p0 = await view(page)
    await page.keyboard.press('ArrowDown')
    const p1 = await view(page)
    await waitFor(page, settled, null, 120_000, 'the view to settle after a pointer-focus pan')
    await sleep(3000)
    const afterPointer = await liveText(page)
    log(`pointer focus: ${JSON.stringify(f5)}; live region emptied ${cleared}; ArrowDown lat ${p0.latitude.toFixed(3)} → ${p1.latitude.toFixed(3)}; live ${JSON.stringify(afterPointer)}`)
    checks.pointerHidesReticle = f5.role !== 'application' && f5.reticle === 'none'
    checks.pointerHearsNothing = cleared && p1.latitude < p0.latitude && afterPointer === ''

    // 6. "/" still focuses the search; arrows typed there leave the globe alone.
    await tabToGlobe(page)
    await page.keyboard.press('/')
    const f6 = await focusInfo(page)
    const s0 = await view(page)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('-')
    await sleep(800)
    const s1 = await view(page)
    log(`"/" → ${JSON.stringify(f6)}; view in the field ${JSON.stringify([s0.longitude, s0.latitude, s0.zoom])} → ${JSON.stringify([s1.longitude, s1.latitude, s1.zoom])}`)
    checks.slashFocusesSearch = f6.tag === 'INPUT' && f6.label === 'Search for a place'
    checks.fieldKeysLeaveGlobe = s0.longitude === s1.longitude && s0.latitude === s1.latitude && s0.zoom === s1.zoom
    await page.keyboard.press('Escape')
    await page.locator('input[role="combobox"]').fill('') // the "-" typed above, out of the captures

    // 7. The reticle over dark sea, the relief and bright columns — captures to look at.
    // From the search field, the globe is the previous Tab stop.
    const back = await tabToGlobe(page, 'Shift+Tab')
    log(`Shift+Tab presses from the search field back to the globe: ${back}`)
    checks.shiftTabFromSearchReachesGlobe = back === 1
    await waitFor(page, () => window.__globe.getState().basemap.relief === 'ready', null, 240_000, 'relief basemap')
    const shots = [
      { name: 'sea', lng: -150, lat: -10, zoom: 4.2 },
      { name: 'relief', lng: 86, lat: 33, zoom: 5.2 },
      { name: 'columns', lng: 77.21, lat: 28.61, zoom: 6.2 },
    ]
    for (const s of shots) {
      await page.evaluate(({ lng, lat, zoom }) => {
        const st = window.__globe.getState()
        st.setViewState({ ...st.viewState, longitude: lng, latitude: lat, zoom })
      }, s)
      await waitFor(page, settled, null, 240_000, `${s.name} settled`)
      await sleep(3000)
      const f = await focusInfo(page)
      await page.screenshot({ path: join(OUT, `${TAG}-2-reticle-${s.name}.png`) })
      await page.screenshot({ path: join(OUT, `${TAG}-2-reticle-${s.name}-crop.png`), clip: { x: C.x - 60, y: C.y - 60, width: 120, height: 120 } })
      log(`reticle over ${s.name}: ${JSON.stringify(f)}`)
      checks[`reticle:${s.name}`] = f.reticle === 'block'
    }
  } finally {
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
