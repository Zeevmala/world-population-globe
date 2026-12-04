import { cellArea } from 'h3-js'

import { HI_WORD, LO_WORD } from './h3Boundary'
import { cellAreaRatio } from './tierFit'

/**
 * People per km² over each cell's TRUE area — what the columns encode and the tooltip shows.
 *
 * Dividing by the resolution's mean area (as this app once did) is off by the cell's area
 * ratio, which over populated H3 cells runs 0.607–1.207 (0.505 at the pentagons): up to
 * ±4.6 % of the log ramp (6.2 % at a pentagon), and the legend's top was the most POPULOUS
 * r8 cell over the mean area, 55 k, where no cell is denser than 46.4 k.
 *
 * Two routes, one per use:
 *  - the drawn cells ({@link cellDensities}): the area model `tierFit.ts` `cellAreaRatio`
 *    (H3's gnomonic distortion, cos³θ to the nearest face centre; pentagons by their index
 *    bits) from the tier's cached unit vectors — 20 dot products a cell, no trig, within
 *    0.4 % of the exact area (`cellDensity.test.ts`), ~8 ms per 120 k-cell re-cull in Node
 *    (`scripts/bench/geometry_bench.mjs`). An exact `cellArea()` costs ~3.6 µs a cell,
 *    ~0.4 s for a 120 k-cell re-cull;
 *  - the one hovered cell ({@link trueCellAreaKm2}): h3-js `cellArea`, exact.
 */

/** Base cells whose centre is a pentagon (H3: 4, 14, 24, 38, 49, 58, 63, 72, 83, 97, 107, 117). */
const PENTAGON_BASE = new Uint8Array(122)
for (const b of [4, 14, 24, 38, 49, 58, 63, 72, 83, 97, 107, 117]) PENTAGON_BASE[b] = 1

/**
 * Is the H3 cell in words (`lo`, `hi`) a pentagon — a pentagon base cell with every digit
 * down to its resolution 0? Bit layout: resolution at bits 52–55, base cell 45–51, digit r
 * at bits 3·(15 − r) … +2; `hi` holds bits 32–63.
 */
export function isPentagonWords(lo: number, hi: number): boolean {
  if (!PENTAGON_BASE[(hi >>> 13) & 0x7f]) return false
  const res = (hi >>> 20) & 0xf
  const low = 3 * (15 - res) // lowest bit of digit `res`
  if (low >= 32) return ((hi & 0x1fff) >>> (low - 32)) === 0
  return (hi & 0x1fff) === 0 && lo >>> low === 0
}

/** The unit-vector columns of a tier (`lod.ts` `unitVectors`). */
export interface UnitColumnsLike {
  x: ArrayLike<number>
  y: ArrayLike<number>
  z: ArrayLike<number>
}

/**
 * People per km² for `count` drawn cells — cell `indices[k]` of the tier (or cell k when
 * `indices` is null) — over the modelled true area: mean area × `cellAreaRatio`. One
 * float32 per drawn cell, in draw order: the column's height and colour read it.
 */
export function cellDensities(
  population: ArrayLike<number>,
  unit: UnitColumnsLike,
  words: Uint32Array,
  indices: Uint32Array | null,
  count: number,
  meanAreaKm2: number,
): Float32Array {
  const steps = cellDensitySteps(population, unit, words, indices, count, meanAreaKm2)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/** {@link cellDensities} as resumable steps (`tierWarm.ts`): yields after every `chunk` cells. */
export function* cellDensitySteps(
  population: ArrayLike<number>,
  unit: UnitColumnsLike,
  words: Uint32Array,
  indices: Uint32Array | null,
  count: number,
  meanAreaKm2: number,
  chunk = Infinity,
): Generator<void, Float32Array> {
  const out = new Float32Array(count)
  const { x, y, z } = unit
  for (let start = 0; start < count; start += chunk) {
    const end = Math.min(count, start + chunk)
    for (let k = start; k < end; k++) {
      const i = indices ? indices[k] : k
      const pentagon = isPentagonWords(words[2 * i + LO_WORD], words[2 * i + HI_WORD])
      out[k] = population[i] / (meanAreaKm2 * cellAreaRatio(x[i], y[i], z[i], pentagon))
    }
    if (end < count) yield
  }
  return out
}

/** The exact area (km²) of one H3 cell — the hovered one. */
export function trueCellAreaKm2(h3: string): number {
  return cellArea(h3, 'km2')
}
