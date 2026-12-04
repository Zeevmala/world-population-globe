import { describe, expect, it } from 'vitest'
import { _GlobeViewport as GlobeViewport } from '@deck.gl/core'
import {
  AMBIENT_INTENSITY,
  HEADLIGHT_INTENSITY,
  MATTE_MATERIAL,
  RIM_INTENSITY,
  aimLights,
  faceMultiplier,
  lightDirections,
  viewAxis,
} from './lighting'
import type { Vec3 } from './lighting'

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const len = (a: readonly number[]) => Math.sqrt(dot(a, a))
const unit = (a: readonly number[]): Vec3 => {
  const l = len(a)
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** 20 view centres: the poles' neighbourhood, both sides of the antimeridian, the equator, mid-latitudes. */
const CENTRES: Array<[number, number]> = [
  [0, 0],
  [6.5, 51],
  [78, 26],
  [137.5, 35.3],
  [-76, 40],
  [-46, -22.5],
  [180, 0],
  [-180, 0],
  [179.9, -17],
  [-179.9, 64],
  [0, 89.5],
  [120, 89.99],
  [-60, 90],
  [45, -89.5],
  [-135, -90],
  [90, -45],
  [-90, 10],
  [161.6, 17.5],
  [-160, 0],
  [30, -70],
]

describe('lightDirections', () => {
  it.each(CENTRES)('at (%f, %f): the headlight comes from the camera, the rim is horizontal, both unit', (lng, lat) => {
    const c = viewAxis(lng, lat)
    const { head, rim } = lightDirections(lng, lat)
    expect(dot(c, head)).toBeCloseTo(-1, 12)
    expect(dot(c, rim)).toBeCloseTo(0, 12)
    expect(len(head)).toBeCloseTo(1, 12)
    expect(len(rim)).toBeCloseTo(1, 12)
  })

  it.each(CENTRES)('at (%f, %f): a top at the view centre multiplies its colour by 1', (lng, lat) => {
    const { head, rim } = lightDirections(lng, lat)
    expect(Math.abs(faceMultiplier(viewAxis(lng, lat), head, rim) - 1)).toBeLessThanOrEqual(0.005)
  })

  it.each(CENTRES)('at (%f, %f): no top on the visible hemisphere is lit above 1.04', (lng, lat) => {
    const c = viewAxis(lng, lat)
    const { head, rim } = lightDirections(lng, lat)
    let worst = 0
    let sampled = 0
    for (let la = -90; la <= 90; la += 1.5) {
      for (let lo = -180; lo < 180; lo += 1.5) {
        const n = viewAxis(lo, la) // a top's normal is radial
        if (dot(n, c) < 0) continue
        sampled++
        worst = Math.max(worst, faceMultiplier(n, head, rim))
      }
    }
    expect(sampled).toBeGreaterThan(5000)
    expect(worst).toBeLessThanOrEqual(1.04)
    // and the bound is near what the geometry allows: ambient + √(head² + rim²)
    expect(worst).toBeGreaterThan(AMBIENT_INTENSITY + Math.hypot(HEADLIGHT_INTENSITY, RIM_INTENSITY) - 0.005)
  })

  it('lights tops from the north-west and leaves the south-east at the headlight alone', () => {
    const { head, rim } = lightDirections(10, 30)
    const nw = faceMultiplier(viewAxis(0, 40), head, rim)
    const se = faceMultiplier(viewAxis(20, 20), head, rim)
    const headOnly = (n: Vec3) => AMBIENT_INTENSITY + HEADLIGHT_INTENSITY * Math.max(0, -dot(n, head))
    expect(nw).toBeGreaterThan(headOnly(viewAxis(0, 40)))
    expect(se).toBeCloseTo(headOnly(viewAxis(20, 20)), 12)
  })

  it('writes in place, so the light objects deck.gl holds keep their arrays', () => {
    const head = [0, 0, 0]
    const rim = [0, 0, 0]
    aimLights(78, 26, head, rim)
    const fresh = lightDirections(78, 26)
    expect(head).toEqual(fresh.head)
    expect(rim).toEqual(fresh.rim)
  })

  it('is matte: no specular colour', () => {
    expect(MATTE_MATERIAL.specularColor).toEqual([0, 0, 0])
    expect(MATTE_MATERIAL.ambient).toBe(1)
    expect(MATTE_MATERIAL.diffuse).toBe(1)
  })
})

describe("viewAxis matches deck.gl's GlobeView", () => {
  it.each(CENTRES.filter(([, lat]) => Math.abs(lat) < 89))(
    'at (%f, %f): the point projects along c, the camera sits along +c, east is right and north is up',
    (lng, lat) => {
      const vp = new GlobeViewport({ width: 1280, height: 800, longitude: lng, latitude: lat, zoom: 3 })
      const c = viewAxis(lng, lat)
      expect(dot(unit(vp.projectPosition([lng, lat, 0])), c)).toBeCloseTo(1, 9)
      expect(dot(unit(vp.cameraPosition), c)).toBeCloseTo(1, 9)
      // The rim travels east and south — it comes from the upper left of the screen.
      const { rim } = lightDirections(lng, lat)
      // Central differences: a symmetric chord of a parallel or a meridian is parallel to its tangent.
      const d = 0.01
      const dLng = d / Math.cos((lat * Math.PI) / 180)
      const [ex0, ey0] = vp.project([lng - dLng, lat, 0])
      const [ex1, ey1] = vp.project([lng + dLng, lat, 0])
      const [, ny0] = vp.project([lng, lat - d, 0])
      const [, ny1] = vp.project([lng, lat + d, 0])
      expect(ex1).toBeGreaterThan(ex0)
      expect(Math.abs(ey1 - ey0)).toBeLessThan(1e-6 * (ex1 - ex0) + 1e-9)
      expect(ny1).toBeLessThan(ny0)
      // The rim's ground component points east (+) and south (−north), in common space.
      const chord = (a: number[], b: number[]) => unit(b.map((v, i) => v - a[i]))
      const eastward = chord(vp.projectPosition([lng - dLng, lat, 0]), vp.projectPosition([lng + dLng, lat, 0]))
      const northward = chord(vp.projectPosition([lng, lat - d, 0]), vp.projectPosition([lng, lat + d, 0]))
      expect(dot(rim, eastward)).toBeCloseTo(Math.SQRT1_2, 9)
      expect(dot(rim, northward)).toBeCloseTo(-Math.SQRT1_2, 9)
    },
  )
})
