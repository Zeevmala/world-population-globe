import type { Manifest } from '../types'

/**
 * Average area (km²) of an H3 *hexagon* at each resolution — a fixed property of
 * the H3 grid, not of our data. Generated from `h3-js` `getHexagonAreaAvg(r, 'km2')`
 * and inlined so the eager modules (tier bands, the Legend's chunk) need no h3-js;
 * h3-js stays in the lazy globe chunk.
 */
const HEX_AREA_KM2 = [
  4357449.416078383, // r0
  609788.4417941332, // r1
  86801.7803989972, // r2
  12393.43465508816, // r3
  1770.347654491307, // r4
  252.9038581819449, // r5
  36.12906216441245, // r6
  5.161293359717191, // r7
  0.7373275975944177, // r8
  0.1053325134272067, // r9
  0.01504750190766435, // r10
  0.002149643129451879, // r11
  0.000307091875631606, // r12
  0.00004387026794728296, // r13
  0.000006267181135324313, // r14
  8.95311590760579e-7, // r15
] as const

/**
 * Mean hexagon area (km²) at an H3 resolution — the grid's constant, not one cell's area.
 *
 * Real cells are 0.60–1.21 × this (0.505 × at the twelve pentagons; measured over every
 * populated cell, `cellDensity.test.ts`), so it is NOT the divisor of any density this app
 * shows or encodes: the columns divide by the modelled true area and the tooltip by the
 * exact one (`cellDensity.ts`). It sizes things on average — tier bands, cells per window.
 */
export function cellAreaKm2(h3Res: number): number {
  return HEX_AREA_KM2[Math.max(0, Math.min(15, Math.round(h3Res)))]
}

/**
 * Top of the shared color/height domain, in people/km².
 *
 * This is the crux of cross-tier continuity. Each tier's cells hold wildly different
 * populations *because they cover different areas* (an r4 cell is 2,400× an r8 cell),
 * so normalizing population against a per-tier maximum made the same place render a
 * different color and a 7× different height on either side of a zoom threshold, and
 * made the legend's "density" claim untrue. Density is the quantity that is actually
 * comparable across resolutions, so every tier is normalized against one domain: the
 * densest cell published by any tier, over its TRUE area — each tier's `maxDensity`,
 * which the pipeline computes from the committed files (`pipeline/max_density.py`) and
 * `verify:data` re-derives. Not `maxPopulation` ÷ the mean area: the most populous cell
 * is not the densest, and that quotient (55 k) overstated the true maximum (46.4 k).
 */
export function densityDomainMax(manifest: Manifest | null): number {
  if (!manifest) return 0
  let max = 0
  for (const lod of manifest.lods) {
    if (lod.maxDensity > max) max = lod.maxDensity
  }
  return max
}

/**
 * Map density → [0,1] for both color and column height.
 *
 * Population density is heavily right-skewed — a handful of megacity cells dwarf
 * everything else — so a linear ramp would collapse all but the extremes into one
 * bucket. `log1p` keeps the rural-to-urban range legible. (Project invariant: log1p
 * → Inferno for both height and color.)
 */
export function makeDensityNorm(domainMax: number): (density: number) => number {
  const denom = Math.log1p(Math.max(0, domainMax))
  if (denom <= 0) return () => 0
  return (d: number) => Math.min(1, Math.log1p(Math.max(0, d)) / denom)
}

/** Inverse of {@link makeDensityNorm} — the density a ramp position stands for. */
export function densityAt(norm: number, domainMax: number): number {
  return Math.expm1(norm * Math.log1p(Math.max(0, domainMax)))
}

/** Compact people/km² label for legend ticks and readouts (250, 1.2k, 55k). */
export function formatDensity(d: number): string {
  if (!isFinite(d) || d <= 0) return '0'
  if (d >= 1000) {
    const k = d / 1000
    return `${k >= 10 ? Math.round(k) : k.toFixed(1)}k`
  }
  if (d >= 10) return String(Math.round(d))
  if (d >= 1) return d.toFixed(1)
  return d.toFixed(2)
}
