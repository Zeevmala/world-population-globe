import { describe, expect, it } from 'vitest'

import { NUDGE_ZOOM } from './flight'
import { LAT_LIMIT, MAX_PAN_ARC_DEG, MAX_PAN_LNG_DEG, PAN_FAST, PAN_FRACTION, keyPan, keyViewChange, panArcDeg } from './keyboardNav'
import { pxPerKm } from './screenScale'

const DESKTOP = { width: 1280, height: 800 }
const PHONE = { width: 390, height: 844 }
const KM_PER_DEG = (2 * Math.PI * 6371) / 360

/** On-screen px a pan of `arc` degrees moves the view centre, by `screenScale.ts`'s model. */
const pxOf = (arc: number, zoom: number, lat: number) => arc * KM_PER_DEG * pxPerKm(zoom, lat)

describe('keyViewChange — which key does what to the camera', () => {
  it('arrows pan one step on one axis', () => {
    expect(keyViewChange('ArrowUp')).toEqual({ kind: 'pan', east: 0, north: 1 })
    expect(keyViewChange('ArrowDown')).toEqual({ kind: 'pan', east: 0, north: -1 })
    expect(keyViewChange('ArrowLeft')).toEqual({ kind: 'pan', east: -1, north: 0 })
    expect(keyViewChange('ArrowRight')).toEqual({ kind: 'pan', east: 1, north: 0 })
  })
  it('+ / = zoom in and - / _ zoom out by the zoom buttons’ nudge', () => {
    for (const k of ['+', '=']) expect(keyViewChange(k)).toEqual({ kind: 'zoom', delta: NUDGE_ZOOM })
    for (const k of ['-', '_']) expect(keyViewChange(k)).toEqual({ kind: 'zoom', delta: -NUDGE_ZOOM })
  })
  it('leaves every other key to the other shortcuts', () => {
    for (const k of ['/', '?', 'r', 'h', 'c', 'n', 'Escape', 'Tab', 'Enter', ' ', 'a']) expect(keyViewChange(k)).toBeNull()
  })
})

describe('panArcDeg — a fraction of the view, not fixed degrees', () => {
  it('moves the centre an eighth of the shorter side at every zoom and latitude, until the cap', () => {
    for (const canvas of [DESKTOP, PHONE]) {
      const want = PAN_FRACTION * Math.min(canvas.width, canvas.height)
      for (const zoom of [3, 4.5, 6, 7.5, 9, 10]) {
        for (const lat of [0, 45, 70, 84]) {
          const arc = panArcDeg({ zoom, latitude: lat }, canvas)
          if (arc < MAX_PAN_ARC_DEG) expect(pxOf(arc, zoom, lat)).toBeCloseTo(want, 6)
        }
      }
    }
  })
  it('is capped zoomed out, and Shift triples it', () => {
    expect(panArcDeg({ zoom: -1, latitude: 0 }, DESKTOP)).toBe(MAX_PAN_ARC_DEG)
    expect(panArcDeg({ zoom: 8, latitude: 20 }, DESKTOP, true)).toBeCloseTo(PAN_FAST * panArcDeg({ zoom: 8, latitude: 20 }, DESKTOP), 12)
  })
  it('stays inside the view at the deepest zoom on a phone (the old 0.35° floor did not)', () => {
    const arc = panArcDeg({ zoom: 10, latitude: 0 }, PHONE)
    expect(pxOf(arc, 10, 0)).toBeLessThan(PHONE.width / 2)
    expect(pxOf(0.35, 10, 0)).toBeGreaterThan(PHONE.width)
  })
})

describe('keyPan — the store update for one arrow press', () => {
  const view = { longitude: 10, latitude: 20, zoom: 6, minZoom: -1, maxZoom: 10 }

  it('moves the centre and stops auto-rotate; zoom and the rest untouched', () => {
    const arc = panArcDeg(view, DESKTOP)
    const up = keyPan(view, 0, 1, DESKTOP)
    expect(up.autoRotate).toBe(false)
    expect(up.viewState).toEqual({ ...view, latitude: 20 + arc })
    const right = keyPan(view, 1, 0, DESKTOP)
    expect(right.viewState.longitude).toBeCloseTo(10 + arc / Math.cos((20 * Math.PI) / 180), 12)
    expect(right.viewState.latitude).toBe(20)
  })

  it('wraps across the antimeridian, both ways', () => {
    const dLng = panArcDeg(view, DESKTOP) / Math.cos((20 * Math.PI) / 180)
    const east = keyPan({ ...view, longitude: 179.99 }, 1, 0, DESKTOP).viewState.longitude
    expect(east).toBeCloseTo(179.99 + dLng - 360, 9)
    expect(east).toBeGreaterThanOrEqual(-180)
    const west = keyPan({ ...view, longitude: -179.99 }, -1, 0, DESKTOP).viewState.longitude
    expect(west).toBeCloseTo(-179.99 - dLng + 360, 9)
    expect(west).toBeLessThan(180)
  })

  it('never moves more than a quarter turn of longitude, so a press near a pole goes the way it points', () => {
    for (const canvas of [DESKTOP, PHONE]) {
      for (const latitude of [70, 80, 83, 85, -85]) {
        for (const zoom of [-1, 0, 1, 2]) {
          for (const fast of [false, true]) {
            const v = { ...view, latitude, zoom, longitude: 10 }
            const east = keyPan(v, 1, 0, canvas, fast).viewState.longitude - 10
            const west = keyPan(v, -1, 0, canvas, fast).viewState.longitude - 10
            expect(east).toBeGreaterThan(0)
            expect(east).toBeLessThanOrEqual(MAX_PAN_LNG_DEG)
            expect(west).toBeLessThan(0)
            expect(west).toBeGreaterThanOrEqual(-MAX_PAN_LNG_DEG)
          }
        }
      }
    }
    // The case found in review: 85°, zoom −1, Shift+Right turned 344° — 16° west.
    expect(keyPan({ ...view, latitude: 85, zoom: -1, longitude: 0 }, 1, 0, DESKTOP, true).viewState.longitude).toBe(MAX_PAN_LNG_DEG)
  })

  it('stops at ±85° and still pans east–west there by a fraction of the view', () => {
    expect(keyPan({ ...view, latitude: 84.99 }, 0, 1, DESKTOP).viewState.latitude).toBe(LAT_LIMIT)
    expect(keyPan({ ...view, latitude: -84.99 }, 0, -1, DESKTOP).viewState.latitude).toBe(-LAT_LIMIT)
    const atPole = { ...view, latitude: LAT_LIMIT, zoom: 4 }
    const moved = keyPan(atPole, 1, 0, DESKTOP).viewState
    const dLng = moved.longitude - atPole.longitude
    // East–west arc = dLng · cos(lat): an eighth of the view, as at the equator.
    expect(pxOf(dLng * Math.cos((LAT_LIMIT * Math.PI) / 180), 4, LAT_LIMIT)).toBeCloseTo(PAN_FRACTION * 800, 6)
    expect(Number.isFinite(moved.longitude) && moved.latitude === LAT_LIMIT).toBe(true)
    // Down from the limit moves away from it.
    expect(keyPan(atPole, 0, -1, DESKTOP).viewState.latitude).toBeLessThan(LAT_LIMIT)
  })
})
