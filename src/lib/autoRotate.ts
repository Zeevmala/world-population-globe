import type { GlobeViewState } from '../types'
import { MAX_ZOOM, MIN_ZOOM } from './camera'
import { NUDGE_MS } from './flight'
import type { Flight } from './flight'

/**
 * What stops the idle auto-rotate: the user steering the camera. A drag, a wheel zoom and a
 * zoom button stop it alike (owner's ruling 2026-12-03, "Yes, stop it"), so every one of
 * them makes the view the user's — `tierPlan.ts` `planMoveKey` is non-null after it, and a
 * later change of view counts as a map move for a whole tier's retry (`wholeTiers.ts`).
 * A window resize is none of these.
 */

/** deck.gl's controller interaction state, as `onInteractionStateChange` reports it. */
export interface InteractionState {
  isDragging?: boolean
  isPanning?: boolean
  isRotating?: boolean
  isZooming?: boolean
}

/**
 * Whether a controller interaction state is the user steering the camera: a drag (pan,
 * rotate, pinch) or a zoom (wheel, double-click, pinch — deck.gl reports `isZooming`).
 * `Globe.tsx` stops auto-rotate on it — the one place a gesture on the globe does. Inertia
 * after a drag (`isPanning` alone) follows a drag that has already stopped it.
 */
export function stopsAutoRotate(s: InteractionState): boolean {
  return !!(s.isDragging || s.isZooming)
}

/**
 * The store update for a zoom nudge (the +/− buttons and keys; the store's `zoomBy`): a
 * centre-only zoom flight of `delta`, clamped to the view's min/max — and auto-rotate off,
 * as a wheel zoom ({@link stopsAutoRotate}) or a drag turns it off. Null when the clamp
 * leaves the zoom where it is (nothing to do, rotation untouched).
 */
export function zoomNudge(
  view: GlobeViewState,
  delta: number,
  id: number,
): { autoRotate: false; flyTarget: Flight & { id: number; durationMs: number } } | null {
  const { zoom, minZoom = MIN_ZOOM, maxZoom = MAX_ZOOM } = view
  const next = Math.min(maxZoom, Math.max(minZoom, zoom + delta))
  if (next === zoom) return null
  return {
    autoRotate: false,
    flyTarget: { longitude: view.longitude, latitude: view.latitude, zoom: next, zoomOnly: true, id, durationMs: NUDGE_MS },
  }
}
