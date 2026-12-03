import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BASEMAP_MAX_LUMINANCE,
  LOW_END_BLEND,
  LOW_END_CHROMA,
  LOW_END_LIFT,
  RAMP_FLOOR,
  RAMP_FLOOR_MARGIN,
  cielab,
  deltaE76,
  densityColor,
  densityCssStops,
  densityLab,
  inferno,
  lowEndReference,
  rampFloor,
  relativeLuminance,
} from './colorRamp'
import { densityDomainMax, makeDensityNorm } from './density'

const ROOT = join(__dirname, '..', '..')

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

describe('cielab / deltaE76 — the space the low end is built and judged in', () => {
  it('matches reference CIELAB (D65) values', () => {
    const near = (got: number[], want: number[]) => want.forEach((w, k) => expect(got[k]).toBeCloseTo(w, 1))
    near(cielab([255, 255, 255]), [100, 0, 0])
    near(cielab([0, 0, 0]), [0, 0, 0])
    near(cielab([255, 0, 0]), [53.24, 80.09, 67.2])
    near(cielab([0, 0, 255]), [32.3, 79.19, -107.86])
    expect(deltaE76([255, 255, 255], [0, 0, 0])).toBeCloseTo(100, 1)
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

describe('densityColor — the greyer low end blending into Inferno re-mapped onto [RAMP_FLOOR, 1]', () => {
  const remapped = (t: number) => inferno(RAMP_FLOOR + (1 - RAMP_FLOOR) * t)
  const hue = ([, a, b]: [number, number, number]) => (Math.atan2(b, a) * 180) / Math.PI
  const chroma = ([, a, b]: [number, number, number]) => Math.hypot(a, b)

  it('no colour is darker than the basemap ceiling, or than the floor the ceiling sets, at any t in [0, 1]', () => {
    const floorY = relativeLuminance(inferno(RAMP_FLOOR))
    expect(floorY).toBeGreaterThanOrEqual(BASEMAP_MAX_LUMINANCE + RAMP_FLOOR_MARGIN)
    for (let i = 0; i <= 10_000; i++) {
      const y = relativeLuminance(densityColor(i / 10_000))
      expect(y).toBeGreaterThanOrEqual(BASEMAP_MAX_LUMINANCE)
      expect(y).toBeGreaterThanOrEqual(floorY)
    }
    expect(relativeLuminance(densityColor(-1))).toBeGreaterThanOrEqual(floorY)
  })

  it('as designed (before 8-bit rounding), L* rises strictly at every step of 20,000', () => {
    let prev = -Infinity
    for (let i = 0; i <= 20_000; i++) {
      const L = densityLab(i / 20_000)[0]
      expect(L).toBeGreaterThan(prev)
      prev = L
    }
  })

  it('as drawn (8-bit), luminance rises strictly over 200 steps; finer, it dips by at most one level of green', () => {
    let prev = -1
    for (let i = 0; i <= 200; i++) {
      const l = relativeLuminance(densityColor(i / 200))
      expect(l).toBeGreaterThan(prev)
      prev = l
    }
    // At 8192 steps neighbours can round different channels different ways; on the greyish low
    // end a dip is at most the luminance of one 8-bit level of green at that colour (≈ 0.0013),
    // never more — the ramp underneath rises (the L* test above).
    const lin = (c: number) => relativeLuminance([0, c, 0])
    prev = -1
    for (let i = 0; i <= 8192; i++) {
      const c = densityColor(i / 8192)
      const l = relativeLuminance(c)
      expect(l).toBeGreaterThanOrEqual(prev - (lin(c[1] + 1) - lin(c[1])) - 1e-12) // 1e-12: float noise
      prev = Math.max(prev, l)
    }
    // Where the ramp is Inferno's (from LOW_END_BLEND up), the old bound holds unchanged: a dip
    // of < 0.0005 (one level of blue, e.g. 177,52,88 → 177,52,87).
    prev = -1
    for (let i = Math.ceil(LOW_END_BLEND * 8192); i <= 8192; i++) {
      const l = relativeLuminance(densityColor(i / 8192))
      expect(l).toBeGreaterThan(prev - 0.0005)
      prev = Math.max(prev, l)
    }
  })

  it("keeps Inferno's single hue order — CIELAB hue only advances (violet → red → yellow), never a rainbow", () => {
    let prev = hue(densityLab(0))
    const first = prev
    let unwrapped = prev
    for (let i = 1; i <= 20_000; i++) {
      const lab = densityLab(i / 20_000)
      // Chroma stays well clear of grey, so the hue is defined at every sample.
      expect(chroma(lab)).toBeGreaterThanOrEqual(LOW_END_CHROMA - 1e-6)
      let step = hue(lab) - prev
      if (step < -180) step += 360
      if (step > 180) step -= 360
      expect(step).toBeGreaterThanOrEqual(-1e-6)
      unwrapped += step
      prev = hue(lab)
    }
    // The low end adds no hue of its own: the start has the floor's hue, so the whole ramp
    // turns exactly as far as the re-mapped Inferno does (≈ 137°, well short of a rainbow).
    expect(first).toBeCloseTo(hue(cielab(inferno(RAMP_FLOOR))), 0)
    expect(unwrapped - first).toBeLessThan(180)
  })

  it('the top half is today\'s ramp: ΔE76 < 1 from t = 0.5 up — and identical from LOW_END_BLEND up', () => {
    for (let i = 0; i <= 5_000; i++) {
      const t = 0.5 + i / 10_000
      expect(deltaE76(densityColor(t), remapped(t))).toBeLessThan(1)
    }
    for (let i = 0; i <= 1_000; i++) {
      const t = LOW_END_BLEND + ((1 - LOW_END_BLEND) * i) / 1_000
      expect(densityColor(t)).toEqual(remapped(t))
    }
    expect(densityColor(1)).toEqual(inferno(1))
    expect(densityColor(7)).toEqual(inferno(1))
  })

  it('starts from the floor colour made lighter and greyer, and meets Inferno at the blend point without a kink', () => {
    const floor = cielab(inferno(RAMP_FLOOR))
    const start = densityLab(0)
    expect(start[0]).toBeCloseTo(floor[0] + LOW_END_LIFT, 0)
    expect(chroma(start)).toBeCloseTo(LOW_END_CHROMA, 0)
    expect(chroma(floor)).toBeGreaterThan(5 * LOW_END_CHROMA)
    expect(deltaE76(densityColor(0), lowEndReference(0))).toBeLessThan(1)
    // Value and slope match on both sides of the blend point.
    const h = 1e-3
    const below = densityLab(LOW_END_BLEND - h)
    const at = densityLab(LOW_END_BLEND)
    const above = densityLab(LOW_END_BLEND + h)
    for (let k = 0; k < 3; k++) {
      expect(Math.abs(at[k] - below[k] - (above[k] - at[k]))).toBeLessThan(0.02)
    }
  })

  it('the lookup the columns read is within 0.05 ΔE76 of the CIELAB definition', () => {
    for (let i = 0; i <= 20_000; i++) {
      const t = (i / 20_000) * LOW_END_BLEND
      const a = densityLab(t)
      const b = cielab(lowEndReference(t))
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(0.05)
    }
  })

  it('the sparse decades separate: ΔE76 ≥ 15 from 0.1 to 1 and from 1 to 10 people/km² on the committed domain', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'public', 'data', 'manifest.json'), 'utf8'))
    const norm = makeDensityNorm(densityDomainMax(manifest))
    const at = (d: number) => densityColor(norm(d))
    // 8.2 and 26.6 with the plain re-map (before 2026-12-03).
    expect(deltaE76(at(0.1), at(1))).toBeGreaterThanOrEqual(15)
    expect(deltaE76(at(1), at(10))).toBeGreaterThanOrEqual(15)
  })
})

describe("densityCssStops — the legend draws the layer's ramp", () => {
  it('its 32 stops equal densityColor at the same 32 positions', () => {
    const stops = densityCssStops().split(', ')
    expect(stops).toHaveLength(32)
    stops.forEach((stop, k) => {
      const m = stop.match(/^rgb\((\d+),(\d+),(\d+)\) ([\d.]+)%$/)
      expect(m).not.toBeNull()
      expect(m!.slice(1, 4).map(Number)).toEqual(densityColor(k / 31))
      expect(Number(m![4])).toBeCloseTo((k / 31) * 100, 2)
    })
    expect(stops[0]).toBe(`rgb(${densityColor(0).join(',')}) 0.00%`)
    expect(stops[31]).toBe('rgb(252,255,164) 100.00%')
  })

  it('the gradient the browser draws between the stops stays within 1.5 ΔE76 of the ramp', () => {
    const n = 32
    for (let i = 0; i <= 4_000; i++) {
      const x = i / 4_000
      const k = Math.min(n - 2, Math.floor(x * (n - 1)))
      const f = x * (n - 1) - k
      const a = densityColor(k / (n - 1))
      const b = densityColor((k + 1) / (n - 1))
      const lerp = [0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * f) as [number, number, number]
      expect(deltaE76(lerp, densityColor(x))).toBeLessThan(1.5)
    }
  })
})
