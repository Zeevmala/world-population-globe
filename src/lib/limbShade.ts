// `.ts` extensions: `scripts/qa/limb_qa.mjs` imports this graph under Node's native type stripping.
import { zoomForLimbRadius } from './footprint.ts'
import type { Camera, Canvas } from './footprint.ts'
import type { GlobeViewState } from '../types'

/**
 * Limb shading of the basemap: the globe's surface darkens smoothly toward its limb, so the
 * disc reads as a sphere (owner 2026-12-03, "Globe realism"). Pure — the shader
 * (`layers/limbShadeExtension.ts`) is generated from the constants here, and the decision of
 * how strong it is for a view is {@link limbShadeStrength}.
 *
 * The factor is a function of μ, the cosine between the surface normal and the direction to
 * the eye — 1 under the camera, 0 on the limb (where the eye's ray grazes the sphere) —
 * so it is view-attached: the same place shades the same way wherever on Earth the camera is.
 *
 *     factor = 1 − strength · LIMB_DARKEN · (1 − μ)^LIMB_EXPONENT
 *
 * It multiplies the drawn (sRGB-encoded) colour, as deck.gl's lighting does. It only ever
 * darkens (factor ≤ 1), so no basemap pixel is brighter than without it: the relief's
 * luminance ceiling (`BASEMAP_MAX_LUMINANCE`), the night texture's bound under the Inferno
 * midpoint, and the colour floor derived from them all hold a fortiori. The columns are not
 * shaded by it — their tops keep the legend's colour (`lib/lighting.ts`) — so near the limb
 * a column stands out against land darker than at the centre; "no cell darker than the land"
 * is judged against the land's ceiling, which this does not move.
 */

/** How much of the colour is taken away on the limb itself, at full strength. */
export const LIMB_DARKEN = 0.45
/** > 1 keeps the middle of the disc near 1 and puts the fall-off near the limb. */
export const LIMB_EXPONENT = 1.5
/** The least the factor can be: on the limb, at full strength. */
export const LIMB_MIN_FACTOR = 1 - LIMB_DARKEN

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/**
 * μ for the unit-sphere point `u` seen from `cam` (`footprint.ts` `cameraFor`): the cosine
 * between `u` (the normal) and the direction from `u` to the eye at `k·c`,
 *     μ = (k·u·c − 1) / |k·c − u|,
 * clamped to [0, 1] (negative past the limb, where nothing is drawn).
 */
export function limbCosine(cam: Pick<Camera, 'c' | 'k'>, u: readonly number[]): number {
  const { c, k } = cam
  const uc = dot(u, c)
  const dist = Math.sqrt(Math.max(1e-12, k * k - 2 * k * uc + 1))
  return Math.min(1, Math.max(0, (k * uc - 1) / dist))
}

/** The factor the basemap colour is multiplied by, for a cosine `mu` and a strength in [0, 1]. */
export function limbShadeFactor(mu: number, strength: number): number {
  const m = Math.min(1, Math.max(0, mu))
  const s = Math.min(1, Math.max(0, strength))
  return 1 - s * LIMB_DARKEN * Math.pow(1 - m, LIMB_EXPONENT)
}

/**
 * The zooms over which the shading fades out, for a camera latitude and canvas: full strength
 * up to `full`, where the limb reaches the canvas's nearer edges (its radius is half the
 * shorter side), and gone from `off`, where it leaves the canvas's corners (half the
 * diagonal) — past that no limb is on screen to shade toward.
 */
export function limbFadeZooms(latitude: number, canvas: Canvas): { full: number; off: number } {
  return {
    full: zoomForLimbRadius(Math.min(canvas.width, canvas.height) / 2, latitude, canvas),
    off: zoomForLimbRadius(Math.hypot(canvas.width, canvas.height) / 2, latitude, canvas),
  }
}

/**
 * Strength of the shading for a view: 1 while the whole limb is on screen, a smoothstep in
 * zoom down to exactly 0 at the zoom where the limb leaves the screen and above it. Continuous
 * in zoom, latitude and canvas size (the limb's on-screen radius is), so a zoom never steps it.
 */
export function limbShadeStrength(view: Pick<GlobeViewState, 'latitude' | 'zoom'>, canvas: Canvas): number {
  const { full, off } = limbFadeZooms(view.latitude, canvas)
  if (!(off > full)) return view.zoom >= off ? 0 : 1
  const t = Math.min(1, Math.max(0, (view.zoom - full) / (off - full)))
  return 1 - t * t * (3 - 2 * t)
}

/** GLSL float literal (always with a decimal point). */
const glslFloat = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(v))

/**
 * The fragment shader's copy of {@link limbShadeFactor}, written from the same constants.
 * `position` is the fragment's common-space position (deck.gl's GlobeView puts the globe's
 * centre at the origin, so it is the normal's direction), `toEye` the camera position minus it.
 */
export const LIMB_SHADE_GLSL = /* glsl */ `\
layout(std140) uniform limbShadeUniforms {
  float strength;
} limbShade;

float limbShade_factor(vec3 position, vec3 toEye) {
  float mu = clamp(dot(normalize(position), normalize(toEye)), 0.0, 1.0);
  return 1.0 - limbShade.strength * ${glslFloat(LIMB_DARKEN)} * pow(1.0 - mu, ${glslFloat(LIMB_EXPONENT)});
}
`
