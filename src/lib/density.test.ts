import { describe, expect, it } from 'vitest'
import { getHexagonAreaAvg } from 'h3-js'
import {
  cellAreaKm2,
  densityAt,
  densityDomainMax,
  formatDensity,
  makeDensityNorm,
} from './density'
import { MANIFEST } from '../test/fixtures'

describe('cellAreaKm2', () => {
  it('matches the H3 grid constants it was inlined from', () => {
    for (let r = 0; r <= 15; r++) {
      expect(cellAreaKm2(r)).toBeCloseTo(getHexagonAreaAvg(r, 'km2'), 10)
    }
  })

  it('clamps out-of-range resolutions instead of returning undefined', () => {
    expect(cellAreaKm2(-3)).toBe(cellAreaKm2(0))
    expect(cellAreaKm2(99)).toBe(cellAreaKm2(15))
  })
})

describe('the shared density domain', () => {
  const domainMax = densityDomainMax(MANIFEST)
  const norm = makeDensityNorm(domainMax)

  it('is the densest cell any tier publishes over its TRUE area (the r8 peak), in people/km²', () => {
    expect(domainMax).toBe(Math.max(...MANIFEST.lods.map((l) => l.maxDensity)))
    expect(domainMax).toBe(46438.78)
    // Not the most populous r8 cell over the mean hexagon area (40,673 ÷ 0.7373 = 55,163):
    // that cell is not the densest, and no cell is anywhere near 55 k.
    expect(domainMax).toBeLessThan((40673 / cellAreaKm2(8)) * 0.85)
  })

  it("puts the legend's top label at the true maximum: ≤ 47 k", () => {
    // Legend.tsx prints formatDensity(densityDomainMax(manifest)) at the ramp's right end.
    expect(formatDensity(domainMax)).toBe('46k')
    expect(domainMax).toBeLessThanOrEqual(47_000)
  })

  it('is zero — and norms to zero — before the manifest loads', () => {
    expect(densityDomainMax(null)).toBe(0)
    expect(makeDensityNorm(0)(1234)).toBe(0)
  })

  it('normalizes every tier against that one domain, not its own maximum', () => {
    // The invariant that replaced per-tier normalization: tier maxima land at different
    // ramp positions because they are different densities.
    const peak = (lod: string) => norm(MANIFEST.lods.find((x) => x.lod === lod)!.maxDensity)
    const [r4, r5, r6, r7, r8] = ['overview', 'r5', 'mid', 'r7', 'r8'].map(peak)
    expect(r4).toBeCloseTo(0.866, 3)
    // A parent's density averages its children's, so each coarser tier peaks lower.
    expect(r4).toBeLessThan(r5)
    expect(r5).toBeLessThan(r6)
    expect(r6).toBeLessThan(r7)
    expect(r7).toBeLessThan(r8)
    expect(r5).toBeCloseTo(0.977, 3)
    expect(r8).toBe(1)
  })

  it('is a log1p ramp: 0 → 0, domain max → 1, clamped, monotonic, never linear', () => {
    expect(norm(0)).toBe(0)
    expect(norm(-5)).toBe(0)
    expect(norm(domainMax)).toBe(1)
    expect(norm(domainMax * 10)).toBe(1)
    let prev = -1
    for (let d = 0; d <= domainMax; d += domainMax / 500) {
      const t = norm(d)
      expect(t).toBeGreaterThanOrEqual(prev)
      prev = t
    }
    // 1% of the domain already sits well past the ramp's midpoint — the skew a linear
    // scale would crush into the bottom bucket.
    expect(norm(domainMax * 0.01)).toBeGreaterThan(0.5)
  })

  it('round-trips through densityAt (the legend reads ticks back out)', () => {
    for (const d of [0, 1, 37, 2500, 46000]) {
      expect(densityAt(norm(d), domainMax)).toBeCloseTo(d, 6)
    }
  })
})

describe('formatDensity', () => {
  it('formats compactly across magnitudes', () => {
    expect(formatDensity(0)).toBe('0')
    expect(formatDensity(-1)).toBe('0')
    expect(formatDensity(NaN)).toBe('0')
    expect(formatDensity(0.25)).toBe('0.25')
    expect(formatDensity(3.14159)).toBe('3.1')
    expect(formatDensity(250)).toBe('250')
    expect(formatDensity(1234)).toBe('1.2k')
    expect(formatDensity(55163)).toBe('55k')
  })
})
