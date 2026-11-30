/**
 * render — the main-thread JavaScript a re-cull and a tier entry cost, timed in Node.
 *
 * Headless Chromium here is SwiftShader, so its frame times say nothing about a real GPU
 * (knowledge/verification-limits.md); the geometry path is pure JS (h3 boundaries, deck.gl's
 * path rows and tesselator, attribute fills), so a Node timing transfers. The GPU side is
 * unmeasured here and is a judged parameter.
 *
 * Promoted from the 2026-11-30 review's `tess_bench.mjs` / `misc.mjs`, with the app's own
 * layer (`buildPopulationLayer`) supplying the accessors and the real
 * `PolygonLayer._getPaths` building the rows.
 */
import { CANVAS, ROOT, importSrc, loadTier, readManifest } from './io.mjs'
import { median } from '../core.mjs'

const REPEATS = 7
const ENTRY_RUNS = 5
const BENCH_VIEW = { longitude: 77, latitude: 20, zoom: 2.5 } // India — the mid cull holds the 120 k cap here
const ENTRY_PLACES = [
  ['India', 77, 20],
  ['Tokyo', 139.7, 35.68],
  ['Europe', 10, 50],
]

function timeMedian(fn, repeats = REPEATS) {
  fn() // warm-up, not counted
  const ts = []
  for (let r = 0; r < repeats; r++) {
    const t0 = performance.now()
    fn()
    ts.push(performance.now() - t0)
  }
  return median(ts)
}

export async function measureRender() {
  const manifest = await readManifest()
  const { _GlobeViewport: GlobeViewport } = await import(`${ROOT}/node_modules/@deck.gl/core/dist/index.js`)
  const PolygonTesselator = (await import(`${ROOT}/node_modules/@deck.gl/layers/dist/solid-polygon-layer/polygon-tesselator.js`)).default
  const { cullForView } = await importSrc('src/lib/lod.ts')
  const { BoundaryCache, HI_WORD, LO_WORD, h3Words } = await importSrc('src/lib/h3Boundary.ts')
  const { buildPopulationLayer } = await importSrc('src/layers/populationLayer.ts')
  const { densityDomainMax } = await importSrc('src/lib/density.ts')
  const { tierEntry } = await importSrc('src/lib/tierBands.ts')

  const mid = await loadTier(manifest, 'mid')
  const words = h3Words(mid.h3.packed)
  const domainMax = densityDomainMax(manifest)
  const all = cullForView(mid, BENCH_VIEW, CANVAS).indices
  const vp = new GlobeViewport({ ...CANVAS, ...BENCH_VIEW })
  const out = {}
  const detail = []

  for (const N of [60_000, 120_000]) {
    if (all.length < N) throw new Error(`the bench view's cull holds ${all.length} cells, fewer than ${N}`)
    const idx = all.slice(0, N)
    const cache = new BoundaryCache()
    const layer = buildPopulationLayer(mid, idx, 'eval', false, domainMax, 1, () => {}, cache)
    const { getPolygon, getElevation, getFillColor } = layer.props
    const container = layer.props.data
    // Warm the boundary cache: a re-cull over an overlapping window finds its cells there.
    for (let k = 0; k < N; k++) getPolygon(null, { index: k })

    // A: PolygonLayer._getPaths — deck.gl's own code on the app's layer. An extruded layer
    // never draws the stroke these rows feed, but builds and keeps them in layer state.
    let paths = null
    const tPaths = timeMedian(() => {
      paths = layer._getPaths()
    })
    if (N === 120_000) out['render.recull_objects'] = { value: paths.length, detail: `${paths.length.toLocaleString('en-US')} rows (each with a __source object) kept by PolygonLayer._getPaths for a ${N.toLocaleString('en-US')}-cell re-cull` }

    // B: the tesselator as SolidPolygonLayer runs it (fp64 preprojection on GlobeView).
    const tess = new PolygonTesselator({ preproject: vp.projectFlat.bind(vp), fp64: true, IndexType: Uint32Array })
    const tTess = timeMedian(() =>
      tess.updateGeometry({ data: container, normalize: false, geometryBuffer: undefined, buffers: {}, getGeometry: getPolygon, positionFormat: 'XY', wrapLongitude: false, resolution: vp.resolution, fp64: true, dataChanged: true, full3d: false }),
    )
    const starts = tess.vertexStarts
    const nV = tess.instanceCount
    // C: per-vertex attribute fills from the layer's accessors (deck.gl's standard loop).
    const elev = new Float32Array(nV)
    const colors = new Uint8Array(nV * 4)
    const pick = new Uint8Array(nV * 4)
    const info = { index: -1 }
    const tElev = timeMedian(() => {
      for (let k = 0; k < N; k++) {
        info.index = k
        const v = getElevation(null, info)
        for (let j = starts[k]; j < starts[k + 1]; j++) elev[j] = v
      }
    })
    const tCol = timeMedian(() => {
      for (let k = 0; k < N; k++) {
        info.index = k
        const v = getFillColor(null, info)
        for (let j = starts[k]; j < starts[k + 1]; j++) {
          colors[4 * j] = v[0]
          colors[4 * j + 1] = v[1]
          colors[4 * j + 2] = v[2]
          colors[4 * j + 3] = v[3]
        }
      }
    })
    const tPick = timeMedian(() => {
      for (let k = 0; k < N; k++) {
        const c = k + 1
        for (let j = starts[k]; j < starts[k + 1]; j++) {
          pick[4 * j] = c & 255
          pick[4 * j + 1] = (c >> 8) & 255
          pick[4 * j + 2] = (c >> 16) & 255
        }
      }
    })
    // D: the fp64 high/low split before upload.
    const pos = tess.get('positions')
    const tSplit = timeMedian(() => {
      const o = new Float32Array(nV * 6)
      for (let i = 0; i < nV * 3; i++) {
        const v = pos[i]
        const hi = Math.fround(v)
        o[2 * i] = hi
        o[2 * i + 1] = v - hi
      }
      return o
    })
    const total = tPaths + tTess + tElev + tCol + tPick + tSplit
    const id = N === 60_000 ? 'render.geometry_60k_ms' : 'render.geometry_120k_ms'
    const f = (x) => x.toFixed(1)
    out[id] = { value: total, detail: `median of ${REPEATS}: _getPaths ${f(tPaths)} + tesselate ${f(tTess)} + elevation ${f(tElev)} + color ${f(tCol)} + picking ${f(tPick)} + fp64 split ${f(tSplit)} ms` }
    paths = null
  }

  // Tier entry into mid on 1280×800 at its own threshold: the first cull of the tier (unit
  // vectors built on first use) + boundaries for every culled cell with a cold cache.
  const iMid = manifest.lods.findIndex((l) => l.lod === 'mid')
  let worst = { total: -1 }
  for (const [name, lng, lat] of ENTRY_PLACES) {
    const view = { longitude: lng, latitude: lat, zoom: tierEntry(manifest.lods, iMid, lat, CANVAS) }
    const culls = []
    const colds = []
    let cells = 0
    for (let r = 0; r < ENTRY_RUNS; r++) {
      const fresh = { ...mid } // a new tier object: no cached unit vectors, as on first arrival
      let t0 = performance.now()
      const c = cullForView(fresh, view, CANVAS)
      culls.push(performance.now() - t0)
      cells = c.indices.length
      const cache = new BoundaryCache()
      t0 = performance.now()
      for (const s of c.indices) cache.polygon(words[2 * s + LO_WORD], words[2 * s + HI_WORD])
      colds.push(performance.now() - t0)
    }
    const cull = median(culls)
    const cold = median(colds)
    detail.push(`${name} z${view.zoom.toFixed(2)} ${cells.toLocaleString('en-US')} cells: cull ${cull.toFixed(0)} + cold boundaries ${cold.toFixed(0)} ms`)
    if (cull + cold > worst.total) worst = { total: cull + cold }
  }
  out['render.tier_entry_mid_ms'] = { value: worst.total, detail: `worst of ${ENTRY_PLACES.length} places, median of ${ENTRY_RUNS} each — ${detail.join('; ')}` }
  return out
}
