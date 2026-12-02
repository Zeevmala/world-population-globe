import { describe, expect, it } from 'vitest'
import {
  BASEMAP_MAX_LUMINANCE,
  RAMP_FLOOR,
  RAMP_FLOOR_MARGIN,
  densityColor,
  densityCssStops,
  inferno,
  rampFloor,
  relativeLuminance,
} from './colorRamp'

const luma = ([r, g, b]: [number, number, number]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

describe('inferno', () => {
  it('runs from near-black to pale yellow and clamps outside [0,1]', () => {
    expect(inferno(0)).toEqual([0, 0, 4])
    expect(inferno(1)).toEqual([252, 255, 164])
    expect(inferno(-2)).toEqual(inferno(0))
    expect(inferno(7)).toEqual(inferno(1))
  })

  it('gets monotonically lighter — a sequential ramp with no fabricated breaks', () => {
    let prev = -1
    for (let i = 0; i <= 200; i++) {
      const l = luma(inferno(i / 200))
      expect(l).toBeGreaterThanOrEqual(prev - 0.5) // 0.5 = integer-rounding slack
      prev = l
    }
  })

  it('emits integer RGB channels in range', () => {
    for (let i = 0; i <= 50; i++) {
      for (const c of inferno(i / 50)) {
        expect(Number.isInteger(c)).toBe(true)
        expect(c).toBeGreaterThanOrEqual(0)
        expect(c).toBeLessThanOrEqual(255)
      }
    }
  })
})

describe("rampFloor — where the columns' colour starts, derived from the basemap's ceiling", () => {
  const lum = (t: number) => relativeLuminance(inferno(t))

  it('RAMP_FLOOR is rampFloor(BASEMAP_MAX_LUMINANCE): the smallest position at the ceiling + margin', () => {
    const target = BASEMAP_MAX_LUMINANCE + RAMP_FLOOR_MARGIN
    expect(RAMP_FLOOR).toBe(rampFloor(BASEMAP_MAX_LUMINANCE))
    expect(lum(RAMP_FLOOR)).toBeGreaterThanOrEqual(target)
    expect(lum(RAMP_FLOOR - 1e-9)).toBeLessThan(target)
    // A purple, not black: ≈ 0.32 of the ramp for the 0.050 ceiling.
    expect(RAMP_FLOOR).toBeGreaterThan(0.25)
    expect(RAMP_FLOOR).toBeLessThan(0.4)
  })

  it('follows the ceiling: a louder basemap raises the floor, none leaves it at 0', () => {
    expect(rampFloor(0.03)).toBeLessThan(RAMP_FLOOR)
    expect(rampFloor(0.08)).toBeGreaterThan(RAMP_FLOOR)
    expect(rampFloor(0, 0)).toBe(0)
    expect(rampFloor(2)).toBe(1)
  })
})

describe('densityColor — Inferno re-mapped onto [RAMP_FLOOR, 1]', () => {
  it('no colour is darker than the basemap ceiling, at any t in [0, 1]', () => {
    for (let i = 0; i <= 10_000; i++) {
      expect(relativeLuminance(densityColor(i / 10_000))).toBeGreaterThanOrEqual(BASEMAP_MAX_LUMINANCE)
    }
    expect(relativeLuminance(densityColor(-1))).toBeGreaterThanOrEqual(BASEMAP_MAX_LUMINANCE)
  })

  it('gets strictly lighter with t (200 steps) and, finer, darker by at most a rounding step — a re-map, not a clamp', () => {
    let prev = -1
    for (let i = 0; i <= 200; i++) {
      const l = relativeLuminance(densityColor(i / 200))
      expect(l).toBeGreaterThan(prev)
      prev = l
    }
    // At 8192 steps two neighbours can differ by one 8-bit level of blue alone, which Inferno's
    // own rounding turns into a dip of < 0.0005 (e.g. 177,52,88 → 177,52,87); never more.
    prev = -1
    for (let i = 0; i <= 8192; i++) {
      const l = relativeLuminance(densityColor(i / 8192))
      expect(l).toBeGreaterThan(prev - 0.0005)
      prev = Math.max(prev, l)
    }
  })

  it('ends where Inferno ends and starts at the floor colour', () => {
    expect(densityColor(1)).toEqual(inferno(1))
    expect(densityColor(7)).toEqual(inferno(1))
    expect(densityColor(0)).toEqual(inferno(RAMP_FLOOR))
    expect(densityColor(0.5)).toEqual(inferno(RAMP_FLOOR + (1 - RAMP_FLOOR) / 2))
  })
})

describe("densityCssStops — the legend draws the layer's ramp", () => {
  it('its 16 stops equal densityColor at the same 16 positions', () => {
    const stops = densityCssStops().split(', ')
    expect(stops).toHaveLength(16)
    stops.forEach((stop, k) => {
      const m = stop.match(/^rgb\((\d+),(\d+),(\d+)\) ([\d.]+)%$/)
      expect(m).not.toBeNull()
      expect(m!.slice(1, 4).map(Number)).toEqual(densityColor(k / 15))
      expect(Number(m![4])).toBeCloseTo((k / 15) * 100, 2)
    })
    expect(stops[15]).toBe('rgb(252,255,164) 100.00%')
  })
})
