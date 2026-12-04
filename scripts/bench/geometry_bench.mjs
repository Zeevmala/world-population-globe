#!/usr/bin/env node
/**
 * Node timing of the population layer's per-re-cull geometry JS on the committed data:
 * BEFORE — the `PolygonLayer` path this layer used to render (deck.gl's real
 * `PolygonLayer._getPaths`, then its fill sublayer's `PolygonTesselator` calling `getPolygon`
 * per cell and earcut per cell); AFTER — the binary path `src/layers/populationLayer.ts`
 * renders now (`buildColumnGeometry` from the boundary cache, then the same tesselator in
 * binary mode, which reads no polygon and runs no earcut). Both with a WARM boundary cache —
 * a pan's re-cull over an overlapping window — on the India cull at zoom 2.5, which holds
 * more than the 120 k cap.
 *
 * Also printed: the density column the container carries (`cellDensities`, the drawn cells'
 * people/km² over the modelled true area — `lib/cellDensity.ts`), built once per (tier, cull)
 * from the tier's cached unit vectors, whose one-time build is timed too; the per-vertex
 * attribute fills both paths share (elevation, colour,
 * picking, the fp64 split of the uploaded positions — 3 floats a vertex before, 2 after),
 * whether the two paths' positions / indices / vertexValid are identical, and the JS
 * objects each re-cull leaves reachable from what the layer keeps (`_getPaths` rows and
 * their `__source` and ring arrays before; the data container after).
 *
 * Headless Chromium here is SwiftShader, so its frame times say nothing about a real GPU
 * (knowledge/verification-limits.md); this is main-thread JS, so a Node timing transfers.
 * The GPU upload and draw are unmeasured.
 *
 * Promoted from the 2026-11-30 review's `tess_bench.mjs`.
 *
 * Usage: node scripts/bench/geometry_bench.mjs [mid|r5] [--repeats=N]
 */
import { register } from 'node:module'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

register('../eval/ts-hooks.mjs', import.meta.url) // extensionless relative imports in src/

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { parquetMetadataAsync } = await import('hyparquet')
const { parquetReadColumn } = await import('hyparquet/src/read.js')
const { _GlobeViewport: GlobeViewport } = await import('@deck.gl/core')
const { PolygonLayer } = await import('@deck.gl/layers')
// deck.gl's tesselator, by path (not a package export).
const PolygonTesselator = (await import('../../node_modules/@deck.gl/layers/dist/solid-polygon-layer/polygon-tesselator.js')).default
const { cullForView } = await import('../../src/lib/lod.ts')
const { h3Column, packH3 } = await import('../../src/data/h3Column.ts')
const { BoundaryCache, HI_WORD, LO_WORD, h3Words } = await import('../../src/lib/h3Boundary.ts')
const { buildColumnGeometry } = await import('../../src/lib/columnGeometry.ts')
const { densityColor } = await import('../../src/lib/colorRamp.ts')
const { cellAreaKm2, densityDomainMax, makeDensityNorm } = await import('../../src/lib/density.ts')
const { cellDensities } = await import('../../src/lib/cellDensity.ts')
const { unitVectors } = await import('../../src/lib/lod.ts')

const TIER = process.argv.slice(2).find((a) => !a.startsWith('--')) || 'mid'
const arg = process.argv.find((a) => a.startsWith('--repeats='))
const REPEATS = arg ? Math.max(1, Number(arg.split('=')[1]) | 0) : 7
const CANVAS = { width: 1280, height: 800 }
const VIEW = { longitude: 77, latitude: 20, zoom: 2.5 }
const SIZES = [30_000, 60_000, 120_000]

const manifest = JSON.parse(await readFile(path.join(ROOT, 'public/data/manifest.json'), 'utf8'))
const entry = manifest.lods.find((l) => l.lod === TIER && l.file)
if (!entry) throw new Error(`no whole tier "${TIER}" in the manifest`)
const buf = await readFile(path.join(ROOT, 'public', entry.file))
const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
const file = { byteLength: bytes.byteLength, slice: (s, e) => bytes.slice(s, e) }
const metadata = await parquetMetadataAsync(file)
const col = (name) => parquetReadColumn({ file, metadata, columns: [name] })
const f32 = (c) => (c instanceof Float32Array ? c : Float32Array.from(c))
const [population, lng, lat] = [f32(await col('population')), f32(await col('lng')), f32(await col('lat'))]
const h3 = h3Column(packH3(await col('h3')))
const data = { lod: TIER, h3Res: entry.h3Res, approxKm: entry.approxKm, h3, population, lng, lat, maxPopulation: 0 }
const words = h3Words(h3.packed)
// The unit vectors are cached per tier on its first cull; time a cold build on a copy.
const tUnit = (() => {
  const t0 = performance.now()
  unitVectors({ ...data })
  return performance.now() - t0
})()
const all = cullForView(data, VIEW, CANVAS).indices
const vp = new GlobeViewport({ ...CANVAS, ...VIEW })
const norm = makeDensityNorm(densityDomainMax(manifest))
const area = cellAreaKm2(entry.h3Res)

const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
function time(fn) {
  fn() // warm-up, not counted
  const ts = []
  for (let r = 0; r < REPEATS; r++) {
    const t0 = performance.now()
    fn()
    ts.push(performance.now() - t0)
  }
  return median(ts)
}
const tesselator = () => new PolygonTesselator({ preproject: vp.projectFlat.bind(vp), fp64: true, IndexType: Uint32Array })
const tessOpts = { normalize: false, positionFormat: 'XY', wrapLongitude: false, resolution: vp.resolution, fp64: true, dataChanged: true, full3d: false }

/**
 * JS objects reachable from `root` (a typed array counts as one), not descending into
 * `stop` (the layer itself, which every `_getPaths` row's `__source.parent` points back to).
 */
function countObjects(root, stop = null) {
  const seen = new Set()
  if (stop) seen.add(stop)
  const stack = [root]
  while (stack.length) {
    const o = stack.pop()
    if (o === null || typeof o !== 'object' || seen.has(o)) continue
    seen.add(o)
    if (ArrayBuffer.isView(o)) continue
    for (const k of Object.keys(o)) stack.push(o[k])
  }
  return seen.size - (stop ? 1 : 0)
}

console.log(`${TIER}: the India z${VIEW.zoom} cull holds ${all.length.toLocaleString('en-US')} cells; median of ${REPEATS} (ms), boundary cache WARM`)
console.log(`unit vectors (once per tier, cold): ${tUnit.toFixed(1)} ms for ${population.length.toLocaleString('en-US')} cells`)
console.log('')
console.log('cells    | BEFORE _getPaths  tesselate  = geometry | AFTER build  tesselate  = geometry | ×less | density column | shared fills (elev+color+pick) | fp64 split before/after | identical | objects kept before/after')
for (const N of SIZES) {
  if (all.length < N) throw new Error(`the cull holds ${all.length} cells, fewer than ${N}`)
  const idx = all.subarray(0, N)
  const cache = new BoundaryCache()
  for (let k = 0; k < N; k++) cache.polygon(words[2 * idx[k] + LO_WORD], words[2 * idx[k] + HI_WORD])
  const getPolygon = (_, info) => {
    const i = idx[info.index]
    return cache.polygon(words[2 * i + LO_WORD], words[2 * i + HI_WORD])
  }

  // BEFORE: PolygonLayer._getPaths (deck's own code), then the tesselator with the accessor.
  const stockLayer = new PolygonLayer({ id: 'bench', data: { length: N }, extruded: true, getPolygon, positionFormat: 'XY', _normalize: false })
  let paths = null
  const tPaths = time(() => {
    paths = stockLayer._getPaths()
  })
  const stock = tesselator()
  const tTess = time(() => stock.updateGeometry({ ...tessOpts, data: { length: N }, geometryBuffer: undefined, buffers: {}, getGeometry: getPolygon }))
  const objectsBefore = countObjects(paths, stockLayer)
  paths = null

  // AFTER: the boundary cache straight into typed arrays, then the tesselator in binary mode.
  let geom = null
  const tBuild = time(() => {
    geom = buildColumnGeometry(words, idx, N, cache)
  })
  const container = { length: N, startIndices: geom.startIndices, attributes: { getPolygon: { value: geom.positions, size: 2 }, indices: { value: geom.indices, size: 1 } } }
  const binary = tesselator()
  const tBin = time(() =>
    binary.updateGeometry({ ...tessOpts, data: container, geometryBuffer: container.attributes.getPolygon, buffers: container.attributes, getGeometry: getPolygon }),
  )
  // The container's density column (true-area model), once per (tier, cull).
  const unit = unitVectors(data)
  let density = null
  const tDensity = time(() => {
    density = cellDensities(population, unit, words, idx, N, area)
  })
  container.density = density
  const objectsAfter = countObjects(container)

  // Same output?
  const nV = stock.instanceCount
  const refIdx = stock.get('indices')
  const refPos = stock.get('positions')
  const refValid = stock.get('vertexValid')
  let same = binary.instanceCount === nV && binary.vertexCount === refIdx.length && geom.indices.length === refIdx.length
  for (let i = 0; same && i < refIdx.length; i++) same = geom.indices[i] === refIdx[i]
  for (let v = 0; same && v < nV; v++) {
    same = geom.positions[2 * v] === refPos[3 * v] && geom.positions[2 * v + 1] === refPos[3 * v + 1] && binary.get('vertexValid')[v] === refValid[v]
  }

  // Shared: the per-vertex attribute fills deck runs on either path.
  const starts = geom.startIndices
  const elev = new Float32Array(nV)
  const colors = new Uint8Array(nV * 4)
  const pick = new Uint8Array(nV * 4)
  const tFill = time(() => {
    for (let k = 0; k < N; k++) {
      const t = norm(density[k])
      const [r, g, b] = densityColor(t)
      const c = k + 1
      for (let j = starts[k]; j < starts[k + 1]; j++) {
        elev[j] = t
        colors[4 * j] = r
        colors[4 * j + 1] = g
        colors[4 * j + 2] = b
        colors[4 * j + 3] = 255
        pick[4 * j] = c & 255
        pick[4 * j + 1] = (c >> 8) & 255
        pick[4 * j + 2] = (c >> 16) & 255
      }
    }
  })
  // The fp64 high/low split deck makes of the uploaded positions.
  const split = (pos) => () => {
    const o = new Float32Array(pos.length * 2)
    for (let i = 0; i < pos.length; i++) {
      const v = pos[i]
      const hi = Math.fround(v)
      o[2 * i] = hi
      o[2 * i + 1] = v - hi
    }
    return o
  }
  const tSplitBefore = time(split(refPos.subarray(0, nV * 3)))
  const tSplitAfter = time(split(geom.positions))

  const f = (x, w = 7) => x.toFixed(1).padStart(w)
  const before = tPaths + tTess
  const after = tBuild + tBin
  console.log(
    `${N.toLocaleString('en-US').padEnd(8)} |        ${f(tPaths)}    ${f(tTess)}   ${f(before)}  |     ${f(tBuild)}    ${f(tBin)}   ${f(after)}  | ${f(before / after, 5)} | ${f(tDensity, 14)} | ${f(tFill, 20)}          | ${f(tSplitBefore)} / ${f(tSplitAfter, 5)}       | ${String(same).padEnd(9)} | ${objectsBefore.toLocaleString('en-US')} / ${objectsAfter}`,
  )
}
