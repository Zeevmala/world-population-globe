import type { LodEntry, Manifest } from '../types'
import { cellAreaKm2 } from './density.ts'

/**
 * The share of a resolution's mean hexagon area that the fallback density divides by. Every
 * real cell is larger — hexagons 0.60–1.21 × the mean, the twelve pentagons 0.505 ×
 * (`density.ts` `cellAreaKm2`; measured in `cellDensity.test.ts`) — so the quotient is an upper
 * bound of the tier's true maximum density, never below it: a fallback domain can only be too
 * wide (columns a little shorter and darker), never too narrow (columns clipped at the top).
 */
export const FALLBACK_AREA_SHARE = 0.5

/** A tier's density ceiling when its manifest entry carries no `maxDensity`: see {@link FALLBACK_AREA_SHARE}. */
export function fallbackMaxDensity(entry: Pick<LodEntry, 'maxPopulation' | 'h3Res'>): number {
  return entry.maxPopulation / (FALLBACK_AREA_SHARE * cellAreaKm2(entry.h3Res))
}

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/**
 * Check a parsed `manifest.json` before anything uses it. The shared density domain is the
 * largest tier `maxDensity` (`density.ts` `densityDomainMax`); a manifest without it — a stale
 * copy from before that field existed, served from a browser or CDN cache during a deploy
 * (`max-age` 600) — once gave a domain of 0: every column flat and black, the legend without
 * ticks, nothing logged. Now:
 *   - a tier with no usable `maxDensity` but a `maxPopulation` gets {@link fallbackMaxDensity}
 *     and a warning naming it (the caller logs it);
 *   - a tier with neither, or no tier at all, is an error: no honest domain can be drawn, so the
 *     load fails loudly (the app's "Failed to load population data" panel) instead.
 */
export function checkManifest(raw: unknown): { manifest: Manifest; warnings: string[] } {
  const lods = (raw as { lods?: unknown } | null)?.lods
  if (!Array.isArray(lods) || lods.length === 0) throw new Error('manifest lists no tiers')
  const warnings: string[] = []
  const fixed = lods.map((entry: LodEntry) => {
    if (positive(entry.maxDensity)) return entry
    if (!positive(entry.maxPopulation)) {
      throw new Error(`manifest tier "${entry.lod}" has neither maxDensity nor maxPopulation — no density domain`)
    }
    const maxDensity = fallbackMaxDensity(entry)
    warnings.push(
      `manifest tier "${entry.lod}" has no maxDensity (a stale copy?) — using maxPopulation ÷ ` +
        `(${FALLBACK_AREA_SHARE} × mean cell area) = ${Math.round(maxDensity)} people/km², an upper bound`,
    )
    return { ...entry, maxDensity }
  })
  return { manifest: { ...(raw as Manifest), lods: fixed }, warnings }
}
