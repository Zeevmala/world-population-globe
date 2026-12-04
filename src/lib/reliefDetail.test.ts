import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { _GlobeViewport as GlobeViewport } from '@deck.gl/core'
import {
  DETAIL_CELL_DEG,
  DETAIL_DRAW_ZOOM,
  DETAIL_FETCH_ZOOM,
  DETAIL_LAT,
  DETAIL_MAX_HELD,
  DETAIL_PX,
  cellBounds,
  cellsInView,
  detailPath,
  detailToDraw,
  detailToEvict,
  detailToFetch,
  parseDetailIndex,
} from './reliefDetail'
import type { DetailFetchInput } from './reliefDetail'
import type { GlobeViewState } from '../types'

const ROOT = join(__dirname, '..', '..')
const CANVAS = { width: 1280, height: 800 }
const PHONE = { width: 390, height: 844 }
const CAIRO: GlobeViewState = { longitude: 31.24, latitude: 30.04, zoom: 8 }
const KATHMANDU: GlobeViewState = { longitude: 85.32, latitude: 27.72, zoom: 8 }
const DENVER: GlobeViewState = { longitude: -104.99, latitude: 39.74, zoom: 8 }
const none = new Set<string>()
const INDEX = parseDetailIndex(JSON.parse(readFileSync(join(ROOT, 'public', 'basemap', 'relief-detail', 'index.json'), 'utf8')))

/** deck.gl's own answer: the cells under a 4 px grid of canvas pixels, unprojected by GlobeViewport. */
function deckCells(view: GlobeViewState, canvas: { width: number; height: number }): Set<string> {
  const vp = new GlobeViewport({ ...canvas, ...view })
  const out = new Set<string>()
  for (let y = 0; y <= canvas.height; y += 4) {
    for (let x = 0; x <= canvas.width; x += 4) {
      const [lng, lat] = vp.unproject([x, y])
      if (!Number.isFinite(lng) || !Number.isFinite(lat) || lat < DETAIL_LAT[0] || lat >= DETAIL_LAT[1]) continue
      const w = Math.floor(lng / DETAIL_CELL_DEG) * DETAIL_CELL_DEG
      const s = Math.floor(lat / DETAIL_CELL_DEG) * DETAIL_CELL_DEG
      out.add(`${((((w + 180) % 360) + 360) % 360) - 180}_${s}`)
    }
  }
  return out
}

const input = (over: Partial<DetailFetchInput>): DetailFetchInput => ({
  view: CAIRO,
  canvas: CANVAS,
  shown: 'relief',
  maxTextureSize: 4096,
  index: INDEX,
  held: none,
  pending: none,
  failed: none,
  ...over,
})

describe('cellsInView — the cells a view shows, against deck.gl', () => {
  const views: [string, GlobeViewState, { width: number; height: number }][] = [
    ['Cairo z8', CAIRO, CANVAS],
    ['Kathmandu z8', KATHMANDU, CANVAS],
    ['Denver z8', DENVER, CANVAS],
    ['Cairo z8 on a phone', CAIRO, PHONE],
    ['Fiji across the antimeridian z7', { longitude: 179.5, latitude: -17.5, zoom: 7 }, CANVAS],
    ['Tokyo z6.5', { longitude: 139.7, latitude: 35.68, zoom: 6.5 }, CANVAS],
    ['Svalbard z6.5 (cells end at 80° N)', { longitude: 16, latitude: 78.5, zoom: 6.5 }, CANVAS],
    ['Tierra del Fuego z7', { longitude: -68.3, latitude: -54.8, zoom: 7 }, CANVAS],
  ]
  for (const [name, view, canvas] of views) {
    it(`${name}: every cell deck.gl draws, and no other`, () => {
      const ours = cellsInView(view, canvas)
      expect(new Set(ours)).toEqual(deckCells(view, canvas))
      expect(new Set(ours).size).toBe(ours.length)
    })
  }

  it('Cairo z8 straddles 30° N and 30° E: four cells over the city and the Nile valley, the city’s first', () => {
    const cells = cellsInView(CAIRO, CANVAS)
    expect(cells[0]).toBe('30_30')
    expect(new Set(cells)).toEqual(new Set(['30_30', '30_20', '20_30', '20_20']))
  })

  it('a pole on screen spans every longitude, clipped to the cells’ band', () => {
    const view = { longitude: 0, latitude: 85, zoom: 1.5 }
    const cells = cellsInView(view, CANVAS)
    expect(new Set(cells)).toEqual(deckCells(view, CANVAS))
    expect(cells.filter((k) => k.endsWith('_70')).length).toBeGreaterThan(12)
    for (const k of cells) expect(Number(k.split('_')[1])).toBeLessThan(80)
  })
})

describe('detailToFetch — which level for zoom, device limit and failure', () => {
  it('nothing below zoom 6.5, the index at 6.5 and above', () => {
    for (const zoom of [0.6, 2.17, 5, 6, 6.49]) {
      expect(detailToFetch(input({ view: { ...CAIRO, zoom }, index: null }))).toEqual({ loadIndex: false, fetch: [], wanted: [] })
    }
    expect(DETAIL_FETCH_ZOOM).toBe(6.5)
    expect(detailToFetch(input({ index: null })).loadIndex).toBe(true)
    expect(detailToFetch(input({ index: null })).fetch).toEqual([])
  })

  it('at zoom 8 over Cairo, Kathmandu and Denver: exactly the in-view cells that exist', () => {
    for (const view of [CAIRO, KATHMANDU, DENVER]) {
      const plan = detailToFetch(input({ view }))
      expect(plan.fetch).toEqual(cellsInView(view, CANVAS).filter((k) => INDEX.has(k)))
      expect(plan.fetch.length).toBeGreaterThan(0)
      expect(plan.fetch.length).toBeLessThanOrEqual(4)
    }
  })

  it('never before the overview has painted: only the relief basemap (held after first paint) takes cells', () => {
    for (const shown of ['flat', 'night'] as const) {
      expect(detailToFetch(input({ shown, index: null }))).toEqual({ loadIndex: false, fetch: [], wanted: [] })
      expect(detailToDraw(CAIRO, CANVAS, shown, new Set(['30_30']))).toEqual([])
    }
  })

  it('respects the device: no GPU device yet or a MAX_TEXTURE_SIZE under 512 px keeps the globe texture', () => {
    expect(detailToFetch(input({ maxTextureSize: null, index: null })).loadIndex).toBe(false)
    expect(detailToFetch(input({ maxTextureSize: DETAIL_PX - 1, index: null })).loadIndex).toBe(false)
    expect(detailToFetch(input({ maxTextureSize: 2048 })).fetch).toEqual(cellsInView(CAIRO, CANVAS))
  })

  it('a failed cell is not asked again (the globe texture stays there); a failed index stops all requests', () => {
    expect(detailToFetch(input({ failed: new Set(['30_30']) })).fetch).toEqual(cellsInView(CAIRO, CANVAS).slice(1))
    expect(detailToFetch(input({ index: 'failed' }))).toEqual({ loadIndex: false, fetch: [], wanted: [] })
  })

  it('held and in-flight cells are not re-requested; cells missing from the index (open sea) never are', () => {
    expect(detailToFetch(input({ held: new Set(['30_30', '20_30']), pending: new Set(['30_20', '20_20']) })).fetch).toEqual([])
    expect(detailToFetch(input({ view: { longitude: -135, latitude: 35, zoom: 8 } })).fetch).toEqual([])
  })

  it('asks for at most DETAIL_MAX_HELD cells, the nearest first, on the largest canvas', () => {
    const big = { width: 7680, height: 4320 }
    const plan = detailToFetch(input({ view: { longitude: 12, latitude: 48, zoom: 6.5 }, canvas: big }))
    expect(plan.fetch.length).toBe(DETAIL_MAX_HELD)
    expect(plan.fetch[0]).toBe('10_40')
  })
})

describe('detailToDraw', () => {
  it('draws the held cells in view from zoom 5.5 (so a zoom-out past 6.5 does not pop back to the blur)', () => {
    const held = new Set(['30_30', '30_20', '80_20'])
    expect(detailToDraw(CAIRO, CANVAS, 'relief', held)).toEqual(['30_30', '30_20'])
    expect(detailToDraw({ ...CAIRO, zoom: 6 }, CANVAS, 'relief', held)).toEqual(['30_30', '30_20'])
    expect(detailToDraw({ ...CAIRO, zoom: 6 }, CANVAS, 'relief', new Set())).toEqual([])
    expect(detailToDraw({ ...CAIRO, zoom: DETAIL_DRAW_ZOOM - 0.01 }, CANVAS, 'relief', held)).toEqual([])
  })
})

describe('detailToEvict — bounded memory', () => {
  const order = Array.from({ length: 15 }, (_, i) => `${-180 + i * 10}_0`)
  it('drops the least recently used cells out of view until DETAIL_MAX_HELD remain', () => {
    expect(detailToEvict(order, new Set())).toEqual(order.slice(0, 3))
    expect(detailToEvict(order, new Set([order[0], order[1]]))).toEqual(order.slice(2, 5))
    expect(detailToEvict(order.slice(0, DETAIL_MAX_HELD), new Set())).toEqual([])
  })

  it('holds the bound even when the view shows more held cells than it: in-view cells not wanted go next, wanted never', () => {
    const all = new Set(order)
    const wanted = new Set(order.slice(0, DETAIL_MAX_HELD))
    expect(detailToEvict(order, all, wanted)).toEqual(order.slice(DETAIL_MAX_HELD))
    const mixed = new Set(order.slice(0, 14)) // 14 in view, 1 out of view (the newest)
    const evicted = detailToEvict(order, mixed, wanted)
    expect(evicted).toEqual([order[14], order[12], order[13]])
    expect(order.length - evicted.length).toBe(DETAIL_MAX_HELD)
  })
})

describe('the committed detail level', () => {
  it('the index parses, and every listed cell is committed, under its byte budget', () => {
    const dir = join(ROOT, 'public', 'basemap', 'relief-detail')
    expect(INDEX.size).toBeGreaterThan(300)
    const files = readdirSync(dir).filter((f) => f.endsWith('.jpg'))
    expect(new Set(files.map((f) => f.slice(0, -4)))).toEqual(new Set(INDEX))
    for (const key of INDEX) {
      const file = join(ROOT, 'public', detailPath(key))
      expect(statSync(file).size).toBeLessThan(256 * 1024)
      const [w, s, e, n] = cellBounds(key)
      expect([e - w, n - s]).toEqual([DETAIL_CELL_DEG, DETAIL_CELL_DEG])
    }
    // Cairo, Kathmandu and Denver are on land: their cells exist.
    for (const key of ['30_30', '30_20', '80_20', '-110_30']) expect(INDEX.has(key)).toBe(true)
  })

  it('rejects an index for another grid', () => {
    expect(() => parseDetailIndex({ cellDeg: 5, size: 512, cells: [] })).toThrow()
    expect(() => parseDetailIndex({ cellDeg: 10, size: 1024, cells: [] })).toThrow()
    expect(() => parseDetailIndex({ cellDeg: 10, size: 512, cells: ['15_20'] })).toThrow()
    expect(() => parseDetailIndex({ cellDeg: 10, size: 512, cells: ['30_80'] })).toThrow()
  })
})
