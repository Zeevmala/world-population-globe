import type { Camera } from './footprint'
import { cameraFor, unprojectPixel } from './footprint'

/**
 * The corner locator: a small orthographic globe that says where on Earth a close-up is.
 *
 * It is the main view's own camera frame (`footprint.ts`: centre `c`, east `e`, north `n`)
 * seen from infinitely far away — the globe the visitor would see by zooming all the way
 * out, north up, centred on the same place. Everything is done on unit vectors, so the
 * poles and the antimeridian are not special cases in the projection; the one place a
 * longitude is produced (`unitToLngLat`, to sample the land mask) wraps by construction.
 *
 * Pure arithmetic and typed arrays: no DOM, no deck.gl. `Locator.tsx` only fetches the
 * land outline, calls `paintLocator` and hands the pixels to a 2D canvas.
 */

const DEG = Math.PI / 180

/** One GeoJSON linear ring: positions as [lng, lat] in degrees (CRS84, lng first). */
export type Ring = ReadonlyArray<readonly number[]>

/** Equirectangular land coverage, row 0 at the north pole, column 0 at −180°. */
export interface LandMask {
  width: number
  height: number
  /** 0 = sea, 255 = land, one byte per cell, row-major. */
  data: Uint8Array
}

/** The orientation part of a {@link Camera}: what the locator is drawn in. */
export type LocatorFrame = Pick<Camera, 'c' | 'e' | 'n'>

/**
 * The frame the main view draws a centre in — `cameraFor`'s, so the latitude is clamped to
 * the Web Mercator limit exactly as GlobeViewport clamps it and the two globes never disagree.
 */
export function locatorFrame(longitude: number, latitude: number): LocatorFrame {
  const { c, e, n } = cameraFor({ longitude, latitude, zoom: 0 }, { width: 1, height: 1 })
  return { c, e, n }
}

type Rgb = readonly [number, number, number]

/** Sea and land of the locator disc. Darker than the HUD text, lighter than the globe's own land. */
export const LOCATOR_SEA: Rgb = [10, 20, 38]
export const LOCATOR_LAND: Rgb = [110, 126, 152]

const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v)

/** Every ring of a Polygon / MultiPolygon FeatureCollection (holes included). Anything else is skipped. */
export function landRings(geojson: unknown): Ring[] {
  const rings: Ring[] = []
  const features = (geojson as { features?: unknown } | null)?.features
  if (!Array.isArray(features)) return rings
  for (const feature of features) {
    const geometry = (feature as { geometry?: { type?: string; coordinates?: unknown } } | null)?.geometry
    if (!geometry || !Array.isArray(geometry.coordinates)) continue
    const polygons =
      geometry.type === 'Polygon'
        ? [geometry.coordinates as Ring[]]
        : geometry.type === 'MultiPolygon'
          ? (geometry.coordinates as Ring[][])
          : []
    for (const polygon of polygons) for (const ring of polygon) if (ring.length >= 4) rings.push(ring)
  }
  return rings
}

/**
 * Scanline-fill rings into an equirectangular mask (even-odd, so holes are holes).
 *
 * GeoJSON edges are straight in lng/lat, which is exactly what a scanline in this raster
 * intersects — no projection step, so no approximation beyond the cell size. The rings
 * must already be cut at ±180° (Natural Earth's are): an edge that jumps across the
 * antimeridian would be filled the long way round.
 */
export function rasterizeLand(rings: readonly Ring[], width: number, height: number): LandMask {
  const data = new Uint8Array(width * height)
  const dx = 360 / width
  const dy = 180 / height
  // Latitude span of each ring: most rings are islands a few rows tall, so a scanline skips nearly all of them.
  const spans = rings.map((ring) => {
    let south = Infinity
    let north = -Infinity
    for (const position of ring) {
      if (position[1] < south) south = position[1]
      if (position[1] > north) north = position[1]
    }
    return [south, north] as const
  })
  const crossings: number[] = []
  for (let row = 0; row < height; row++) {
    const lat = 90 - (row + 0.5) * dy
    crossings.length = 0
    for (let r = 0; r < rings.length; r++) {
      if (lat < spans[r][0] || lat >= spans[r][1]) continue
      const ring = rings[r]
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const y0 = ring[j][1]
        const y1 = ring[i][1]
        // Half-open in latitude: a vertex exactly on the scanline counts for one of its two edges.
        if ((y0 <= lat) === (y1 <= lat)) continue
        const x0 = ring[j][0]
        crossings.push(x0 + ((lat - y0) / (y1 - y0)) * (ring[i][0] - x0))
      }
    }
    crossings.sort((a, b) => a - b)
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      // Cells whose centre longitude lies in [from, to).
      const from = Math.max(0, Math.ceil((crossings[k] + 180) / dx - 0.5))
      const to = Math.min(width, Math.ceil((crossings[k + 1] + 180) / dx - 0.5))
      if (to > from) data.fill(255, row * width + from, row * width + to)
    }
  }
  return { width, height, data }
}

/**
 * Land coverage (0–1) at a lng/lat in degrees, bilinear between cell centres.
 * Columns wrap (−180° and +180° are the same meridian); rows clamp at the poles.
 */
export function sampleLand(mask: LandMask, lng: number, lat: number): number {
  const { width, height, data } = mask
  const fx = ((lng + 180) / 360) * width - 0.5
  const fy = ((90 - lat) / 180) * height - 0.5
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const xa = ((x0 % width) + width) % width
  const xb = (xa + 1) % width
  const ya = Math.max(0, Math.min(height - 1, y0))
  const yb = Math.max(0, Math.min(height - 1, y0 + 1))
  // a + (b − a)·t, not a·(1 − t) + b·t: between two equal cells the result is exactly that cell.
  const top = data[ya * width + xa] + (data[ya * width + xb] - data[ya * width + xa]) * tx
  const bottom = data[yb * width + xa] + (data[yb * width + xb] - data[yb * width + xa]) * tx
  return (top + (bottom - top) * ty) / 255
}

/**
 * The unit vector under disc point (`a`, `b`): `a` east, `b` north, in globe radii from
 * the disc centre. A point outside the disc is pulled onto the limb in the same direction.
 */
export function discToUnit(frame: LocatorFrame, a: number, b: number): [number, number, number] {
  const s2 = a * a + b * b
  if (s2 > 1) {
    const r = 1 / Math.sqrt(s2)
    a *= r
    b *= r
  }
  const w = Math.sqrt(Math.max(0, 1 - a * a - b * b))
  const { c, e, n } = frame
  return [w * c[0] + a * e[0] + b * n[0], w * c[1] + a * e[1] + b * n[1], w * c[2] + a * e[2] + b * n[2]]
}

/**
 * Where unit vector `u` sits on the disc: [east, north] in globe radii, or `null` when it
 * is on the far hemisphere.
 */
export function unitToDisc(frame: LocatorFrame, u: readonly number[]): [number, number] | null {
  const { c, e, n } = frame
  if (u[0] * c[0] + u[1] * c[1] + u[2] * c[2] < 0) return null
  return [u[0] * e[0] + u[1] * e[1] + u[2] * e[2], u[0] * n[0] + u[1] * n[1] + u[2] * n[2]]
}

/** [lng, lat] in degrees of a unit vector; lng in (−180, 180]. */
export function unitToLngLat(u: readonly number[]): [number, number] {
  return [Math.atan2(u[1], u[0]) / DEG, Math.asin(Math.max(-1, Math.min(1, u[2]))) / DEG]
}

/** Disc radius (buffer px) inside a `size`-px square: a 2 px margin keeps the antialiased rim whole. */
export const discRadius = (size: number): number => size / 2 - 2

/**
 * Paint the locator disc into `out` (RGBA, `size` × `size`, row 0 on top): land and sea of
 * the hemisphere centred on `frame.c`, north up, transparent outside the disc with a
 * one-pixel antialiased rim. Two trig calls per disc pixel; nothing is allocated.
 */
export function paintLocator(out: Uint8ClampedArray, size: number, mask: LandMask, frame: LocatorFrame): void {
  const radius = discRadius(size)
  const { c, e, n } = frame
  for (let py = 0; py < size; py++) {
    const b = (size / 2 - py - 0.5) / radius
    for (let px = 0; px < size; px++) {
      const o = (py * size + px) * 4
      let a = (px + 0.5 - size / 2) / radius
      let bb = b
      const s = Math.sqrt(a * a + bb * bb)
      const alpha = clamp01((1 - s) * radius + 0.5)
      if (alpha === 0) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0
        continue
      }
      if (s > 1) {
        a /= s
        bb /= s
      }
      const w = Math.sqrt(Math.max(0, 1 - a * a - bb * bb))
      const ux = w * c[0] + a * e[0] + bb * n[0]
      const uy = w * c[1] + a * e[1] + bb * n[1]
      const uz = w * c[2] + a * e[2] + bb * n[2]
      const land = sampleLand(mask, Math.atan2(uy, ux) / DEG, Math.asin(Math.max(-1, Math.min(1, uz))) / DEG)
      out[o] = LOCATOR_SEA[0] + (LOCATOR_LAND[0] - LOCATOR_SEA[0]) * land
      out[o + 1] = LOCATOR_SEA[1] + (LOCATOR_LAND[1] - LOCATOR_SEA[1]) * land
      out[o + 2] = LOCATOR_SEA[2] + (LOCATOR_LAND[2] - LOCATOR_SEA[2]) * land
      out[o + 3] = alpha * 255
    }
  }
}

/**
 * How far past "no limb on screen" the locator is fully opaque, as a fraction of the
 * corner's distance from the canvas centre (≈ half a zoom level at city scale). A fade
 * band instead of a threshold, so a pinch that hovers at the edge cannot make it flicker.
 */
const FADE_BAND = 0.2

/**
 * Opacity (0–1) of the locator for a camera.
 *
 * While any part of the planet's edge is on screen the main view is its own location
 * reference, and a second globe beside it would only repeat it: 0. Once the limb has left
 * even the canvas corners the visitor is looking at a patch of ground with no outline to
 * place it by, and the locator fades in. `1/√(k²−1)` is the tangent of the limb's angle
 * off the view axis (`footprint.ts` `unprojectPixel`); the corner sits at
 * `hypot(W, H) / 2f`. The ratio grows with zoom and shrinks with canvas size, so a phone
 * gets the locator about a zoom level before a desktop does.
 */
export function locatorOpacity(cam: Camera): number {
  const limb = 1 / Math.sqrt(cam.k * cam.k - 1)
  const corner = Math.hypot(cam.width, cam.height) / (2 * cam.f)
  return clamp01((limb / corner - 1) / FADE_BAND)
}

/**
 * The ground the canvas shows, as a closed ring on the locator disc: the canvas border
 * walked clockwise from the top-left corner (`perSide` points per edge) and unprojected,
 * in disc units with **y down** (SVG's convention), ready to scale by the disc radius.
 * Meaningful when {@link locatorOpacity} is above 0 — every border pixel then hits the globe.
 */
export function extentRing(cam: Camera, perSide: number): [number, number][] {
  const { width: W, height: H } = cam
  const ring: [number, number][] = []
  const push = (sx: number, sy: number) => {
    const d = unitToDisc(cam, unprojectPixel(cam, sx, sy).u)
    if (d) ring.push([d[0], -d[1]])
  }
  for (let i = 0; i < perSide; i++) push((i / perSide) * W, 0)
  for (let i = 0; i < perSide; i++) push(W, (i / perSide) * H)
  for (let i = 0; i < perSide; i++) push(W - (i / perSide) * W, H)
  for (let i = 0; i < perSide; i++) push(0, H - (i / perSide) * H)
  return ring
}

/** Largest distance of a ring's points from the disc centre (disc units). */
export function ringReach(ring: readonly (readonly [number, number])[]): number {
  let max = 0
  for (const [x, y] of ring) max = Math.max(max, Math.hypot(x, y))
  return max
}

/** Round to a step (degrees or zoom levels): the locator repaints when this changes, not per frame. */
export const quantize = (value: number, step: number): number => Math.round(value / step) * step
