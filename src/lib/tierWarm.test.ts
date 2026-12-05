import { describe, expect, it } from 'vitest'
import { cellToLatLng, gridDisk, latLngToCell } from 'h3-js'

import { h3Column, packH3 } from '../data/h3Column'
import { buildPopulationLayer, warmColumnsSteps } from '../layers/populationLayer'
import type { DataContainer, WarmedColumns } from '../layers/populationLayer'
import { MANIFEST, makeLod, rng } from '../test/fixtures'
import type { GlobeViewState, LodData, TileSet } from '../types'
import { densityDomainMax } from './density'
import { BoundaryCache } from './h3Boundary'
import { MAX_RENDERED_CELLS, cullForView, cullKeyFor } from './lod'
import type { TileCoverage } from './lod'
import { TIER_HYSTERESIS, tierEntry } from './tierBands'
import { SLICE_BUDGET_MS, WARM_MARGIN, WarmSlot, planWarm, runSlice, sameTarget, warmView } from './tierWarm'
import type { WarmTarget } from './tierWarm'

const CANVAS = { width: 1280, height: 800 }
const LODS = MANIFEST.lods
const idx = (lod: string) => LODS.findIndex((l) => l.lod === lod)
const DELHI = { longitude: 77.2, latitude: 28.6 }
const entryOf = (lod: string, lat = DELHI.latitude) => tierEntry(LODS, idx(lod), lat, CANVAS)
const at = (zoom: number, place = DELHI): GlobeViewState => ({ ...place, zoom })

// Stand-ins for the tiers: only their identity, size and name matter to the planner.
const big = (lod: string, res: number) => makeLod(lod, res, MAX_RENDERED_CELLS + 1, () => [77, 28, 1])
const R5 = big('r5', 5)
const MID = big('mid', 6)
const OVERVIEW = makeLod('overview', 4, 10, () => [0, 0, 1])
const loadedAll = { overview: OVERVIEW, r5: R5, mid: MID }
const covering: TileCoverage = () => true
const notCovering: TileCoverage = () => false
const tileSet = (data: LodData | null): TileSet => ({ lod: 'r7', parentRes: 2, status: 'ready', key: 'k', settled: new Set(), data, parents: [] })

const plan = (view: GlobeViewState, o: { loaded?: Record<string, LodData>; tiles?: Record<string, TileSet>; active?: string; covers?: TileCoverage; flying?: boolean } = {}) =>
  planWarm(view, CANVAS, CANVAS, MANIFEST, o.loaded ?? loadedAll, o.tiles ?? {}, o.active ?? 'r5', o.covers ?? covering, o.flying ?? false)

describe('what to warm for a view', () => {
  it('the next tier, at the view centre and its threshold zoom, within the margin below it', () => {
    const t = entryOf('mid')
    for (const dz of [WARM_MARGIN, 0.3, 0.01]) {
      const w = warmView(at(t - dz), CANVAS, LODS, 'r5')
      expect(w?.index).toBe(idx('mid'))
      expect(w?.view).toMatchObject({ ...DELHI, zoom: t })
    }
    const p = plan(at(t - 0.3))!
    expect(p.lod).toBe('mid')
    expect(p.data).toBe(MID)
    expect(p.view.zoom).toBe(t)
    // The key the swap frame's cull will have when it lands on the threshold zoom here.
    expect(p.key).toBe(cullKeyFor(MID, at(t), CANVAS))
  })

  it('nothing outside the margin, at or past the threshold, or at the finest tier', () => {
    const t = entryOf('mid')
    expect(warmView(at(t - WARM_MARGIN - 0.01), CANVAS, LODS, 'r5')).toBeNull()
    // At the threshold the view wants mid itself; the tier after it (r7) is far above.
    expect(warmView(at(t), CANVAS, LODS, 'r5')?.index ?? null).toBeNull()
    expect(warmView(at(entryOf('r8') + 0.5), CANVAS, LODS, 'r8')).toBeNull()
  })

  it('the tier above the one the view wants: inside a tier’s hysteresis, the one after it', () => {
    // Just under mid's threshold with mid on screen: mid is still wanted (hysteresis), so r7 is next.
    const t = entryOf('mid')
    expect(warmView(at(t - TIER_HYSTERESIS / 2), CANVAS, LODS, 'mid')).toBeNull()
    const t7 = entryOf('r7')
    expect(warmView(at(t7 - 0.2), CANVAS, LODS, 'mid')?.index).toBe(idx('r7'))
  })

  it('only data already decoded: a whole tier not loaded, or a tiled tier with no covering tiles, is not warmed', () => {
    const t = entryOf('mid')
    expect(plan(at(t - 0.2), { loaded: { overview: OVERVIEW, r5: R5 } })).toBeNull()
    const t7 = entryOf('r7')
    const R7 = big('r7', 7)
    expect(plan(at(t7 - 0.2), { active: 'mid' })).toBeNull() // no tile set published
    expect(plan(at(t7 - 0.2), { active: 'mid', tiles: { r7: tileSet(null) } })).toBeNull()
    expect(plan(at(t7 - 0.2), { active: 'mid', tiles: { r7: tileSet(R7) }, covers: notCovering })).toBeNull()
    const p = plan(at(t7 - 0.2), { active: 'mid', tiles: { r7: tileSet(R7) } })
    expect(p?.lod).toBe('r7')
    expect(p?.data).toBe(R7)
  })

  it('a small tiled set (under the cap, drawn whole) is warmed under its whole-tier key', () => {
    const t7 = entryOf('r7')
    const small = makeLod('r7', 7, 5_000, () => [77, 28, 1])
    expect(plan(at(t7 - 0.2), { active: 'mid', tiles: { r7: tileSet(small) } })?.key).toBe('r7:all')
  })

  it('nothing during a flight', () => {
    expect(plan(at(entryOf('mid') - 0.2), { flying: true })).toBeNull()
  })
})

describe('cancel rules', () => {
  const t = entryOf('mid')

  it('a zoom inside the margin keeps the same work: the threshold view, hence its key, does not move', () => {
    const a = plan(at(t - 0.45))
    for (const dz of [0.3, 0.1, 0.01]) expect(sameTarget(a, plan(at(t - dz)))).toBe(true)
  })

  it('leaving the margin cancels it', () => {
    expect(sameTarget(plan(at(t - 0.2)), plan(at(t - WARM_MARGIN - 0.05)))).toBe(false)
    expect(plan(at(t - WARM_MARGIN - 0.05))).toBeNull()
  })

  it('moving to another cull window cancels it; a drift inside the window does not', () => {
    const a = plan(at(t - 0.2))!
    expect(sameTarget(a, plan(at(t - 0.2, { longitude: DELHI.longitude + 0.01, latitude: DELHI.latitude })))).toBe(true)
    // A screen width away is several re-cull buckets away.
    const far = plan(at(t - 0.2, { longitude: DELHI.longitude + 15, latitude: DELHI.latitude }))!
    expect(far).not.toBeNull()
    expect(sameTarget(a, far)).toBe(false)
  })

  it('new data for the tier (a tile merge) cancels it', () => {
    const t7 = entryOf('r7')
    const a = plan(at(t7 - 0.2), { active: 'mid', tiles: { r7: tileSet(big('r7', 7)) } })
    const b = plan(at(t7 - 0.2), { active: 'mid', tiles: { r7: tileSet(big('r7', 7)) } })
    expect(a?.key).toBe(b?.key)
    expect(sameTarget(a, b)).toBe(false)
  })

  it('null is the same as null only', () => {
    expect(sameTarget(null, null)).toBe(true)
    expect(sameTarget(plan(at(t - 0.2)), null)).toBe(false)
  })
})

/** A job of `n` steps that each advance a fake clock by `ms(i)`; returns `n`. */
function* timedJob(clock: { t: number }, n: number, ms: (i: number) => number): Generator<void, number> {
  for (let i = 0; i < n; i++) {
    clock.t += ms(i)
    if (i < n - 1) yield
  }
  return n
}

describe('the slice budget', () => {
  it(`stops while a step's headroom is left in its ${SLICE_BUDGET_MS} ms`, () => {
    const clock = { t: 0 }
    const now = () => clock.t
    // 1 ms steps: a 7th ends at 7 ms, and an 8th would leave no headroom.
    expect(runSlice(timedJob(clock, 100, () => 1), now, SLICE_BUDGET_MS)).toMatchObject({ done: false, steps: 7, ms: 7 })
    expect(runSlice(timedJob(clock, 100, () => 2), now, SLICE_BUDGET_MS)).toMatchObject({ done: false, steps: 3, ms: 6 })
    for (const step of [0.25, 0.5, 0.7, 1, 2, 2.5, 4]) {
      const s = runSlice(timedJob(clock, 1000, () => step), now, SLICE_BUDGET_MS)
      expect(s.ms).toBeLessThanOrEqual(SLICE_BUDGET_MS)
    }
    // Uneven steps: one twice as long as the rest still ends the slice inside the budget.
    expect(runSlice(timedJob(clock, 100, (i) => (i === 3 ? 2 : 1)), now, SLICE_BUDGET_MS).ms).toBeLessThanOrEqual(SLICE_BUDGET_MS)
  })

  it('always advances by at least one step, and returns the result when the job ends', () => {
    const clock = { t: 0 }
    expect(runSlice(timedJob(clock, 5, () => 20), () => clock.t, SLICE_BUDGET_MS)).toMatchObject({ done: false, steps: 1 })
    expect(runSlice(timedJob(clock, 1, () => 20), () => clock.t, SLICE_BUDGET_MS)).toMatchObject({ done: true, value: 1, steps: 1 })
    expect(runSlice(timedJob(clock, 3, () => 1), () => clock.t, SLICE_BUDGET_MS)).toMatchObject({ done: true, value: 3, steps: 3 })
  })

  it('a slot finishes a job over as many slices as the budget needs', () => {
    const clock = { t: 0 }
    const slot = new WarmSlot<number>()
    const target = { data: MID, key: 'k', lod: 'mid' }
    slot.start(target, timedJob(clock, 40, () => 1))
    let slices = 0
    while (!slot.step(() => clock.t)) slices++
    expect(slices + 1).toBe(Math.ceil(40 / 7)) // 40 steps of 1 ms, 7 a slice
    expect(slot.peek(MID, 'k')).toBe(40)
  })
})

describe('the memory bound: one tier, one window', () => {
  it('starting a target drops the previous one, its work and its result', () => {
    const clock = { t: 0 }
    const slot = new WarmSlot<string>()
    function* job(v: string): Generator<void, string> {
      clock.t += 1
      yield
      return v
    }
    const a = { data: MID, key: 'a', lod: 'mid' }
    const b = { data: R5, key: 'b', lod: 'r5' }
    slot.start(a, job('A'))
    expect(slot.peek(MID, 'a')).toBeNull() // not finished
    while (!slot.step(() => clock.t));
    expect(slot.peek(MID, 'a')).toBe('A')
    expect(slot.peek(MID, 'b')).toBeNull() // wrong key
    expect(slot.peek(R5, 'a')).toBeNull() // wrong data object
    slot.start(b, job('B'))
    expect(slot.peek(MID, 'a')).toBeNull()
    expect(slot.state).toMatchObject({ lod: 'r5', key: 'b', status: 'warming' })
    while (!slot.step(() => clock.t));
    expect(slot.peek(R5, 'b')).toBe('B')
    expect(slot.holds(a)).toBe(false)
    slot.clear()
    expect(slot.state.status).toBe('empty')
    expect(slot.peek(R5, 'b')).toBeNull()
  })
})

/** A real-index r6 tier over Delhi, larger than the cap so it is culled. */
function delhiR6(): LodData {
  const ids = gridDisk(latLngToCell(28.6, 77.2, 6), 205)
  const next = rng(11)
  const n = ids.length
  const lng = new Float32Array(n)
  const lat = new Float32Array(n)
  const population = new Float32Array(n)
  ids.forEach((id, i) => {
    const [y, x] = cellToLatLng(id)
    lng[i] = x
    lat[i] = y
    population[i] = Math.floor(next() ** 3 * 40_000)
  })
  return { lod: 'mid', h3Res: 6, approxKm: 3, h3: h3Column(packH3(ids)), population, lng, lat, maxPopulation: 40_000 }
}

/** Drive a warm job to its end the way the hook does: budgeted slices, tiny chunks so it pauses often. */
function warmUp(data: LodData, view: GlobeViewState, cache: BoundaryCache): WarmedColumns {
  const slot = new WarmSlot<WarmedColumns>()
  const target: WarmTarget = { lod: data.lod, data, view, canvas: CANVAS, key: cullKeyFor(data, view, CANVAS) }
  slot.start(target, warmColumnsSteps(data, view, CANVAS, { cells: 4_099, rings: 37, densities: 1_001 }, cache))
  let slices = 0
  while (!slot.step(() => performance.now(), 2)) slices++
  expect(slices).toBeGreaterThan(3) // it really ran in pieces
  return slot.peek(data, target.key)!
}

type Accessor = (o: unknown, info: { index: number }) => unknown
const props = (l: ReturnType<typeof buildPopulationLayer>) =>
  l.props as unknown as { data: DataContainer; getFillColor: Accessor; getElevation: Accessor }

describe('warming changes nothing drawn', () => {
  const domainMax = densityDomainMax(MANIFEST)
  const noHover = () => {}

  it('same cells, geometry, densities, heights and colours with and without warming', () => {
    const data = delhiR6()
    expect(data.h3.length).toBeGreaterThan(MAX_RENDERED_CELLS)
    const view = at(entryOf('mid'))
    // Warmed: the steps in slices, into one cache; then the layer the swap frame builds.
    const warmCache = new BoundaryCache()
    const warmed = warmUp(data, view, warmCache)
    const misses = warmCache.misses
    const layer = buildPopulationLayer(data, warmed.cull.indices, 's', true, domainMax, 1000, noHover, warmCache)
    // The swap frame built nothing: it drew the warmed container, and computed no boundary.
    expect(props(layer).data).toBe(warmed.container)
    expect(warmCache.misses).toBe(misses)
    expect(warmed.cull.key).toBe(cullKeyFor(data, view, CANVAS))

    // Not warmed: the one-shot path, on a copy of the tier (its own caches) and a cold boundary cache.
    const copy: LodData = { ...data }
    const cold = cullForView(copy, view, CANVAS)
    const plain = buildPopulationLayer(copy, cold.indices, 's', true, domainMax, 1000, noHover, new BoundaryCache())
    expect(warmed.cull.indices).not.toBeNull()
    expect(warmed.cull.indices!.length).toBeGreaterThan(10_000)
    expect(warmed.cull.indices!.length).toBeLessThan(data.h3.length)
    expect(Array.from(warmed.cull.indices!)).toEqual(Array.from(cold.indices!))

    const w = props(layer)
    const p = props(plain)
    expect(w.data.length).toBe(p.data.length)
    expect(w.data.startIndices).toEqual(p.data.startIndices)
    expect(w.data.attributes.getPolygon.value).toEqual(p.data.attributes.getPolygon.value)
    expect(w.data.attributes.indices.value).toEqual(p.data.attributes.indices.value)
    expect(w.data.density).toEqual(p.data.density)
    for (let k = 0; k < w.data.length; k++) {
      expect(w.getFillColor(null, { index: k })).toEqual(p.getFillColor(null, { index: k }))
      expect(w.getElevation(null, { index: k })).toBe(p.getElevation(null, { index: k }))
    }
  })

  it('a set under the cap (drawn whole) warms to the same container the whole path builds', () => {
    const big = delhiR6()
    const n = 20_000
    const small: LodData = {
      ...big,
      lod: 'r7',
      h3: h3Column(big.h3.packed.slice(0, n)),
      population: big.population.slice(0, n),
      lng: big.lng.slice(0, n),
      lat: big.lat.slice(0, n),
    }
    const view = at(entryOf('mid'))
    const warmed = warmUp(small, view, new BoundaryCache())
    expect(warmed.cull).toEqual({ indices: null, key: 'r7:all' })
    const layer = buildPopulationLayer(small, null, 's', true, domainMax, 1000, noHover, new BoundaryCache())
    expect(props(layer).data).toBe(warmed.container)
    const plain = buildPopulationLayer({ ...small }, null, 's', true, domainMax, 1000, noHover, new BoundaryCache())
    expect(props(layer).data.attributes.getPolygon.value).toEqual(props(plain).data.attributes.getPolygon.value)
    expect(props(layer).data.density).toEqual(props(plain).data.density)
  })
})
