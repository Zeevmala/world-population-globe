import { describe, expect, it } from 'vitest'
import { MANIFEST } from '../test/fixtures'
import { densityDomainMax } from './density'
import { FALLBACK_AREA_SHARE, checkManifest, fallbackMaxDensity } from './manifest'

/** The shipped manifest with `maxDensity` deleted from every tier — a copy from before tick 22. */
function stale(): unknown {
  return {
    ...MANIFEST,
    lods: MANIFEST.lods.map((e) => {
      const copy: Record<string, unknown> = { ...e }
      delete copy.maxDensity
      return copy
    }),
  }
}

describe('checkManifest — never a silent density domain of 0', () => {
  it('passes the shipped manifest through unchanged, with no warning', () => {
    const { manifest, warnings } = checkManifest(structuredClone(MANIFEST))
    expect(warnings).toEqual([])
    expect(manifest.lods.map((e) => e.maxDensity)).toEqual(MANIFEST.lods.map((e) => e.maxDensity))
  })

  it('a manifest without maxDensity: every tier gets the fallback, one warning each, a domain above 0', () => {
    const { manifest, warnings } = checkManifest(stale())
    expect(warnings).toHaveLength(MANIFEST.lods.length)
    for (const [i, e] of manifest.lods.entries()) {
      expect(warnings[i]).toContain(`"${e.lod}" has no maxDensity`)
      expect(e.maxDensity).toBe(fallbackMaxDensity(e))
    }
    expect(densityDomainMax(manifest)).toBeGreaterThan(0)
  })

  it('the fallback is an upper bound of each shipped tier’s true maximum, and within 2.5× of it', () => {
    // True cells are ≥ 0.505 × the mean area (pentagons), so maxPopulation ÷ (0.5 × mean) can
    // only overstate: the columns are never clipped at the top under a fallback domain.
    expect(FALLBACK_AREA_SHARE).toBeLessThan(0.505)
    for (const e of MANIFEST.lods) {
      const fb = fallbackMaxDensity(e)
      expect(fb).toBeGreaterThanOrEqual(e.maxDensity)
      expect(fb).toBeLessThan(2.5 * e.maxDensity)
    }
  })

  it('only the tiers missing it fall back; a zero, NaN or string counts as missing', () => {
    const lods = MANIFEST.lods.map((e, i) => (i === 1 ? { ...e, maxDensity: 0 } : i === 2 ? { ...e, maxDensity: Number.NaN } : i === 3 ? { ...e, maxDensity: '46416' } : e))
    const { manifest, warnings } = checkManifest({ ...MANIFEST, lods })
    expect(warnings).toHaveLength(3)
    expect(manifest.lods[0].maxDensity).toBe(MANIFEST.lods[0].maxDensity)
    expect(manifest.lods[4].maxDensity).toBe(MANIFEST.lods[4].maxDensity)
    for (const i of [1, 2, 3]) expect(manifest.lods[i].maxDensity).toBe(fallbackMaxDensity(MANIFEST.lods[i]))
  })

  it('fails loudly when no domain can be drawn: no tiers, or a tier with neither field', () => {
    expect(() => checkManifest({ ...MANIFEST, lods: [] })).toThrow(/no tiers/)
    expect(() => checkManifest(null)).toThrow(/no tiers/)
    const lods = MANIFEST.lods.map((e, i) => (i === 0 ? { ...e, maxDensity: undefined, maxPopulation: 0 } : e))
    expect(() => checkManifest({ ...MANIFEST, lods })).toThrow(/"overview" has neither maxDensity nor maxPopulation/)
  })
})
