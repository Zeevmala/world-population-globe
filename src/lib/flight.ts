import type { GlobeViewState } from '../types'
// `.ts` extension: `scripts/bench/flight_sim.mjs` imports this module under Node's native type stripping.
import { wrapLng } from './camera.ts'

/**
 * The camera fly-to — the store's `flyTarget` as `Globe.tsx` tweens it — as pure functions,
 * so the tween the app runs, the tile streams' plan for it (`lod.ts` `streamView`) and the
 * flight simulation (`scripts/bench/flight_sim.mjs`, the eval's tiling measure) are one
 * piece of code and cannot drift apart.
 */

/** Destination of a camera flight in progress (the store's `flyTarget`, cleared on landing). */
export interface Flight {
  longitude: number
  latitude: number
  zoom: number
  /**
   * A zoom nudge (+/− button, keyboard; the store's `zoomBy`): only the zoom is the
   * destination — the centre stays the live camera's, which a drag or the idle spin may
   * move during the tween.
   */
  zoomOnly?: boolean
}

/** Length of a search / reset flight when the target names none (`FlyTarget.durationMs`). */
export const FLIGHT_MS = 1600

/** Zoom change per +/− press (`Controls` `ZOOM_STEP`) — about two presses per tier band (22 km → 9 km → 3 km → 1 km → 400 m). */
export const NUDGE_ZOOM = 0.7

/**
 * Tween length for a zoom-button / keyboard nudge (the store's `zoomBy`) — long enough to
 * read as motion, short enough not to feel like waiting.
 */
export const NUDGE_MS = 420

/** Cubic ease-in-out over t ∈ [0, 1]. */
export const easeFlight = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

type Center = Pick<GlobeViewState, 'longitude' | 'latitude' | 'zoom'>

/**
 * Where a flight leaves the camera: the target's centre (longitude wrapped) at its zoom —
 * for a {@link Flight.zoomOnly} nudge, the live camera's centre at the target zoom. The
 * last frame of the tween writes exactly this view, so a tile key planned from it at
 * take-off is the key the camera has on landing.
 */
export function flightDestination(flight: Flight, camera: Center): GlobeViewState {
  return flight.zoomOnly
    ? { longitude: camera.longitude, latitude: camera.latitude, zoom: flight.zoom }
    : { longitude: wrapLng(flight.longitude), latitude: flight.latitude, zoom: flight.zoom }
}

/**
 * The tween from `start` to `target`. `moving` is false for a {@link Flight.zoomOnly} nudge
 * and for a flight to the current centre: such a tween must not write the centre each
 * frame (it would freeze the idle spin and fight a drag), so its caller keeps the live
 * centre and `at` holds `start`'s. `at(t)` is the camera at time fraction t (eased; the
 * shortest way round in longitude); `at(1)` is exactly {@link flightDestination} — not
 * start + Δ, whose float rounding could land one tile key away from the key planned for it.
 */
export function flightTween(start: Center, target: Flight): { moving: boolean; at: (t: number) => GlobeViewState } {
  let dLng = target.longitude - start.longitude
  dLng -= 360 * Math.round(dLng / 360)
  const dLat = target.latitude - start.latitude
  const dZoom = target.zoom - start.zoom
  const moving = !target.zoomOnly && (dLng !== 0 || dLat !== 0)
  const at = (t: number): GlobeViewState => {
    if (t >= 1) return flightDestination({ ...target, zoomOnly: !moving }, start)
    const e = easeFlight(Math.max(0, t))
    return moving
      ? { longitude: wrapLng(start.longitude + dLng * e), latitude: start.latitude + dLat * e, zoom: start.zoom + dZoom * e }
      : { longitude: start.longitude, latitude: start.latitude, zoom: start.zoom + dZoom * e }
  }
  return { moving, at }
}
