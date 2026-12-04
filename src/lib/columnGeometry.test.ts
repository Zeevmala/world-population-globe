import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { _GlobeViewport as GlobeViewport } from '@deck.gl/core'
import { cellToBoundary, getPentagons, getResolution, gridDisk, isPentagon, latLngToCell } from 'h3-js'
import { parquetMetadataAsync } from 'hyparquet'
import { parquetReadColumn } from 'hyparquet/src/read.js'

// deck.gl's own H3 accessor and polygon tesselator (neither is a package export): the
// reference every assertion below is held to.
import { flattenPolygon, h3ToPolygon } from '../../node_modules/@deck.gl/geo-layers/dist/h3-layers/h3-utils.js'
import PolygonTesselator from '../../node_modules/@deck.gl/layers/dist/solid-polygon-layer/polygon-tesselator.js'
import { packH3 } from '../data/h3Column'
import { HEXAGON_TRIANGLES, buildColumnGeometry, isConvexCcwHexagon } from './columnGeometry'
import { BoundaryCache, h3Words } from './h3Boundary'

const ROOT = join(__dirname, '..', '..')
const viewport = new GlobeViewport({ width: 1280, height: 800, longitude: 77, latitude: 20, zoom: 3 })

type Tess = InstanceType<typeof PolygonTesselator>
const tesselator = () =>
  new PolygonTesselator({ preproject: viewport.projectFlat.bind(viewport), fp64: true, IndexType: Uint32Array })
const run = (t: Tess, data: unknown, extra: Record<string, unknown>) =>
  t.updateGeometry({
    data,
    normalize: false,
    positionFormat: 'XY',
    wrapLongitude: false,
    resolution: viewport.resolution,
    fp64: true,
    dataChanged: true,
    full3d: false,
    ...extra,
  } as never)

/**
 * The stock path — `H3HexagonLayer`'s per-cell accessor fed to the tesselator as
 * `SolidPolygonLayer` runs it on a GlobeView — against the binary one, on the same cells in
 * the same order. Returns how many cells were not hexagons, and how many hexagons were not
 * convex in [lng, lat] (earcut, not the template).
 */
function expectSameAsStock(ids: string[], cache = new BoundaryCache(1 << 16)) {
  const n = ids.length
  const stock = tesselator()
  run(stock, { length: n }, {
    geometryBuffer: undefined,
    buffers: {},
    getGeometry: (_: unknown, info: { index: number }) => flattenPolygon(h3ToPolygon(ids[info.index])),
  })
  const words = h3Words(packH3(ids))
  const geom = buildColumnGeometry(words, null, n, cache)
  const binary = tesselator()
  const buffers = { getPolygon: { value: geom.positions, size: 2 }, indices: { value: geom.indices, size: 1 } }
  run(binary, { length: n, startIndices: geom.startIndices, attributes: buffers }, {
    geometryBuffer: buffers.getPolygon,
    buffers,
    getGeometry: () => {
      throw new Error('the binary path must not read a polygon')
    },
  })

  const nV = stock.instanceCount
  expect(binary.instanceCount).toBe(nV)
  expect(Array.from(geom.startIndices)).toEqual(Array.from(stock.vertexStarts))
  // Indices: what the GPU draws the tops with.
  const want = stock.get('indices') as Uint32Array
  expect(binary.vertexCount).toBe(want.length)
  expect(geom.indices.length).toBe(want.length)
  let firstBad = -1
  for (let i = 0; i < want.length && firstBad < 0; i++) if (geom.indices[i] !== want[i]) firstBad = i
  expect(firstBad).toBe(-1)
  // Positions: the stock path stores [x, y, 0] in float64; the binary one [x, y].
  const pos = stock.get('positions') as Float64Array
  firstBad = -1
  for (let v = 0; v < nV && firstBad < 0; v++) {
    if (geom.positions[2 * v] !== pos[3 * v] || geom.positions[2 * v + 1] !== pos[3 * v + 1] || pos[3 * v + 2] !== 0) firstBad = v
  }
  expect(firstBad).toBe(-1)
  expect(geom.positions.length).toBe(2 * nV)
  // vertexValid: the side walls' "next vertex" mask, 0 on each ring's closing vertex.
  const valid = (t: Tess) => (t.get('vertexValid') as Uint16Array).subarray(0, nV)
  expect(Array.from(valid(binary))).toEqual(Array.from(valid(stock)))
  // The tesselator did not copy positions: deck hands the attribute our buffer.
  expect(buffers).toHaveProperty('vertexPositions', buffers.getPolygon)

  let other = 0
  const nonConvex: string[] = []
  for (let k = 0; k < n; k++) {
    if (geom.startIndices[k + 1] - geom.startIndices[k] !== 7) other++
    else if (!isConvexCcwHexagon(geom.positions, 2 * geom.startIndices[k])) nonConvex.push(ids[k])
  }
  // Only the cell that holds a pole wraps every longitude; every other hexagon is convex.
  const poles = new Set(ids.length ? [latLngToCell(90, 0, getResolution(ids[0])), latLngToCell(-90, 0, getResolution(ids[0]))] : [])
  expect(nonConvex.filter((c) => !poles.has(c))).toEqual([])
  return { other, nonConvex: nonConvex.length }
}

describe('binary column geometry', () => {
  it('is the hexagon template earcut gives a real H3 hexagon', () => {
    const id = latLngToCell(28.6, 77.2, 6)
    const geom = buildColumnGeometry(h3Words(packH3([id])), null, 1, new BoundaryCache(16))
    expect(Array.from(geom.indices)).toEqual(HEXAGON_TRIANGLES)
    expect(geom.positions.length).toBe(14)
    expect(isConvexCcwHexagon(geom.positions, 0)).toBe(true)
  })

  it('leaves the pole cells, which are not convex in [lng, lat], to earcut', () => {
    // earcut's answer for them is not the template (the south pole cell at r4–r6).
    let nonConvex = 0
    for (let res = 4; res <= 8; res++) {
      const ids = [latLngToCell(90, 0, res), latLngToCell(-90, 0, res)]
      const r = expectSameAsStock(ids)
      expect([res, r.other]).toEqual([res, 0])
      nonConvex += r.nonConvex
    }
    expect(nonConvex).toBeGreaterThanOrEqual(6)
  })

  it('matches the stock tesselator on all 12 pentagons and their rings, at r4–r8', () => {
    for (let res = 4; res <= 8; res++) {
      const ids = getPentagons(res).flatMap((p) => gridDisk(p, 2))
      const { other, nonConvex } = expectSameAsStock(ids)
      // 12 pentagons, plus the Class III distortion cells next to them at odd resolutions.
      expect(other).toBeGreaterThanOrEqual(12)
      expect(nonConvex).toBe(0)
    }
  })

  it('matches on the antimeridian and near the poles, at r4–r8', () => {
    for (let res = 4; res <= 8; res++) {
      const ids = new Set<string>()
      for (let lat = -84; lat <= 84; lat += 2) for (const lng of [179.99, -179.99, 180]) for (const c of gridDisk(latLngToCell(lat, lng, res), 1)) ids.add(c)
      for (const lat of [-89.9, 89.9]) for (const c of gridDisk(latLngToCell(lat, 0, res), 2)) ids.add(c)
      const list = [...ids]
      expect(list.some((c) => cellToBoundary(c).some(([, x]) => x > 179) && cellToBoundary(c).some(([, x]) => x < -179))).toBe(true)
      expectSameAsStock(list)
    }
  })

  it('serves boundaries from the cache: a repeat build is all hits and identical', () => {
    const ids = gridDisk(latLngToCell(35.68, 139.7, 8), 30)
    const words = h3Words(packH3(ids))
    const cache = new BoundaryCache(1 << 14)
    const a = buildColumnGeometry(words, null, ids.length, cache)
    expect(cache.misses).toBe(ids.length)
    const b = buildColumnGeometry(words, null, ids.length, cache)
    expect(cache.hits).toBe(ids.length)
    expect(b).toEqual(a)
    // A cull: only the indexed cells, in the cull's order.
    const cull = Uint32Array.from([5, 3, 2000, 1])
    const c = buildColumnGeometry(words, cull, cull.length, cache)
    const d = buildColumnGeometry(h3Words(packH3([...cull].map((i) => ids[i]))), null, cull.length, new BoundaryCache(16))
    expect(c).toEqual(d)
  })
})

/** Read the named columns of a committed Parquet file under `public/`. */
async function readCols(rel: string, names: string[]) {
  const buf = readFileSync(join(ROOT, 'public', rel))
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const file = { byteLength: bytes.byteLength, slice: (s: number, e?: number) => bytes.slice(s, e) }
  const metadata = await parquetMetadataAsync(file)
  const out: Record<string, ArrayLike<unknown>> = {}
  for (const name of names) out[name] = (await parquetReadColumn({ file, metadata, columns: [name] })) as ArrayLike<unknown>
  return out
}

const manifest = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'manifest.json'), 'utf8')) as {
  lods: { lod: string; h3Res: number; file?: string }[]
}

/**
 * Every `step`-th cell, plus every pentagon, every cell within a degree of the antimeridian
 * and, at odd (Class III) resolutions, every cell with distortion vertices.
 */
function sampleOf(h3: string[], lng: ArrayLike<number>, step: number) {
  const ids: string[] = []
  let pentagons = 0
  let antimeridian = 0
  const classIII = h3.length > 0 && getResolution(h3[0]) % 2 === 1
  for (let i = 0; i < h3.length; i++) {
    const id = h3[i]
    const pent = isPentagon(id)
    const anti = Math.abs(Number(lng[i])) > 179
    if (pent) pentagons++
    if (anti) antimeridian++
    if (i % step === 0 || pent || anti || (classIII && cellToBoundary(id).length > 6)) ids.push(id)
  }
  return { ids, pentagons, antimeridian }
}

describe('binary column geometry on the committed data', () => {
  const whole = manifest.lods.filter((l) => l.file)
  it.each(whole.map((l) => [l.lod, l.file!, l.h3Res] as const))(
    '%s: a sample, every pentagon and every antimeridian cell match the stock tesselator',
    async (_lod, file, res) => {
      const { h3, lng } = await readCols(file, ['h3', 'lng'])
      const { ids, pentagons, antimeridian } = sampleOf(h3 as string[], lng as ArrayLike<number>, Math.ceil(h3.length / 6000))
      expect(getResolution(ids[0])).toBe(res)
      expect(antimeridian).toBeGreaterThan(0)
      // Populated pentagons today: 2 at r4, 1 at r5, none at r6 (all 12 at r4–r8 are covered above).
      if (res !== 6) expect(pentagons).toBeGreaterThan(0)
      const { other } = expectSameAsStock(ids, new BoundaryCache(1 << 15))
      // Even resolutions are Class II (no distortion vertices): only pentagons are not hexagons.
      if (res % 2 === 0) expect(other).toBe(pentagons)
      else expect(other).toBeGreaterThan(pentagons)
    },
    60_000,
  )

  it.each([
    ['r7', 'data/tiles/r7/parent=829b47fffffffff/data_0.parquet'], // Fiji, across the antimeridian
    ['r7', 'data/tiles/r7/parent=823007fffffffff/data_0.parquet'], // a pentagon's tile, with Class III distortion cells
    ['r8', 'data/tiles/r8/parent=832f5afffffffff/data_0.parquet'], // Tokyo
  ])('%s tile %s: every cell matches the stock tesselator', async (_lod, file) => {
    const { h3, lng } = await readCols(file, ['h3', 'lng'])
    const { ids } = sampleOf(h3 as string[], lng as ArrayLike<number>, 1)
    expect(ids.length).toBe(h3.length)
    expectSameAsStock(ids, new BoundaryCache(1 << 15))
  })
})

