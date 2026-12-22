import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cameraFor, lngLatToUnit, reachDeg, unprojectPixel } from './footprint'
import type { Canvas } from './footprint'
import {
  LOCATOR_LAND,
  LOCATOR_SEA,
  discRadius,
  discToUnit,
  extentRing,
  landRings,
  locatorFrame,
  locatorOpacity,
  paintLocator,
  quantize,
  rasterizeLand,
  ringReach,
  sampleLand,
  unitToDisc,
  unitToLngLat,
} from './locator'
import type { Ring } from './locator'

const DEG = Math.PI / 180
const DESKTOP: Canvas = { width: 1280, height: 800 }
const WIDE: Canvas = { width: 1920, height: 1080 }
const PHONE: Canvas = { width: 390, height: 844 }
const CANVASES = [DESKTOP, WIDE, PHONE]

const view = (longitude: number, latitude: number, zoom: number) => ({ longitude, latitude, zoom })

/** The shipped land outline (Natural Earth 110 m), rasterized once at 0.5°. */
const LAND = rasterizeLand(
  landRings(JSON.parse(readFileSync(new URL('../../public/data/land.geojson', import.meta.url), 'utf8'))),
  720,
  360,
)

const square = (w: number, e: number, s: number, n: number): Ring => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
  [w, s],
]

describe('landRings', () => {
  it('takes every ring of Polygon and MultiPolygon features and skips the rest', () => {
    const fc = {
      type: 'FeatureCollection',
      features: [
        { geometry: { type: 'Polygon', coordinates: [square(0, 1, 0, 1), square(0.2, 0.4, 0.2, 0.4)] } },
        { geometry: { type: 'MultiPolygon', coordinates: [[square(2, 3, 2, 3)], [square(4, 5, 4, 5)]] } },
        { geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } },
        { geometry: null },
      ],
    }
    expect(landRings(fc)).toHaveLength(4)
    expect(landRings(null)).toEqual([])
    expect(landRings({ features: 'nope' })).toEqual([])
  })
})

describe('rasterizeLand', () => {
  it('fills exactly the cells whose centres are inside a ring', () => {
    const mask = rasterizeLand([square(0, 10, 0, 10)], 360, 180)
    expect(mask.data.reduce((sum, v) => sum + (v ? 1 : 0), 0)).toBe(100)
    expect(sampleLand(mask, 5.5, 5.5)).toBe(1)
    expect(sampleLand(mask, -0.5, 5.5)).toBe(0)
    expect(sampleLand(mask, 5.5, 10.5)).toBe(0)
  })

  it('leaves a hole empty (even-odd)', () => {
    const mask = rasterizeLand([square(0, 10, 0, 10), square(4, 6, 4, 6)], 360, 180)
    expect(mask.data.reduce((sum, v) => sum + (v ? 1 : 0), 0)).toBe(96)
    expect(sampleLand(mask, 5, 5)).toBe(0)
  })

  it('fills to both edges of the raster for a ring that ends at ±180°', () => {
    const mask = rasterizeLand([square(170, 180, 0, 10), square(-180, -170, 0, 10)], 360, 180)
    expect(sampleLand(mask, 179.5, 5.5)).toBe(1)
    expect(sampleLand(mask, -179.5, 5.5)).toBe(1)
    // Bilinear sampling wraps: the antimeridian is interior to this land, not a seam.
    expect(sampleLand(mask, 180, 5.5)).toBe(1)
    expect(sampleLand(mask, -180, 5.5)).toBe(1)
  })

  it('puts the shipped land where the land is', () => {
    const at = (lng: number, lat: number) => sampleLand(LAND, lng, lat)
    expect(at(2.35, 48.85)).toBe(1) // Paris
    expect(at(104, 35)).toBe(1) // central China
    expect(at(-60, -10)).toBe(1) // Amazon basin
    expect(at(0, -89.5)).toBe(1) // Antarctica, whichever meridian
    expect(at(137, -89.5)).toBe(1)
    expect(at(-140, 0)).toBe(0) // equatorial Pacific
    expect(at(0, 89.5)).toBe(0) // Arctic Ocean
    expect(at(-30, 30)).toBe(0) // mid-Atlantic
    // Chukotka crosses the antimeridian: land on both sides of it and on it.
    expect(at(179.5, 67)).toBe(1)
    expect(at(-179.5, 67)).toBe(1)
    expect(at(180, 67)).toBe(1)
  })

  it('covers about 29 % of the sphere, weighted by true cell area', () => {
    let land = 0
    let total = 0
    for (let row = 0; row < LAND.height; row++) {
      // An equirectangular cell's area is proportional to cos(latitude) of its row.
      const w = Math.cos((90 - (row + 0.5) * (180 / LAND.height)) * DEG)
      for (let col = 0; col < LAND.width; col++) {
        total += w
        if (LAND.data[row * LAND.width + col]) land += w
      }
    }
    expect(land / total).toBeGreaterThan(0.27)
    expect(land / total).toBeLessThan(0.31)
  })
})

describe('the disc projection', () => {
  it('is north up and east right, centred on the view', () => {
    const frame = cameraFor(view(0, 0, 6), DESKTOP)
    const [lng0, lat0] = unitToLngLat(discToUnit(frame, 0, 0))
    expect(lng0).toBeCloseTo(0, 9)
    expect(lat0).toBeCloseTo(0, 9)
    const [lngN, latN] = unitToLngLat(discToUnit(frame, 0, Math.sin(30 * DEG)))
    expect(lngN).toBeCloseTo(0, 9)
    expect(latN).toBeCloseTo(30, 9)
    const [lngE, latE] = unitToLngLat(discToUnit(frame, Math.sin(45 * DEG), 0))
    expect(lngE).toBeCloseTo(45, 9)
    expect(latE).toBeCloseTo(0, 9)
  })

  it('round-trips through every view centre, the antimeridian and the camera pole included', () => {
    for (const [lng, lat] of [[0, 0], [179.9, 60], [-179.9, -60], [35, 89], [-120, -89], [25, 20]]) {
      const frame = cameraFor(view(lng, lat, 6), DESKTOP)
      for (const [a, b] of [[0, 0], [0.5, 0.5], [-0.7, 0.2], [0.1, -0.9], [0.999, 0]]) {
        const back = unitToDisc(frame, discToUnit(frame, a, b))
        expect(back).not.toBeNull()
        expect(back![0]).toBeCloseTo(a, 9)
        expect(back![1]).toBeCloseTo(b, 9)
      }
    }
  })

  it('pulls a point outside the disc onto the limb and hides the far hemisphere', () => {
    const frame = cameraFor(view(10, 20, 6), DESKTOP)
    const u = discToUnit(frame, 3, 4)
    expect(u[0] * frame.c[0] + u[1] * frame.c[1] + u[2] * frame.c[2]).toBeCloseTo(0, 9)
    expect(unitToDisc(frame, lngLatToUnit(-170, -20))).toBeNull() // the antipode
    const centre = unitToDisc(frame, lngLatToUnit(10, 20))
    expect(centre![0]).toBeCloseTo(0, 9)
    expect(centre![1]).toBeCloseTo(0, 9)
  })
})

describe('locatorFrame', () => {
  it('is the main view\'s own frame, latitude clamp included', () => {
    for (const [lng, lat] of [[25, 20], [179.9, 60], [0, 90], [-45, -89]]) {
      const cam = cameraFor(view(lng, lat, 7), PHONE)
      expect(locatorFrame(lng, lat)).toEqual({ c: cam.c, e: cam.e, n: cam.n })
    }
  })
})

describe('paintLocator', () => {
  const SIZE = 96
  const paint = (lng: number, lat: number) => {
    const out = new Uint8ClampedArray(SIZE * SIZE * 4)
    paintLocator(out, SIZE, LAND, locatorFrame(lng, lat))
    return out
  }
  const pixel = (out: Uint8ClampedArray, x: number, y: number) => Array.from(out.subarray((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4))

  it('shows the view centre at the disc centre', () => {
    expect(pixel(paint(104, 35), SIZE / 2, SIZE / 2)).toEqual([...LOCATOR_LAND, 255])
    expect(pixel(paint(-140, 0), SIZE / 2, SIZE / 2)).toEqual([...LOCATOR_SEA, 255])
  })

  it('is transparent outside the disc and opaque inside it', () => {
    const out = paint(25, 20)
    expect(pixel(out, 0, 0)[3]).toBe(0)
    expect(pixel(out, SIZE - 1, SIZE - 1)[3]).toBe(0)
    const r = discRadius(SIZE)
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const d = Math.hypot(x + 0.5 - SIZE / 2, y + 0.5 - SIZE / 2)
        if (d < r - 1) expect(pixel(out, x, y)[3]).toBe(255)
        if (d > r + 1) expect(pixel(out, x, y)[3]).toBe(0)
      }
    }
  })

  it('paints north up: Africa centred, the Arctic Ocean at the top, Antarctica at the bottom', () => {
    const out = paint(20, 0)
    const r = discRadius(SIZE)
    const at = (lng: number, lat: number) => {
      const d = unitToDisc(cameraFor(view(20, 0, 6), DESKTOP), lngLatToUnit(lng, lat))!
      return pixel(out, Math.floor(SIZE / 2 + d[0] * r), Math.floor(SIZE / 2 - d[1] * r))
    }
    expect(at(20, 0).slice(0, 3)).toEqual([...LOCATOR_LAND]) // Congo basin
    expect(at(20, 80).slice(0, 3)).toEqual([...LOCATOR_SEA]) // north of Svalbard
    expect(at(20, -80).slice(0, 3)).toEqual([...LOCATOR_LAND]) // Antarctica
    expect(at(-20, 0).slice(0, 3)).toEqual([...LOCATOR_SEA]) // Atlantic, west = left
  })

  it('has no seam or hole over the antimeridian or at the clamped camera pole', () => {
    for (const [lng, lat] of [[180, 0], [-179.9, 65], [0, 90], [0, -90]]) {
      const out = paint(lng, lat)
      for (let i = 0; i < out.length; i += 4) {
        if (out[i + 3] !== 255) continue
        // Every opaque pixel is a blend of sea and land, channel by channel — never black, never NaN → 0.
        for (let ch = 0; ch < 3; ch++) {
          expect(out[i + ch]).toBeGreaterThanOrEqual(LOCATOR_SEA[ch])
          expect(out[i + ch]).toBeLessThanOrEqual(LOCATOR_LAND[ch])
        }
      }
    }
    // Looking at the antimeridian over Chukotka: land straight ahead, on both sides of 180°.
    expect(pixel(paint(180, 67), SIZE / 2, SIZE / 2)).toEqual([...LOCATOR_LAND, 255])
  })

  it('keeps land readable against sea (WCAG non-text contrast, 3:1)', () => {
    const lum = (rgb: readonly number[]) => {
      const [r, g, b] = rgb.map((v) => {
        const s = v / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    expect((lum(LOCATOR_LAND) + 0.05) / (lum(LOCATOR_SEA) + 0.05)).toBeGreaterThanOrEqual(3)
  })
})

describe('locatorOpacity', () => {
  it('is 0 at the hero views, where the planet shows its own outline', () => {
    expect(locatorOpacity(cameraFor(view(25, 20, 1.3), DESKTOP))).toBe(0)
    expect(locatorOpacity(cameraFor(view(25, 20, 1.3), WIDE))).toBe(0)
    expect(locatorOpacity(cameraFor(view(25, 20, 1.9), PHONE))).toBe(0)
    expect(locatorOpacity(cameraFor(view(25, 20, -1), DESKTOP))).toBe(0)
  })

  it('is 1 at city scale on every canvas and latitude', () => {
    for (const canvas of CANVASES) {
      for (const lat of [0, 45, 70, 85, -85]) {
        expect(locatorOpacity(cameraFor(view(0, lat, 7), canvas))).toBe(1)
        expect(locatorOpacity(cameraFor(view(0, lat, 10), canvas))).toBe(1)
      }
    }
  })

  it('is above 0 exactly when no limb is on screen (every canvas corner hits the globe)', () => {
    for (const canvas of CANVASES) {
      for (const lat of [0, 30, 60, 85]) {
        for (let zoom = -1; zoom <= 10; zoom += 0.05) {
          const cam = cameraFor(view(0, lat, zoom), canvas)
          const cornerHits = unprojectPixel(cam, 0, 0).hit
          const o = locatorOpacity(cam)
          if (o > 0) expect(cornerHits).toBe(true)
          if (!cornerHits) expect(o).toBe(0)
        }
      }
    }
  })

  it('never decreases as the camera zooms in, and fades over less than a zoom level', () => {
    for (const canvas of CANVASES) {
      for (const lat of [0, 45, 80]) {
        let prev = 0
        let first = NaN
        let full = NaN
        for (let zoom = -1; zoom <= 10; zoom += 0.01) {
          const o = locatorOpacity(cameraFor(view(0, lat, zoom), canvas))
          expect(o).toBeGreaterThanOrEqual(prev)
          if (o > 0 && Number.isNaN(first)) first = zoom
          if (o === 1 && Number.isNaN(full)) full = zoom
          prev = o
        }
        expect(full - first).toBeGreaterThan(0.2)
        expect(full - first).toBeLessThan(1)
      }
    }
  })

  it('appears earlier on a phone than on a desktop', () => {
    const firstZoom = (canvas: Canvas) => {
      for (let zoom = -1; zoom <= 10; zoom += 0.01) {
        if (locatorOpacity(cameraFor(view(0, 0, zoom), canvas)) > 0) return zoom
      }
      return Infinity
    }
    expect(firstZoom(PHONE)).toBeLessThan(firstZoom(DESKTOP))
    expect(firstZoom(DESKTOP)).toBeGreaterThan(3)
    expect(firstZoom(DESKTOP)).toBeLessThan(5)
  })
})

describe('extentRing', () => {
  it('is the canvas footprint: inside the disc, around the centre, reaching sin(reach) at the corners', () => {
    for (const canvas of CANVASES) {
      for (const [lng, lat, zoom] of [[0, 0, 5.5], [100, 45, 6], [-70, -60, 7], [10, 85, 8], [179.9, 60, 6]]) {
        const cam = cameraFor(view(lng, lat, zoom), canvas)
        expect(locatorOpacity(cam)).toBeGreaterThan(0)
        const ring = extentRing(cam, 8)
        expect(ring).toHaveLength(32)
        expect(ringReach(ring)).toBeCloseTo(Math.sin(reachDeg(cam) * DEG), 9)
        expect(ringReach(ring)).toBeLessThan(1)
        // Top edge first, y down: the first point is the top-left corner (west and north of centre).
        expect(ring[0][0]).toBeLessThan(0)
        expect(ring[0][1]).toBeLessThan(0)
      }
    }
  })

  it('walks the border in order (clockwise on screen, no jumps) and mirrors left to right', () => {
    const cam = cameraFor(view(179.9, 60, 5), DESKTOP)
    const ring = extentRing(cam, 8)
    let area = 0
    let longest = 0
    let perimeter = 0
    for (let i = 0; i < ring.length; i++) {
      const [x0, y0] = ring[i]
      const [x1, y1] = ring[(i + 1) % ring.length]
      area += x0 * y1 - x1 * y0
      const step = Math.hypot(x1 - x0, y1 - y0)
      longest = Math.max(longest, step)
      perimeter += step
    }
    expect(area).toBeGreaterThan(0) // clockwise with y down
    expect(longest).toBeLessThan((perimeter / ring.length) * 3)
    for (const [x, y] of ring) {
      expect(ring.some(([mx, my]) => Math.abs(mx + x) < 1e-9 && Math.abs(my - y) < 1e-9)).toBe(true)
    }
  })

  it('shrinks to a point as the camera zooms in', () => {
    const reach = (zoom: number) => ringReach(extentRing(cameraFor(view(35, 32, zoom), DESKTOP), 4))
    expect(reach(10)).toBeLessThan(reach(8))
    expect(reach(8)).toBeLessThan(reach(6))
    expect(reach(10)).toBeLessThan(0.01)
  })
})

describe('quantize', () => {
  it('rounds to the step, so sub-step camera motion does not repaint', () => {
    expect(quantize(34.74, 0.5)).toBe(34.5)
    expect(quantize(34.76, 0.5)).toBe(35)
    expect(quantize(-179.9, 0.5)).toBe(-180)
    expect(quantize(6.06, 0.125)).toBe(6)
    expect(quantize(6.07, 0.125)).toBe(6.125)
  })
})
