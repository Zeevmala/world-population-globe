import { hexWidthKm } from './screenScale.ts'

/**
 * How the UI names a tier's cell size: its TRUE width across flats (`screenScale.ts`
 * `hexWidthKm`, from H3's mean cell area), never the manifest's `approxKm`. `approxKm` is the
 * provider's product name (Kontur names its resolutions by H3 *edge* length, rounded), so the
 * r8 hexagon it names at 0.4 km is really ~0.92 km across — that label overstated the
 * resolution about 2× (owner's ruling 2026-12-02: "True width"). Every cell-size label in the
 * app comes from here; `cellSize.test.ts` fails on a nominal size typed back into `src/`.
 */

/**
 * A width as the UI prints it: two significant figures, at most one decimal, "≈" in front
 * (`approx: false` drops it where a scale has no room, the zoom ladder). km down to 0.5 km,
 * metres below — 45.2 → "≈ 45 km", 6.46 → "≈ 6.5 km", 0.923 → "≈ 0.9 km", 0.349 → "≈ 350 m".
 */
export function formatWidthKm(km: number, { approx = true }: { approx?: boolean } = {}): string {
  const text =
    km >= 0.5
      ? `${Math.round(Number(km.toPrecision(2)) * 10) / 10} km`
      : `${Number((km * 1000).toPrecision(2))} m`
  return approx ? `≈ ${text}` : text
}

/** The cell-size label for an H3 resolution: "≈ 45 km" at r4 … "≈ 0.9 km" at r8. */
export function cellWidthLabel(h3Res: number, opts?: { approx?: boolean }): string {
  return formatWidthKm(hexWidthKm(h3Res), opts)
}
