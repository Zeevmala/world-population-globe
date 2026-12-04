import { describe, expect, it } from 'vitest'
import { MANIFEST } from '../test/fixtures'
import type { Canvas } from './footprint'
import { FLIGHT_MS, NUDGE_MS, NUDGE_ZOOM, easeFlight, flightDestination, flightTween } from './flight'
import type { Flight } from './flight'
import { HERO_CENTER, heroZoom } from './hero'
import { streamView, streamWanted } from './lod'
import { tierEntry } from './tierBands'
import { arrivalZoom, flightTier } from './tierPlan'
import { selectParents, tileKey, tileSetCovers } from './tiles'
import { TILE_CACHE_MAX } from '../data/tileStream'
import type { GlobeViewState, LodData, TileSet } from '../types'

const { lods } = MANIFEST
const C1280: Canvas = { width: 1280, height: 800 }
const CANVASES: Canvas[] = [{ width: 900, height: 560 }, C1280, { width: 1920, height: 1080 }]
const v = (longitude: number, latitude: number, zoom: number): GlobeViewState => ({ longitude, latitude, zoom })
const idx = (lod: string) => lods.findIndex((l) => l.lod === lod)
const TILED = lods.flatMap((l, i) => (l.tiled ? [i] : []))
const CITIES: [string, number, number][] = [
  ['Tokyo', 139.7, 35.68],
  ['Delhi', 77.2, 28.6],
  ['São Paulo', -46.63, -23.55],
  ['Cairo', 31.24, 30.04],
]
const heroOf = (canvas: Canvas) => v(HERO_CENTER.longitude, HERO_CENTER.latitude, heroZoom(canvas))
const search = (lng: number, lat: number, canvas: Canvas): Flight => ({ longitude: lng, latitude: lat, zoom: arrivalZoom(MANIFEST, lat, canvas) })

/** 60 fps frames of a flight, with `flyTarget` set until the last (`landed` clears it there). */
function frames(start: GlobeViewState, target: Flight, ms = FLIGHT_MS): { view: GlobeViewState; flight: Flight | null }[] {
  const { at } = flightTween(start, target)
  const n = Math.ceil(ms / (1000 / 60))
  return Array.from({ length: n + 1 }, (_, f) => ({ view: at(f / n), flight: f < n ? target : null }))
}

/**
 * What `useTileStreaming` serves for tier `i` over a sequence of renders: the tile key of
 * {@link streamView}'s view, served again only when it changes (a stop clears it).
 */
function served(i: number, path: { view: GlobeViewState; flight: Flight | null }[], canvas: Canvas, active = 'overview') {
  const keys: { frame: number; key: string }[] = []
  let current = ''
  path.forEach(({ view, flight }, frame) => {
    const at = streamView(lods, i, view, canvas, active, flight)
    if (!at) {
      current = ''
      return
    }
    const key = tileKey(at, canvas)
    if (key !== current) keys.push({ frame, key })
    current = key
  })
  return keys
}

describe('flightTween (the tween Globe.tsx runs)', () => {
  it('starts on the start view, ends exactly on the destination, and goes the short way round', () => {
    const start = v(170, 10, 2)
    const target = { longitude: -170, latitude: 20, zoom: 8 }
    const { at, moving } = flightTween(start, target)
    expect(moving).toBe(true)
    expect(at(0)).toEqual(start)
    expect(at(1)).toEqual(flightDestination(target, start))
    expect(at(1)).toEqual(v(-170, 20, 8))
    // Halfway: across the antimeridian, not back over 0°.
    expect(Math.abs(at(0.5).longitude)).toBeGreaterThan(175)
    expect(easeFlight(0.5)).toBe(0.5)
  })

  it('a zoom nudge is not moving and lands on the live centre at the target zoom', () => {
    const start = v(10, 5, 4)
    const nudge: Flight = { longitude: 10, latitude: 5, zoom: 5, zoomOnly: true }
    expect(flightTween(start, nudge).moving).toBe(false)
    expect(flightTween(v(12, 5, 4), nudge).moving).toBe(false) // the spin moved the camera first
    expect(flightDestination(nudge, v(11, 6, 4.5))).toEqual(v(11, 6, 5))
  })
})

describe('streamView — which key a tiled tier serves', () => {
  it('with no flight, the camera while streamWanted, else nothing', () => {
    for (const i of TILED) {
      for (const zoom of [3, 6.8, 7.5, 8.5, 9.5]) {
        const view = v(77, 20, zoom)
        for (const active of ['overview', 'mid', 'r7', 'r8']) {
          expect(streamView(lods, i, view, C1280, active, null)).toBe(streamWanted(lods, i, view, C1280, active) ? view : null)
        }
      }
    }
  })

  it.each(CANVASES)('(a, c, d) a search flight from the hero on %o: the destination tier serves one key from take-off, the same key the camera has on landing, and no other tier streams', (canvas) => {
    for (const [name, lng, lat] of CITIES) {
      const target = search(lng, lat, canvas)
      const tier = flightTier(target, canvas, MANIFEST)!
      expect(lods[idx(tier)].tiled, name).toBe(true)
      const path = frames(heroOf(canvas), target)
      // Before the change the stream started ~1200 ms in and served one key per bucket crossed.
      expect(served(idx(tier), path, canvas), name).toEqual([{ frame: 0, key: tileKey(flightDestination(target, path[0].view), canvas) }])
      // Landing: `flyTarget` cleared, the camera on the destination — same key, so no second serve.
      const landing = path[path.length - 1]
      expect(landing.flight).toBe(null)
      const atLanding = streamView(lods, idx(tier), landing.view, canvas, 'overview', null)
      expect(atLanding, name).not.toBe(null)
      expect(tileKey(atLanding!, canvas)).toBe(tileKey(flightDestination(target, target), canvas))
      // (d) nothing for the bands the flight crosses.
      for (const i of TILED) if (i !== idx(tier)) expect(served(i, path.slice(0, -1), canvas), `${name} ${lods[i].lod}`).toEqual([])
    }
  })

  it('while flying, even the tier on screen at take-off stops following the camera', () => {
    // From r8 over Delhi to r8 over Tokyo at a constant zoom: the camera stays in r8's band
    // the whole way, and r8 is on screen — before, it re-served every bucket it crossed.
    const start = v(77.2, 28.6, 9.3)
    const target = { longitude: 139.7, latitude: 35.68, zoom: 9.3 }
    const path = frames(start, target)
    expect(served(idx('r8'), path, C1280, 'r8')).toEqual([{ frame: 0, key: tileKey(flightDestination(target, target), C1280) }])
    expect(served(idx('r7'), path.slice(0, -1), C1280, 'r8')).toEqual([])
  })

  it('an interrupted flight (target cleared mid-way) goes back to following the camera', () => {
    const canvas = C1280
    const target = search(139.7, 35.68, canvas)
    const path = frames(heroOf(canvas), target)
    const r8 = idx('r8')
    const cut = Math.floor(path.length / 2)
    // Cleared half-way, where the camera is far below r8's band: the stream stops.
    const mid = path[cut].view
    expect(mid.zoom).toBeLessThan(tierEntry(lods, r8, mid.latitude, canvas))
    expect(streamView(lods, r8, mid, canvas, 'overview', null)).toBe(null)
    // Cleared later, in the band (the user took the camera there): the camera's own key.
    const late = path.find((f) => f.view.zoom >= tierEntry(lods, r8, f.view.latitude, canvas) && f.flight)!.view
    expect(streamView(lods, r8, late, canvas, 'overview', null)).toBe(late)
    const keys = served(r8, [...path.slice(0, cut), { view: late, flight: null }], canvas)
    expect(keys.map((k) => k.key)).toEqual([tileKey(flightDestination(target, target), canvas), tileKey(late, canvas)])
  })

  it('a flight replaced by another serves the new destination once, and never the old one again', () => {
    const canvas = C1280
    const tokyo = search(139.7, 35.68, canvas)
    const cairo = search(31.24, 30.04, canvas)
    const first = frames(heroOf(canvas), tokyo)
    const cut = 40
    // The second tween starts from wherever the first had got to.
    const second = frames(first[cut].view, cairo)
    const keys = served(idx('r8'), [...first.slice(0, cut + 1).map((f) => ({ ...f, flight: tokyo })), ...second], canvas)
    expect(keys.map((k) => k.key)).toEqual([tileKey(flightDestination(tokyo, tokyo), canvas), tileKey(flightDestination(cairo, cairo), canvas)])
    expect(keys[1].frame).toBe(cut + 1)
  })

  it('a zoom nudge: the tier on screen follows the camera; the tier it heads into gets the live centre at the target zoom from take-off', () => {
    const canvas = C1280
    const r7 = idx('r7')
    const r8 = idx('r8')
    // In r8 at Delhi: r8 is on screen and keeps the camera's own keys, as with no flight.
    const start = v(77.2, 28.6, 8.9)
    const nudge: Flight = { longitude: start.longitude, latitude: start.latitude, zoom: 9.6, zoomOnly: true }
    const path = frames(start, nudge, NUDGE_MS)
    for (const f of path) expect(streamView(lods, r8, f.view, canvas, 'r8', f.flight)).toBe(f.view)
    // From r7, into r8: r8 serves the destination once, from take-off; r7 (on screen) follows the camera.
    const from7 = v(77.2, 28.6, 8.2)
    const into: Flight = { ...nudge, zoom: 8.9 }
    expect(flightTier(into, canvas, MANIFEST)).toBe('r8')
    const intoPath = frames(from7, into, NUDGE_MS)
    expect(served(r8, intoPath, canvas, 'r7')).toEqual([{ frame: 0, key: tileKey(v(77.2, 28.6, 8.9), canvas) }])
    for (const f of intoPath) expect(streamView(lods, r7, f.view, canvas, 'r7', f.flight)).toBe(f.view)
    // A drag during the nudge moves the centre; the nudge's destination moves with it.
    expect(streamView(lods, r8, v(80, 28.6, 8.5), canvas, 'r7', into)).toEqual(v(80, 28.6, 8.9))
    // A nudge out of r8 into r7's band: r7 serves the destination; r8 (on screen) follows the
    // camera while selection can still keep it (its hysteresis), then stops.
    const out: Flight = { ...nudge, zoom: 7.6 }
    const outPath = frames(start, out, NUDGE_MS)
    expect(served(r7, outPath, canvas, 'r8')).toEqual([{ frame: 0, key: tileKey(v(77.2, 28.6, 7.6), canvas) }])
    for (const f of outPath) {
      const s8 = streamView(lods, r8, f.view, canvas, 'r8', f.flight)
      expect(s8).toBe(streamWanted(lods, r8, f.view, canvas, 'r8') ? f.view : null)
    }
  })

  it('reduced motion: the jump lands at once — the key is the destination’s whether the stream sees the target or not', () => {
    const canvas = C1280
    const target = search(139.7, 35.68, canvas)
    const jumped = flightTween(heroOf(canvas), target).at(1)
    const r8 = idx('r8')
    const withTarget = streamView(lods, r8, jumped, canvas, 'overview', target)
    const landed = streamView(lods, r8, jumped, canvas, 'overview', null)
    expect(tileKey(withTarget!, canvas)).toBe(tileKey(landed!, canvas))
    expect(served(r8, [{ view: jumped, flight: target }, { view: jumped, flight: null }], canvas)).toHaveLength(1)
  })

  it.each([
    ['r5', 4.6],
    ['mid', 6.0],
  ])('a flight that ends on the whole tier %s streams no tiled tier — not even the one on screen', (whole, zoom) => {
    const canvas = { width: 360, height: 640 }
    const target = { longitude: 0, latitude: 0, zoom }
    expect(flightTier(target, canvas, MANIFEST)).toBe(whole)
    const path = frames(v(10, 5, 9), target)
    for (const i of TILED) expect(served(i, path.slice(0, -1), canvas, 'r8')).toEqual([])
  })

  it('a flight that ends below every tiled band (reset to the hero from r8) streams nothing', () => {
    const canvas = C1280
    const hero = heroOf(canvas)
    const target = { longitude: hero.longitude, latitude: hero.latitude, zoom: hero.zoom }
    expect(flightTier(target, canvas, MANIFEST)).toBe('overview')
    const path = frames(v(139.7, 35.68, 9.3), target)
    for (const i of TILED) expect(served(i, path, canvas, 'r8')).toEqual([])
  })
})

/** What `serve` publishes for a served view once its tiles are in (`settled` = the key's visible parents; data kept). */
function published(i: number, at: GlobeViewState, canvas: Canvas): TileSet {
  const sel = selectParents(at, canvas, lods[i].tileParentRes!, TILE_CACHE_MAX)
  const data = { h3: { length: 1 } } as unknown as LodData
  return { lod: lods[i].lod, parentRes: lods[i].tileParentRes!, status: 'ready', key: sel.key, settled: new Set(sel.visible), data, parents: sel.visible }
}

/**
 * The frames of a zoom nudge on which the tier on screen at take-off (`active`, covering the
 * camera there) no longer covers the camera: every key `streamView` serves for it is
 * published at once (its tiles cached — the worst case), as `serve` does.
 */
function uncoveredFrames(active: string, start: GlobeViewState, dz: number, canvas: Canvas): number[] {
  const i = idx(active)
  const nudge: Flight = { longitude: start.longitude, latitude: start.latitude, zoom: start.zoom + dz, zoomOnly: true }
  const { at } = flightTween(start, nudge)
  const n = Math.round(NUDGE_MS / (1000 / 60))
  let set = published(i, start, canvas)
  let key = set.key
  expect(tileSetCovers(set, start, canvas)).toBe(true)
  const bad: number[] = []
  for (let f = 0; f <= n; f++) {
    const view = at(f / n)
    const served = streamView(lods, i, view, canvas, active, f < n ? nudge : null)
    if (served && tileKey(served, canvas) !== key) {
      set = published(i, served, canvas)
      key = set.key
    }
    if (!tileSetCovers(set, view, canvas)) bad.push(f)
  }
  return bad
}

describe('a zoom nudge never uncovers the tier on screen at take-off', () => {
  it.each([
    ['Tokyo', 139.7, 35.68, 9.1, NUDGE_ZOOM],
    ['Tokyo', 139.7, 35.68, 9.8, -NUDGE_ZOOM],
    ['Tokyo', 139.7, 35.68, 9.1, -NUDGE_ZOOM], // out of r8's band, into its hysteresis
    ['Delhi', 77.2, 28.6, 9.2, NUDGE_ZOOM],
    ['Delhi', 77.2, 28.6, 9.9, -NUDGE_ZOOM],
    ['Cairo', 31.24, 30.04, 8.6, NUDGE_ZOOM],
    ['Cairo', 31.24, 30.04, 9.3, -NUDGE_ZOOM],
  ])('r8 over %s (%s, %s) from z%s by %s: covered on every frame', (_name, lng, lat, zoom, dz) => {
    expect(uncoveredFrames('r8', v(lng, lat, zoom), dz, C1280)).toEqual([])
  })

  it('a nudge from r7 into r8: r7 stays covered, and r8 gets the destination key from take-off', () => {
    const start = v(139.7, 35.68, 8.3)
    const nudge: Flight = { ...start, zoom: start.zoom + NUDGE_ZOOM, zoomOnly: true }
    expect(flightTier(nudge, C1280, MANIFEST)).toBe('r8')
    expect(uncoveredFrames('r7', start, NUDGE_ZOOM, C1280)).toEqual([])
    expect(served(idx('r8'), frames(start, nudge, NUDGE_MS), C1280, 'r7')).toEqual([{ frame: 0, key: tileKey(v(139.7, 35.68, start.zoom + NUDGE_ZOOM), C1280) }])
  })
})
