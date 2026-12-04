import { describe, expect, it } from 'vitest'
import { BENCH_CAPS, BENCH_PLACES, CROSSING_SWEEP, benchPlan, browserFamily, crossingZoom, findBenchZoom, orbitView, pxPerDegree } from './plan'
import { MAX_ZOOM } from '../lib/camera'
import { TIER_HYSTERESIS } from '../lib/tierBands'
import { readFileSync } from 'node:fs'

describe('GPU bench plan', () => {
  it('the full plan is the item: Tokyo, Delhi, Lagos × 120/200/300 k × 10 s; 5 trips per threshold; 3 toggles', () => {
    const p = benchPlan(false)
    expect(p.places.map((c) => c.name)).toEqual(['Tokyo', 'Delhi', 'Lagos'])
    expect(p.caps).toEqual([120_000, 200_000, 300_000])
    expect(p.orbitMs).toBe(10_000)
    expect(p.crossingCycles).toBe(5)
    expect(p.toggleCycles).toBe(3)
  })

  it('the short plan keeps every phase, shorter', () => {
    const s = benchPlan(true)
    expect(s.places).toEqual(BENCH_PLACES)
    expect(s.caps).toEqual(BENCH_CAPS)
    expect(s.crossingCycles).toBeGreaterThanOrEqual(1)
    expect(s.toggleCycles).toBeGreaterThanOrEqual(1)
    expect(s.orbitMs).toBeLessThan(benchPlan(false).orbitMs)
  })

  it('the orbit is a circle of the asked radius on screen around the city', () => {
    const c = BENCH_PLACES[0]
    const canvas = { width: 1280, height: 800 }
    const zoom = 8
    for (const t of [0, 1250, 2500, 5000, 7300]) {
      const v = orbitView(c, zoom, canvas, t, 10_000)
      const dyPx = (v.latitude - c.latitude) * pxPerDegree(zoom, c.latitude)
      const dxPx = (v.longitude - c.longitude) * Math.cos((c.latitude * Math.PI) / 180) * pxPerDegree(zoom, c.latitude)
      expect(Math.hypot(dxPx, dyPx)).toBeCloseTo(0.08 * 800, 6)
      expect(v.zoom).toBe(zoom)
    }
    // One turn per period.
    const a = orbitView(c, zoom, canvas, 0, 10_000)
    const b = orbitView(c, zoom, canvas, 10_000, 10_000)
    expect(b.longitude).toBeCloseTo(a.longitude, 9)
    expect(b.latitude).toBeCloseTo(a.latitude, 9)
  })

  it('a crossing tween runs past the hysteresis on both sides, and never past the maximum zoom', () => {
    expect(CROSSING_SWEEP).toBeGreaterThan(TIER_HYSTERESIS)
    expect(crossingZoom(5, 0, 1000, true)).toBeCloseTo(5 - CROSSING_SWEEP)
    expect(crossingZoom(5, 1000, 1000, true)).toBeCloseTo(5 + CROSSING_SWEEP)
    expect(crossingZoom(5, 500, 1000, true)).toBeCloseTo(5)
    expect(crossingZoom(5, 0, 1000, false)).toBeCloseTo(5 + CROSSING_SWEEP)
    expect(crossingZoom(5, 5000, 1000, false)).toBeCloseTo(5 - CROSSING_SWEEP)
    expect(crossingZoom(MAX_ZOOM - 0.1, 1000, 1000, true)).toBe(MAX_ZOOM)
  })

  it('zooms out from r8 entry until the window holds the largest cap, in quarter-zoom multiples', async () => {
    // Cells in the window grow 4× per zoom level out.
    const asked: number[] = []
    const countAt = async (z: number) => {
      asked.push(z)
      return Math.round(100_000 * 4 ** (9 - z))
    }
    const r = await findBenchZoom(countAt, 300_000, 9)
    expect(r.count).toBeGreaterThanOrEqual(300_000)
    // log4(3) = 0.79 → one step of 1.0, not four of 0.25.
    expect(asked).toEqual([9, 8])
    expect(r.zoom).toBe(8)
    // A sparse place, where the count grows slower than the area: more steps, each ≥ 0.25.
    const slow: number[] = []
    const sparse = await findBenchZoom(async (z) => (slow.push(z), Math.round(100_000 * 2 ** (9 - z))), 300_000, 9)
    expect(sparse.count).toBeGreaterThanOrEqual(300_000)
    for (let i = 1; i < slow.length; i++) {
      const d = slow[i - 1] - slow[i]
      expect(d).toBeGreaterThanOrEqual(0.25)
      expect(Math.abs(d / 0.25 - Math.round(d / 0.25))).toBeLessThan(1e-9)
    }
    // Never below the floor: it stops there with what the window holds.
    expect(await findBenchZoom(async () => 10, 300_000, 7, 6)).toEqual({ zoom: 6, count: 10 })
  })

  it('records the browser family only', () => {
    const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    expect(browserFamily(win + ' Edg/131.0.0.0')).toBe('Edge')
    expect(browserFamily(win, ['Chromium', 'Microsoft Edge', 'Not_A Brand'])).toBe('Edge')
    expect(browserFamily(win, ['Chromium', 'Google Chrome'])).toBe('Chrome')
    expect(browserFamily(win)).toBe('Chrome')
    expect(browserFamily(win.replace('Chrome/', 'HeadlessChrome/'))).toBe('Chromium (headless)')
    expect(browserFamily('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox')
  })
})

// The runner reaches the render path only through what `Globe` hands it (`deps.ts`): a value
// import would make the bundler split those modules out of the Globe chunk and change a
// normal load (the build-time check is `npm run bench:gpu -- --chunks-only`).
describe('the GPU bench runner stays out of a normal load', () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
  it('imports values only from its own plan; everything else is a type import', () => {
    const imports = [...src('./gpuBench.ts').matchAll(/^import (type )?.*from '([^']+)'/gm)]
    const values = imports.filter((m) => !m[1]).map((m) => m[2])
    expect(values).toEqual(['./plan'])
  })
  it('is imported dynamically, and only by Globe', () => {
    expect(src('../main.tsx')).not.toMatch(/bench/)
    expect(src('../App.tsx')).not.toMatch(/bench\//)
    expect(src('../components/Globe.tsx')).toMatch(/import\('\.\.\/bench\/gpuBench'\)/)
    expect(src('../components/Globe.tsx')).not.toMatch(/from '\.\.\/bench\/gpuBench'/)
  })
})
