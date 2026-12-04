import { describe, expect, it } from 'vitest'
import { _GlobeViewport as GlobeViewport } from '@deck.gl/core'
import { rng } from '../test/fixtures'
import { cameraFor, limbRadiusPx, lngLatToUnit, unprojectPixel } from './footprint'
import { HERO_CENTER, heroZoom } from './hero'
import { MAX_ZOOM, MIN_ZOOM } from './camera'
import {
  LIMB_DARKEN,
  LIMB_EXPONENT,
  LIMB_MIN_FACTOR,
  LIMB_SHADE_GLSL,
  limbCosine,
  limbFadeZooms,
  limbShadeFactor,
  limbShadeStrength,
} from './limbShade'

const CANVASES = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
  { width: 1920, height: 1080 },
  { width: 7680, height: 4320 },
]
const LATS = [-70, -20, 0, 20, 52, 85]

/** The factor at canvas pixel (sx, sy) for a view, as the app draws it (null off the globe). */
function factorAtPixel(view: { longitude: number; latitude: number; zoom: number }, canvas: { width: number; height: number }, sx: number, sy: number) {
  const cam = cameraFor(view, canvas)
  const { u, hit } = unprojectPixel(cam, sx, sy)
  if (!hit) return null
  return limbShadeFactor(limbCosine(cam, u), limbShadeStrength(view, canvas))
}

describe('limbShadeFactor', () => {
  it('is 1 where the surface faces the eye, at any strength', () => {
    for (const s of [0, 0.3, 1]) expect(limbShadeFactor(1, s)).toBe(1)
  })

  it('falls monotonically toward the limb and never below LIMB_MIN_FACTOR', () => {
    for (const s of [0.2, 0.7, 1]) {
      let prev = limbShadeFactor(1, s)
      for (let i = 999; i >= 0; i--) {
        const f = limbShadeFactor(i / 1000, s)
        expect(f).toBeLessThan(prev)
        expect(f).toBeGreaterThanOrEqual(LIMB_MIN_FACTOR)
        prev = f
      }
    }
    expect(limbShadeFactor(0, 1)).toBeCloseTo(LIMB_MIN_FACTOR, 12)
    expect(LIMB_MIN_FACTOR).toBeCloseTo(0.55, 12)
  })

  it('only ever darkens: ≤ 1 for every cosine and strength, inputs out of range clamped', () => {
    for (const mu of [-1, -0.1, 0, 0.3, 0.9, 1, 1.5]) {
      for (const s of [-1, 0, 0.5, 1, 2]) {
        const f = limbShadeFactor(mu, s)
        expect(f).toBeLessThanOrEqual(1)
        expect(f).toBeGreaterThanOrEqual(LIMB_MIN_FACTOR)
      }
    }
  })

  it('is exactly 1 at strength 0 (the colour is untouched, not rounded)', () => {
    for (let i = 0; i <= 100; i++) expect(limbShadeFactor(i / 100, 0)).toBe(1)
  })
})

describe('limbCosine', () => {
  it('agrees with deck.gl GlobeViewport: normal · direction to its cameraPosition, in common space', () => {
    const rand = rng(7)
    for (const canvas of CANVASES.slice(0, 3)) {
      for (const lat of LATS) {
        for (const zoom of [0, 1.5, 2.2, 3.5, 5]) {
          const view = { longitude: 40, latitude: lat, zoom }
          const vp = new GlobeViewport({ ...canvas, ...view })
          const eye = vp.cameraPosition
          const cam = cameraFor(view, canvas)
          for (let i = 0; i < 40; i++) {
            const { u, hit } = unprojectPixel(cam, rand() * canvas.width, rand() * canvas.height)
            if (!hit) continue
            const lng = (Math.atan2(u[1], u[0]) * 180) / Math.PI
            const la = (Math.asin(u[2]) * 180) / Math.PI
            // What the shader reads: the fragment's common position and project.cameraPosition.
            const p = vp.projectPosition([lng, la, 0])
            const r = Math.hypot(p[0], p[1], p[2])
            const d = [eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]]
            const dl = Math.hypot(d[0], d[1], d[2])
            const deckMu = Math.max(0, (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / (r * dl))
            expect(limbCosine(cam, u)).toBeCloseTo(deckMu, 4)
          }
        }
      }
    }
  })

  it('is 1 at the view centre and 0 on the limb', () => {
    for (const canvas of CANVASES) {
      const view = { longitude: 25, latitude: 20, zoom: 1 }
      const cam = cameraFor(view, canvas)
      expect(limbCosine(cam, lngLatToUnit(25, 20))).toBeCloseTo(1, 12)
      const r = limbRadiusPx(view.zoom, view.latitude, canvas)
      const { u } = unprojectPixel(cam, canvas.width / 2 + r * (1 - 1e-9), canvas.height / 2)
      expect(limbCosine(cam, u)).toBeLessThan(1e-3)
    }
  })
})

describe('the factor across the disc', () => {
  it('is 1 at the disc centre and falls monotonically to the limb, at the hero on every canvas', () => {
    for (const canvas of CANVASES) {
      const view = { ...HERO_CENTER, zoom: heroZoom(canvas) }
      const r = limbRadiusPx(view.zoom, view.latitude, canvas)
      expect(factorAtPixel(view, canvas, canvas.width / 2, canvas.height / 2)).toBeCloseTo(1, 12)
      for (const [dx, dy] of [[1, 0], [0, -1], [-0.6, 0.8]]) {
        let prev = 1
        for (let i = 1; i < 200; i++) {
          const rho = i / 200
          const f = factorAtPixel(view, canvas, canvas.width / 2 + dx * rho * r, canvas.height / 2 + dy * rho * r)!
          expect(f).toBeLessThan(prev)
          prev = f
        }
        // On the limb itself: down to the stated minimum, and no further.
        const rho = 1 - 1e-7
        const edge = factorAtPixel(view, canvas, canvas.width / 2 + dx * rho * r, canvas.height / 2 + dy * rho * r)!
        expect(edge).toBeLessThan(prev)
        expect(edge).toBeLessThan(LIMB_MIN_FACTOR + 0.01)
        expect(edge).toBeGreaterThanOrEqual(LIMB_MIN_FACTOR)
      }
    }
  })
})

describe('limbShadeStrength', () => {
  it('is full at the hero on every canvas', () => {
    for (const canvas of CANVASES) {
      expect(limbShadeStrength({ latitude: HERO_CENTER.latitude, zoom: heroZoom(canvas) }, canvas)).toBe(1)
    }
  })

  it('is exactly 0 from the zoom where the limb leaves the screen — the factor is 1 everywhere there', () => {
    for (const canvas of CANVASES) {
      for (const lat of LATS) {
        const { off } = limbFadeZooms(lat, canvas)
        // The limb's radius at `off` is half the diagonal: it has left the corners.
        expect(limbRadiusPx(off, lat, canvas)).toBeCloseTo(Math.hypot(canvas.width, canvas.height) / 2, 6)
        for (const zoom of [off, off + 1e-6, off + 0.5, 6, MAX_ZOOM]) {
          if (zoom < off) continue
          expect(limbShadeStrength({ latitude: lat, zoom }, canvas)).toBe(0)
          for (let i = 0; i <= 20; i++) expect(limbShadeFactor(i / 20, limbShadeStrength({ latitude: lat, zoom }, canvas))).toBe(1)
        }
      }
    }
  })

  it('is continuous and non-increasing in zoom (no step at any zoom)', () => {
    for (const canvas of CANVASES) {
      for (const lat of LATS) {
        const { full, off } = limbFadeZooms(lat, canvas)
        expect(off).toBeGreaterThan(full)
        // Smoothstep over [full, off]: its slope is at most 1.5 / (off − full) per zoom.
        const step = 1e-3
        const bound = (1.5 / (off - full)) * step + 1e-9
        let prev = limbShadeStrength({ latitude: lat, zoom: MIN_ZOOM }, canvas)
        // Full strength while the whole limb is on screen (a tall canvas near a pole can be past it at MIN_ZOOM).
        if (full >= MIN_ZOOM) expect(prev).toBe(1)
        for (let z = MIN_ZOOM + step; z <= MAX_ZOOM; z += step) {
          const s = limbShadeStrength({ latitude: lat, zoom: z }, canvas)
          expect(s).toBeLessThanOrEqual(prev)
          expect(prev - s).toBeLessThanOrEqual(bound)
          prev = s
        }
        expect(prev).toBe(0)
      }
    }
  })
})

describe('LIMB_SHADE_GLSL', () => {
  it('is written from the same constants as limbShadeFactor', () => {
    expect(LIMB_SHADE_GLSL).toContain(`limbShade.strength * ${LIMB_DARKEN} * pow(1.0 - mu, ${LIMB_EXPONENT})`)
    expect(LIMB_SHADE_GLSL).toContain('clamp(dot(normalize(position), normalize(toEye)), 0.0, 1.0)')
  })
})
