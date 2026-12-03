/**
 * Inferno (perceptually uniform) color ramp — the right choice for sequential
 * density on a dark globe; a rainbow/jet ramp would fabricate visual breaks the
 * data doesn't have. Eight sampled stops, linearly interpolated in RGB.
 *
 * The columns do not use the whole ramp: their colour starts at a floor above the basemap
 * ({@link densityColor}), so no cell is darker than the land it stands on (the owner's ruling
 * of 2026-12-01 / 12-02, `knowledge/INBOX.md`), and its bottom fifth blends in from a lighter,
 * greyer start so the sparse decades stay apart (ruling of 2026-12-03, {@link LOW_END_BLEND}).
 * Height still uses the full 0–1 position.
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

type Rgb = [number, number, number]

/** Inferno at t∈[0,1], before rounding to 8 bits (sRGB channels 0–255, fractional). */
function infernoExact(t: number): Rgb {
  const x = Math.min(1, Math.max(0, t)) * (INFERNO.length - 1)
  const i = Math.floor(x)
  const f = x - i
  const a = INFERNO[i]
  const b = INFERNO[Math.min(INFERNO.length - 1, i + 1)]
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

const round8 = ([r, g, b]: Rgb): Rgb => [Math.round(r), Math.round(g), Math.round(b)]

/** Map t∈[0,1] to an Inferno RGB triple. */
export function inferno(t: number): [number, number, number] {
  return round8(infernoExact(t))
}

// CIELAB (D65, sRGB primaries) — the space the low end is built in and ΔE76 is measured in.
const WHITE = [0.95047, 1, 1.08883] as const
const LAB_E = 216 / 24389
const LAB_K = 24389 / 27
const toLinear = (c: number) => {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const fromLinear = (v: number) => {
  const c = Math.min(1, Math.max(0, v))
  return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
}

/** CIELAB [L*, a*, b*] of an sRGB colour (channels 0–255; fractional allowed). */
export function cielab([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const R = toLinear(r)
  const G = toLinear(g)
  const B = toLinear(b)
  const f = (v: number) => (v > LAB_E ? Math.cbrt(v) : (LAB_K * v + 16) / 116)
  const fx = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / WHITE[0])
  const fy = f(0.2126 * R + 0.7152 * G + 0.0722 * B)
  const fz = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / WHITE[2])
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/** sRGB (channels 0–255, fractional, clamped to the gamut) of a CIELAB colour. */
function fromCielab([L, a, b]: readonly [number, number, number]): Rgb {
  const fy = (L + 16) / 116
  const inv = (f: number) => (f ** 3 > LAB_E ? f ** 3 : (116 * f - 16) / LAB_K)
  const X = inv(fy + a / 500) * WHITE[0]
  const Y = inv(fy)
  const Z = inv(fy - b / 200) * WHITE[2]
  return [
    fromLinear(3.2406 * X - 1.5372 * Y - 0.4986 * Z),
    fromLinear(-0.9689 * X + 1.8758 * Y + 0.0415 * Z),
    fromLinear(0.0557 * X - 0.204 * Y + 1.057 * Z),
  ]
}

/** CIE76 colour difference: Euclidean distance in CIELAB. */
export function deltaE76(p: readonly [number, number, number], q: readonly [number, number, number]): number {
  const a = cielab(p)
  const b = cielab(q)
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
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
 * The low end (the owner's ruling of 2026-12-03, "Greyer low end"): below LOW_END_BLEND the
 * column colour leaves the re-mapped Inferno for a lighter, less saturated start that blends
 * back into it, so the bottom decades (0.1–1–10 people/km², squeezed by the floor into one
 * purple) separate again. Built in CIELAB, where the spacing is judged (ΔE76):
 *
 *   I(t)   = CIELAB of the re-mapped Inferno, inferno(RAMP_FLOOR + (1 − RAMP_FLOOR)·t)
 *   S      = I(0) lifted by LOW_END_LIFT in L* and scaled to chroma LOW_END_CHROMA at the
 *            same hue — the floor colour, lighter and greyer
 *   C(t)   = I(t) + (1 − s)²·(S − I(0)),   s = t / LOW_END_BLEND,   for t < LOW_END_BLEND
 *
 * so C(0) = S, and C meets Inferno at the blend point with the same value and slope (the
 * weight's derivative is 0 there: no kink, no Mach band). The weight falls fastest at t = 0,
 * which is what spreads the bottom decade. L* stays rising because the lift is small against
 * Inferno's own L* slope (LIFT·2/BLEND, 30 per unit t, against I's ≥ 50), and every L* is ≥ I(0)'s, so nothing is
 * darker than the floor; the hue is the floor's, so the hue order stays Inferno's
 * (violet → red → yellow). At and above the blend point the colour is the re-mapped Inferno,
 * unchanged. All three are pinned by `colorRamp.test.ts`.
 */
export const LOW_END_BLEND = 0.2
/** L* added to the floor colour at t = 0 (the start is this much lighter than the old floor). */
export const LOW_END_LIFT = 3
/** CIELAB chroma at t = 0 (the floor colour has ≈ 54): a greyed purple, not a neutral grey. */
export const LOW_END_CHROMA = 8

const FLOOR_LAB = cielab(infernoExact(RAMP_FLOOR))
const FLOOR_CHROMA = Math.hypot(FLOOR_LAB[1], FLOOR_LAB[2])
/** S − I(0): what the low end adds to Inferno at t = 0, fading to nothing at the blend point. */
const LOW_END_OFFSET = [
  LOW_END_LIFT,
  FLOOR_LAB[1] * (LOW_END_CHROMA / FLOOR_CHROMA - 1),
  FLOOR_LAB[2] * (LOW_END_CHROMA / FLOOR_CHROMA - 1),
] as const

/** C(x) above, x < LOW_END_BLEND, straight from the definition (≈ 0.7 µs — too slow per cell). */
function lowEndFromLab(x: number): Rgb {
  const w = (1 - x / LOW_END_BLEND) ** 2
  const lab = cielab(infernoExact(RAMP_FLOOR + (1 - RAMP_FLOOR) * x))
  return fromCielab([lab[0] + w * LOW_END_OFFSET[0], lab[1] + w * LOW_END_OFFSET[1], lab[2] + w * LOW_END_OFFSET[2]])
}

/**
 * C sampled at LOW_END_STEPS + 1 even steps over [0, LOW_END_BLEND] at module load, then read
 * like Inferno's stops (linear in sRGB between neighbours): a column's colour is a lookup, as
 * cheap as before, and within 0.05 ΔE76 of the definition (`colorRamp.test.ts`).
 */
const LOW_END_STEPS = 1024
const LOW_END_TABLE = Float64Array.from({ length: 3 * (LOW_END_STEPS + 1) }, (_, i) =>
  lowEndFromLab((Math.floor(i / 3) / LOW_END_STEPS) * LOW_END_BLEND)[i % 3],
)

/** The column colour before rounding to 8 bits (sRGB 0–255, fractional); x in [0, 1]. */
function densityColorExact(x: number): Rgb {
  if (x >= LOW_END_BLEND) return infernoExact(RAMP_FLOOR + (1 - RAMP_FLOOR) * x)
  const u = (x / LOW_END_BLEND) * LOW_END_STEPS
  const i = Math.min(LOW_END_STEPS - 1, Math.floor(u))
  const f = u - i
  const a = 3 * i
  const T = LOW_END_TABLE
  return [T[a] + (T[a + 3] - T[a]) * f, T[a + 1] + (T[a + 4] - T[a + 1]) * f, T[a + 2] + (T[a + 5] - T[a + 2]) * f]
}

/** The low end straight from its CIELAB definition, unrounded — for the table's accuracy test. */
export function lowEndReference(t: number): [number, number, number] {
  return lowEndFromLab(Math.min(LOW_END_BLEND, Math.max(0, t)))
}

/**
 * CIELAB of a column's colour before rounding to 8 bits — for tests of the ramp's shape that
 * rounding would blur: rounding a greyish colour can move its luminance by a whole level of
 * green, more than the ramp rises between close samples.
 */
export function densityLab(t: number): [number, number, number] {
  return cielab(densityColorExact(Math.min(1, Math.max(0, t))))
}

/**
 * A column's colour for its 0–1 log1p density position: from LOW_END_BLEND up, Inferno
 * re-mapped linearly onto [RAMP_FLOOR, 1] (the densest `inferno(1)`); below it, the greyer
 * low end above, starting from a greyed purple a little lighter than the floor. Not a clamp:
 * every density still gets its own colour, and none is darker than the land.
 */
export function densityColor(t: number): [number, number, number] {
  return round8(densityColorExact(Math.min(1, Math.max(0, t))))
}

/**
 * CSS `linear-gradient` stops for the legend: `n` evenly spaced samples of the same re-mapped
 * ramp the columns draw ({@link densityColor}), so the legend's left end is the low end's start
 * colour. 32, not 16: the browser joins stops with straight lines in sRGB, and the low end's
 * curve needs the closer spacing to stay within ≈ 1.3 ΔE76 of the ramp (16 stops: 2.5).
 */
export function densityCssStops(n = 32): string {
  return Array.from({ length: n }, (_, k) => {
    const [r, g, b] = densityColor(k / (n - 1))
    return `rgb(${r},${g},${b}) ${((k / (n - 1)) * 100).toFixed(2)}%`
  }).join(', ')
}
