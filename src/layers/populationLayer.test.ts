import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { _GlobeViewport as GlobeViewport, createIterable } from '@deck.gl/core'
import type { Layer } from '@deck.gl/core'
import { H3HexagonLayer } from '@deck.gl/geo-layers'
import { SolidPolygonLayer } from '@deck.gl/layers'
import { cellArea, cellToLatLng, getResolution, gridDisk, latLngToCell } from 'h3-js'

// deck.gl's own layer-index resolver (not a package export) — what the draw pass feeds
// `getPolygonOffset` as `layerIndex`.
import { layerIndexResolver } from '../../node_modules/@deck.gl/core/dist/passes/layers-pass.js'
// deck.gl's prop diff — what decides `dataChanged` / `updateTriggersChanged` for a new instance.
import { diffProps } from '../../node_modules/@deck.gl/core/dist/lifecycle/props.js'
// The fill sublayer's tesselator (not a package export) — the other `getPolygon` caller.
import PolygonTesselator from '../../node_modules/@deck.gl/layers/dist/solid-polygon-layer/polygon-tesselator.js'
import { h3Column, packH3 } from '../data/h3Column'
import { densityColor } from '../lib/colorRamp'
import { cellAreaKm2, densityDomainMax, makeDensityNorm } from '../lib/density'
import { BoundaryCache } from '../lib/h3Boundary'
import { maxColumnHeightM } from '../lib/scales'
import { MANIFEST, rng } from '../test/fixtures'
import type { HoverInfo, LodData } from '../types'
import { POPULATION_MATERIAL, buildPopulationLayer, pickedHoverInfo } from './populationLayer'
import type { DataContainer } from './populationLayer'

type Info = { index: number }
type Accessor = (o: unknown, info: Info) => unknown
type Props = Record<string, unknown> & { updateTriggers: Record<string, unknown> }

/** A real-index tier: Delhi and a Fiji patch straddling the antimeridian, at r6. */
function h3Lod(): LodData {
  const ids = [
    ...gridDisk(latLngToCell(28.6, 77.2, 6), 6),
    ...gridDisk(latLngToCell(-17, 179.99, 6), 4),
  ]
  const next = rng(7)
  const lng = new Float32Array(ids.length)
  const lat = new Float32Array(ids.length)
  const population = new Float32Array(ids.length)
  ids.forEach((id, i) => {
    const [y, x] = cellToLatLng(id)
    lng[i] = x
    lat[i] = y
    population[i] = Math.floor(next() * 50_000)
  })
  return {
    lod: 'mid',
    h3Res: 6,
    approxKm: 3,
    h3: h3Column(packH3(ids)),
    population,
    lng,
    lat,
    maxPopulation: Math.max(...population),
  }
}

/**
 * What this layer replaced: `H3HexagonLayer` exactly as `useGlobeLayers` configured it, the
 * `PolygonLayer` it renders on a GlobeView, and that layer's extruded fill — the
 * `SolidPolygonLayer` that drew the columns. The reference for every assertion.
 */
function stockTree(mine: Layer, data: LodData, indices: Uint32Array | null) {
  const srcOf = (r: number) => (indices ? indices[r] : r)
  const p = mine.props as unknown as Props
  const stock = new H3HexagonLayer({
    id: 'population',
    data: { length: (p.data as DataContainer).length },
    extruded: true,
    pickable: p.pickable as boolean,
    highPrecision: 'auto',
    elevationScale: p.elevationScale as number,
    material: POPULATION_MATERIAL,
    getHexagon: (_: unknown, info: Info) => data.h3.at(srcOf(info.index)),
    getElevation: p.getElevation as Accessor as never,
    getFillColor: p.getFillColor as Accessor as never,
    updateTriggers: {
      getHexagon: p.updateTriggers.getPolygon,
      getElevation: p.updateTriggers.getElevation,
      getFillColor: p.updateTriggers.getFillColor,
    },
  })
  // deck.gl's own path choice, on the viewport the app renders with.
  const internals = stock as unknown as {
    context: unknown
    state: unknown
    _shouldUseHighPrecision(): boolean
    _renderPolygonLayer(): Layer
  }
  internals.context = { viewport: new GlobeViewport({ width: 1280, height: 800, longitude: 77, latitude: 20, zoom: 3 }) }
  internals.state = { resolution: 6, hasPentagon: false, hasMultipleRes: false }
  const hifi = internals._renderPolygonLayer()
  ;(hifi as unknown as { parent: Layer }).parent = stock as unknown as Layer
  // The PolygonLayer renders its fill iff it holds paths; extruded, it renders no stroke.
  ;(hifi as unknown as { state: unknown }).state = { paths: [{}], pathsDiff: null }
  const subs = [(hifi as unknown as { renderLayers(): unknown }).renderLayers()].flat(Infinity).filter(Boolean) as Layer[]
  for (const sub of subs) (sub as unknown as { parent: Layer }).parent = hifi
  return {
    wrapper: stock as unknown as Layer,
    usesPolygonPath: internals._shouldUseHighPrecision(),
    hifi,
    subs,
    fill: subs[0],
  }
}

type Tess = InstanceType<typeof PolygonTesselator>
const VIEWPORT = new GlobeViewport({ width: 1280, height: 800, longitude: 77, latitude: 20, zoom: 3 })
const newTesselator = (): Tess =>
  new PolygonTesselator({ preproject: VIEWPORT.projectFlat.bind(VIEWPORT), fp64: true, IndexType: Uint32Array })

/** Run `SolidPolygonLayer.updateGeometry` — the real one — on `layer` with a fresh tesselator. */
function tesselate(layer: Layer): Tess {
  const t = newTesselator()
  const internals = layer as unknown as {
    context: unknown
    state: Record<string, unknown>
    setState(s: Record<string, unknown>): void
    updateGeometry(p: unknown): void
  }
  internals.context = { viewport: VIEWPORT }
  internals.state = { polygonTesselator: t }
  internals.setState = (s) => Object.assign(internals.state, s)
  internals.updateGeometry({ props: layer.props, oldProps: {}, changeFlags: { dataChanged: true } })
  return t
}

/** The external buffers a tesselator was handed (a protected field in deck's typings). */
const buffersOf = (t: Tess) =>
  (t as unknown as { buffers: Record<string, { value: Float64Array | Uint32Array; size: number }> }).buffers
const got = (t: Tess, name: 'indices' | 'positions' | 'vertexValid') => t.get(name) as Float64Array | Uint32Array | Uint16Array

/** Two tesselators drew the same vertices, triangles and side-wall mask. */
function expectSameGeometry(ours: Tess, theirs: Tess) {
  const nV = theirs.instanceCount
  expect(ours.instanceCount).toBe(nV)
  expect(Array.from(ours.vertexStarts)).toEqual(Array.from(theirs.vertexStarts))
  expect(ours.vertexCount).toBe(theirs.vertexCount)
  expect(Array.from(buffersOf(ours).indices.value)).toEqual(Array.from(got(theirs, 'indices')))
  const pos = got(theirs, 'positions')
  const xy = buffersOf(ours).vertexPositions
  expect(xy.size).toBe(2)
  const theirsXY = Array.from({ length: 2 * nV }, (_, i) => pos[3 * (i >> 1) + (i & 1)])
  expect(Array.from(xy.value)).toEqual(theirsXY)
  for (let v = 0; v < nV; v++) expect(pos[3 * v + 2]).toBe(0)
  expect(Array.from(got(ours, 'vertexValid').subarray(0, nV))).toEqual(Array.from(got(theirs, 'vertexValid').subarray(0, nV)))
}

/** JS objects reachable from `root`; a typed array counts as one. */
function countObjects(root: unknown): number {
  const seen = new Set<object>()
  const stack = [root]
  while (stack.length) {
    const o = stack.pop()
    if (o === null || typeof o !== 'object' || seen.has(o)) continue
    seen.add(o)
    if (ArrayBuffer.isView(o)) continue
    for (const v of Object.values(o)) stack.push(v)
  }
  return seen.size
}

describe('population layer', () => {
  const data = h3Lod()
  // A culled, scrambled subset, like `cullForView` hands over.
  const indices = Uint32Array.from({ length: 150 }, (_, k) => (k * 37) % data.h3.length)
  const make = (cache: BoundaryCache, idx: Uint32Array | null = indices, setHover = vi.fn()) =>
    buildPopulationLayer(data, idx, 'mid:3:9:2.50|9', true, 4000, 120_000, setHover, cache)

  it('is the SolidPolygonLayer the H3HexagonLayer tree drew the columns with, with the same props', () => {
    const mine = make(new BoundaryCache(1024))
    const { usesPolygonPath, subs, fill } = stockTree(mine, data, indices)
    expect(usesPolygonPath).toBe(true) // 'auto' on a GlobeView is always the per-cell path
    expect(subs.map((l) => l.id)).toEqual(['population-hexagon-cell-hifi-fill']) // extruded: no stroke
    expect(mine).toBeInstanceOf(SolidPolygonLayer)
    expect(fill.constructor).toBe(mine.constructor)

    const theirs = fill.props as unknown as Props
    const ours = mine.props as unknown as Props
    // Every prop the SolidPolygonLayer reads, defaults included — except the ones that are
    // meant to differ: the id (two levels up now), the data and the boundary accessor (binary
    // geometry instead of a per-cell `getPolygon`; the geometry tests below hold it to the
    // stock tesselation), the triggers (same keys, unwrapped), hover (was on the top layer).
    // `getPolygonOffset` differs on purpose (it compensates for the missing wrapper levels);
    // its effective value is pinned by the depth-bias test below.
    const SKIP = new Set(['id', 'data', 'getPolygon', 'updateTriggers', 'onHover', 'getPolygonOffset'])
    const keys = new Set<string>()
    for (let o: object | null = theirs; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
      for (const k of Object.keys(o)) keys.add(k)
    }
    expect(keys.size).toBeGreaterThan(40)
    for (const k of keys) {
      if (SKIP.has(k)) continue
      expect([k, ours[k]]).toEqual([k, theirs[k]])
    }
    expect(ours.updateTriggers).toEqual({
      getPolygon: 'mid:3:9:2.50|9',
      getElevation: 'mid:3:9:2.50|9',
      getFillColor: 'mid:3:9:2.50|9',
    })
    // Same trigger semantics: both change exactly when the cull/style key does.
    expect(theirs.updateTriggers).toMatchObject({
      getPolygon: { getHexagon: 'mid:3:9:2.50|9', coverage: 1 },
      getElevation: 'mid:3:9:2.50|9',
      getFillColor: 'mid:3:9:2.50|9',
    })
  })

  it('draws the geometry the stock tree tesselated, culled and whole, cache cold and warm', () => {
    const cache = new BoundaryCache(1024)
    for (const idx of [indices, null, indices.slice().reverse()]) {
      const mine = make(cache, idx)
      const { fill } = stockTree(mine, data, idx)
      // deck's real updateGeometry on both: ours takes the binary path, theirs the accessor.
      const ours = tesselate(mine)
      const theirs = tesselate(fill)
      expectSameGeometry(ours, theirs)
      // Ours never read a polygon: deck takes the positions as the vertex attribute itself.
      const container = mine.props.data as DataContainer
      expect(buffersOf(ours).vertexPositions).toBe(container.attributes.getPolygon)
    }
    // One boundary per distinct cell was computed; every other lookup was a hit.
    expect(cache.misses).toBe(data.h3.length)
  })

  it('keeps no per-cell JS object: a container is a fixed handful of objects at any size', () => {
    const cache = new BoundaryCache(1024)
    const small = make(cache, indices.subarray(0, 10)).props.data
    const culled = make(cache, indices).props.data
    const whole = make(cache, null).props.data
    expect(countObjects(culled)).toBe(countObjects(small))
    expect(countObjects(whole)).toBe(countObjects(small))
    expect(countObjects(whole)).toBeLessThanOrEqual(8)
  })

  it('keeps the depth bias the H3HexagonLayer tree gave the column fill', () => {
    /** The drawing layer's [layerIndex, polygon offset] in a flattened tree, as the draw pass resolves them. */
    const fillOffset = (tree: Layer[], drawn: Layer): [number, number[]] => {
      // The globe's earlier layers: sphere, land (composite), land fill + stroke.
      const land = { id: 'earth-land', parent: null, props: {} }
      const prefix = [
        { id: 'earth-sphere', parent: null, props: {} },
        land,
        { id: 'earth-land-polygons-fill', parent: land, props: {} },
        { id: 'earth-land-polygons-stroke', parent: land, props: {} },
      ] as unknown as Layer[]
      const resolve = layerIndexResolver(0)
      let index = -1
      // In a draw pass every visible layer counts as drawn, composites included.
      for (const layer of [...prefix, ...tree]) index = resolve(layer, true)
      expect(tree[tree.length - 1]).toBe(drawn)
      const offset = (drawn.props as unknown as { getPolygonOffset(u: { layerIndex: number }): number[] })
        .getPolygonOffset({ layerIndex: index })
      return [index, offset]
    }

    const mine = make(new BoundaryCache(16))
    const { wrapper, hifi, fill } = stockTree(mine, data, indices)
    const [oldIndex, oldOffset] = fillOffset([wrapper, hifi, fill], fill)
    const [newIndex, newOffset] = fillOffset([mine], mine)
    // Two composite levels fewer → the drawing layer's index is exactly two lower …
    expect(newIndex).toBe(oldIndex - 2)
    // … and the compensated offset is exactly what the old tree produced.
    expect(newOffset).toEqual(oldOffset)
    expect(oldOffset).toEqual([0, -oldIndex * 100]) // deck's default, under the wrapper
  })

  it('reports the hovered cell through the cull indices', () => {
    const setHover = vi.fn()
    const mine = make(new BoundaryCache(16), indices, setHover)
    // What deck encodes in the picking colours: SolidPolygonLayer's accessor encodes
    // `object.__source.index` if the row has one, else the iteration index. The old fill's
    // rows were `_getPaths` rows whose `__source.index` was the render index; ours iterate
    // as `null` objects at the render index. Same index either way, and `getPickingInfo`
    // leaves it as decoded (it remaps only when `data[0].__source` exists).
    const container = mine.props.data as DataContainer & Record<number, unknown>
    const { iterable, objectInfo } = createIterable(container)
    const seen: [unknown, number][] = []
    for (const object of iterable) {
      objectInfo.index++
      seen.push([object, objectInfo.index])
    }
    expect(seen).toEqual(Array.from({ length: indices.length }, (_, k) => [undefined, k]))
    expect(container[0]).toBeUndefined()
    const onHover = (mine.props as unknown as Props).onHover as (info: { index: number }) => void
    onHover({ index: 5 })
    expect(setHover).toHaveBeenLastCalledWith(
      expect.objectContaining({ h3: data.h3.at(indices[5]), population: data.population[indices[5]] }),
    )
    onHover({ index: -1 })
    expect(setHover).toHaveBeenLastCalledWith(null)
  })
})

describe('pickedHoverInfo — a pick on the drawn columns, as the hover readout names it', () => {
  // Real cells at every tier's resolution round Delhi, astride the antimeridian (Fiji) and next to
  // each pole, rows shuffled; drawn whole and through a scrambled cull, as the tiers are.
  const PLACES: [number, number][] = [[28.6, 77.2], [-17, 179.995], [-17, -179.995], [89.9, 0], [-89.9, 0]]
  for (const h3Res of [4, 5, 6, 7, 8]) {
    const ids = [...new Set(PLACES.flatMap(([la, ln]) => gridDisk(latLngToCell(la, ln, h3Res), 2)))]
    const ll = ids.map((id) => cellToLatLng(id))
    const data: LodData = {
      lod: `r${h3Res}`,
      h3Res,
      approxKm: 0,
      h3: h3Column(packH3(ids)),
      population: Float32Array.from(ids, (_, i) => 100 + i),
      lng: Float32Array.from(ll, ([, x]) => x),
      lat: Float32Array.from(ll, ([y]) => y),
      maxPopulation: 100 + ids.length,
    }
    const next = rng(h3Res)
    const cull = Uint32Array.from(ids.map((_, i) => i).sort(() => next() - 0.5).slice(0, Math.floor(ids.length / 2)))

    for (const indices of [null, cull]) {
      it(`r${h3Res} ${indices ? 'culled' : 'whole'}: the same HoverInfo onHover reports, for the drawn cell`, () => {
        const setHover = vi.fn()
        const layer = buildPopulationLayer(data, indices, `t${h3Res}`, true, 4000, 120_000, setHover, new BoundaryCache(1024))
        const onHover = (layer.props as unknown as Props).onHover as (info: { index: number }) => void
        const n = indices ? indices.length : ids.length
        for (let k = 0; k < n; k++) {
          const picked = pickedHoverInfo({ index: k, layer } as never)
          onHover({ index: k })
          expect(picked).toEqual(setHover.mock.lastCall?.[0])
          expect(picked?.h3).toBe(data.h3.at(indices ? indices[k] : k))
        }
        // Every place's own cell is among them, poles and both sides of the antimeridian included.
        const named = new Set(Array.from({ length: n }, (_, k) => pickedHoverInfo({ index: k, layer } as never)?.h3))
        if (!indices) for (const [la, ln] of PLACES) expect(named.has(latLngToCell(la, ln, h3Res))).toBe(true)
      })
    }
  }

  it('is null for no pick, a miss and another layer', () => {
    const layer = buildPopulationLayer(h3Lod(), null, 'x', true, 4000, 120_000, vi.fn(), new BoundaryCache(1024))
    expect(pickedHoverInfo(null)).toBeNull()
    expect(pickedHoverInfo({ index: -1, layer } as never)).toBeNull()
    expect(pickedHoverInfo({ index: 0, layer: { id: 'earth-land', props: {} } } as never)).toBeNull()
  })
})

describe('population layer density (true cell area)', () => {
  /** A one-resolution tier of `cells` (h3 → population), as the decoder builds it. */
  const tierOf = (cells: Record<string, number>): LodData => {
    const ids = Object.keys(cells)
    const ll = ids.map((id) => cellToLatLng(id))
    return {
      lod: 't',
      h3Res: getResolution(ids[0]),
      approxKm: 1,
      h3: h3Column(packH3(ids)),
      population: Float32Array.from(ids.map((id) => cells[id])),
      lng: Float32Array.from(ll.map(([, x]) => x)),
      lat: Float32Array.from(ll.map(([y]) => y)),
      maxPopulation: Math.max(...Object.values(cells)),
    }
  }
  const domainMax = densityDomainMax(MANIFEST)
  const hoverOf = (data: LodData, index: number) => {
    const setHover = vi.fn()
    const layer = buildPopulationLayer(data, null, 's', true, domainMax, 1, setHover, new BoundaryCache(16))
    ;(layer.props.onHover as (i: { index: number }) => void)({ index })
    return { hover: setHover.mock.lastCall![0] as HoverInfo, layer }
  }

  it('hover: the Tashkent cap cell (40,673 people) is 46,262 people/km² over its exact area', () => {
    const { hover } = hoverOf(tierOf({ '8820a190e3fffff': 40673 }), 0)
    expect(hover.areaKm2).toBe(cellArea('8820a190e3fffff', 'km2'))
    expect(Math.abs(hover.density / 46262 - 1)).toBeLessThan(0.01)
    // The old nominal-area readout: 40,673 ÷ 0.7373 = 55,163 — 19 % high.
    expect(hover.density).toBeLessThan(40673 / cellAreaKm2(8) / 1.18)
  })

  it('hover: the populated r4 pentagon 8430001ffffffff reads population ÷ its exact area', () => {
    const { hover } = hoverOf(tierOf({ '8430001ffffffff': 16132, '8430003ffffffff': 100 }), 0)
    const exact = 16132 / cellArea('8430001ffffffff', 'km2')
    expect(Math.abs(hover.density / exact - 1)).toBeLessThan(0.01)
  })

  it('draws height and colour from population ÷ true area, through the cull indices', () => {
    const cells = { '8820a190e3fffff': 40673, '8430001ffffffff': 16132 }
    const norm = makeDensityNorm(domainMax)
    for (const [id, pop] of Object.entries(cells)) {
      const data = tierOf({ [id]: pop })
      const { layer } = hoverOf(data, 0)
      const props = layer.props as unknown as Props
      const t = (props.getElevation as (o: unknown, i: { index: number }) => number)(null, { index: 0 })
      expect(Math.abs(t - norm(pop / cellArea(id, 'km2')))).toBeLessThan(0.001)
      const [r, g, b] = (props.getFillColor as (o: unknown, i: { index: number }) => number[])(null, { index: 0 })
      expect([r, g, b]).toEqual(densityColor(t))
    }
  })
})

describe('population layer height (unchanged by the colour floor)', () => {
  // SHA-256 of every `getElevation` value (as float64, draw order) for the sample tier below —
  // whole and through a scrambled cull — computed from the layer as it stood before the
  // ramp's floor (commit f4023555). The floor re-maps the colour only; height stays the full
  // 0–1 log1p density.
  const HEAD_DIGEST = '398509af3822c659c59cd191e0ae5752d2c7a646387107add422b886c5e90e58'

  it('getElevation is byte-identical to the layer before the colour floor', () => {
    const data = h3Lod()
    const indices = Uint32Array.from({ length: 150 }, (_, k) => (k * 37) % data.h3.length)
    const domainMax = densityDomainMax(MANIFEST)
    const hash = createHash('sha256')
    for (const idx of [null, indices]) {
      const layer = buildPopulationLayer(data, idx, 's', true, domainMax, 1, vi.fn(), new BoundaryCache(1024))
      const props = layer.props as unknown as Props
      const n = (props.data as DataContainer).length
      const out = new Float64Array(n)
      for (let i = 0; i < n; i++) out[i] = (props.getElevation as (o: unknown, i: Info) => number)(null, { index: i })
      expect(Math.min(...out)).toBeGreaterThanOrEqual(0)
      expect(Math.max(...out)).toBeLessThanOrEqual(1)
      hash.update(new Uint8Array(out.buffer))
    }
    expect(hash.digest('hex')).toBe(HEAD_DIGEST)
  })
})

/**
 * What deck.gl does with each new population layer instance, minus the GPU: its own prop
 * diff (`diffProps`), then the real `SolidPolygonLayer.updateGeometry` (→ the
 * `PolygonTesselator`, whose runs are counted). The boundaries are read when the layer is
 * built — once per (tier, cull) container — so a spy on the boundary cache counts exactly
 * the boundary work a frame pays.
 */
function deckUpdater(viewport: InstanceType<typeof GlobeViewport>) {
  type Internals = {
    props: Record<string, unknown>
    state: Record<string, unknown>
    context: unknown
    setState(s: Record<string, unknown>): void
    updateGeometry(p: unknown): void
  }
  let prev: Internals | null = null
  const tesselator = new PolygonTesselator({ preproject: viewport.projectFlat.bind(viewport), fp64: true, IndexType: Uint32Array })
  const runs = vi.spyOn(tesselator, 'updateGeometry')
  return Object.assign(
    (layer: Layer) => {
      const top = layer as unknown as Internals
      top.context = { viewport }
      // `_transferState`: the state moves to the new instance.
      top.state = prev ? prev.state : { polygonTesselator: tesselator }
      top.setState = (st) => Object.assign(top.state, st)
      const flags = diffProps(top.props, prev ? prev.props : null)
      top.updateGeometry({ props: top.props, oldProps: prev?.props ?? {}, changeFlags: flags })
      prev = top
      return { flags }
    },
    { runs },
  )
}

describe('population layer updates (deck.gl prop diff)', () => {
  const data = h3Lod()
  const cullA = { key: 'mid:3:9:3.00', indices: Uint32Array.from({ length: 150 }, (_, k) => (k * 37) % data.h3.length) }
  const cullB = { key: 'mid:3:10:3.00', indices: Uint32Array.from({ length: 140 }, (_, k) => (k * 41) % data.h3.length) }
  const DOMAIN = 4000
  const build = (
    lod: LodData,
    cull: { key: string; indices: Uint32Array | null },
    { zoom = 3, pickable = true, domainMax = DOMAIN, setHover = vi.fn(), cache = new BoundaryCache(1024) } = {},
  ) =>
    buildPopulationLayer(
      lod,
      cull.indices,
      `${cull.key}|${Math.round(domainMax)}`,
      pickable,
      domainMax,
      maxColumnHeightM(zoom),
      setHover,
      cache,
    )
  const diff = (next: Layer, prev: Layer) => diffProps(next.props, prev.props)
  const ACCESSORS = ['getPolygon', 'getElevation', 'getFillColor'] as const
  const triggersHit = (f: ReturnType<typeof diffProps>) =>
    ACCESSORS.filter((k) => f.updateTriggersChanged && (f.updateTriggersChanged.all || f.updateTriggersChanged[k]))

  it('(a) a zoom-only or pickable-only rebuild keeps the data container and fires no trigger', () => {
    for (const cull of [cullA, { key: 'mid:all', indices: null }]) {
      const first = build(data, cull, { zoom: 3 })
      for (const next of [build(data, cull, { zoom: 3.1 }), build(data, cull, { pickable: false })]) {
        expect(next.props.data).toBe(first.props.data)
        const f = diff(next, first)
        expect(f.dataChanged).toBe(false)
        expect(triggersHit(f)).toEqual([])
        // What did change is a uniform or a flag, nothing that touches a buffer.
        expect(f.propsChanged).toMatch(/^props\.(elevationScale|pickable) /)
      }
    }
  })

  it('(b) a new cull, a new tier object at the same key, or another tier is a data change', () => {
    const first = build(data, cullA)
    expect(diff(build(data, cullB), first).dataChanged).toBeTruthy()
    // An r8 tile merge: a new LodData under an unchanged cull key string.
    const merged: LodData = { ...data }
    expect(diff(build(merged, { ...cullA, indices: cullA.indices.slice() }), first).dataChanged).toBeTruthy()
    expect(diff(build(merged, { key: 'mid:all', indices: null }), build(data, { key: 'mid:all', indices: null })).dataChanged).toBeTruthy()
    // Another tier, whole.
    expect(diff(build({ ...data, lod: 'overview' }, { key: 'overview:all', indices: null }), first).dataChanged).toBeTruthy()
    // The density domain (manifest load) restyles: a trigger change for every accessor.
    expect(triggersHit(diff(build(data, cullA, { domainMax: 9000 }), first))).toEqual([...ACCESSORS])
  })

  it('(c) hover maps through the current cull after a zoom-only update and after a re-cull', () => {
    const setHover = vi.fn()
    build(data, cullA, { zoom: 3, setHover })
    const zoomed = build(data, cullA, { zoom: 3.1, setHover })
    const hover = (l: Layer, index: number) => (l.props.onHover as (i: { index: number }) => void)({ index })
    hover(zoomed, 5)
    expect(setHover).toHaveBeenLastCalledWith(expect.objectContaining({ h3: data.h3.at(cullA.indices[5]) }))
    const recut = build(data, cullB, { zoom: 3.1, setHover })
    hover(recut, 5)
    expect(setHover).toHaveBeenLastCalledWith(expect.objectContaining({ h3: data.h3.at(cullB.indices[5]) }))
    // And back to the first cull's indices: the container follows the cull, not the history.
    const back = build(data, cullA, { zoom: 3.05, setHover })
    expect(back.props.data).toBe(zoomed.props.data)
    hover(back, 7)
    expect(setHover).toHaveBeenLastCalledWith(expect.objectContaining({ h3: data.h3.at(cullA.indices[7]) }))
  })

  it('(d) a 30-frame zoom inside one cull key reads no boundary and re-tesselates nothing after the first build', () => {
    const viewport = new GlobeViewport({ width: 1280, height: 800, longitude: 77, latitude: 28, zoom: 3 })
    for (const cull of [cullA, { key: 'mid:all', indices: null }]) {
      // A tier object no earlier test built a container for (containers are per tier object).
      const lod: LodData = { ...data }
      const cache = new BoundaryCache(1024)
      const ring = vi.spyOn(cache, 'writeRing')
      const polygon = vi.spyOn(cache, 'polygon')
      const update = deckUpdater(viewport)
      const cells = cull.indices ? cull.indices.length : data.h3.length
      const first = update(build(lod, cull, { zoom: 2.9, cache }))
      expect(first.flags.dataChanged).toBeTruthy()
      expect(update.runs).toHaveBeenCalledTimes(1)
      expect(ring).toHaveBeenCalledTimes(cells) // once per cell, when the container is built
      expect(polygon).toHaveBeenCalledTimes(cells) // … each a miss in a fresh cache
      ring.mockClear()
      polygon.mockClear()
      for (let f = 1; f <= 30; f++) {
        const zoom = 2.9 + (0.2 * f) / 30 // inside the key's ±0.125 zoom bucket
        const { flags } = update(build(lod, cull, { zoom, pickable: f % 7 !== 0, cache }))
        expect([f, flags.dataChanged, triggersHit(flags)]).toEqual([f, false, []])
      }
      expect(ring).toHaveBeenCalledTimes(0)
      expect(polygon).toHaveBeenCalledTimes(0)
      expect(update.runs).toHaveBeenCalledTimes(1)
      if (cull.indices) {
        // The next re-cull through the same updater is a full geometry update again.
        const recut = update(build(lod, cullB, { zoom: 3.1, cache }))
        expect(recut.flags.dataChanged).toBeTruthy()
        expect(ring).toHaveBeenCalledTimes(cullB.indices.length)
        expect(update.runs).toHaveBeenCalledTimes(2)
      }
    }
  })
})
