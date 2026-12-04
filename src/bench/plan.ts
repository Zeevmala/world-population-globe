/**
 * The GPU benchmark's plan and camera paths — pure, so Node tests them; the runner
 * (`gpuBench.ts`) only drives the page with them. Loaded with the runner, never in a normal
 * load (`flag.ts`).
 */
import type { GlobeViewState } from '../types'
import type { Canvas } from '../lib/footprint'
import { MAX_ZOOM } from '../lib/camera'

export interface BenchPlace {
  id: string
  name: string
  longitude: number
  latitude: number
}

/** Three dense, differently shaped r8 regions: a coastal plain, an inland plain, a coast + lagoon. */
export const BENCH_PLACES: readonly BenchPlace[] = [
  { id: 'tokyo', name: 'Tokyo', longitude: 139.6917, latitude: 35.6895 },
  { id: 'delhi', name: 'Delhi', longitude: 77.209, latitude: 28.6139 },
  { id: 'lagos', name: 'Lagos', longitude: 3.3792, latitude: 6.5244 },
]

/** Cells drawn per frame in the cells phases: the shipped cap, then the two the cap decision weighs. */
export const BENCH_CAPS: readonly number[] = [120_000, 200_000, 300_000]

/** Where the tier crossings and the basemap toggles run: inland, every tier has cells there. */
export const CROSSING_PLACE: BenchPlace = BENCH_PLACES[1]

/** Each crossing tween runs from the threshold minus this to the threshold plus this (> the 0.15 hysteresis). */
export const CROSSING_SWEEP = 0.35

export interface BenchPlan {
  mode: 'full' | 'short'
  /** Real r8 cells per city, at each cap: one orbit of this long. */
  orbitMs: number
  places: readonly BenchPlace[]
  caps: readonly number[]
  /** Up-and-back trips across each tier threshold. */
  crossingCycles: number
  /** One crossing tween's length. */
  tweenMs: number
  /** Night lights on + off cycles. */
  toggleCycles: number
  /** Frames recorded after a toggle has taken effect. */
  toggleHoldMs: number
  /** Bound on any wait for app state (a tier to arrive, a texture to load). */
  waitMs: number
}

/**
 * The full plan is the item's: 3 cities × 3 caps × a 10 s orbit, 5 trips across each tier
 * threshold, 3 night-lights cycles. `short` keeps every phase and shrinks the counts, so a
 * software rasterizer (seconds per frame) gets through it in minutes.
 */
export function benchPlan(short: boolean): BenchPlan {
  return short
    ? { mode: 'short', orbitMs: 1500, places: BENCH_PLACES, caps: BENCH_CAPS, crossingCycles: 1, tweenMs: 800, toggleCycles: 1, toggleHoldMs: 800, waitMs: 120_000 }
    : { mode: 'full', orbitMs: 10_000, places: BENCH_PLACES, caps: BENCH_CAPS, crossingCycles: 5, tweenMs: 1200, toggleCycles: 3, toggleHoldMs: 2000, waitMs: 60_000 }
}

/** GlobeView CSS px per degree of latitude at the view centre (`lib/screenScale.ts` model, per degree). */
export function pxPerDegree(zoom: number, latitude: number): number {
  return (512 * 2 ** zoom) / (360 * Math.cos((latitude * Math.PI) / 180))
}

/**
 * The camera on a circle around `center` at `zoom`, one turn per `periodMs`, of radius
 * `fraction` × the canvas's shorter side — small enough that the cells drawn stay on screen.
 */
export function orbitView(center: BenchPlace, zoom: number, canvas: Canvas, tMs: number, periodMs: number, fraction = 0.08): GlobeViewState {
  const r = (fraction * Math.min(canvas.width, canvas.height)) / pxPerDegree(zoom, center.latitude)
  const a = (2 * Math.PI * tMs) / periodMs
  const latitude = center.latitude + r * Math.sin(a)
  return {
    longitude: center.longitude + (r * Math.cos(a)) / Math.cos((center.latitude * Math.PI) / 180),
    latitude,
    zoom,
  }
}

/**
 * Zoom of a crossing tween at `tMs`: linear from threshold − sweep to threshold + sweep
 * (`up`) or back, clamped to the app's zoom range.
 */
export function crossingZoom(threshold: number, tMs: number, tweenMs: number, up: boolean, sweep = CROSSING_SWEEP): number {
  const f = Math.min(1, Math.max(0, tMs / tweenMs))
  const z = up ? threshold - sweep + 2 * sweep * f : threshold + sweep - 2 * sweep * f
  return Math.min(MAX_ZOOM, z)
}

/**
 * The zoom for a cells phase: from `startZoom` (r8's entry for the view, where its window
 * holds at most the shipped cap by construction) zoom out until the cull window holds
 * `target` real cells (`countAt`, which loads the tiles it needs), or `minZoom`. Each step
 * is a multiple of `step`, sized as if the count grew 4× per zoom level (a window's area
 * does), so a city needs a few tile loads rather than one per quarter zoom.
 * Returns the zoom and the window's count there.
 */
export async function findBenchZoom(
  countAt: (zoom: number) => Promise<number>,
  target: number,
  startZoom: number,
  minZoom = 5,
  step = 0.25,
): Promise<{ zoom: number; count: number }> {
  let zoom = startZoom
  let count = await countAt(zoom)
  while (count < target && zoom > minZoom + 1e-9) {
    const out = Math.max(step, Math.ceil(Math.log(target / Math.max(count, 1)) / Math.log(4) / step - 1e-9) * step)
    zoom = Math.max(minZoom, zoom - out)
    count = await countAt(zoom)
  }
  return { zoom, count }
}

/** The browser's family only (no version, no OS) — the most the results file records about it. */
export function browserFamily(userAgent: string, brands: readonly string[] = []): string {
  if (brands.includes('HeadlessChrome') || /HeadlessChrome\//.test(userAgent)) return 'Chromium (headless)'
  if (brands.includes('Microsoft Edge')) return 'Edge'
  if (brands.includes('Google Chrome')) return 'Chrome'
  if (brands.includes('Chromium')) return 'Chromium'
  if (/Edg\//.test(userAgent)) return 'Edge'
  if (/Firefox\//.test(userAgent)) return 'Firefox'
  if (/Chrome\//.test(userAgent)) return 'Chrome'
  if (/Safari\//.test(userAgent)) return 'Safari'
  return 'other'
}
