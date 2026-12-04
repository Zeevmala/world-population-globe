import type { Canvas } from './footprint.ts'
import { cullKeyFor, selectActive } from './lod.ts'
import type { TileCoverage } from './lod.ts'
import { tierEntry, wantedIndex } from './tierBands.ts'
import type { GlobeViewState, LodData, LodEntry, Manifest, TileSet } from '../types'

/**
 * Warming the next tier in idle time — the decisions, kept pure (the hook, `useTierWarm`, only
 * schedules them).
 *
 * Entering a culled tier costs its first frame the tier's unit vectors (12 B a cell, ~50 ms
 * for mid's 2 M cells in Node), the cull over all of them, a boundary for every culled cell
 * that the session's cache does not hold (`h3-js` `cellToBoundary`, the bulk of it), and the
 * data container (geometry + densities): ~150–250 ms of JS in one frame at the r5 → mid
 * threshold. All of it depends only on the tier's data and the cull key of the view the swap
 * happens at, and the camera zooms about the view centre (GlobeView: no `around` zoom), so
 * while the view sits just below the next tier's threshold that key is known: the view's own
 * centre at the threshold zoom. So the work is done ahead, in slices of idle time, and the
 * swap frame finds the cull and its container ready and only uploads.
 *
 * Rules:
 *  - **What** ({@link planWarm}): the tier above the one the view wants, when the zoom is within
 *    {@link WARM_MARGIN} below its threshold for this latitude and canvas, and only if the tier
 *    selection itself ({@link selectActive}) would draw that tier at the threshold — a whole tier
 *    already loaded, a tiled tier whose published tiles cover that view. Data is never fetched
 *    for it: a tier with nothing decoded is not warmed. Nothing during a flight.
 *  - **Cancel** ({@link sameTarget}): the work in hand continues while the plan names the same
 *    data object and the same cull key; any other plan — the zoom leaves the margin, a pan
 *    moves the threshold view to another cull window, a tile merge replaces the data — drops
 *    it and its result.
 *  - **Budget** ({@link runSlice}): ≤ {@link SLICE_BUDGET_MS} of work per idle slice.
 *  - **Memory** ({@link WarmSlot}): one target at a time — one tier's cull for one window
 *    (≤ `lod.ts` MAX_RENDERED_CELLS indices, 4 B each) and its container (≤ ~20 MB at the cap:
 *    ~14 float64 + 12 uint32 a hexagon, + 4 B of density), dropped when the plan changes. The
 *    tier's unit vectors are cached per tier object by `lod.ts` as they always were (the tier's
 *    first cull builds them anyway), and boundaries go into the session's fixed-size cache.
 *  - **Use** ({@link WarmSlot.peek}): the layer hook draws the warmed cull only when its data
 *    object and key are exactly the swap frame's; anything else is recomputed as before. The
 *    result is the one-shot path's, value for value (`tierWarm.test.ts`).
 */

/** How far below the next tier's threshold (in zoom) the warming starts. ≤ `tierPlan.ts` PREFETCH_LEAD, so a whole tier is loading by then. */
export const WARM_MARGIN = 0.5

/** Most work one idle slice may do, ms. */
export const SLICE_BUDGET_MS = 8

/** Longest a warming slice waits for idle time before it runs anyway (`requestIdleCallback`'s `timeout`), ms. */
export const WARM_IDLE_TIMEOUT_MS = 250

/** Cells each loop does between pauses (each pause is where a slice may stop). */
export interface WarmChunks {
  /** Unit vectors and the window scan: a few ns a cell. */
  cells: number
  /** Boundaries: a cache miss is an h3-js `cellToBoundary` (~2–4 µs). */
  rings: number
  /** Densities: ~70 ns a cell. */
  densities: number
}

/** Chunks of ≲ 0.5 ms each in Node on the committed data, so a slice ends close to its budget. */
export const WARM_CHUNKS: WarmChunks = { cells: 16_384, rings: 128, densities: 8_192 }

/** What to warm: a tier's data, the view the swap is expected at, and that view's cull key. */
export interface WarmTarget {
  lod: string
  data: LodData
  /** The view centre at the tier's threshold zoom. */
  view: GlobeViewState
  /** The canvas the cull runs on (the real one; selection reads the settled one). */
  canvas: Canvas
  /** `lod.ts` `cullKeyFor(data, view, canvas)`. */
  key: string
}

/**
 * The view the next tier would be entered at, if the camera is within {@link WARM_MARGIN} below
 * its threshold: the camera's centre at that tier's threshold zoom (`tierBands.ts` `tierEntry`,
 * for this latitude and selection canvas). Null at the finest tier, or outside the margin.
 * Cheap (cached thresholds): the layer hook calls it on every render.
 */
export function warmView(
  view: GlobeViewState,
  selectionCanvas: Canvas,
  lods: readonly LodEntry[],
  activeLod: string | null | undefined,
): { index: number; view: GlobeViewState } | null {
  if (lods.length < 2) return null
  const next = wantedIndex(view, selectionCanvas, lods, activeLod) + 1
  if (next >= lods.length) return null
  const entry = tierEntry(lods, next, view.latitude, selectionCanvas)
  if (!(view.zoom < entry && view.zoom >= entry - WARM_MARGIN)) return null
  return { index: next, view: { ...view, zoom: entry } }
}

/**
 * What to warm for this view, or null (see the rules above). `covers` is the layer hook's
 * tile-coverage test, so a tiled tier is warmed only when selection would draw it.
 */
export function planWarm(
  view: GlobeViewState,
  canvas: Canvas,
  selectionCanvas: Canvas,
  manifest: Manifest | null,
  loaded: Record<string, LodData>,
  tiles: Record<string, TileSet>,
  activeLod: string | null | undefined,
  covers: TileCoverage,
  flying: boolean,
): WarmTarget | null {
  if (!manifest || flying) return null
  const at = warmView(view, selectionCanvas, manifest.lods, activeLod)
  if (!at) return null
  const lod = manifest.lods[at.index].lod
  const sel = selectActive(at.view, selectionCanvas, manifest, loaded, tiles, activeLod, covers)
  if (sel.entry?.lod !== lod || !sel.data) return null
  return { lod, data: sel.data, view: at.view, canvas, key: cullKeyFor(sel.data, at.view, canvas) }
}

/** Is `b` the same work as `a`? (Same data object, same cull key — both null counts.) */
export function sameTarget(a: Pick<WarmTarget, 'data' | 'key'> | null, b: Pick<WarmTarget, 'data' | 'key'> | null): boolean {
  if (!a || !b) return a === b
  return a.data === b.data && a.key === b.key
}

export interface SliceResult<R> {
  done: boolean
  value?: R
  /** Steps run in this slice. */
  steps: number
  /** Time the slice took, by `now`. */
  ms: number
}

/**
 * Run steps of `job` for one slice of at most `budgetMs`: at least one step (so the work always
 * advances), then another only while the time so far plus twice the longest step seen in this
 * slice still fits the budget — one step's worth of headroom, since steps are not all alike (a
 * boundary-cache miss costs ~2–4 µs, a hit far less). A step is a chunk of {@link WARM_CHUNKS}
 * (≲ 0.5 ms in Node on the committed data). What no slicing bounds: a garbage collection that
 * lands in a slice.
 */
export function runSlice<R>(job: Iterator<void, R>, now: () => number, budgetMs: number): SliceResult<R> {
  const t0 = now()
  let longest = 0
  let steps = 0
  let last = t0
  for (;;) {
    const r = job.next()
    steps++
    const t = now()
    longest = Math.max(longest, t - last)
    last = t
    if (r.done) return { done: true, value: r.value, steps, ms: t - t0 }
    if (t - t0 + 2 * longest > budgetMs) return { done: false, steps, ms: t - t0 }
  }
}

/**
 * The one piece of warm work in hand and its result — at most one target (one tier, one cull
 * window) at a time: {@link start} drops whatever was there. The layer hook reads it with
 * {@link peek}; the warming hook advances it with {@link step}.
 */
export class WarmSlot<R> {
  private target: Pick<WarmTarget, 'data' | 'key' | 'lod'> | null = null
  private job: Iterator<void, R> | null = null
  private result: R | null = null
  /** Slices run on the current target. */
  slices = 0
  /** Results handed out by {@link peek} (React may ask twice for one swap in development). */
  used = 0

  /** Is this the target in hand (null: is the slot empty)? */
  holds(target: Pick<WarmTarget, 'data' | 'key'> | null): boolean {
    return sameTarget(this.target, target)
  }

  /** Begin `job` for `target`, dropping the previous target, its work and its result. */
  start(target: Pick<WarmTarget, 'data' | 'key' | 'lod'>, job: Iterator<void, R>): void {
    this.target = target
    this.job = job
    this.result = null
    this.slices = 0
  }

  /** Drop everything. */
  clear(): void {
    this.target = null
    this.job = null
    this.result = null
    this.slices = 0
  }

  /** Advance the work by one slice; true once the result is ready (or there is no work). */
  step(now: () => number, budgetMs: number = SLICE_BUDGET_MS): boolean {
    if (!this.job) return true
    const r = runSlice(this.job, now, budgetMs)
    this.slices++
    if (!r.done) return false
    this.result = r.value as R
    this.job = null
    return true
  }

  /** The warmed result for exactly this data object and cull key, once complete; else null. */
  peek(data: LodData | undefined, key: string): R | null {
    if (!data || !this.result || !this.target) return null
    if (this.target.data !== data || this.target.key !== key) return null
    this.used++
    return this.result
  }

  /** For the dev handle and the QA script: what is in hand. */
  get state(): { lod: string | null; key: string | null; status: 'empty' | 'warming' | 'ready'; slices: number; used: number } {
    return {
      lod: this.target?.lod ?? null,
      key: this.target?.key ?? null,
      status: !this.target ? 'empty' : this.result ? 'ready' : 'warming',
      slices: this.slices,
      used: this.used,
    }
  }
}
