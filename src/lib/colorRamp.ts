/**
 * Inferno (perceptually uniform) color ramp — the right choice for sequential
 * density on a dark globe; a rainbow/jet ramp would fabricate visual breaks the
 * data doesn't have. Eight sampled stops, linearly interpolated in RGB.
 *
 * The columns do not use the whole ramp: their colour starts at a floor above the basemap
 * ({@link densityColor}), so no cell is darker than the land it stands on (the owner's ruling
 * of 2026-12-01 / 12-02, `knowledge/INBOX.md`). Height still uses the full 0–1 position.
 */
const INFERNO: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 4],
  [40, 11, 84],
  [101, 21, 110],
  [159, 42, 99],
  [212, 72, 66],
  [245, 125, 21],
  [250, 193, 39],
  [252, 255, 164],
]

/** Map t∈[0,1] to an Inferno RGB triple. */
export function inferno(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (INFERNO.length - 1)
  const i = Math.floor(x)
  const f = x - i
  const a = INFERNO[i]
  const b = INFERNO[Math.min(INFERNO.length - 1, i + 1)]
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ]
}

/** WCAG relative luminance of an 8-bit sRGB colour (linear light, Rec. 709 weights). */
export function relativeLuminance([r, g, b]: readonly [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/**
 * The brightest any pixel of the default basemap may be, in relative luminance: the shaded
 * relief texture is held under it on its decoded pixels (`scripts/texture/encode_relief.py`
 * `MAX_Y`, pinned by `basemap.test.ts`), and the flat placeholder's colours sit under it too.
 * The night-lights texture is NOT under it (its bound is the ramp's midpoint, `basemap.ts`).
 */
export const BASEMAP_MAX_LUMINANCE = 0.05

/**
 * How far above the basemap's ceiling the darkest column colour sits, in relative luminance:
 * 10 % of the ceiling, so even a cell on the brightest relief pixel is a visible step lighter
 * than it, not a match.
 */
export const RAMP_FLOOR_MARGIN = 0.005

/**
 * The smallest ramp position whose colour (as `inferno` draws it, 8-bit) has a relative
 * luminance of at least `ceiling + margin`. Bisection on the ramp, whose luminance only
 * rises with t (`colorRamp.test.ts`); 0 when the ramp's dark end already clears it.
 */
export function rampFloor(ceiling: number, margin: number = RAMP_FLOOR_MARGIN): number {
  const target = ceiling + margin
  const lum = (t: number) => relativeLuminance(inferno(t))
  if (lum(0) >= target) return 0
  if (lum(1) < target) return 1
  let lo = 0
  let hi = 1
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2
    if (lum(mid) >= target) hi = mid
    else lo = mid
  }
  return hi
}

/** Where the columns' colour starts on the ramp: derived from the basemap's ceiling, never typed. */
export const RAMP_FLOOR = rampFloor(BASEMAP_MAX_LUMINANCE)

/**
 * A column's colour for its 0–1 log1p density position: Inferno re-mapped linearly onto
 * [RAMP_FLOOR, 1] — order and spacing kept, the sparsest cell a dim purple at the floor, the
 * densest `inferno(1)`. Not a clamp: every density still gets its own colour.
 */
export function densityColor(t: number): [number, number, number] {
  return inferno(RAMP_FLOOR + (1 - RAMP_FLOOR) * Math.min(1, Math.max(0, t)))
}

/**
 * CSS `linear-gradient` stops for the legend: `n` evenly spaced samples of the same re-mapped
 * ramp the columns draw ({@link densityColor}), so the legend's left end is the floor colour.
 */
export function densityCssStops(n = 16): string {
  return Array.from({ length: n }, (_, k) => {
    const [r, g, b] = densityColor(k / (n - 1))
    return `rgb(${r},${g},${b}) ${((k / (n - 1)) * 100).toFixed(2)}%`
  }).join(', ')
}
