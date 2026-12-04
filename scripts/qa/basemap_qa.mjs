#!/usr/bin/env node
/**
 * basemap_qa — headless proof for the basemap: the shaded relief (the default) and the
 * night-lights toggle (`Controls.tsx`, `src/lib/basemap.ts`, `src/layers/nightLayer.ts`).
 *
 * Every comparison reads the CANVAS, not the page: before a capture the HUD, the starfield
 * and the atmosphere are hidden (`visibility: hidden`, the deck.gl canvas kept visible) and
 * the page behind the transparent canvas is painted magenta, so a hole in the globe shows
 * as magenta instead of as a plausible dark pixel. A view counts as settled when the tier
 * the app wants is on screen, no tile stream is loading, and two canvas screenshots taken
 * a few seconds apart are byte-identical. 900×560 at deviceScaleFactor 1 — the render
 * gate's canvas.
 *
 * Phases (all by default; `--only main,fail,relieffail,max2048,detail,detailfail` picks):
 *
 *   main     cold load: the first fetch under basemap/ happens after deck.gl has drawn a
 *            frame with a non-empty population layer (an init script hooks `fetch` and deck's
 *            `_drawLayers` — not the app's own flag), and it is the 4096 relief, once; the
 *            default stack is relief + land outline (no fill) + population, credited. At the
 *            gate's hero view (Tokyo, zoom 1.3), at Europe–India at overview zoom and at an r8
 *            zoom over Tokyo (where the outline has faded out): capture relief → the rendered
 *            basemap alone ≤ the Inferno midpoint → night on (Enter on the focused button,
 *            the `N` key, a click) → capture (must differ; the relief layer is gone) → the
 *            night basemap alone ≤ the Inferno midpoint → off → capture (must equal the relief
 *            capture pixel for pixel). Each texture is requested exactly once across all of it.
 *            Georeferencing, for the night texture and for the relief: at places with no
 *            Kontur population within 150 km the canvas pixel at the place's projection must
 *            match the texture's own pixel at that longitude and latitude, and for each of an
 *            east–west mirror, a north–south flip and longitude offsets of 90° and 180° at
 *            least one place must contradict the transformed texture.
 *   fail     the night-lights request is aborted: the relief stays on screen (pixel for
 *            pixel), the toggle is not pressed, an alert names the failure, and there is no
 *            unhandled rejection or page error.
 *   relieffail  the relief request is blocked: the flat basemap (sphere + land fill) stays,
 *            no alert, a console.warn and no app console.error; night lights still work, and
 *            switching back retries the relief.
 *   max2048  `MAX_TEXTURE_SIZE` reported as 2048 (WebGL 2's minimum): the app requests the
 *            2048×1024 relief and night textures, never the 4096×2048 ones, and both
 *            georeferences hold.
 *   detail   the relief's detail cells (`src/lib/reliefDetail.ts`): none requested at the hero
 *            nor at zoom 5.9 / 6.4; at zoom 8 over Cairo, Kathmandu and Denver exactly the index
 *            once plus the cells deck.gl's own viewport shows (a 4 px grid of canvas pixels
 *            unprojected), each once, and those cells drawn over the 4096 relief; georeferenced
 *            at each — population filtered out, canvas pixels on a grid match the cell texture
 *            sampled at their unprojected lng/lat, and an east–west mirror, a north–south flip,
 *            0.1° shifts and the globe texture all match worse. A deep link straight to zoom 8
 *            requests no cell before the overview has painted and the relief was requested.
 *            With --shots: {cairo,kathmandu,denver}-z8-{before,after}{,-basemap-only}.png.
 *   detailfail  every cell request blocked: the 4096 relief stays drawn, no cell layer, no app
 *            console.error, a console.warn per cell, and a failed cell is not asked again on a
 *            pan away and back; then the index blocked: no cell requested at all.
 *
 * Extra modes:
 *   --baseline-out <dir>   capture only the toggle-off views (works on a tree without the
 *                          toggle) — the "before" of a pixel-identity claim
 *   --baseline <dir>       compare main's cold toggle-off captures with those files
 *   --shots <dir>          also save full-page screenshots (HUD visible) of each view,
 *                          relief and night, for the before/after record
 *   --raw-texture <file>   phase `raw`: serve this file in place of the committed night texture
 *                          (e.g. an untoned encode) and save full-page night shots with it
 *
 * Usage: npm run qa:basemap -- [options], or node scripts/qa/basemap_qa.mjs [--port 5199] [--only main,fail,relieffail,max2048]
 *          [--baseline <dir> | --baseline-out <dir>] [--shots <dir>] [--raw-texture <file>]
 * Never run it beside another headless run, or while the tree is being edited (the dev
 * server reloads on file changes). Exit: 0 pass · 1 fail.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parquetReadObjects } from 'hyparquet'
import { effectiveBands } from '../../src/lib/tierBands.ts'
import { DETAIL_CELL_DEG, DETAIL_LAT, DETAIL_MAX_HELD, DETAIL_PX } from '../../src/lib/reliefDetail.ts'
import { launchBrowser } from './browser.mjs'
import { appReady, readAppState, setCamera } from './page-probe.mjs'
import { decodePng } from './png.mjs'
import { ensureDevServer } from './server.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, def = null) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const PORT = Number(opt('port', '5199'))
const BASELINE_OUT = opt('baseline-out')
const BASELINE = opt('baseline')
const SHOTS = opt('shots')
const RAW_TEXTURE = opt('raw-texture')
const ONLY = (opt('only') ?? (BASELINE_OUT ? 'main' : `main,fail,relieffail,max2048,detail,detailfail${RAW_TEXTURE ? ',raw' : ''}`)).split(',')
const CANVAS = { width: 900, height: 560 }

const t0 = Date.now()
const log = (m) => console.log(`[basemap_qa +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const LODS = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'manifest.json'), 'utf8')).lods
const INTRO_KEY = readFileSync(join(ROOT, 'src', 'App.tsx'), 'utf8').match(/const INTRO_KEY = '([^']+)'/)[1]
const round2 = (z) => Math.round(z * 100) / 100

/** Tokyo inside the finest tier's band on this canvas — the render gate's r8 sample (`bandMiddle`). */
function r8Zoom() {
  const bands = effectiveBands(LODS, 35.68, CANVAS)
  const last = bands[bands.length - 1]
  return round2((last.from + Math.min(last.to, 10)) / 2)
}

/** The views toggled on and off. `hero` is the render gate's first sample. */
const VIEWS = [
  { id: 'hero', longitude: 139.7, latitude: 35.68, zoom: 1.3, tier: 'overview', toggle: 'enter' },
  { id: 'europe-india', longitude: 50, latitude: 38, zoom: 1.8, tier: 'overview', toggle: 'key' },
  { id: 'tokyo-r8', longitude: 139.7, latitude: 35.68, zoom: r8Zoom(), tier: LODS[LODS.length - 1].lod, toggle: 'click' },
]

/**
 * Places for the georeferencing check — none has a populated Kontur cell within 150 km
 * (asserted below against every whole tier), and between them each transform of the
 * texture lands on a clearly different colour somewhere: the Greenland ice cap against
 * the Barents Sea (mirror), Antarctica against the Arctic Ocean (flip), the Libyan Desert
 * against the Pacific north of Hawaii (180°) and the Atlantic (mirror), the south-east
 * Pacific against Australia (mirror). `seam` straddles the antimeridian over the Ross Ice
 * Shelf and `pole` is the South Pole seen from 85° S: a hole in the mesh there would
 * show the magenta page or the far side of the globe instead of the ice.
 */
const PLACES = [
  { id: 'greenland', longitude: -45, latitude: 77 },
  { id: 'antarctica', longitude: 45, latitude: -80 },
  { id: 'libyan-desert', longitude: 27, latitude: 24 },
  { id: 'se-pacific', longitude: -140, latitude: -30 },
  { id: 'seam', longitude: 180, latitude: -84 },
  // Zoom 1 at 85° S (GlobeView scales by 1/cos lat): the pole lands ~160 px below the centre.
  { id: 'pole', longitude: 0, latitude: -90, camera: { longitude: 0, latitude: -85, zoom: 1 } },
]
const PLACE_ZOOM = 2.5
const EMPTY_KM = 150
/** Transforms a wrong texture mapping would apply; each must be contradicted by at least one place. */
const TRANSFORMS = {
  'east-west mirror': ([lng, lat]) => [-lng, lat],
  'north-south flip': ([lng, lat]) => [lng, -lat],
  'longitude +180°': ([lng, lat]) => [lng + 180, lat],
  'longitude +90°': ([lng, lat]) => [lng + 90, lat],
  'longitude −90°': ([lng, lat]) => [lng - 90, lat],
}
/**
 * Per-channel tolerance between the rendered patch and the texture's patch. The layer is
 * unlit (no lighting module) and untinted, and both sides decode the same JPEG in the same
 * browser, so what is left is texture filtering: the patch (5×5 px against 5×5 texels)
 * is sampled from a mip level and bilinear-blended, which moves a smooth ice or desert
 * patch by a few levels. 10 is well under the 30+ levels between ice/desert and open sea.
 */
const TOL = 10
/** How far (max channel) a transformed texture must be from the truth to count as contradicted. */
const CONTRADICT = 3 * TOL
/**
 * The relief's tolerances. Its land and sea sit ~10–25 levels apart (a value-only blue-grey
 * ramp, `scripts/texture/encode_relief.py`), so night's 10 / 30 would contradict nothing. The
 * places are smooth in the relief (deep basins, ice caps, desert: 5×5 texel std ≤ 1 level), so
 * filtering moves a patch by a level or two.
 */
const RELIEF_TOL = 5
const RELIEF_CONTRADICT = 12

/** WCAG relative luminance of an 8-bit sRGB triple. */
function luminance(r, g, b) {
  const lin = (c) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

const canvasOnlyCss = (background) => `
  html, body { background: ${background} !important; }
  body * { visibility: hidden !important; }
  canvas { visibility: visible !important; }
`

// ---- page helpers -------------------------------------------------------------------

const INIT = `
  try { localStorage.setItem(${JSON.stringify(INTRO_KEY)}, 'seen') } catch {}
  window.__qaRejections = []
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason
    window.__qaRejections.push(String(r && r.message ? r.message : r))
  })
  // Criterion (c), measured independently of the app's own "painted" flag: the moment deck.gl
  // first finishes drawing a frame whose layers include a non-empty population layer, and the
  // moment of every fetch under basemap/ (the app fetches its textures with fetch()).
  window.__qaPaintedAt = null
  window.__qaBasemapFetches = []
  const origFetch = window.fetch
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input && input.url ? input.url : String(input)
    if (url.includes('/basemap/')) window.__qaBasemapFetches.push({ url, at: performance.now(), paintedAt: window.__qaPaintedAt })
    return origFetch.call(this, input, init)
  }
  const hook = setInterval(() => {
    const deck = window.__deck
    if (!deck || deck.__qaHooked) return
    deck.__qaHooked = true
    const draw = deck._drawLayers
    deck._drawLayers = function (...a) {
      const r = draw.apply(this, a)
      if (window.__qaPaintedAt === null) {
        const pop = this.layerManager.getLayers().find((l) => l.id === 'population')
        if (pop && pop.props.data && pop.props.data.length > 0) window.__qaPaintedAt = performance.now()
      }
      return r
    }
    clearInterval(hook)
  }, 5)
`
/** Reports MAX_TEXTURE_SIZE as 2048 to every WebGL context the page creates. */
const MAX_TEXTURE_2048 = `
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue
    const get = C.prototype.getParameter
    C.prototype.getParameter = function (p) {
      if (p === 0x0d33) return 2048
      return get.call(this, p)
    }
  }
`

async function capture(page, path = null, background = '#ff00ff') {
  const style = await page.addStyleTag({ content: canvasOnlyCss(background) })
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const buf = await page.screenshot(path ? { path } : {})
  await style.evaluate((el) => el.remove())
  return buf
}

function samePixels(a, b) {
  const A = decodePng(a)
  const B = decodePng(b)
  if (A.width !== B.width || A.height !== B.height) return { identical: false, differing: -1, maxDelta: -1 }
  let differing = 0
  let maxDelta = 0
  for (let p = 0; p < A.width * A.height; p++) {
    let d = 0
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(A.data[p * A.channels + c] - B.data[p * B.channels + c]))
    if (d) differing++
    if (d > maxDelta) maxDelta = d
  }
  return { identical: differing === 0, differing, maxDelta, share: differing / (A.width * A.height) }
}

/** Mean RGB of a (2r+1)² patch of a decoded PNG around (x, y). */
function patchMean(img, x, y, r = 2) {
  const s = [0, 0, 0]
  let n = 0
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const px = Math.round(x) + dx
      const py = Math.round(y) + dy
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue
      const o = (py * img.width + px) * img.channels
      for (let c = 0; c < 3; c++) s[c] += img.data[o + c]
      n++
    }
  }
  return s.map((v) => v / n)
}

const maxDiff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
const fmt = (c) => `(${c.map((v) => v.toFixed(1)).join(', ')})`

async function basemapState(page) {
  return page.evaluate(() => {
    const s = window.__globe.getState()
    const layers = (window.__deck?.props?.layers ?? []).filter(Boolean)
    const night = layers.find((l) => l.id === 'earth-night')
    const relief = layers.find((l) => l.id === 'earth-relief')
    const land = layers.find((l) => l.id === 'earth-land')
    const button = document.querySelector('button[aria-label^="Night lights"]')
    const lines = Array.from(document.querySelectorAll('p'))
    return {
      basemap: s.basemap ?? null,
      drawn: layers.filter((l) => l.props.visible !== false).map((l) => l.id),
      landFilled: land ? land.props.filled !== false : null,
      landOpacity: land ? land.props.opacity : null,
      nightImage: night?.props?.image ? { width: night.props.image.width, height: night.props.image.height } : null,
      reliefImage: relief?.props?.image ? { width: relief.props.image.width, height: relief.props.image.height } : null,
      pressed: button?.getAttribute('aria-pressed') ?? null,
      kontur: lines.find((p) => /Kontur Population/.test(p.textContent))?.outerHTML ?? null,
      nasa: lines.some((p) => /NASA Black Marble/.test(p.textContent) && /GIBS/.test(p.textContent)),
      reliefCredit: lines.some((p) => /ETOPO1/.test(p.textContent) && /GMTED2010/.test(p.textContent) && /Mapzen/.test(p.textContent)),
      rejections: window.__qaRejections ?? [],
      fetches: window.__qaBasemapFetches ?? [],
      paintedAt: window.__qaPaintedAt ?? null,
    }
  })
}

/** Wait for the view to settle: the wanted tier on screen, no stream loading, two equal captures. */
async function settle(page, tier, { timeoutMs = 240_000, background } = {}) {
  const start = Date.now()
  for (;;) {
    const s = await page.evaluate(readAppState)
    const streaming = await page.evaluate(() =>
      Object.values(window.__globe.getState().tiles).some((t) => t && t.status === 'loading'),
    )
    if ((!tier || s.tier === tier) && !streaming) break
    if (Date.now() - start > timeoutMs) throw new Error(`settle: tier ${s.tier}, wanted ${tier} (streaming ${streaming})`)
    await sleep(500)
  }
  let prev = await capture(page, null, background)
  for (let i = 0; i < 12; i++) {
    await sleep(2500)
    const cur = await capture(page, null, background)
    if (Buffer.compare(prev, cur) === 0) return cur
    prev = cur
    if (Date.now() - start > timeoutMs) break
  }
  throw new Error(`settle: the canvas did not stop changing (tier ${tier})`)
}

async function goView(page, view) {
  await page.evaluate(setCamera, { longitude: view.longitude, latitude: view.latitude, zoom: view.zoom })
}

async function waitFor(page, what, pred, timeoutMs = 120_000) {
  const start = Date.now()
  for (;;) {
    const st = await basemapState(page)
    if (pred(st)) return st
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(st)}`)
    await sleep(300)
  }
}

/** Toggle through the real control — Enter on the focused button, the `N` shortcut, or a click. */
async function toggle(page, how) {
  const button = page.locator('button[aria-label^="Night lights"]')
  if (how === 'enter') {
    await button.focus()
    await page.keyboard.press('Enter')
  } else if (how === 'key') {
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
    await page.keyboard.press('n')
  } else {
    // The pointer stays on the button afterwards: over the HUD, never over the canvas, so
    // no hover pick can change a column's look between captures.
    await button.click()
  }
}

async function boot(context, server, { init = [], hash = '' } = {}) {
  const page = await context.newPage()
  const out = { page, requests: [], consoleErrors: [], pageErrors: [] }
  page.on('request', (r) => {
    if (/\/basemap\//.test(r.url())) out.requests.push(r.url().replace(server.url, ''))
  })
  page.on('console', (m) => {
    if (m.type() === 'error') out.consoleErrors.push(m.text())
  })
  page.on('pageerror', (e) => out.pageErrors.push(e.message))
  await page.addInitScript(INIT)
  for (const s of init) await page.addInitScript(s)
  await page.goto(`${server.url}${hash}`, { waitUntil: 'load', timeout: 120_000 })
  await page.waitForFunction(appReady, null, { timeout: 180_000, polling: 500 })
  return out
}

// ---- texture reference (decoded by the same browser, in a separate context) ------

async function textureReference(browser, server, path, points) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  try {
    await page.goto(`${server.url}${path.replace(/^\//, '')}`, { waitUntil: 'load' })
    return await page.evaluate(async (points) => {
      const img = document.images[0]
      await img.decode()
      const w = img.naturalWidth
      const h = img.naturalHeight
      const c = new OffscreenCanvas(w, h)
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0)
      const data = g.getImageData(0, 0, w, h).data
      const lin = (v) => {
        const s = v / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      let maxLum = 0
      let maxAt = null
      for (let i = 0; i < data.length; i += 4) {
        const y = 0.2126 * lin(data[i]) + 0.7152 * lin(data[i + 1]) + 0.0722 * lin(data[i + 2])
        if (y > maxLum) {
          maxLum = y
          maxAt = [(i / 4) % w, Math.floor(i / 4 / w), data[i], data[i + 1], data[i + 2]]
        }
      }
      // Texel (lng, lat): u = (lng + 180) / 360 across, v = (90 − lat) / 180 down; patch of 5×5 texels.
      const sample = ([lng, lat]) => {
        const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180
        const x = ((wrapped + 180) / 360) * w - 0.5
        const y = ((90 - lat) / 180) * h - 0.5
        const s = [0, 0, 0]
        let n = 0
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const px = (((Math.round(x) + dx) % w) + w) % w
            const py = Math.min(h - 1, Math.max(0, Math.round(y) + dy))
            const o = (py * w + px) * 4
            for (let k = 0; k < 3; k++) s[k] += data[o + k]
            n++
          }
        }
        return s.map((v) => v / n)
      }
      return { width: w, height: h, maxLum, maxAt, samples: points.map(sample) }
    }, points)
  } finally {
    await ctx.close()
  }
}

/** Nearest populated cell (any whole tier) to each place, in km — the "no columns here" guarantee. */
async function nearestPopulatedKm(places) {
  const rad = Math.PI / 180
  const best = places.map(() => Infinity)
  for (const lod of LODS.filter((l) => !l.tiled)) {
    const buf = readFileSync(join(ROOT, 'public', lod.file))
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    const rows = await parquetReadObjects({ file: ab, columns: ['lng', 'lat'] })
    places.forEach((p, i) => {
      const s1 = Math.sin(p.latitude * rad)
      const c1 = Math.cos(p.latitude * rad)
      for (const r of rows) {
        const cosd = s1 * Math.sin(r.lat * rad) + c1 * Math.cos(r.lat * rad) * Math.cos((r.lng - p.longitude) * rad)
        const d = Math.acos(Math.min(1, Math.max(-1, cosd))) * 6371
        if (d < best[i]) best[i] = d
      }
    })
  }
  return best
}

// ---- phases ---------------------------------------------------------------------------

const checks = []
const check = (name, ok, detail = '') => {
  checks.push({ name, ok })
  log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function georeference(page, browser, server, label, { path, tol = TOL, contradict = CONTRADICT } = {}) {
  const ref = await textureReference(browser, server, path, [
    ...PLACES.map((p) => [p.longitude, p.latitude]),
    ...PLACES.flatMap((p) => Object.values(TRANSFORMS).map((t) => t([p.longitude, p.latitude]))),
  ])
  log(`${label}: reference texture ${path} decoded at ${ref.width}×${ref.height}`)
  const nT = Object.keys(TRANSFORMS).length
  const contradicted = Object.fromEntries(Object.keys(TRANSFORMS).map((k) => [k, []]))
  for (let i = 0; i < PLACES.length; i++) {
    const place = PLACES[i]
    const cam = place.camera ?? place
    await goView(page, { longitude: cam.longitude, latitude: cam.latitude, zoom: cam.zoom ?? PLACE_ZOOM })
    const png = await settle(page, null)
    const at = await page.evaluate(([lng, lat]) => window.__deck.getViewports()[0].project([lng, lat, 0]), [place.longitude, place.latitude])
    const rendered = patchMean(decodePng(png), at[0], at[1])
    const truth = ref.samples[i]
    const d = maxDiff(rendered, truth)
    check(`${label}: ${place.id} (${place.longitude}, ${place.latitude}) matches the texture`, d <= tol, `canvas ${fmt(rendered)} at px (${at[0].toFixed(0)}, ${at[1].toFixed(0)}), texture ${fmt(truth)}, max channel Δ ${d.toFixed(1)} ≤ ${tol}`)
    Object.keys(TRANSFORMS).forEach((name, k) => {
      const alt = ref.samples[PLACES.length + i * nT + k]
      const dAlt = maxDiff(rendered, alt)
      if (maxDiff(alt, truth) >= contradict && dAlt >= contradict) contradicted[name].push(`${place.id} Δ${dAlt.toFixed(0)}`)
    })
  }
  for (const [name, by] of Object.entries(contradicted)) {
    check(`${label}: a ${name} would fail the check`, by.length > 0, by.length ? `contradicted at ${by.join(', ')}` : 'no place discriminates it')
  }
  return ref
}

const isRelief = (u) => /relief-\d+\.jpg/.test(u)
const isDetail = (u) => /relief-detail\//.test(u)
const isNight = (u) => /black-marble-/.test(u)

/** Criterion (c) on a boot: the first basemap fetch came after the overview tier was drawn. */
function checkFetchOrder(st, label) {
  const first = st.fetches[0]
  check(
    `${label}: nothing under basemap/ is fetched before the overview has painted`,
    !!first && st.paintedAt !== null && first.paintedAt !== null && first.at >= first.paintedAt,
    first ? `first fetch ${first.url} at ${first.at.toFixed(0)} ms, population first drawn at ${first.paintedAt === null ? 'never (before the fetch)' : `${first.paintedAt.toFixed(0)} ms`}` : 'no basemap fetch at all',
  )
}

async function phaseMain(browser, server, LMID) {
  log('— phase main —')
  const context = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  const app = await boot(context, server)
  const { page } = app
  const result = {}
  let first = true
  for (const view of VIEWS) {
    log(`view ${view.id} (${view.longitude}, ${view.latitude}) zoom ${view.zoom}, expect ${view.tier}`)
    await goView(page, view)
    if (first && !BASELINE_OUT) await waitFor(page, 'the relief on screen', (s) => s.drawn.includes('earth-relief'))
    const off = await settle(page, view.tier)
    if (BASELINE_OUT) {
      mkdirSync(BASELINE_OUT, { recursive: true })
      writeFileSync(join(BASELINE_OUT, `${view.id}.png`), off)
      if (SHOTS) await page.screenshot({ path: join(SHOTS, `${view.id}-default-before.png`) })
      log(`  baseline saved: ${join(BASELINE_OUT, `${view.id}.png`)}`)
      continue
    }
    if (BASELINE) {
      const file = join(BASELINE, `${view.id}.png`)
      if (existsSync(file)) {
        const cmp = samePixels(readFileSync(file), off)
        check(`${view.id}: toggle-off canvas equals the pre-change baseline`, cmp.identical, `${cmp.differing} differing px, max Δ ${cmp.maxDelta}`)
      }
    }
    if (first) {
      const st = await basemapState(page)
      checkFetchOrder(st, 'cold load')
      check('cold load: only the relief texture is fetched, once, the 4096×2048 file', app.requests.length === 1 && /relief-4096\.jpg$/.test(app.requests[0]), app.requests.join(', '))
      check('toggle starts unpressed', st.pressed === 'false', `aria-pressed=${st.pressed}`)
      check(
        'default stack: relief, land outline (no fill), population — the sphere hidden',
        JSON.stringify(st.drawn) === JSON.stringify(['earth-relief', 'earth-land', 'population']) && st.landFilled === false && st.landOpacity === 1,
        `${st.drawn.join(', ')}; land filled=${st.landFilled}, opacity=${st.landOpacity}`,
      )
      check('the relief layer holds a 4096×2048 image', st.reliefImage?.width === 4096 && st.reliefImage?.height === 2048, JSON.stringify(st.reliefImage))
      check('relief: Kontur credit and the relief credit shown, no NASA credit', !!st.kontur && st.reliefCredit && !st.nasa)
      result.kontur = st.kontur
      result.reliefPath = app.requests[0]
      first = false
    }
    if (view.id === 'tokyo-r8') {
      const st = await basemapState(page)
      check('r8 zoom: the land outline has faded out over the relief', !st.drawn.includes('earth-land') || st.landOpacity === 0, `zoom ${view.zoom}: drawn ${st.drawn.join(', ')}, opacity ${st.landOpacity}`)
    }
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${view.id}-relief.png`) })

    // The relief alone, population filtered out, over a black page: the rendered basemap stays
    // under the Inferno midpoint too (the texture itself is held far lower, encode_relief.py).
    await page.evaluate(() => window.__deck.setProps({ layerFilter: ({ layer }) => layer.id !== 'population' }))
    const bareRelief = await settle(page, view.tier, { background: '#000000' })
    await page.evaluate(() => window.__deck.setProps({ layerFilter: null }))
    {
      const img = decodePng(bareRelief)
      let maxLum = 0
      let globePx = 0
      for (let p = 0; p < img.width * img.height; p++) {
        const o = p * img.channels
        const [r, g, b] = [img.data[o], img.data[o + 1], img.data[o + 2]]
        if (r + g + b === 0) continue
        globePx++
        maxLum = Math.max(maxLum, luminance(r, g, b))
      }
      check(`${view.id}: brightest relief basemap pixel ≤ Inferno midpoint`, maxLum <= LMID && globePx > 1000, `max ${maxLum.toFixed(4)} ≤ ${LMID.toFixed(4)} over ${globePx} globe px`)
      if (SHOTS) writeFileSync(join(SHOTS, `${view.id}-relief-basemap-only.png`), bareRelief)
    }
    await settle(page, view.tier)

    await toggle(page, view.toggle)
    const on = await waitFor(page, 'night lights on screen', (s) => s.drawn.includes('earth-night'))
    check(
      `${view.id}: turned on (${view.toggle}) — pressed, night layer drawn; sphere, land and the relief layer gone`,
      on.pressed === 'true' && !on.drawn.includes('earth-sphere') && !on.drawn.includes('earth-land') && !on.drawn.includes('earth-relief'),
      `aria-pressed=${on.pressed}, drawn ${on.drawn.join(', ')}`,
    )
    check(`${view.id}: night: NASA Black Marble / GIBS credited, no relief credit, Kontur credit unchanged`, on.nasa && !on.reliefCredit && on.kontur === result.kontur)
    result.nightPath = app.requests.find(isNight)
    const night = await settle(page, view.tier)
    const delta = samePixels(off, night)
    check(`${view.id}: night lights change the canvas`, delta.share > 0.05, `${(delta.share * 100).toFixed(1)} % of px differ`)
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${view.id}-night.png`) })

    // Criterion (c) of the night item on the rendered frame: the basemap alone, population filtered out, over a
    // black page (a magenta one would blend into the limb's antialiased pixels and be counted).
    await page.evaluate(() => window.__deck.setProps({ layerFilter: ({ layer }) => layer.id !== 'population' }))
    const bare = await settle(page, view.tier, { background: '#000000' })
    await page.evaluate(() => window.__deck.setProps({ layerFilter: null }))
    const img = decodePng(bare)
    let maxLum = 0
    let globePx = 0
    for (let p = 0; p < img.width * img.height; p++) {
      const o = p * img.channels
      const [r, g, b] = [img.data[o], img.data[o + 1], img.data[o + 2]]
      if (r + g + b === 0) continue // the black page around the globe
      globePx++
      maxLum = Math.max(maxLum, luminance(r, g, b))
    }
    check(`${view.id}: brightest basemap pixel ≤ Inferno midpoint (relative luminance)`, maxLum <= LMID && globePx > 1000, `max ${maxLum.toFixed(4)} ≤ ${LMID.toFixed(4)} over ${globePx} globe px`)
    if (SHOTS) writeFileSync(join(SHOTS, `${view.id}-night-basemap-only.png`), bare)
    const back = await settle(page, view.tier)
    check(`${view.id}: clearing the filter restores the night frame`, samePixels(night, back).identical)

    if (view.id === 'europe-india') {
      result.reference = await georeference(page, browser, server, 'night georef', { path: result.nightPath })
      await goView(page, view)
      await settle(page, view.tier)
    }

    await toggle(page, view.toggle)
    const offState = await waitFor(page, 'night lights off', (s) => !s.drawn.includes('earth-night') && s.pressed === 'false')
    check(`${view.id}: off: the relief is back (layer and credit), NASA credit gone, Kontur credit unchanged`, offState.drawn.includes('earth-relief') && offState.reliefCredit && !offState.nasa && offState.kontur === result.kontur)
    const restored = await settle(page, view.tier)
    const cmp = samePixels(off, restored)
    check(`${view.id}: off restores the relief basemap pixel for pixel`, cmp.identical, `${cmp.differing} differing px, max Δ ${cmp.maxDelta}`)

    if (view.id === 'europe-india') {
      result.reliefReference = await georeference(page, browser, server, 'relief georef', { path: result.reliefPath, tol: RELIEF_TOL, contradict: RELIEF_CONTRADICT })
      await goView(page, view)
      await settle(page, view.tier)
    }
  }
  if (!BASELINE_OUT) {
    // The relief's detail cells (requested at the r8 view) are phase detail's to count.
    const textures = app.requests.filter((u) => !isDetail(u))
    check('each texture was requested exactly once (relief at load, night on the first "on")', textures.length === 2 && app.requests.filter(isRelief).length === 1 && app.requests.filter(isNight).length === 1, textures.join(', '))
    check('max-size device gets the 4096×2048 night texture', /black-marble-4096/.test(result.nightPath ?? ''), result.nightPath)
    const st = await basemapState(page)
    check('no unhandled rejection / page error', st.rejections.length === 0 && app.pageErrors.length === 0, [...st.rejections, ...app.pageErrors].join(' | '))
    check('0 console errors', app.consoleErrors.length === 0, app.consoleErrors.join(' | '))
    if (result.reference) {
      check('browser-decoded night texture: brightest pixel ≤ Inferno midpoint', result.reference.maxLum <= LMID, `max ${result.reference.maxLum.toFixed(4)} at ${JSON.stringify(result.reference.maxAt)}`)
    }
    if (result.reliefReference) {
      check('browser-decoded relief texture: brightest pixel ≤ 0.050 (encode_relief.py MAX_Y)', result.reliefReference.maxLum <= 0.05, `max ${result.reliefReference.maxLum.toFixed(4)} at ${JSON.stringify(result.reliefReference.maxAt)}`)
    }
  }
  await context.close()
}

async function phaseFail(browser, server) {
  log('— phase fail: the night-lights request is aborted —')
  const context = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  let aborted = 0
  await context.route('**/basemap/black-marble-*', (route) => {
    aborted++
    return route.abort('failed')
  })
  const app = await boot(context, server)
  const { page } = app
  const view = VIEWS[0]
  await goView(page, view)
  await waitFor(page, 'the relief on screen', (s) => s.drawn.includes('earth-relief'))
  const off = await settle(page, view.tier)
  await toggle(page, 'enter')
  const st = await waitFor(page, 'the failure', (s) => s.basemap?.night === 'failed')
  const after = await settle(page, view.tier)
  const cmp = samePixels(off, after)
  check('fail: the night request was made and aborted', aborted === 1, `${aborted} abort(s)`)
  check('fail: the relief basemap stays on screen, pixel for pixel', cmp.identical && st.drawn.includes('earth-relief'), `${cmp.differing} differing px; drawn ${st.drawn.join(', ')}`)
  check('fail: the toggle is not pressed', st.pressed === 'false', `aria-pressed=${st.pressed}`)
  const alert = page.getByRole('alert')
  const text = (await alert.count()) ? await alert.first().innerText() : ''
  const visible = (await alert.count()) ? await alert.first().isVisible() : false
  check('fail: a readable message says so', visible && /night lights/i.test(text), JSON.stringify(text))
  const fin = await basemapState(page)
  check('fail: no unhandled rejection / page error', fin.rejections.length === 0 && app.pageErrors.length === 0, [...fin.rejections, ...app.pageErrors].join(' | '))
  const other = app.consoleErrors.filter((e) => !/Failed to load resource/.test(e))
  log(`  console errors: ${app.consoleErrors.length} (the browser's own "Failed to load resource" line for the aborted request: ${app.consoleErrors.length - other.length})`)
  check('fail: no console error from the app', other.length === 0, other.join(' | '))
  await context.close()
}

/**
 * Criterion (c), second half: the relief request is blocked. The flat basemap (sphere + land
 * fill + outline — the pre-relief default) stays, nothing tells the user (they asked for
 * nothing), the app logs a console.warn and no console.error; the night toggle still works,
 * and switching back retries the relief.
 */
async function phaseReliefFail(browser, server) {
  log('— phase relief-fail: the relief request is blocked —')
  const context = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  let aborted = 0
  await context.route('**/basemap/relief-*', (route) => {
    aborted++
    return route.abort('blockedbyclient')
  })
  const app = await boot(context, server)
  const warnings = []
  app.page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text())
  })
  const { page } = app
  const view = VIEWS[0]
  await goView(page, view)
  const st = await waitFor(page, 'the relief failure', (s) => s.basemap?.relief === 'failed')
  const flat = await settle(page, view.tier)
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'relief-fail-flat.png') })
  checkFetchOrder(st, 'relief-fail')
  check('relief-fail: the request was made and blocked', aborted === 1, `${aborted} block(s)`)
  check(
    'relief-fail: the flat basemap stays — sphere, filled land, population',
    JSON.stringify(st.drawn) === JSON.stringify(['earth-sphere', 'earth-land', 'population']) && st.landFilled === true,
    `${st.drawn.join(', ')}; land filled=${st.landFilled}`,
  )
  check('relief-fail: no alert, no relief credit, the toggle unpressed', (await page.getByRole('alert').count()) === 0 && !st.reliefCredit && st.pressed === 'false')
  const again = await settle(page, view.tier)
  check('relief-fail: the flat frame is stable', samePixels(flat, again).identical)

  await toggle(page, 'enter')
  await waitFor(page, 'night lights on screen', (s) => s.drawn.includes('earth-night'))
  await toggle(page, 'enter')
  const back = await waitFor(page, 'the relief retry to fail', (s) => s.pressed === 'false' && s.basemap?.relief === 'failed' && !s.drawn.includes('earth-night'))
  check('relief-fail: night lights still work, and switching back retries the relief', aborted === 2, `${aborted} relief request(s); ${app.requests.join(', ')}`)
  const restored = await settle(page, view.tier)
  check('relief-fail: back to the same flat frame, pixel for pixel', samePixels(flat, restored).identical && back.drawn.includes('earth-sphere'))
  const fin = await basemapState(page)
  check('relief-fail: no unhandled rejection / page error', fin.rejections.length === 0 && app.pageErrors.length === 0, [...fin.rejections, ...app.pageErrors].join(' | '))
  const other = app.consoleErrors.filter((e) => !/Failed to load resource/.test(e))
  log(`  console errors: ${app.consoleErrors.length} (the browser's own "Failed to load resource" line for a blocked request: ${app.consoleErrors.length - other.length}); app warnings: ${warnings.filter((w) => /relief/.test(w)).length}`)
  check('relief-fail: no console error from the app; a console.warn names the relief', other.length === 0 && warnings.some((w) => /relief texture/.test(w)), other.join(' | ') || warnings.join(' | '))
  await context.close()
}

async function phaseMax2048(browser, server) {
  log('— phase max2048: MAX_TEXTURE_SIZE reported as 2048 —')
  const context = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  const app = await boot(context, server, { init: [MAX_TEXTURE_2048] })
  const { page } = app
  const limit = await page.evaluate(() => window.__deck.device.limits.maxTextureDimension2D)
  check('max2048: the device reports 2048', limit === 2048, `maxTextureDimension2D=${limit}`)
  await goView(page, VIEWS[0])
  const rs = await waitFor(page, 'the relief on screen', (s) => s.drawn.includes('earth-relief'))
  await settle(page, VIEWS[0].tier)
  check('max2048: only the 2048×1024 relief is requested', app.requests.length === 1 && /relief-2048/.test(app.requests[0]), app.requests.join(', '))
  check('max2048: the relief layer holds a 2048×1024 image', rs.reliefImage?.width === 2048 && rs.reliefImage?.height === 1024, JSON.stringify(rs.reliefImage))
  await toggle(page, 'enter')
  const st = await waitFor(page, 'night lights on screen', (s) => s.drawn.includes('earth-night'))
  const night = app.requests.filter(isNight)
  check('max2048: only the 2048×1024 night texture is requested', night.length === 1 && /2048/.test(night[0]), app.requests.join(', '))
  check('max2048: the layer holds a 2048×1024 image', st.nightImage?.width === 2048 && st.nightImage?.height === 1024, JSON.stringify(st.nightImage))
  await georeference(page, browser, server, 'max2048 night georef', { path: night[0] })
  await toggle(page, 'enter')
  await waitFor(page, 'the relief back', (s) => s.drawn.includes('earth-relief'))
  await georeference(page, browser, server, 'max2048 relief georef', { path: app.requests.find(isRelief), tol: RELIEF_TOL, contradict: RELIEF_CONTRADICT })
  check('max2048: 0 console errors', app.consoleErrors.length === 0, app.consoleErrors.join(' | '))
  await context.close()
}

// ---- the relief's detail level --------------------------------------------------------

/** The owner's three places, at zoom 8 (item "Sharper relief at city zoom"). */
const DETAIL_VIEWS = [
  { id: 'cairo-z8', longitude: 31.24, latitude: 30.04, zoom: 8 },
  { id: 'kathmandu-z8', longitude: 85.32, latitude: 27.72, zoom: 8 },
  { id: 'denver-z8', longitude: -104.99, latitude: 39.74, zoom: 8 },
]
const DETAIL_INDEX = new Set(JSON.parse(readFileSync(join(ROOT, 'public', 'basemap', 'relief-detail', 'index.json'), 'utf8')).cells)
const DETAIL_PREFIX = 'earth-relief-detail-'
/**
 * Mean over the grid of the max-channel |canvas − texture| (8-bit levels). The cell layer is
 * unlit and untinted and both sides decode the same JPEG in the same browser; what is left is
 * the GPU's bilinear filter against ours and 8-bit rounding.
 */
const DETAIL_TOL = 2
/** A wrong mapping must miss by at least this factor of the true one's mean error (and DETAIL_TOL). */
const DETAIL_CONTRADICT = 2

/** The detail cells deck.gl's own viewport shows: a 4 px grid of canvas pixels, unprojected. */
function deckDetailCells([deg, lo, hi]) {
  const vp = window.__deck.getViewports()[0]
  const out = new Set()
  for (let y = 0; y <= vp.height; y += 4) {
    for (let x = 0; x <= vp.width; x += 4) {
      const [lng, lat] = vp.unproject([x, y])
      if (!Number.isFinite(lng) || !Number.isFinite(lat) || lat < lo || lat >= hi) continue
      const w = Math.floor(lng / deg) * deg
      out.add(`${((((w + 180) % 360) + 360) % 360) - 180}_${Math.floor(lat / deg) * deg}`)
    }
  }
  return [...out]
}

async function detailState(page) {
  return page.evaluate((prefix) => {
    const layers = (window.__deck?.props?.layers ?? []).filter(Boolean)
    const relief = layers.find((l) => l.id === 'earth-relief')
    return {
      drawn: layers.filter((l) => l.id.startsWith(prefix)).map((l) => l.id.slice(prefix.length)),
      stack: layers.filter((l) => l.props.visible !== false).map((l) => l.id),
      held: [...window.__globe.getState().reliefDetail.keys()],
      reliefImage: relief?.props?.image ? [relief.props.image.width, relief.props.image.height] : null,
      relief: window.__globe.getState().basemap.relief,
    }
  }, DETAIL_PREFIX)
}

async function waitDetail(page, what, pred, timeoutMs = 240_000) {
  const start = Date.now()
  for (;;) {
    const st = await detailState(page)
    if (pred(st)) return st
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(st)}`)
    await sleep(500)
  }
}

const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every((k) => b.includes(k))

/**
 * Bilinear samples, decoded by the same browser in a separate context, of the cell textures
 * and of the globe texture at each point and at each wrong mapping of it.
 */
async function detailReference(browser, server, cells, points) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  try {
    await page.goto(server.url.replace(/\/$/, '') + '/basemap/relief-4096.jpg', { waitUntil: 'load' })
    return await page.evaluate(
      async ({ cells, points, base, deg, px }) => {
        const decode = async (url) => {
          const img = new Image()
          img.src = url
          await img.decode()
          const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight)
          const g = c.getContext('2d')
          g.drawImage(img, 0, 0)
          return { w: img.naturalWidth, h: img.naturalHeight, data: g.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data }
        }
        const tex = {}
        for (const k of cells) tex[k] = await decode(`${base}basemap/relief-detail/${k}.jpg`)
        const globe = await decode(`${base}basemap/relief-4096.jpg`)
        const bilinear = (t, u, v) => {
          const x = Math.min(t.w - 1, Math.max(0, u * t.w - 0.5))
          const y = Math.min(t.h - 1, Math.max(0, v * t.h - 0.5))
          const x0 = Math.floor(x)
          const y0 = Math.floor(y)
          const x1 = Math.min(t.w - 1, x0 + 1)
          const y1 = Math.min(t.h - 1, y0 + 1)
          const fx = x - x0
          const fy = y - y0
          const at = (xx, yy, k) => t.data[(yy * t.w + xx) * 4 + k]
          return [0, 1, 2].map((k) => (at(x0, y0, k) * (1 - fx) + at(x1, y0, k) * fx) * (1 - fy) + (at(x0, y1, k) * (1 - fx) + at(x1, y1, k) * fx) * fy)
        }
        const cellAt = ([lng, lat]) => {
          const w = Math.floor(lng / deg) * deg
          const s = Math.floor(lat / deg) * deg
          const t = tex[`${w}_${s}`]
          return t ? bilinear(t, (lng - w) / deg, (s + deg - lat) / deg) : null
        }
        return points.map(([lng, lat]) => {
          const w = Math.floor(lng / deg) * deg + deg / 2
          const s = Math.floor(lat / deg) * deg + deg / 2
          return {
            truth: cellAt([lng, lat]),
            'east-west mirror': cellAt([2 * w - lng, lat]),
            'north-south flip': cellAt([lng, 2 * s - lat]),
            '0.1° east shift': cellAt([lng + 0.1, lat]),
            '0.1° north shift': cellAt([lng, lat + 0.1]),
            'the globe texture': bilinear(globe, (lng + 180) / 360, (90 - lat) / 180),
          }
        })
      },
      { cells, points, base: server.url, deg: DETAIL_CELL_DEG, px: DETAIL_PX },
    )
  } finally {
    await ctx.close()
  }
}

/** Criterion (d) on the detail level: the canvas, population filtered out, against the cells. */
async function detailGeoreference(page, browser, server, label, cells) {
  await page.evaluate(() => window.__deck.setProps({ layerFilter: ({ layer }) => layer.id !== 'population' }))
  const png = await settle(page, null, { background: '#000000' })
  const grid = await page.evaluate(() => {
    const vp = window.__deck.getViewports()[0]
    const out = []
    for (let j = 1; j < 8; j++) {
      for (let i = 1; i < 10; i++) {
        const x = Math.round((i * vp.width) / 10)
        const y = Math.round((j * vp.height) / 8)
        out.push({ x, y, lngLat: vp.unproject([x + 0.5, y + 0.5]).slice(0, 2) })
      }
    }
    return out
  })
  await page.evaluate(() => window.__deck.setProps({ layerFilter: null }))
  const img = decodePng(png)
  const ref = await detailReference(browser, server, cells, grid.map((g) => g.lngLat))
  const err = {}
  grid.forEach((g, i) => {
    const o = (g.y * img.width + g.x) * img.channels
    const canvas = [img.data[o], img.data[o + 1], img.data[o + 2]]
    for (const [name, v] of Object.entries(ref[i])) {
      if (!v) continue
      ;(err[name] ??= []).push(maxDiff(canvas, v))
    }
  })
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
  const truth = mean(err.truth)
  check(`${label}: ${err.truth.length} canvas pixels match the detail cells at their lng/lat`, err.truth.length >= 60 && truth <= DETAIL_TOL, `mean max-channel Δ ${truth.toFixed(2)} ≤ ${DETAIL_TOL} (max ${Math.max(...err.truth).toFixed(1)})`)
  for (const [name, e] of Object.entries(err)) {
    if (name === 'truth') continue
    const m = mean(e)
    const bound = Math.max(DETAIL_TOL, DETAIL_CONTRADICT * truth)
    check(`${label}: a ${name} would fail the check`, e.length >= 30 && m >= bound, `mean Δ ${m.toFixed(2)} ≥ ${bound.toFixed(2)} over ${e.length} px`)
  }
}

async function phaseDetail(browser, server) {
  log('— phase detail: the relief detail cells —')
  const context = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  const app = await boot(context, server)
  const { page } = app
  await goView(page, VIEWS[0])
  await waitFor(page, 'the relief on screen', (s) => s.basemap?.relief === 'ready' && s.drawn.includes('earth-relief'))
  await settle(page, VIEWS[0].tier)
  check('detail: no cell or index requested at the hero', !app.requests.some(isDetail), app.requests.join(', '))
  for (const zoom of [5.9, 6.4]) {
    await goView(page, { ...DETAIL_VIEWS[0], zoom })
    await settle(page, null)
    const st = await detailState(page)
    check(`detail: nothing requested at zoom ${zoom} over Cairo`, !app.requests.some(isDetail) && st.drawn.length === 0, app.requests.filter(isDetail).join(', ') || 'none')
  }
  let firstZ8 = true
  for (const view of DETAIL_VIEWS) {
    const before = app.requests.length
    await goView(page, view)
    const expected = (await page.evaluate(deckDetailCells, [DETAIL_CELL_DEG, ...DETAIL_LAT])).filter((k) => DETAIL_INDEX.has(k))
    await waitDetail(page, `${view.id} cells drawn`, (st) => sameSet(st.drawn, expected))
    await settle(page, null)
    const st = await detailState(page)
    const fresh = app.requests.slice(before).filter(isDetail)
    const want = [...(firstZ8 ? ['index.json'] : []), ...expected.map((k) => `${k}.jpg`)]
    const got = fresh.map((u) => u.split('/').pop())
    check(`detail: ${view.id}: exactly the index${firstZ8 ? ' (once)' : ' (not again)'} + the ${expected.length} cells deck.gl shows, each once`, sameSet(got, want), `requested ${got.join(', ')}; expected ${want.join(', ')}`)
    check(`detail: ${view.id}: those cells drawn over the 4096 relief`, sameSet(st.drawn, expected) && st.stack.indexOf('earth-relief') >= 0 && st.stack.indexOf('earth-relief') < st.stack.indexOf(`${DETAIL_PREFIX}${expected[0]}`) && st.reliefImage?.[0] === 4096, `drawn ${st.drawn.join(', ')}; stack ${st.stack.join(', ')}`)
    firstZ8 = false
    if (SHOTS) {
      await page.screenshot({ path: join(SHOTS, `${view.id}-after.png`) })
      await page.evaluate((p) => window.__deck.setProps({ layerFilter: ({ layer }) => !layer.id.startsWith(p) }), DETAIL_PREFIX)
      await settle(page, null)
      await page.screenshot({ path: join(SHOTS, `${view.id}-before.png`) })
      await page.evaluate((p) => window.__deck.setProps({ layerFilter: ({ layer }) => !layer.id.startsWith(p) && layer.id !== 'population' }), DETAIL_PREFIX)
      writeFileSync(join(SHOTS, `${view.id}-before-basemap-only.png`), await settle(page, null, { background: '#000000' }))
      await page.evaluate(() => window.__deck.setProps({ layerFilter: ({ layer }) => layer.id !== 'population' }))
      writeFileSync(join(SHOTS, `${view.id}-after-basemap-only.png`), await settle(page, null, { background: '#000000' }))
      await page.evaluate(() => window.__deck.setProps({ layerFilter: null }))
      await settle(page, null)
      log(`  saved ${view.id}-{before,after}{,-basemap-only}.png`)
    }
    await detailGeoreference(page, browser, server, `detail georef ${view.id}`, expected)
  }
  const held = (await detailState(page)).held
  check(`detail: at most ${DETAIL_MAX_HELD} cells held`, held.length <= DETAIL_MAX_HELD, held.join(', '))
  const fin = await basemapState(page)
  check('detail: no unhandled rejection / page error', fin.rejections.length === 0 && app.pageErrors.length === 0, [...fin.rejections, ...app.pageErrors].join(' | '))
  check('detail: 0 console errors', app.consoleErrors.length === 0, app.consoleErrors.join(' | '))
  await context.close()

  // A deep link straight to zoom 8: the cells still wait for the overview to paint (and the relief).
  log('  deep link to Cairo at zoom 8')
  const ctx2 = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  const deep = await boot(ctx2, server, { hash: '#31.2400/30.0400/8.00' })
  await waitDetail(deep.page, 'cells drawn after a deep link', (st) => st.drawn.length > 0)
  const bs = await basemapState(deep.page)
  const cellsFetched = bs.fetches.filter((f) => isDetail(f.url))
  const reliefAt = bs.fetches.find((f) => isRelief(f.url))?.at ?? Infinity
  check(
    'detail: deep link — no cell or index requested before the overview painted, nor before the relief',
    cellsFetched.length > 0 && bs.paintedAt !== null && cellsFetched.every((f) => f.paintedAt !== null && f.at >= f.paintedAt && f.at > reliefAt),
    `population first drawn at ${bs.paintedAt?.toFixed(0)} ms, relief requested at ${reliefAt.toFixed(0)} ms, first detail request ${cellsFetched[0]?.url.split('/').pop()} at ${cellsFetched[0]?.at.toFixed(0)} ms`,
  )
  await ctx2.close()
}

async function phaseDetailFail(browser, server) {
  log('— phase detailfail: every relief detail cell request blocked —')
  const context = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  const blocked = []
  await context.route('**/basemap/relief-detail/*.jpg', (route) => {
    blocked.push(route.request().url().split('/').pop())
    return route.abort('blockedbyclient')
  })
  const app = await boot(context, server)
  const warnings = []
  app.page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text())
  })
  const { page } = app
  const cairo = DETAIL_VIEWS[0]
  await goView(page, VIEWS[0])
  await waitFor(page, 'the relief on screen', (s) => s.basemap?.relief === 'ready')
  await goView(page, cairo)
  const expected = (await page.evaluate(deckDetailCells, [DETAIL_CELL_DEG, ...DETAIL_LAT])).filter((k) => DETAIL_INDEX.has(k))
  const start = Date.now()
  while (warnings.filter((w) => /relief detail/.test(w)).length < expected.length && Date.now() - start < 240_000) await sleep(500)
  const frame = await settle(page, null)
  const st = await detailState(page)
  check('detailfail: every in-view cell was requested once and blocked', sameSet(blocked, expected.map((k) => `${k}.jpg`)), `blocked ${blocked.join(', ')}`)
  check('detailfail: the 4096 relief stays drawn, no cell layer, nothing held', st.stack.includes('earth-relief') && st.reliefImage?.[0] === 4096 && st.drawn.length === 0 && st.held.length === 0, `stack ${st.stack.join(', ')}`)
  const again = await settle(page, null)
  check('detailfail: the frame is stable', samePixels(frame, again).identical)
  await goView(page, DETAIL_VIEWS[1])
  await settle(page, null)
  const n = blocked.length
  await goView(page, cairo)
  await settle(page, null)
  check('detailfail: a pan away and back does not ask for the failed cells again', blocked.length === n && blocked.filter((u) => u === `${expected[0]}.jpg`).length === 1, `${blocked.length} blocked in all; ${blocked.join(', ')}`)
  const fin = await basemapState(page)
  check('detailfail: no unhandled rejection / page error', fin.rejections.length === 0 && app.pageErrors.length === 0, [...fin.rejections, ...app.pageErrors].join(' | '))
  const other = app.consoleErrors.filter((e) => !/Failed to load resource/.test(e))
  log(`  console errors: ${app.consoleErrors.length} (the browser's own "Failed to load resource" lines for blocked requests: ${app.consoleErrors.length - other.length}); app warnings naming the detail: ${warnings.filter((w) => /relief detail/.test(w)).length}`)
  check('detailfail: no console error from the app; a console.warn per blocked cell', other.length === 0 && warnings.filter((w) => /relief detail/.test(w)).length === n, other.join(' | ') || warnings.join(' | '))
  await context.close()

  log('  the index blocked')
  const ctx2 = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  const idxBlocked = []
  await ctx2.route('**/basemap/relief-detail/index.json', (route) => {
    idxBlocked.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  const app2 = await boot(ctx2, server)
  const warn2 = []
  app2.page.on('console', (m) => {
    if (m.type() === 'warning') warn2.push(m.text())
  })
  await goView(app2.page, VIEWS[0])
  await waitFor(app2.page, 'the relief on screen', (s) => s.basemap?.relief === 'ready')
  await goView(app2.page, cairo)
  const t2 = Date.now()
  while (!warn2.some((w) => /relief detail index/.test(w)) && Date.now() - t2 < 240_000) await sleep(500)
  await settle(app2.page, null)
  await goView(app2.page, DETAIL_VIEWS[2])
  await settle(app2.page, null)
  const st2 = await detailState(app2.page)
  check('detailfail: index blocked — requested once, no cell requested, the 4096 relief stays', idxBlocked.length === 1 && !app2.requests.some((u) => isDetail(u) && u.endsWith('.jpg')) && st2.reliefImage?.[0] === 4096 && st2.drawn.length === 0, `${app2.requests.join(', ')}`)
  const other2 = app2.consoleErrors.filter((e) => !/Failed to load resource/.test(e))
  check('detailfail: index blocked — no console error from the app, a console.warn', other2.length === 0 && warn2.some((w) => /relief detail index/.test(w)), other2.join(' | '))
  await ctx2.close()
}

async function phaseRaw(browser, server) {
  log(`— phase raw: ${RAW_TEXTURE} served as the texture —`)
  const context = await browser.newContext({ viewport: CANVAS, deviceScaleFactor: 1 })
  const body = readFileSync(RAW_TEXTURE)
  await context.route('**/basemap/black-marble-*', (route) => route.fulfill({ status: 200, contentType: 'image/jpeg', body }))
  const app = await boot(context, server)
  const { page } = app
  for (const view of VIEWS.slice(1)) {
    await goView(page, view)
    await settle(page, view.tier)
    if ((await basemapState(page)).pressed !== 'true') {
      await toggle(page, 'click')
      await waitFor(page, 'night lights on screen', (s) => s.drawn.includes('earth-night'))
    }
    await settle(page, view.tier)
    await page.screenshot({ path: join(SHOTS ?? '.', `${view.id}-night-raw.png`) })
    log(`  saved ${view.id}-night-raw.png`)
  }
  await context.close()
}

async function main() {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  let LMID = null
  if (!BASELINE_OUT) {
    const { INFERNO_MID_LUMINANCE } = await import('../../src/lib/basemap.ts')
    LMID = INFERNO_MID_LUMINANCE
    const km = await nearestPopulatedKm(PLACES)
    PLACES.forEach((p, i) => check(`${p.id}: no populated cell within ${EMPTY_KM} km`, km[i] >= EMPTY_KM, `nearest ${km[i].toFixed(0)} km`))
  }
  const server = await ensureDevServer({ root: ROOT, port: PORT, log })
  const { browser } = await launchBrowser(CANVAS)
  try {
    if (ONLY.includes('main')) await phaseMain(browser, server, LMID)
    if (ONLY.includes('fail') && !BASELINE_OUT) await phaseFail(browser, server)
    if (ONLY.includes('relieffail') && !BASELINE_OUT) await phaseReliefFail(browser, server)
    if (ONLY.includes('max2048') && !BASELINE_OUT) await phaseMax2048(browser, server)
    if (ONLY.includes('detail') && !BASELINE_OUT) await phaseDetail(browser, server)
    if (ONLY.includes('detailfail') && !BASELINE_OUT) await phaseDetailFail(browser, server)
    if (ONLY.includes('raw') && RAW_TEXTURE) await phaseRaw(browser, server)
  } catch (err) {
    check(`run completed`, false, err instanceof Error ? err.stack : String(err))
  } finally {
    await browser.close().catch(() => {})
    await server.stop()
  }
  const failed = checks.filter((c) => !c.ok)
  log(failed.length ? `FAIL (${failed.length} of ${checks.length} checks)` : `PASS (${checks.length} checks)`)
  process.exit(failed.length ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
