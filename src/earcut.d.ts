// earcut 2.x ships no types. Declared for `lib/columnGeometry.ts`, which calls it exactly as
// deck.gl's `getSurfaceIndices` does (the same package, deduplicated in the bundle).
declare module 'earcut' {
  /** Triangle vertex indices for the flat ring `data` (`dim` values per vertex). */
  export default function earcut(data: ArrayLike<number>, holeIndices?: ArrayLike<number> | null, dim?: number): number[]
}
