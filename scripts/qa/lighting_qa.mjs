#!/usr/bin/env node
/**
 * lighting_qa — headless proof that the column tops show the legend's colour wherever the
 * camera looks, and that the ocean sphere has no specular glare (`src/lib/lighting.ts`,
 * `src/components/Globe.tsx`, `src/layers/useGlobeLayers.ts`). Not part of the gate.
 *
 * Every capture reads the CANVAS: the HUD, starfield and atmosphere are hidden and the page
 * behind the transparent canvas is black.
 *
 *   tops    At zoom 5 over each PLACE, once the tier the app wants is on screen and stable:
 *           for the densest cells within RADIUS_PX of the screen centre, the pixel at the
 *           projected top-centre of the column against the legend's colour
 *           `densityColor(log1p(density) / log1p(domainMax))` — Inferno re-mapped above the
 *           basemap's ceiling (the app's own `lib/density.ts` and `lib/colorRamp.ts`; `density` is the drawn cell's people/km² over its true area,
 *           read from the layer's data container, `lib/cellDensity.ts`). Pass: the median rendered ÷ legend is within RATIO_BAND per
 *           channel (channels whose legend value is under MIN_CHANNEL are skipped — a ratio of
 *           small integers is mostly rounding).
 *   pair    Two centres 120° of longitude apart (PAIR): the cells are binned by ramp position
 *           (CLASS_WIDTH wide); in each class present at both centres the median residual
 *           (rendered − legend) per channel is compared. Pass: they differ by ≤ PAIR_TOL.
 *   ocean   Over the mid-Pacific on the flat basemap (the relief, the default, hides the sphere:
 *           the store is switched to a failed relief for this capture, then restored), with
 *           every layer but the ocean sphere filtered out: no pixel
 *           exceeds the sphere's base colour (`OCEAN` in useGlobeLayers.ts) by more than
 *           OCEAN_TOL on every channel — specular glare brightens all three.
 *
 * Usage: node scripts/qa/lighting_qa.mjs [--port 5199] [--shots <dir>]
 * Never run it beside another headless run, or while the tree is being edited (the dev
 * server reloads on file changes). Exit: 0 pass · 1 fail.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { densityColor } from '../../src/lib/colorRamp.ts'
import { densityDomainMax } from '../../src/lib/density.ts'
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
const CANVAS = { width: 1280, height: 800 }

const ZOOM = 5
const PLACES = [
  { id: 'europe', longitude: 6.5, latitude: 51 },
  { id: 'india', longitude: 78, latitude: 26 },
  { id: 'japan', longitude: 137.5, latitude: 35.3 },
  { id: 'us-east', longitude: -76, latitude: 40 },
  { id: 'brazil', longitude: -46, latitude: -22.5 },
]
/** Europe and Harbin: 120° of longitude apart, both dense enough to share classes. */
const PAIR = [{ id: 'europe', longitude: 6.5, latitude: 51 }, { id: 'harbin', longitude: 126.5, latitude: 45.75 }]
const PACIFIC = { longitude: -160, latitude: 0, zoom: 1.3 }
const RADIUS_PX = 110
const MIN_NORM = 0.35
const MAX_CELLS = 400
const MIN_CHANNEL = 40
const RATIO_BAND = [0.98, 1.02]
const CLASS_WIDTH = 0.025
const MIN_CLASS_CELLS = 5
const PAIR_TOL = 3
const OCEAN_TOL = 2

const t0 = Date.now()
const log = (m) => console.log(`[lighting_qa +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const MANIFEST = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'manifest.json'), 'utf8'))
const DOMAIN_MAX = densityDomainMax(MANIFEST)
const INTRO_KEY = readFileSync(join(ROOT, 'src', 'App.tsx'), 'utf8').match(/const INTRO_KEY = '([^']+)'/)[1]
const OCEAN = readFileSync(join(ROOT, 'src', 'layers', 'useGlobeLayers.ts'), 'utf8')
  .match(/const OCEAN: Color = \[(\d+), (\d+), (\d+)\]/)
  .slice(1, 4)
  .map(Number)

const CANVAS_ONLY_CSS = `
  html, body { background: #000 !important; }
  body * { visibility: hidden !important; }
  canvas { visibility: visible !important; }
`

const median = (a) => {
  if (!a.length) return NaN
  const s = a.slice().sort((x, y) => x - y)
  return s[Math.floor(s.length / 2)]
}

async function capture(page, name) {
  const style = await page.addStyleTag({ content: CANVAS_ONLY_CSS })
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const buf = await page.screenshot({ type: 'png' })
  await style.evaluate((el) => el.remove())
  if (SHOTS) writeFileSync(join(SHOTS, name), buf)
  return decodePng(buf)
}

function px(img, x, y) {
  const i = (Math.round(y) * img.width + Math.round(x)) * img.channels
  return [img.data[i], img.data[i + 1], img.data[i + 2]]
}

/** The tier the app wants here is on screen, no tile is loading, and the cell count held for three polls. */
async function settle(page, label) {
  const start = Date.now()
  let prev = ''
  let stable = 0
  for (;;) {
    const st = await page.evaluate(() => {
      const s = window.__globe.getState()
      const lods = s.manifest.lods
      const wanted = window.__globeTiers.wantedIndex(s.viewState, s.selectionCanvas ?? s.canvas, lods)
      const pop = (window.__deck.props.layers || []).find((l) => l && l.id === 'population')
      const loading = Object.values(s.tiles || {}).some((t) => t && t.status === 'loading')
      return { want: lods[wanted].lod, lod: s.activeLod, cells: pop ? pop.props.data.length : -1, loading }
    })
    const key = `${st.lod}|${st.cells}`
    if (st.lod === st.want && !st.loading && st.cells > 0 && key === prev) stable++
    else stable = 0
    prev = key
    if (stable >= 3) return st
    if (Date.now() - start > 400_000) throw new Error(`${label}: never settled (${JSON.stringify(st)})`)
    await sleep(1500)
  }
}

/**
 * In-page: the densest drawn cells near the screen centre, with their ramp position and
 * projected top-centre. Walks the population layer's own data container — each drawn cell's
 * density (`density`, people/km² over its true area) and its ring (`startIndices`, the
 * positions), whose vertex mean is the cell centre to well under a pixel here.
 */
function topsNearCentre({ radiusPx, minNorm, max, domainMax }) {
  const s = window.__globe.getState()
  const deck = window.__deck
  const vp = deck.getViewports()[0]
  const lod = s.activeLod
  const denom = Math.log1p(domainMax)
  const pop = deck.props.layers.find((l) => l && l.id === 'population')
  const es = pop.props.elevationScale
  const { density, startIndices, attributes } = pop.props.data
  const pos = attributes.getPolygon.value
  const cx = vp.width / 2
  const cy = vp.height / 2
  const out = []
  for (let k = 0; k < pop.props.data.length; k++) {
    const t = Math.min(1, Math.log1p(density[k]) / denom)
    if (t < minNorm) continue
    // Closed ring: the last vertex repeats the first.
    const a = startIndices[k]
    const b = startIndices[k + 1] - 1
    let x = 0
    let y = 0
    for (let v = a; v < b; v++) {
      x += pos[2 * v]
      y += pos[2 * v + 1]
    }
    const p = vp.project([x / (b - a), y / (b - a), t * es])
    if (Math.hypot(p[0] - cx, p[1] - cy) > radiusPx) continue
    out.push({ x: p[0], y: p[1], t })
  }
  out.sort((a, b) => b.t - a.t)
  return { lod, n: out.length, cells: out.slice(0, max) }
}

async function measureTops(page, place) {
  await page.evaluate(setCamera, { longitude: place.longitude, latitude: place.latitude, zoom: ZOOM })
  const st = await settle(page, place.id)
  await sleep(1500)
  const img = await capture(page, `tops-${place.id}.png`)
  const res = await page.evaluate(topsNearCentre, { radiusPx: RADIUS_PX, minNorm: MIN_NORM, max: MAX_CELLS, domainMax: DOMAIN_MAX })
  const cells = res.cells.map((c) => ({ ...c, exp: densityColor(c.t), got: px(img, c.x, c.y) }))
  const ratios = [0, 1, 2].map((k) => cells.filter((c) => c.exp[k] >= MIN_CHANNEL).map((c) => c.got[k] / c.exp[k]))
  const med = ratios.map(median)
  return { id: place.id, lod: st.lod, cells, n: cells.length, med }
}

const devServer = await ensureDevServer({ root: ROOT, port: PORT, log })
const failures = []
let browser
try {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  const launched = await launchBrowser(CANVAS)
  browser = launched.browser
  const { context, page } = launched
  await context.addInitScript(`try { localStorage.setItem(${JSON.stringify(INTRO_KEY)}, 'seen') } catch {}`)
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  await page.goto(`${devServer.url}#${PLACES[0].longitude}/${PLACES[0].latitude}/${ZOOM}`, { waitUntil: 'domcontentloaded' })
  for (let i = 0; !(await page.evaluate(appReady)); i++) {
    if (i > 300) throw new Error('app never became ready')
    await sleep(1000)
  }
  log(`ready · domainMax ${DOMAIN_MAX.toFixed(0)} people/km² · ocean base ${OCEAN.join(',')}`)

  // tops
  const byId = {}
  for (const place of PLACES) {
    const r = await measureTops(page, place)
    byId[place.id] = r
    const ok = r.n >= 20 && r.med.every((m) => m >= RATIO_BAND[0] && m <= RATIO_BAND[1])
    const eg = r.cells.slice(0, 3).map((c) => `legend ${c.exp.join(',')} drawn ${c.got.join(',')}`).join(' ; ')
    log(`TOPS ${place.id.padEnd(8)} ${r.lod} cells=${r.n} median rendered÷legend R=${r.med[0].toFixed(3)} G=${r.med[1].toFixed(3)} B=${r.med[2].toFixed(3)} ${ok ? 'ok' : 'FAIL'}   e.g. ${eg}`)
    if (!ok) failures.push(`tops ${place.id}: median ratio ${r.med.map((m) => m.toFixed(3)).join('/')} (n=${r.n}) outside ${RATIO_BAND.join('–')}`)
  }

  // pair
  const pair = []
  for (const place of PAIR) pair.push(byId[place.id] ?? (await measureTops(page, place)))
  const classes = pair.map((r) => {
    const m = new Map()
    for (const c of r.cells) {
      const k = Math.floor(c.t / CLASS_WIDTH)
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(c)
    }
    return m
  })
  let compared = 0
  let worst = 0
  for (const [k, a] of classes[0]) {
    const b = classes[1].get(k)
    if (!b || a.length < MIN_CLASS_CELLS || b.length < MIN_CLASS_CELLS) continue
    const resid = (cells, ch) => median(cells.map((c) => c.got[ch] - c.exp[ch]))
    const diff = [0, 1, 2].map((ch) => Math.abs(resid(a, ch) - resid(b, ch)))
    const d = Math.max(...diff)
    worst = Math.max(worst, d)
    compared++
    log(`PAIR class t∈[${(k * CLASS_WIDTH).toFixed(3)}, ${((k + 1) * CLASS_WIDTH).toFixed(3)}) ${pair[0].id} n=${a.length} vs ${pair[1].id} n=${b.length}: |Δ residual| ${diff.join('/')}`)
  }
  const pairOk = compared > 0 && worst <= PAIR_TOL
  log(`PAIR ${pair[0].id} ↔ ${pair[1].id} (120° apart): ${compared} classes, worst |Δ| ${worst}/255 ${pairOk ? 'ok' : 'FAIL'}`)
  if (!pairOk) failures.push(`pair: ${compared} classes compared, worst difference ${worst}/255 > ${PAIR_TOL}`)

  // ocean
  await page.evaluate(setCamera, PACIFIC)
  // The flat basemap: with the relief marked failed `shownBasemap` is 'flat' and the sphere draws
  // (no request is made — a fetch starts only on the toggle or the first paint).
  const reliefWas = await page.evaluate(() => {
    const store = window.__globe
    const was = store.getState().basemap
    store.setState({ basemap: { ...was, relief: 'failed' } })
    return was
  })
  await sleep(3000)
  await page.evaluate(() => window.__deck.setProps({ layerFilter: ({ layer }) => layer.id === 'earth-sphere' }))
  const sea = await capture(page, 'ocean-pacific.png')
  await page.evaluate(() => window.__deck.setProps({ layerFilter: null }))
  await page.evaluate((was) => window.__globe.setState({ basemap: was }), reliefWas)
  let disc = 0
  let over = 0
  let brightest = [0, 0, 0]
  for (let p = 0; p < sea.width * sea.height; p++) {
    const c = [0, 1, 2].map((k) => sea.data[p * sea.channels + k])
    if (c[0] + c[1] + c[2] === 0) continue
    disc++
    if (c[0] + c[1] + c[2] > brightest[0] + brightest[1] + brightest[2]) brightest = c
    if (c.every((v, k) => v > OCEAN[k] + OCEAN_TOL)) over++
  }
  const centre = px(sea, sea.width / 2, sea.height / 2)
  const oceanOk = disc > 1000 && over === 0
  log(`OCEAN mid-Pacific: ${disc} sphere px, ${over} brighter than base ${OCEAN.join(',')} + ${OCEAN_TOL} on every channel; brightest ${brightest.join(',')}, centre ${centre.join(',')} ${oceanOk ? 'ok' : 'FAIL'}`)
  if (!oceanOk) failures.push(`ocean: ${over} of ${disc} px exceed the base colour by > ${OCEAN_TOL} on every channel (brightest ${brightest.join(',')})`)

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
