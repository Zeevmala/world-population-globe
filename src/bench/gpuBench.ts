/**
 * The GPU benchmark's in-page runner (`npm run bench:gpu`; `?bench=gpu`). Its own chunk:
 * `main.tsx` imports it dynamically behind the flag, so a normal load never fetches it.
 *
 * Three phases, each recording the browser's frame intervals (rAF deltas) while the camera
 * is written every frame, so deck.gl has a new view to draw on each one (a production build
 * exposes no redraw counter to confirm it):
 *   1. cells — REAL r8 cells (the committed tiles, no synthetic cells) around each city at
 *      120 k, 200 k and 300 k cells, orbiting. The cells are the app's own cull of the merged
 *      tiles (`cullForView`, with the cap passed in), drawn by the app's own population layer
 *      through the store's `benchCells` override, at the zoom where the cull window holds at
 *      least the largest cap. Tier selection still runs underneath, as it would.
 *   2. tiers — the normal render path, crossing each tier threshold up and back.
 *   3. basemap — the night-lights toggle, on and off.
 * The raw intervals go to the launcher (`scripts/bench/gpu_bench.mjs`), which summarises,
 * validates and writes them. Nothing here keeps a per-cell object: tiles are typed-array
 * columns, merged by `mergeTiles`, and the drawn set is a `Uint32Array` of indices.
 */
import type { TileCols } from '../data/tileStream'
import type { GlobeViewState, LodData, TileIndex } from '../types'
import type { BenchFlag } from './flag'
import type { BenchDeps } from './deps'
import { CROSSING_PLACE, benchPlan, browserFamily, crossingZoom, findBenchZoom, orbitView } from './plan'
import type { BenchPlace, BenchPlan } from './plan'

/** In the payload, and what the launcher's chunk check looks for: present here, absent from the entry chunk. */
export const RUNNER_MARKER = 'wpg-gpu-bench-runner'

/** Where the launcher's server takes the results (`scripts/bench/gpu/serve.mjs`). */
const RESULT_PATH = '/__gpu-bench/result'

interface RawPhase {
  id: string
  kind: 'cells' | 'tier' | 'basemap'
  label: string
  deltas: number[]
  place?: string
  cap?: number
  cells?: number
  zoom?: number
  setupMs?: number
  switches?: number
  reached?: boolean
  toggleMaxMs?: number[]
}

/** Set once by {@link startGpuBenchOnce}: the store and the render-path functions `Globe` hands over. */
let deps: BenchDeps
const state = () => deps.store.getState()

function status(text: string): void {
  let el = document.getElementById('gpu-bench-status')
  if (!el) {
    el = document.createElement('div')
    el.id = 'gpu-bench-status'
    el.setAttribute('style', 'position:fixed;left:8px;top:8px;z-index:9999;padding:6px 10px;background:rgba(0,0,0,.75);color:#fff;font:12px/1.4 monospace;border-radius:4px;max-width:60vw;white-space:pre-wrap')
    document.body.appendChild(el)
  }
  el.textContent = `GPU bench — ${text}`
  // The launcher echoes these to the terminal (`scripts/bench/gpu_bench.mjs`).
  console.info(`[gpu-bench] ${text}`)
}

const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r))

/**
 * Write `camera(t)` every frame and record the frame intervals, until `maxMs` has passed and
 * `until()` holds (or `waitMs` more, if it never does). At least `minFrames` are recorded:
 * a software rasterizer can spend the whole window in one frame.
 */
async function drive(
  camera: (tMs: number) => GlobeViewState,
  maxMs: number,
  out: number[],
  opts: { until?: () => boolean; waitMs?: number; minFrames?: number; onFrame?: () => void } = {},
): Promise<boolean> {
  const { until = () => true, waitMs = 0, minFrames = 3, onFrame } = opts
  const t0 = performance.now()
  let last = await nextFrame()
  let frames = 0
  for (;;) {
    const elapsed = last - t0
    const v = state().viewState
    state().setViewState({ ...v, ...camera(elapsed) })
    const now = await nextFrame()
    out.push(now - last)
    last = now
    frames++
    onFrame?.()
    if (frames < minFrames) continue
    const done = until()
    if (now - t0 >= maxMs && done) return true
    if (now - t0 >= maxMs + waitMs) return done
  }
}

/** The renderer string, from a throwaway context on the same GPU. */
function readRenderer(): { renderer: string; vendor: string; maxTextureSize: number | null } {
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl) return { renderer: 'unavailable', vendor: 'unavailable', maxTextureSize: null }
  const dbg = gl.getExtension('WEBGL_debug_renderer_info')
  const out = {
    renderer: String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
    vendor: String(gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR)),
    maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
  }
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return out
}

function readCanvas() {
  const c = document.getElementById('deckgl-overlay') as HTMLCanvasElement | null
  return {
    cssWidth: c ? c.clientWidth : window.innerWidth,
    cssHeight: c ? c.clientHeight : window.innerHeight,
    bufferWidth: c ? c.width : null,
    bufferHeight: c ? c.height : null,
    dpr: window.devicePixelRatio || 1,
  }
}

/** Poll per frame until `cond` holds or `ms` passes; true if it held. */
async function waitFor(cond: () => boolean, ms: number): Promise<boolean> {
  const t0 = performance.now()
  while (!cond()) {
    if (performance.now() - t0 > ms) return false
    await nextFrame()
  }
  return true
}

/** No tile stream is fetching, and the tier on screen is the one this view wants. */
function tierSettled(): boolean {
  const s = state()
  if (Object.values(s.tiles).some((t) => t.status === 'loading')) return false
  const want = deps.wantedTier(s.viewState, s.selectionCanvas, s.manifest)
  return !want || s.activeLod === want.lod
}

/** One city's real r8 cells: the tiles under the window, merged, at the zoom that holds the largest cap. */
async function cellsFor(place: BenchPlace, plan: BenchPlan, idx: TileIndex, cache: Map<string, TileCols>) {
  const s = state()
  const lods = s.manifest!.lods
  const r8 = lods.length - 1
  const canvas = s.canvas
  const files = deps.tileFiles(idx)
  const target = Math.max(...plan.caps)
  const merged: { data: LodData | null } = { data: null }
  const at = (zoom: number): GlobeViewState => ({ ...s.viewState, longitude: place.longitude, latitude: place.latitude, zoom })
  const countAt = async (zoom: number) => {
    const parents = deps.selectParents(at(zoom), canvas, idx.parentRes, 0).visible.filter((p) => files.has(p))
    const missing = parents.filter((p) => !cache.has(p))
    status(`${place.name}: loading ${missing.length} r8 tiles for zoom ${zoom.toFixed(2)}`)
    await Promise.all(
      missing.map(async (p) => {
        const cols = await deps.decodeTable(`${deps.base}${files.get(p)}`)
        cache.set(p, { h3: cols.h3.packed, population: cols.population, lng: cols.lng, lat: cols.lat })
      }),
    )
    const data = deps.mergeTiles(parents, cache, idx, lods[r8].lod)
    merged.data = data
    return deps.cullWindowCells(data, at(zoom), canvas).length
  }
  const start = deps.tierEntry(lods, r8, place.latitude, s.selectionCanvas)
  const { zoom, count } = await findBenchZoom(countAt, target, start)
  return { data: merged.data!, zoom, windowCells: count, view: at(zoom) }
}

async function cellsPhases(plan: BenchPlan, phases: RawPhase[]): Promise<void> {
  const s = state()
  const r8 = s.manifest!.lods[s.manifest!.lods.length - 1]
  const res = await fetch(`${deps.base}${r8.indexFile}`)
  if (!res.ok) throw new Error(`r8 tile index: HTTP ${res.status}`)
  const idx = (await res.json()) as TileIndex
  for (const place of plan.places) {
    const cache = new Map<string, TileCols>()
    const { data, zoom, windowCells, view } = await cellsFor(place, plan, idx, cache)
    // Let the normal path settle under the camera first (its own tier's tiles for this view),
    // so its fetches and re-culls land in no recorded frame.
    status(`${place.name}: settling at zoom ${zoom.toFixed(2)}`)
    await drive((t) => orbitView(place, zoom, state().canvas, t, plan.orbitMs), 0, [], { until: tierSettled, waitMs: plan.waitMs })
    for (const cap of plan.caps) {
      const { indices } = deps.cullForView(data, view, state().canvas, cap)
      // A tier at or under the shipped cap comes back un-culled (null): draw it whole.
      const drawn = indices ?? Uint32Array.from({ length: data.h3.length }, (_, i) => i)
      const label = `${place.name} ${Math.round(cap / 1000)}k`
      status(`${label}: ${drawn.length.toLocaleString()} cells at zoom ${zoom.toFixed(2)} — uploading`)
      const setup: number[] = []
      state().setBenchCells({ data, indices: drawn, key: `${place.id}:${cap}` })
      // The first frames pay the tessellation and the upload; recorded apart from the orbit.
      const camera = (t: number) => orbitView(place, zoom, state().canvas, t, plan.orbitMs)
      await drive(camera, 0, setup, { minFrames: 3 })
      status(`${label}: orbiting ${plan.orbitMs / 1000} s`)
      const deltas: number[] = []
      await drive(camera, plan.orbitMs, deltas)
      phases.push({
        id: `cells:${place.id}:${cap}`,
        kind: 'cells',
        label,
        place: place.name,
        cap,
        cells: drawn.length,
        zoom: Math.round(zoom * 100) / 100,
        setupMs: Math.round(Math.max(...setup) * 10) / 10,
        reached: windowCells >= cap,
        deltas,
      })
    }
    state().setBenchCells(null)
  }
}

async function tierPhases(plan: BenchPlan, phases: RawPhase[]): Promise<void> {
  const place = CROSSING_PLACE
  const lods = state().manifest!.lods
  for (let i = 1; i < lods.length; i++) {
    const t = deps.tierEntry(lods, i, place.latitude, state().selectionCanvas)
    const label = `${lods[i - 1].lod} ↔ ${lods[i].lod}`
    const wobble = (zoom: number) => (ms: number) => orbitView(place, zoom, state().canvas, ms, 4000, 0.01)
    // Warm: the upper tier's data loaded once, so the crossings time the switch, not the network.
    status(`${label}: warming (threshold ${t.toFixed(2)})`)
    const warm: number[] = []
    const lower = lods[i - 1].lod
    const upper = lods[i].lod
    let reached = await drive(wobble(crossingZoom(t, 1, 1, true)), 0, warm, { until: () => state().activeLod === upper && tierSettled(), waitMs: plan.waitMs })
    reached = (await drive(wobble(crossingZoom(t, 1, 1, false)), 0, warm, { until: () => state().activeLod === lower, waitMs: plan.waitMs })) && reached
    const deltas: number[] = []
    let switches = 0
    let prev = state().activeLod
    const count = () => {
      const now = state().activeLod
      if (now !== prev) switches++
      prev = now
    }
    for (let c = 0; c < plan.crossingCycles; c++) {
      for (const up of [true, false]) {
        status(`${label}: crossing ${c + 1}/${plan.crossingCycles} ${up ? 'up' : 'down'}`)
        const goal = up ? upper : lower
        const tween = (ms: number) => wobble(crossingZoom(t, ms, plan.tweenMs, up))(ms)
        reached =
          (await drive(tween, plan.tweenMs, deltas, { until: () => state().activeLod === goal, waitMs: plan.waitMs, onFrame: count })) && reached
      }
    }
    phases.push({ id: `tier:${lods[i - 1].lod}-${lods[i].lod}`, kind: 'tier', label, zoom: Math.round(t * 100) / 100, switches, reached, deltas })
  }
}

async function basemapPhases(plan: BenchPlan, phases: RawPhase[]): Promise<void> {
  const place = CROSSING_PLACE
  const lods = state().manifest!.lods
  const canvas = state().selectionCanvas
  // Inside the mid band at Delhi: a culled tier under the texture, as a user would see it.
  const mid = Math.min(2, lods.length - 1)
  const zoom = (deps.tierEntry(lods, mid, place.latitude, canvas) + deps.tierEntry(lods, Math.min(mid + 1, lods.length - 1), place.latitude, canvas)) / 2
  const camera = (ms: number) => orbitView(place, zoom, state().canvas, ms, 6000, 0.02)
  await drive(camera, 0, [], { until: tierSettled, waitMs: plan.waitMs })
  const on: RawPhase = { id: 'basemap:night-on', kind: 'basemap', label: 'night lights on', zoom: Math.round(zoom * 100) / 100, deltas: [], toggleMaxMs: [], reached: true }
  const off: RawPhase = { id: 'basemap:night-off', kind: 'basemap', label: 'night lights off', zoom: on.zoom, deltas: [], toggleMaxMs: [], reached: true }
  for (let c = 0; c < plan.toggleCycles; c++) {
    for (const phase of [on, off]) {
      const want = phase === on ? 'night' : 'relief'
      status(`${phase.label} ${c + 1}/${plan.toggleCycles}`)
      state().toggleBasemap()
      const deltas: number[] = []
      const ok = await drive(camera, plan.toggleHoldMs, deltas, { until: () => deps.shownBasemap(state().basemap) === want, waitMs: plan.waitMs })
      phase.reached = phase.reached && ok
      phase.deltas.push(...deltas)
      phase.toggleMaxMs!.push(Math.round(Math.max(...deltas) * 10) / 10)
    }
  }
  phases.push(on, off)
}

async function run(flag: BenchFlag): Promise<void> {
  const plan = benchPlan(flag.short)
  status('waiting for the app')
  await waitFor(() => state().status === 'ready' && !!state().manifest, 10 * 60_000)
  state().setAutoRotate(false)
  // The relief is fetched after the first paint; let it land so its upload is in no phase.
  await waitFor(() => state().basemap.relief === 'ready' || state().basemap.relief === 'failed', plan.waitMs)
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands.map((b) => b.brand) ?? []
  const gpu = readRenderer()
  const phases: RawPhase[] = []
  const t0 = performance.now()
  await cellsPhases(plan, phases)
  await tierPhases(plan, phases)
  await basemapPhases(plan, phases)
  const payload = {
    runner: RUNNER_MARKER,
    mode: plan.mode,
    renderer: gpu.renderer,
    vendor: gpu.vendor,
    maxTextureSize: gpu.maxTextureSize,
    browser: browserFamily(navigator.userAgent, brands),
    canvas: readCanvas(),
    runMs: Math.round(performance.now() - t0),
    phases,
  }
  status('done — sending results')
  const body = JSON.stringify(payload)
  try {
    const res = await fetch(RESULT_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    status('done — the results are in the terminal that ran `npm run bench:gpu`')
  } catch (e) {
    // No launcher to take them (opened by hand): leave them on the page to copy.
    status(`done — could not send the results (${e instanceof Error ? e.message : String(e)}); copy them from the box below`)
    const area = document.createElement('textarea')
    area.value = body
    area.setAttribute('style', 'position:fixed;left:8px;top:48px;z-index:9999;width:60vw;height:40vh')
    document.body.appendChild(area)
  }
}

let started = false

/** Start the bench once per page (StrictMode mounts `Globe`'s effects twice in development). */
export function startGpuBenchOnce(flag: BenchFlag, borrowed: BenchDeps): void {
  if (started) return
  started = true
  deps = borrowed
  run(flag).catch((e) => {
    console.error('GPU bench failed', e)
    status(`failed: ${e instanceof Error ? e.message : String(e)}`)
    void fetch(RESULT_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runner: RUNNER_MARKER, error: String(e) }) }).catch(() => {})
  })
}
