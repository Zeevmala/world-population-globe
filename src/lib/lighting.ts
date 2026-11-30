/**
 * View-attached, matte lighting for the globe.
 *
 * The lights move with the camera instead of being fixed to the Earth, so a column's
 * colour no longer depends on where on Earth it stands. A world-fixed sun made the same
 * density render at 0.735× the legend over Europe and clip to white over Japan.
 *
 * Directions are in deck.gl's GlobeView common space: a point at (λ, φ) sits along
 * c = [sin λ·cos φ, −cos λ·cos φ, sin φ] (`GlobeViewport.projectPosition`), and the
 * camera looks at the view centre from outside along +c. Lighting is
 * ambient·colour + Σ diffuse·max(0, n·l)·colour, with l = −direction (luma.gl phong), and
 * the columns and the sphere carry {@link MATTE_MATERIAL} (ambient 1, diffuse 1, no
 * specular), so a top facing the camera at the view centre gets exactly
 * AMBIENT + HEADLIGHT = 1: the legend's colour.
 *
 * - headlight: along −c (from the camera), so faces turned away from the viewer — column
 *   sides, the limb — darken the same way wherever the camera is.
 * - rim: a grazing light from the north-west, horizontal at the view centre (so it adds
 *   nothing to tops there), along (ê − n̂)/√2 with ê / n̂ the local east / north at the
 *   centre. GlobeView has no bearing, so north is always up on screen and this agrees with
 *   a north-west-lit hillshade.
 */

export type Vec3 = [number, number, number]

export const AMBIENT_INTENSITY = 0.72
export const HEADLIGHT_INTENSITY = 0.28
export const RIM_INTENSITY = 0.14

/** Matte: no specular term, ambient and diffuse at full strength (the lights carry the weights). */
export const MATTE_MATERIAL = {
  ambient: 1,
  diffuse: 1,
  shininess: 1,
  specularColor: [0, 0, 0] as Vec3,
}

const RAD = Math.PI / 180

/** Unit vector from the globe's centre through (lng, lat) — where the camera sits. */
export function viewAxis(lng: number, lat: number): Vec3 {
  const l = lng * RAD
  const p = lat * RAD
  return [Math.sin(l) * Math.cos(p), -Math.cos(l) * Math.cos(p), Math.sin(p)]
}

/**
 * Write the headlight and rim directions for a view centred on (lng, lat) into `head` and
 * `rim` (in place: the light objects deck.gl reads every frame keep their arrays).
 */
export function aimLights(lng: number, lat: number, head: number[], rim: number[]): void {
  const l = lng * RAD
  const p = lat * RAD
  const sl = Math.sin(l)
  const cl = Math.cos(l)
  const sp = Math.sin(p)
  const cp = Math.cos(p)
  head[0] = -sl * cp
  head[1] = cl * cp
  head[2] = -sp
  // (ê − n̂)/√2, ê = [cos λ, sin λ, 0], n̂ = [−sin λ·sin φ, cos λ·sin φ, cos φ]
  rim[0] = (cl + sl * sp) * Math.SQRT1_2
  rim[1] = (sl - cl * sp) * Math.SQRT1_2
  rim[2] = -cp * Math.SQRT1_2
}

/** Directions for a view centre, freshly allocated (tests, one-off callers). */
export function lightDirections(lng: number, lat: number): { head: Vec3; rim: Vec3 } {
  const head: Vec3 = [0, 0, 0]
  const rim: Vec3 = [0, 0, 0]
  aimLights(lng, lat, head, rim)
  return { head, rim }
}

/**
 * What a face with unit normal `n` multiplies its colour by under these lights and
 * {@link MATTE_MATERIAL}: ambient + Σ intensity·max(0, n·(−direction)).
 */
export function faceMultiplier(n: Vec3, head: Vec3, rim: Vec3): number {
  const lit = (d: Vec3) => Math.max(0, -(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]))
  return AMBIENT_INTENSITY + HEADLIGHT_INTENSITY * lit(head) + RIM_INTENSITY * lit(rim)
}
