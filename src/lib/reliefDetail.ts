/**
 * The relief's detail level: which 10° cells of the sharper relief (`scripts/texture/
 * encode_relief.py --detail`, `public/basemap/relief-detail/`) a view draws, which it
 * fetches, and which held ones go when the budget is full. Pure, so Node can check it; the
 * hook (`data/useReliefDetail.ts`) only does what this decides.
 *
 * Why cells and not one bigger image: the globe relief is 4096 px around (~9.8 km a texel),
 * and at zoom 8 a texel covers ~32 screen px. One 8192×4096 image halves that for 128 MB
 * decoded (more than many phones can hold, and over 4096-limit GPUs); 16384×8192 is 512 MB.
 * A 512 px cell over 10° (~2.2 km a texel, from the zoom-6 Terrain Tiles, ~7 px at zoom 8) is
 * 1 MB decoded, and a view at zoom ≥ 6.5 touches one to four of them.
 *
 * Nothing imports deck.gl here.
 */
import { cameraFor, footprintBoundary, isOnScreen, lngLatToUnit, unprojectPixel } from './footprint.ts'
import type { Camera, Canvas } from './footprint.ts'
import type { BasemapMode } from './basemap.ts'
import type { GlobeViewState } from '../types'

/** Cell size (degrees) and texture size (px) — the encoder's DETAIL_CELL_DEG and DETAIL_PX. */
export const DETAIL_CELL_DEG = 10
export const DETAIL_PX = 512
/** Latitudes the cells span (the encoder's DETAIL_LAT); outside, the globe texture is all there is. */
export const DETAIL_LAT: readonly [number, number] = [-60, 80]
/**
 * Zoom from which cells are fetched. Below it the globe texture's texel is under ~11 screen
 * px and holds up; above, it is magnified into a blur (32 px a texel at zoom 8).
 */
export const DETAIL_FETCH_ZOOM = 6.5
/**
 * Zoom from which held cells are drawn: a zoom-out past the fetch threshold keeps them (no
 * pop back to the blur at 6.5); below this a cell's texel is under a screen pixel and the
 * mipmapped globe texture shows the same thing.
 */
export const DETAIL_DRAW_ZOOM = 5.5
/** Decoded cells held at most (1 MB each as an ImageBitmap; the ones drawn are also on the GPU). */
export const DETAIL_MAX_HELD = 12

export const DETAIL_DIR = 'basemap/relief-detail'
export const DETAIL_INDEX_PATH = `${DETAIL_DIR}/index.json`
/** A cell's file, relative to the app's base URL. Its key is `${west}_${south}`. */
export const detailPath = (key: string): string => `${DETAIL_DIR}/${key}.jpg`

/** `[west, south, east, north]` of a cell key. */
export function cellBounds(key: string): [number, number, number, number] {
  const [west, south] = key.split('_').map(Number)
  return [west, south, west + DETAIL_CELL_DEG, south + DETAIL_CELL_DEG]
}

/**
 * The encoder's index (`relief-detail/index.json`): the cells that exist (those holding land).
 * Throws when it describes another grid than this code draws — the cells would land in the
 * wrong place, so none is drawn.
 */
export function parseDetailIndex(json: unknown): ReadonlySet<string> {
  const o = json as { cellDeg?: unknown; size?: unknown; cells?: unknown }
  if (!o || o.cellDeg !== DETAIL_CELL_DEG || o.size !== DETAIL_PX || !Array.isArray(o.cells)) {
    throw new Error(`relief detail index is not a ${DETAIL_CELL_DEG}° × ${DETAIL_PX} px grid`)
  }
  const cells = new Set<string>()
  for (const key of o.cells) {
    if (typeof key !== 'string' || !/^-?\d+_-?\d+$/.test(key)) throw new Error(`relief detail index: bad cell ${String(key)}`)
    const [w, s] = key.split('_').map(Number)
    if (w % DETAIL_CELL_DEG || s % DETAIL_CELL_DEG || w < -180 || w >= 180 || s < DETAIL_LAT[0] || s >= DETAIL_LAT[1]) {
      throw new Error(`relief detail index: cell ${key} is off the grid`)
    }
    cells.add(key)
  }
  return cells
}

const DEG = 180 / Math.PI
/** Boundary samples per canvas edge: enough that a cell edge cannot slip between two. */
const PER_SIDE = 32
/** Samples per cell edge for the on-screen test (0.1° apart). */
const EDGE_SAMPLES = 100

/**
 * Whether any of a cell is on screen: one of its edges' points is, or the footprint lies
 * inside it (its centre — the view centre — is in the cell, or a canvas corner is).
 */
function cellOnScreen(cam: Camera, west: number, south: number): boolean {
  const corners: [number, number][] = [[0, 0], [cam.width, 0], [0, cam.height], [cam.width, cam.height], [cam.width / 2, cam.height / 2]]
  for (const [sx, sy] of corners) {
    const u = unprojectPixel(cam, sx, sy).u
    const lat = Math.asin(Math.max(-1, Math.min(1, u[2]))) * DEG
    const dl = ((((Math.atan2(u[1], u[0]) * DEG - west) % 360) + 360) % 360)
    if (lat >= south && lat < south + DETAIL_CELL_DEG && dl < DETAIL_CELL_DEG) return true
  }
  for (let i = 0; i <= EDGE_SAMPLES; i++) {
    const t = (i / EDGE_SAMPLES) * DETAIL_CELL_DEG
    if (
      isOnScreen(cam, lngLatToUnit(west + t, south)) ||
      isOnScreen(cam, lngLatToUnit(west + t, south + DETAIL_CELL_DEG)) ||
      isOnScreen(cam, lngLatToUnit(west, south + t)) ||
      isOnScreen(cam, lngLatToUnit(west + DETAIL_CELL_DEG, south + t))
    ) {
      return true
    }
  }
  return false
}

/**
 * Every cell of the detail grid the view shows any of, nearest the view centre first. Read off
 * the footprint's boundary (`footprint.ts`): on a footprint that holds no pole, the extremes of
 * latitude and of longitude (unwrapped about the view centre) lie on its boundary.
 */
export function cellsInView(view: GlobeViewState, canvas: Canvas): string[] {
  const cam = cameraFor(view, canvas)
  const lng0 = view.longitude
  let latMin = Infinity
  let latMax = -Infinity
  let dMin = Infinity
  let dMax = -Infinity
  for (const u of [...footprintBoundary(cam, PER_SIDE), cam.c]) {
    const lat = Math.asin(Math.max(-1, Math.min(1, u[2]))) * DEG
    const d = ((((Math.atan2(u[1], u[0]) * DEG - lng0) % 360) + 540) % 360) - 180
    latMin = Math.min(latMin, lat)
    latMax = Math.max(latMax, lat)
    dMin = Math.min(dMin, d)
    dMax = Math.max(dMax, d)
  }
  if (isOnScreen(cam, [0, 0, 1])) [latMax, dMin, dMax] = [90, -180, 180]
  if (isOnScreen(cam, [0, 0, -1])) [latMin, dMin, dMax] = [-90, -180, 180]
  const [lo, hi] = DETAIL_LAT
  const out: { key: string; dist: number }[] = []
  const seen = new Set<string>()
  const c = cam.c
  for (let s = Math.max(lo, Math.floor(latMin / DETAIL_CELL_DEG) * DETAIL_CELL_DEG); s < Math.min(hi, latMax); s += DETAIL_CELL_DEG) {
    const span = dMax - dMin >= 360 ? [-180, 180] : [lng0 + dMin, lng0 + dMax]
    for (let w = Math.floor(span[0] / DETAIL_CELL_DEG) * DETAIL_CELL_DEG; w < span[1]; w += DETAIL_CELL_DEG) {
      const west = ((((w + 180) % 360) + 360) % 360) - 180
      const key = `${west}_${s}`
      if (seen.has(key)) continue
      seen.add(key)
      // The box is exact for the small footprints cells are fetched at; a wide one (a pole on
      // screen, the limb in view) is not a box, so each candidate is tested on its own edges.
      if (!cellOnScreen(cam, west, s)) continue
      const m = lngLatToUnit(west + DETAIL_CELL_DEG / 2, s + DETAIL_CELL_DEG / 2)
      out.push({ key, dist: -(m[0] * c[0] + m[1] * c[1] + m[2] * c[2]) })
    }
  }
  return out.sort((a, b) => a.dist - b.dist).map((o) => o.key)
}

/** Whether this basemap on this device takes detail cells at all. */
export function detailEnabled(shown: BasemapMode, maxTextureSize: number | null): boolean {
  // `relief` is shown only once its texture is held, so after the overview has painted.
  // A cell is 512 px: every WebGL 2 device (MAX_TEXTURE_SIZE ≥ 2048) holds it.
  return shown === 'relief' && maxTextureSize !== null && maxTextureSize >= DETAIL_PX
}

/** What the plans read of a set of keys: a Set, or the Map of held images. */
export interface KeySet {
  has(key: string): boolean
  readonly size: number
}

/** The held cells this view draws (none below DETAIL_DRAW_ZOOM, none off the relief). */
export function detailToDraw(view: GlobeViewState, canvas: Canvas, shown: BasemapMode, held: KeySet): string[] {
  // Cells are held only on a device that took them (`detailToFetch`), so the limit is not re-read here.
  if (held.size === 0 || shown !== 'relief' || view.zoom < DETAIL_DRAW_ZOOM) return []
  return cellsInView(view, canvas).filter((k) => held.has(k))
}

export interface DetailFetchInput {
  view: GlobeViewState
  canvas: Canvas
  shown: BasemapMode
  maxTextureSize: number | null
  /** The index: not fetched yet (null), unusable ('failed'), or the cells that exist. */
  index: ReadonlySet<string> | null | 'failed'
  held: KeySet
  pending: KeySet
  /** Cells whose fetch failed: never asked again this session — the globe texture stays there. */
  failed: KeySet
}

export interface DetailFetchPlan {
  /** Fetch the index first (once; it is what says which cells exist). */
  loadIndex: boolean
  /** Cells to request now, nearest the view centre first. */
  fetch: string[]
  /** The cells this view wants held (in view and in the index, at most DETAIL_MAX_HELD). */
  wanted: string[]
}

const NOTHING: DetailFetchPlan = { loadIndex: false, fetch: [], wanted: [] }

/**
 * What to request for a view: nothing below DETAIL_FETCH_ZOOM, off the relief, or on a device
 * that cannot take a 512 px texture; else the index once, then the in-view cells that exist and
 * are neither held, in flight nor failed — the nearest DETAIL_MAX_HELD of them.
 */
export function detailToFetch(i: DetailFetchInput): DetailFetchPlan {
  if (!detailEnabled(i.shown, i.maxTextureSize) || i.view.zoom < DETAIL_FETCH_ZOOM || i.index === 'failed') return NOTHING
  if (i.index === null) return { loadIndex: true, fetch: [], wanted: [] }
  const index = i.index
  const wanted = cellsInView(i.view, i.canvas)
    .filter((k) => index.has(k))
    .slice(0, DETAIL_MAX_HELD)
  const fetch = wanted.filter((k) => !i.held.has(k) && !i.pending.has(k) && !i.failed.has(k))
  return { loadIndex: false, fetch, wanted }
}

/**
 * Which held cells to drop so at most `max` stay (plus any `wanted` beyond it — the caller adds the cell that just arrived, so 13 at worst): the least recently used out of
 * view first (`order`, oldest first), then, if the view itself shows more held cells than the
 * budget (a wide canvas between zoom 5.5 and 6.5), the least recently used in view that are not
 * `wanted` (the ≤ `max` cells the fetch plan keeps). `wanted` cells are never dropped.
 */
export function detailToEvict(
  order: readonly string[],
  inView: ReadonlySet<string>,
  wanted: ReadonlySet<string> = new Set(),
  max = DETAIL_MAX_HELD,
): string[] {
  const out: string[] = []
  let size = order.length
  for (const pass of [(k: string) => !inView.has(k) && !wanted.has(k), (k: string) => !wanted.has(k)]) {
    for (const key of order) {
      if (size <= max) return out
      if (out.includes(key) || !pass(key)) continue
      out.push(key)
      size--
    }
  }
  return out
}
