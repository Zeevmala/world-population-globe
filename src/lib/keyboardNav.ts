import type { GlobeViewState } from '../types'
import { wrapLng } from './camera'
import type { Canvas } from './footprint'
import { NUDGE_ZOOM } from './flight'

/**
 * The keyboard's camera keys as pure decisions (`components/KeyboardShortcuts.tsx` is the one
 * key handler; deck.gl's own controller keyboard is off, `Globe.tsx`).
 *
 * Arrows pan by a fixed FRACTION OF THE VIEW, not by fixed degrees, so a press moves the map
 * about as far on screen at r4 as at r8, on a phone as on a desktop, at the equator as near a
 * pole. GlobeView draws 512 · 2^zoom px around the equator and scales the view centre by
 * 1 / cos(lat) (`screenScale.ts`), so one CSS px at the centre spans 360 · cos(lat) / (512 · 2^zoom)
 * degrees of arc. A north–south step of that arc is that many degrees of latitude; an east–west
 * step of it is arc / cos(lat) degrees of longitude.
 */

/** A pan press moves the view by this fraction of the canvas's shorter side. */
export const PAN_FRACTION = 1 / 8
/** Shift multiplies a pan press (the shortcuts dialog's "hold Shift to move faster"). */
export const PAN_FAST = 3
/** Most arc (°) one press turns the globe — zoomed out, an eighth of the view is half a hemisphere. */
export const MAX_PAN_ARC_DEG = 10
/**
 * Most longitude (°) one press moves, Shift included. Near a pole, zoomed out, arc / cos(lat) grows
 * past 180° and the wrap would turn the globe the wrong way (85°, zoom −1, Shift: +344° = 16° west);
 * a quarter turn keeps every press going the way the arrow points.
 */
export const MAX_PAN_LNG_DEG = 90
/**
 * Latitude clamp — the poles are a projection singularity (GlobeView's centre scale is
 * 1 / cos(lat)), stop just short.
 */
export const LAT_LIMIT = 85

const DEG = Math.PI / 180

/** Degrees of arc one press turns the globe at this view on this canvas. */
export function panArcDeg(view: Pick<GlobeViewState, 'zoom' | 'latitude'>, canvas: Canvas, fast = false): number {
  const lat = Math.min(LAT_LIMIT, Math.abs(view.latitude))
  const degPerPx = (360 * Math.cos(lat * DEG)) / (512 * Math.pow(2, view.zoom))
  const arc = Math.min(MAX_PAN_ARC_DEG, PAN_FRACTION * Math.min(canvas.width, canvas.height) * degPerPx)
  return arc * (fast ? PAN_FAST : 1)
}

/** A camera key's effect: a pan by whole steps east / north, or a zoom nudge by `delta`. */
export type KeyViewChange = { kind: 'pan'; east: -1 | 0 | 1; north: -1 | 0 | 1 } | { kind: 'zoom'; delta: number }

/** The camera change a key asks for (`KeyboardEvent.key`), or null for any other key. */
export function keyViewChange(key: string): KeyViewChange | null {
  switch (key) {
    case 'ArrowUp':
      return { kind: 'pan', east: 0, north: 1 }
    case 'ArrowDown':
      return { kind: 'pan', east: 0, north: -1 }
    case 'ArrowLeft':
      return { kind: 'pan', east: -1, north: 0 }
    case 'ArrowRight':
      return { kind: 'pan', east: 1, north: 0 }
    case '+':
    case '=':
      return { kind: 'zoom', delta: NUDGE_ZOOM }
    case '-':
    case '_':
      return { kind: 'zoom', delta: -NUDGE_ZOOM }
    default:
      return null
  }
}

/**
 * The store update for one pan press: the centre moved by {@link panArcDeg} (longitude wrapped
 * across the antimeridian, latitude clamped at ±{@link LAT_LIMIT}), and auto-rotate off — a pan
 * is the user steering the camera, as a drag or a zoom is (`autoRotate.ts`, owner's ruling
 * 2026-12-03). An instant step, like a drag frame: no tween and no `FlyToInterpolator`.
 */
export function keyPan(
  view: GlobeViewState,
  east: number,
  north: number,
  canvas: Canvas,
  fast = false,
): { autoRotate: false; viewState: GlobeViewState } {
  const arc = panArcDeg(view, canvas, fast)
  const cosLat = Math.cos(Math.min(LAT_LIMIT, Math.abs(view.latitude)) * DEG)
  return {
    autoRotate: false,
    viewState: {
      ...view,
      longitude: wrapLng(view.longitude + east * Math.min(MAX_PAN_LNG_DEG, arc / cosLat)),
      latitude: Math.min(LAT_LIMIT, Math.max(-LAT_LIMIT, view.latitude + north * arc)),
    },
  }
}
