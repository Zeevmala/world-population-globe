import { describe, expect, it } from 'vitest'
import { cellArea, cellToLatLng, cellToParent, gridDisk, latLngToCell } from 'h3-js'

import { h3Column, packH3 } from '../data/h3Column'
import { rng } from '../test/fixtures'
import type { LodData, TileSet } from '../types'
import { NO_POPULATION, cellAnnouncement, cellReadout } from './cellReadout'
import { ANNOUNCE_SETTLE_MS, announceAllowed, centreAnnouncement, centreReady, drawnTier, hoverInfoAt, settleReadout } from './centreCell'

/** A tier of real H3 cells (a disk round each place), rows shuffled — the columns are unsorted. */
function tierOfPlaces(lod: string, h3Res: number, places: [number, number][]): LodData {
  const cells = [...new Set(places.flatMap(([lat, lng]) => gridDisk(latLngToCell(lat, lng, h3Res), 3)))]
  const r = rng(h3Res)
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[cells[i], cells[j]] = [cells[j], cells[i]]
  }
  const n = cells.length
  const population = new Float32Array(n)
  const lng = new Float32Array(n)
  const lat = new Float32Array(n)
  cells.forEach((c, i) => {
    const [y, x] = cellToLatLng(c)
    lat[i] = y
    lng[i] = x
    population[i] = 1000 + i * 7
  })
  return { lod, h3Res, approxKm: 0, h3: h3Column(packH3(cells)), population, lng, lat, maxPopulation: 0 }
}

const DELHI: [number, number] = [28.61, 77.21]
const FIJI: [number, number] = [-17.0, 179.995]

describe('drawnTier — the tier the layer hook draws', () => {
  const whole = tierOfPlaces('mid', 6, [DELHI])
  const tiled = tierOfPlaces('r8', 8, [DELHI])
  const set: TileSet = { lod: 'r8', parentRes: 3, status: 'ready', key: '', settled: new Set(), data: tiled, parents: [] }

  it('reads the whole tier or the tiled set the active tier names', () => {
    expect(drawnTier('mid', { mid: whole }, { r8: set })).toEqual({ data: whole })
    expect(drawnTier('r8', { mid: whole }, { r8: set })).toEqual({ data: tiled, tiles: set })
  })
  it('is null before a tier is drawn', () => {
    expect(drawnTier(null, { mid: whole }, {})).toBeNull()
    expect(drawnTier('r7', { mid: whole }, {})).toBeNull()
  })
})

describe('centreReady — may an empty pick be read as "no population"?', () => {
  it('a whole tier always; nothing drawn never', () => {
    expect(centreReady({ latitude: 0, longitude: -140 }, { data: tierOfPlaces('mid', 6, [DELHI]) })).toBe(true)
    expect(centreReady({ latitude: 0, longitude: 0 }, null)).toBe(false)
  })

  for (const [h3Res, parentRes] of [[7, 2], [8, 3]] as const) {
    const data = tierOfPlaces(`r${h3Res}`, h3Res, [DELHI, FIJI])
    const tiles = (settled: string[]): TileSet => ({
      lod: `r${h3Res}`,
      parentRes,
      status: 'ready',
      key: 'k',
      settled: new Set(settled),
      data,
      parents: settled,
    })
    const parentAt = (lat: number, lng: number) => cellToParent(latLngToCell(lat, lng, h3Res), parentRes)

    it(`r${h3Res}: once the centre's parent tile has settled (merged, ocean or failed), not before`, () => {
      const delhi = parentAt(...DELHI)
      expect(centreReady({ latitude: DELHI[0], longitude: DELHI[1] }, { data, tiles: tiles([delhi]) })).toBe(true)
      expect(centreReady({ latitude: DELHI[0], longitude: DELHI[1] }, { data, tiles: tiles([]) })).toBe(false)
      expect(centreReady({ latitude: 0, longitude: -140 }, { data, tiles: tiles([delhi]) })).toBe(false)
      expect(centreReady({ latitude: 0, longitude: -140 }, { data, tiles: tiles([delhi, parentAt(0, -140)]) })).toBe(true)
    })

    it(`r${h3Res}: across the antimeridian (±180° are one tile) and at a pole view`, () => {
      const east = parentAt(-17, 179.999)
      expect(parentAt(-17, 180)).toBe(parentAt(-17, -180))
      expect(centreReady({ latitude: -17, longitude: 179.999 }, { data, tiles: tiles([east]) })).toBe(true)
      expect(centreReady({ latitude: -17, longitude: -179.999 }, { data, tiles: tiles([east]) })).toBe(
        parentAt(-17, -179.999) === east,
      )
      for (const lat of [85, -85, 90, -90]) {
        const p = parentAt(lat, 30)
        expect(centreReady({ latitude: lat, longitude: 30 }, { data, tiles: tiles([p]) })).toBe(true)
        expect(centreReady({ latitude: lat, longitude: 30 }, { data, tiles: tiles([]) })).toBe(false)
      }
    })
  }
})

describe('centreAnnouncement — what the live region says', () => {
  const data = tierOfPlaces('mid', 6, [DELHI])
  const picked = hoverInfoAt(data, 3)

  it('the picked cell: the tooltip’s words', () => {
    expect(centreAnnouncement(picked, true)).toBe(cellAnnouncement(picked))
    // Picked means drawn: a pick is believed even before the tile has settled.
    expect(centreAnnouncement(picked, false)).toBe(cellAnnouncement(picked))
    const r = cellReadout(picked)
    expect(centreAnnouncement(picked, true)).toBe(`${r.density}. ${r.people}. ${r.area}. ${r.place}.`)
  })
  it('nothing picked where the tier is complete: no population here', () => {
    expect(centreAnnouncement(null, true)).toBe(NO_POPULATION)
  })
  it('nothing picked where the tier is not in yet: say nothing', () => {
    expect(centreAnnouncement(null, false)).toBeNull()
  })
})

describe('settleReadout — the panel never disagrees with the live region', () => {
  const data = tierOfPlaces('mid', 6, [DELHI])
  const picked = hoverInfoAt(data, 3)
  it('a picked cell fills the panel', () => {
    expect(settleReadout(picked, centreAnnouncement(picked, true))).toBe(picked)
  })
  it('"No population here" empties it — a pointer readout left in it would name another cell', () => {
    const said = centreAnnouncement(null, true)
    expect(said).toBe(NO_POPULATION)
    expect(settleReadout(null, said)).toBeNull()
  })
  it('nothing announced yet (tile not in): the panel is left as it is', () => {
    expect(settleReadout(null, centreAnnouncement(null, false))).toBeUndefined()
  })
})

describe('hoverInfoAt', () => {
  it('reads row i with the exact cell area and density over it', () => {
    const data = tierOfPlaces('mid', 6, [DELHI])
    const info = hoverInfoAt(data, 7)
    expect(info.h3).toBe(data.h3.at(7))
    expect(info.population).toBe(data.population[7])
    expect([info.lng, info.lat]).toEqual([data.lng[7], data.lat[7]])
    expect(info.areaKm2).toBeCloseTo(cellArea(info.h3, 'km2'), 9)
    expect(info.density).toBeCloseTo(info.population / info.areaKm2, 9)
  })
})

describe('announceAllowed', () => {
  const still = { keyboardFocus: true, autoRotate: false, flying: false, dragging: false }
  it('only under keyboard focus, and only while nothing moves the view', () => {
    expect(announceAllowed(still)).toBe(true)
    expect(announceAllowed({ ...still, keyboardFocus: false })).toBe(false)
    expect(announceAllowed({ ...still, autoRotate: true })).toBe(false)
    expect(announceAllowed({ ...still, flying: true })).toBe(false)
    expect(announceAllowed({ ...still, dragging: true })).toBe(false)
  })
  it('waits for the view to settle', () => {
    expect(ANNOUNCE_SETTLE_MS).toBeGreaterThanOrEqual(300)
  })
})
