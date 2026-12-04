#!/usr/bin/env node
/**
 * limb_qa — headless measure of the basemap's limb shading (`src/lib/limbShade.ts`,
 * `src/layers/limbShadeExtension.ts`). Not part of the gate.
 *
 * At the hero view of each CANVAS (`src/lib/hero.ts`), with every layer but the relief (and
 * its detail cells) filtered out, the canvas is captured twice: with the shading held off
 * (the DEV handle `__limbShade`, strength 0 — today's render) and as the app draws it. Land is
 * classified on the unshaded capture (Y ≥ LAND_MIN_Y, the encoder's land bound,
 * `scripts/texture/encode_relief.py`), so darkening the limb cannot move a pixel out of the
 * land class. Printed per canvas, for both captures:
 *   - mean relative luminance of land in the centre (ρ < CENTRE_RHO of the limb radius) and in
 *     the outer 10 % of the disc (0.9 ≤ ρ < 1), and how far the ring sits below the centre;
 *   - the shading alone: ring land luminance shaded ÷ unshaded, same pixels;
 *   - brighter: pixels where any channel of the shaded capture exceeds the unshaded one.
 * Pass: shaded ring 25–50 % below the shaded centre (`specs/TODO.md`, "Limb shading on the
 * sphere", Accept (c)), and no pixel brighter. With `--shots <dir>` it also writes the full
 * frames (every layer) at the hero and at zoom 6 for a person to look at.
 *
 * Usage: node scripts/qa/limb_qa.mjs [--port 5199] [--shots <dir>]
 * Never run it beside another headless run, or while the tree is being edited (the dev
 * server reloads on file changes). Exit: 0 pass · 1 fail.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { relativeLuminance } from '../../src/lib/colorRamp.ts'
import { limbRadiusPx } from '../../src/lib/footprint.ts'
import { HERO_CENTER, heroZoom } from '../../src/lib/hero.ts'
import { launchBrowser } from './browser.mjs'
import { appReady, setCamera } from './page-probe.mjs'
import { decodePng } from './png.mjs'
import { ensureDevServer } from './server.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, def = null) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const PORT = Number(opt('port', '5199'))
const SHOTS = opt('shots')

const CANVASES = [
  { id: 'desktop', width: 1280, height: 800 },
  { id: 'phone', width: 390, height: 844 },
]
/** A city-zoom view for the look: zoom 6 over the Alps (relief, columns, the outline fading). */
const Z6 = { longitude: 9, latitude: 46, zoom: 6 }
const LAND_MIN_Y = 0.0145
const CENTRE_RHO = 0.25
const RING = [0.9, 1]
const BAND = [0.25, 0.5]

const t0 = Date.now()
const log = (m) => console.log(`[limb_qa +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const INTRO_KEY = readFileSync(join(ROOT, 'src', 'App.tsx'), 'utf8').match(/const INTRO_KEY = '([^']+)'/)[1]
const CANVAS_ONLY_CSS = `
  html, body { background: #000 !important; }
  body * { visibility: hidden !important; }
  canvas { visibility: visible !important; }
`

async function frames(page, n) {
  for (let i = 0; i < n; i++) await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())))
}

async function capture(page, name, canvasOnly = true) {
  const style = canvasOnly ? await page.addStyleTag({ content: CANVAS_ONLY_CSS }) : null
  await frames(page, 3)
  const buf = await page.screenshot({ type: 'png' })
  if (style) await style.evaluate((el) => el.remove())
  if (SHOTS) writeFileSync(join(SHOTS, name), buf)
  return decodePng(buf)
}

/** Hold the shading at `strength` (null: the app's own). False when this build has no handle. */
const holdShade = (page, strength) =>
  page.evaluate((s) => {
    const h = window.__limbShade
    if (!h) return false
    h.strength = s
    window.__deck.redraw('limb_qa')
    return true
  }, strength)

const reliefOnly = (page, on) =>
  page.evaluate((only) => {
    window.__deck.setProps({ layerFilter: only ? ({ layer }) => layer.id.startsWith('earth-relief') : null })
  }, on)

async function waitRelief(page) {
  for (let i = 0; ; i++) {
    const st = await page.evaluate(() => {
      const s = window.__globe.getState()
      return { relief: s.basemap.relief, layer: (window.__deck.props.layers || []).some((l) => l && l.id === 'earth-relief') }
    })
    if (st.relief === 'ready' && st.layer) return
    if (st.relief === 'failed') throw new Error('relief texture failed to load')
    if (i > 300) throw new Error(`relief never ready (${JSON.stringify(st)})`)
    await sleep(1000)
  }
}

function stats(off, on, canvas, radius) {
  const cx = canvas.width / 2
  const cy = canvas.height / 2
  const acc = { cOff: 0, cOn: 0, cN: 0, rOff: 0, rOn: 0, rN: 0, brighter: 0, disc: 0 }
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const i = (y * off.width + x) * off.channels
      const a = [off.data[i], off.data[i + 1], off.data[i + 2]]
      const b = [on.data[i], on.data[i + 1], on.data[i + 2]]
      if (b[0] > a[0] || b[1] > a[1] || b[2] > a[2]) acc.brighter++
      const rho = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / radius
      if (rho >= 1) continue
      acc.disc++
      const ya = relativeLuminance(a)
      if (ya < LAND_MIN_Y) continue
      const yb = relativeLuminance(b)
      if (rho < CENTRE_RHO) {
        acc.cOff += ya
        acc.cOn += yb
        acc.cN++
      } else if (rho >= RING[0] && rho < RING[1]) {
        acc.rOff += ya
        acc.rOn += yb
        acc.rN++
      }
    }
  }
  return acc
}

const devServer = await ensureDevServer({ root: ROOT, port: PORT, log })
const failures = []
let browser
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  const launched = await launchBrowser(CANVASES[0])
  browser = launched.browser
  const { context, page } = launched
  await context.addInitScript(`try { localStorage.setItem(${JSON.stringify(INTRO_KEY)}, 'seen') } catch {}`)
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  await page.goto(devServer.url, { waitUntil: 'domcontentloaded' })
  for (let i = 0; !(await page.evaluate(appReady)); i++) {
    if (i > 300) throw new Error('app never became ready')
    await sleep(1000)
  }
  await waitRelief(page)
  log('ready · relief held')

  for (const canvas of CANVASES) {
    await page.setViewportSize({ width: canvas.width, height: canvas.height })
    const zoom = heroZoom(canvas)
    await page.evaluate(setCamera, { ...HERO_CENTER, zoom })
    await sleep(3000)
    await frames(page, 3)
    const radius = limbRadiusPx(zoom, HERO_CENTER.latitude, canvas)
    const strength = await page.evaluate(() => (window.__limbShade ? window.__limbShade.current : null))
    if (SHOTS) await capture(page, `hero-${canvas.id}-full.png`, false)
    await reliefOnly(page, true)
    const handle = await holdShade(page, 0)
    const off = await capture(page, `hero-${canvas.id}-relief-unshaded.png`)
    await holdShade(page, null)
    const on = await capture(page, `hero-${canvas.id}-relief-shaded.png`)
    await reliefOnly(page, false)
    const s = stats(off, on, canvas, radius)
    const below = (c, r) => 1 - r / c
    const offBelow = below(s.cOff / s.cN, s.rOff / s.rN)
    const onBelow = below(s.cOn / s.cN, s.rOn / s.rN)
    log(
      `HERO ${canvas.id} ${canvas.width}×${canvas.height} zoom ${zoom.toFixed(3)} limb ${radius.toFixed(1)} px · strength ${strength ?? 'n/a'}` +
        ` · land px centre ${s.cN} ring ${s.rN}`,
    )
    log(`  unshaded: centre Y ${(s.cOff / s.cN).toFixed(5)} ring Y ${(s.rOff / s.rN).toFixed(5)} → ring ${(offBelow * 100).toFixed(1)} % below centre`)
    log(`  shaded:   centre Y ${(s.cOn / s.cN).toFixed(5)} ring Y ${(s.rOn / s.rN).toFixed(5)} → ring ${(onBelow * 100).toFixed(1)} % below centre`)
    log(
      `  shading alone: centre ×${(s.cOn / s.cOff).toFixed(3)} ring ×${(s.rOn / s.rOff).toFixed(3)} · pixels brighter than unshaded: ${s.brighter}`,
    )
    if (!handle) failures.push(`${canvas.id}: no __limbShade handle (is this a dev build with limb shading?)`)
    if (s.cN < 200 || s.rN < 200) failures.push(`${canvas.id}: too few land pixels (centre ${s.cN}, ring ${s.rN})`)
    if (!(onBelow >= BAND[0] && onBelow <= BAND[1])) failures.push(`${canvas.id}: ring ${(onBelow * 100).toFixed(1)} % below centre, outside ${BAND.map((b) => b * 100).join('–')} %`)
    if (s.brighter > 0) failures.push(`${canvas.id}: ${s.brighter} pixels brighter than unshaded`)
  }

  if (SHOTS) {
    await page.setViewportSize({ width: CANVASES[0].width, height: CANVASES[0].height })
    await page.evaluate(setCamera, Z6)
    await sleep(8000)
    await frames(page, 3)
    const strength = await page.evaluate(() => (window.__limbShade ? window.__limbShade.current : null))
    await capture(page, 'z6-desktop-full.png', false)
    log(`Z6 ${Z6.longitude},${Z6.latitude} zoom ${Z6.zoom} · strength ${strength ?? 'n/a'} (written)`)
  }
  if (errors.length) failures.push(`console errors: ${errors.slice(0, 3).join(' | ')}`)
} catch (err) {
  failures.push(`crashed: ${err && err.stack ? err.stack : err}`)
} finally {
  if (browser) await browser.close()
  await devServer.stop()
}

if (failures.length) {
  log(`FAIL (${failures.length})`)
  for (const f of failures) log(`  - ${f}`)
  process.exit(1)
}
log('PASS')
