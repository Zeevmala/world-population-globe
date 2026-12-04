import earcut from 'earcut'

import { HI_WORD, LO_WORD } from './h3Boundary'
import type { BoundaryCache } from './h3Boundary'

/**
 * The population columns' geometry as deck.gl's binary `SolidPolygonLayer` input: flat
 * typed arrays built straight from the {@link BoundaryCache}, so a re-cull runs neither
 * `PolygonLayer._getPaths` (one `{path, __source}` row per cell, never drawn by an extruded
 * layer) nor the tesselator's two accessor passes and earcut per cell.
 *
 * What deck does with it (`@deck.gl/layers` 9.3, `SolidPolygonLayer.updateGeometry` →
 * `PolygonTesselator`): with `_normalize: false`, `data.startIndices` and
 * `data.attributes.indices` present, `getGeometryFromBuffer` returns null, so no polygon is
 * read or triangulated; the vertex count comes from `startIndices`, `vertexValid` is rebuilt
 * from it (1 per vertex, 0 on each ring's last), and the core `Tesselator` hands
 * `attributes.getPolygon` to the `vertexPositions` attribute as an external buffer.
 *
 * The output equals the stock tesselator's on the same cells (`columnGeometry.test.ts`, on
 * samples of every committed tier): positions are the closed rings the cache serves
 * (`cellToBoundary` in GeoJSON order, longitude-normalized), XY only — the stock path
 * stores the same XY with z = 0, which the shader reads for a missing component — and
 * the indices are earcut's on the same ring: a fixed template for every hexagon, earcut
 * itself for the rest (pentagons, Class III cells with distortion vertices).
 */
export interface ColumnGeometry {
  /** Cells, in render order (the cull's order). */
  length: number
  /** Vertex start of cell `k` at `[k]`; `[length]` is the vertex count. */
  startIndices: Uint32Array
  /** Closed rings, flat [lng, lat] float64 pairs. */
  positions: Float64Array
  /** Triangle list into {@link positions}' vertices. */
  indices: Uint32Array
}

/**
 * earcut's triangulation of an H3 hexagon's closed 7-vertex ring (the repeat of vertex 0
 * is dropped by earcut as a duplicate). earcut clips ears in list order, and in a strictly
 * convex ring every vertex is an ear, so the result depends only on the orientation: this is
 * what it returns for every strictly convex counter-clockwise hexagon in [lng, lat] — what
 * deck's `getSurfaceIndices` triangulates on a GlobeView, whose `projectFlat` preprojection
 * is the identity. Not every H3 hexagon is one: the cell that contains a pole wraps all
 * longitudes and is not convex in [lng, lat] ({@link isConvexCcwHexagon}).
 */
export const HEXAGON_TRIANGLES: readonly number[] = [5, 0, 1, 1, 2, 3, 3, 4, 5, 5, 1, 3]

/** Most vertices an H3 boundary has (`MAX_CELL_BNDRY_VERTS`), plus the closing repeat. */
const MAX_RING = 11

/**
 * Geometry for the cells `indices` (or every cell, `0 … count − 1`, when null) of a tier
 * whose packed H3 column is `words` ({@link h3Words}). Boundaries come from `cache` (misses
 * are computed and cached there).
 */
export function buildColumnGeometry(
  words: Uint32Array,
  indices: Uint32Array | null,
  count: number,
  cache: BoundaryCache,
): ColumnGeometry {
  const steps = columnGeometrySteps(words, indices, count, cache)
  for (;;) {
    const r = steps.next()
    if (r.done) return r.value
  }
}

/**
 * {@link buildColumnGeometry} as resumable steps: yields after every `chunk` cells (never,
 * with the default) — the idle-time warming of the next tier builds it a slice at a time
 * (`tierWarm.ts`). The output does not depend on the chunking: the loop only pauses.
 */
export function* columnGeometrySteps(
  words: Uint32Array,
  indices: Uint32Array | null,
  count: number,
  cache: BoundaryCache,
  chunk = Infinity,
): Generator<void, ColumnGeometry> {
  const startIndices = new Uint32Array(count + 1)
  let positions = new Float64Array(count * 14 + 2 * MAX_RING)
  let tris = new Uint32Array(count * 12 + 3 * MAX_RING)
  let v = 0
  let t = 0
  for (let start = 0; start < count; start += chunk) {
    const end = Math.min(count, start + chunk)
    for (let k = start; k < end; k++) {
      const i = indices ? indices[k] : k
      if (2 * (v + MAX_RING) > positions.length) positions = grow(positions, 2 * (v + MAX_RING))
      if (t + 3 * MAX_RING > tris.length) tris = grow(tris, t + 3 * MAX_RING)
      const n = cache.writeRing(words[2 * i + LO_WORD], words[2 * i + HI_WORD], positions, 2 * v)
      if (n === 7 && isConvexCcwHexagon(positions, 2 * v)) {
        for (let j = 0; j < 12; j++) tris[t + j] = HEXAGON_TRIANGLES[j] + v
        t += 12
      } else {
        const local = earcut(positions.subarray(2 * v, 2 * (v + n)), null, 2)
        for (let j = 0; j < local.length; j++) tris[t + j] = local[j] + v
        t += local.length
      }
      v += n
      startIndices[k + 1] = v
    }
    if (end < count) yield
  }
  return { length: count, startIndices, positions: positions.subarray(0, 2 * v), indices: tris.subarray(0, t) }
}

/** True if the six vertices at `p[o …]` turn strictly left at every corner, in [lng, lat]. */
export function isConvexCcwHexagon(p: Float64Array, o: number): boolean {
  for (let j = 0; j < 6; j++) {
    const a = o + 2 * j
    const b = o + 2 * ((j + 1) % 6)
    const c = o + 2 * ((j + 2) % 6)
    const cross = (p[b] - p[a]) * (p[c + 1] - p[b + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[b])
    if (!(cross > 0)) return false
  }
  return true
}

function grow<T extends Float64Array | Uint32Array>(a: T, need: number): T {
  const b = new (a.constructor as new (n: number) => T)(Math.max(need, Math.ceil(a.length * 1.5)))
  b.set(a)
  return b
}
