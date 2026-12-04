import { WHOLE_TIER_COOLDOWN_MS, WHOLE_TIER_MAX_ATTEMPTS, WHOLE_TIER_MOVE_GAP_MS, bookFailure, retryDueAt } from './retryPolicy'
import type { RetryFailure } from './retryPolicy'
import type { LodData, LodEntry } from '../types'
import type { WholeTierState } from './wholeTierStatus'

export type { WholeTierState } from './wholeTierStatus'
export { wholeTierMessage } from './wholeTierStatus'

/**
 * The whole-tier loads behind `useGlobeData`, kept free of React, the DOM and the decode
 * worker (the loader, the clock and the timer are injected) so Node can drive them: which
 * wanted tier to request, and when to ask again for one that failed.
 *
 * Failure policy — "gentle" (owner's ruling 2026-12-02): the bounded-retry machinery of
 * `retryPolicy.ts` (shared with `tileStream.ts`) with the whole tiers' own values — a burst
 * of {@link WHOLE_TIER_MAX_ATTEMPTS} attempts (the first try and one retry after the 2 s
 * backoff), then a rest of {@link WHOLE_TIER_COOLDOWN_MS} (5 min) after the burst's last
 * failure — OR an earlier fresh burst when the user moves the map {@link WHOLE_TIER_MOVE_GAP_MS}
 * (60 s) or more after the burst was spent, if the view moved to still wants the tier (a
 * move sooner starts nothing: a continuous pan costs one burst a minute at most, not one
 * per re-cull bucket — owner's ruling 2026-12-03). "Moved" is a change of the view key the
 * hook hands to {@link WholeTierLoader.want} (`tierPlan.ts` `planMoveKey`: the re-cull
 * bucket of the planned view, so a drag counts once per bucket, not per pixel), judged by
 * {@link isMapMove}; auto-rotate hands no key, so rotation alone never starts a burst (a
 * drag, a wheel zoom or a zoom button stops auto-rotate — `lib/autoRotate.ts`).
 * Unlike a tile, a whole tier always waits out its backoff within a burst — an attempt
 * re-downloads the whole file (never range reads: CLAUDE.md), 31 MB for mid, so a view
 * crossing its band boundary back and forth must not turn into back-to-back downloads. A
 * retry is only ever started for a tier the latest plan (`wholeTiersFor`) still wants; a
 * timer that wakes for a tier the view has left requests nothing.
 *
 * Reporting ({@link failureNotice}): one `console.error` per burst (its first failure of a
 * request the view made). A whole tier that cannot load is a fault the user sees — the view
 * stays on a coarser tier — so it is an error, where one tile is a `console.warn`
 * (`tileStream.ts`), as is a failed optional take-off request. What the user sees is published
 * per tier through `onState` ({@link WholeTierState}) for `DataStatus`.
 */

/** What to do now for a plan, decided by {@link planWholeTierRequests}. */
export interface WholeTierPlan {
  /** Tiers to request now, in plan order. */
  request: string[]
  /** Clock time the next retry of a wanted tier falls due; null when none is waiting. */
  wakeAt: number | null
}

const NONE: { has(lod: string): boolean } = { has: () => false }

/**
 * The whole-tier request / retry decision. Of `wanted` (tier names, the plan), request
 * each that is neither loaded nor in flight and either has never failed, or is granted a
 * fresh burst now (`fresh`: {@link spentBursts} after a {@link isMapMove}), or whose next
 * attempt is due ({@link retryDueAt}: the backoff within a burst, the cool-down after a
 * spent one). `wakeAt` is the earliest due time among the wanted tiers still waiting.
 */
export function planWholeTierRequests(
  wanted: readonly string[],
  loaded: { has(lod: string): boolean },
  inflight: { has(lod: string): boolean },
  failures: ReadonlyMap<string, RetryFailure>,
  now: number,
  maxAttempts: number = WHOLE_TIER_MAX_ATTEMPTS,
  cooldownMs: number = WHOLE_TIER_COOLDOWN_MS,
  fresh: { has(lod: string): boolean } = NONE,
): WholeTierPlan {
  const request: string[] = []
  let wakeAt: number | null = null
  for (const lod of wanted) {
    if (loaded.has(lod) || inflight.has(lod)) continue
    const f = failures.get(lod)
    const due = f && !fresh.has(lod) ? retryDueAt(f, maxAttempts, cooldownMs) : now
    if (due <= now) request.push(lod)
    else wakeAt = wakeAt === null ? due : Math.min(wakeAt, due)
  }
  return { request, wakeAt }
}

/**
 * Whether the view key going from `prev` to `next` is the user moving the map: both are
 * keys of a view the user steers (null: none yet, or auto-rotate — `planMoveKey`) and they
 * differ. The first key after auto-rotate stops is a new baseline, not a move, so rotation
 * alone never counts.
 */
export function isMapMove(prev: string | null, next: string | null): boolean {
  return prev !== null && next !== null && prev !== next
}

/**
 * The wanted tiers whose burst is spent (resting) and was spent `gapMs` or more before
 * `now`: the ones a map move at `now` grants a fresh burst at once. A tier spent more
 * recently gets none (a move at +59 s starts nothing), nor does a tier the view no longer
 * wants — it is not asked for again until a view wants it and its rest ends, or the map
 * moves again while it is wanted and the gap has passed.
 */
export function spentBursts(
  wanted: readonly string[],
  failures: ReadonlyMap<string, RetryFailure>,
  now: number,
  maxAttempts: number = WHOLE_TIER_MAX_ATTEMPTS,
  gapMs: number = WHOLE_TIER_MOVE_GAP_MS,
): Set<string> {
  const out = new Set<string>()
  for (const lod of wanted) {
    const f = failures.get(lod)
    if (f && f.count >= maxAttempts && now - f.lastAt >= gapMs) out.add(lod)
  }
  return out
}

/**
 * The fetch priority of a flight's take-off tier (`tierPlan.ts` `takeoffTier`): below the
 * destination's tiles, which are fetched at the browser's default. It is what decides how the
 * two share the connection (HTTP/2 stream priority on the CDN); the request is posted at
 * take-off all the same, so the decode pool routes the tiles away from the worker that will
 * decode it (`decodePool.ts` `pickSlot`). A browser without fetch priorities ignores it.
 */
export const TAKEOFF_PRIORITY: RequestPriority = 'low'

/** A flight's take-off tier, as the hook hands it to {@link WholeTierLoader.want}. */
export interface TakeoffRequest {
  entry: LodEntry
  /** The flight's id (the store's `flyTarget.id`): one request per id at most. */
  flight: number
}

/**
 * Whether a flight's take-off tier is requested now: once per flight (`flight` is not the
 * last flight it was considered for), not loaded, not in flight, and not resting — a failure
 * record (shared with the planned requests of the same tier) is honoured as the planned
 * requests honour it ({@link retryDueAt}), so a failed take-off request is one attempt of that
 * tier's burst, and a run of searches cannot retry it faster than the policy does. It is never
 * on the retry timer: a failure waits for the next flight, or for a view that wants the tier.
 */
export function takeoffDue(
  lod: string,
  flight: number,
  lastFlight: number | null,
  loaded: { has(lod: string): boolean },
  inflight: { has(lod: string): boolean },
  failures: ReadonlyMap<string, RetryFailure>,
  now: number,
  maxAttempts: number = WHOLE_TIER_MAX_ATTEMPTS,
  cooldownMs: number = WHOLE_TIER_COOLDOWN_MS,
): boolean {
  if (flight === lastFlight || loaded.has(lod) || inflight.has(lod)) return false
  const f = failures.get(lod)
  return !f || retryDueAt(f, maxAttempts, cooldownMs) <= now
}

/**
 * What the loader logs when a request for `lod` fails, at which level — or nothing.
 *   - A flight's take-off tier the plan does not want (`takeoff` and not `wanted`): an optional
 *     prefetch, never on the retry timer ({@link takeoffDue}) — a `console.warn` that says so,
 *     every time (at most once per flight, at the policy's pace). Nothing the view asked for
 *     failed, so it is not an error, and it does not claim a retry that will not happen.
 *   - Any other request: the first such failure of a burst (`errorLogged`: one was already
 *     logged in this burst) is a `console.error` — the view stays on a coarser tier, a fault the
 *     user sees — naming the retry policy; later ones log nothing. A burst opened by a failed
 *     take-off request therefore still reports the first failure of a request the view made.
 */
export function failureNotice(
  lod: string,
  f: { takeoff: boolean; wanted: boolean; errorLogged: boolean },
  maxAttempts: number = WHOLE_TIER_MAX_ATTEMPTS,
  cooldownMs: number = WHOLE_TIER_COOLDOWN_MS,
): { level: 'error' | 'warn'; text: string } | null {
  if (f.takeoff && !f.wanted) {
    return {
      level: 'warn',
      text:
        `LOD "${lod}" (an optional prefetch at a flight's take-off) failed to load; not retried for ` +
        `this flight — asked again by a later flight or when the view needs it`,
    }
  }
  if (f.errorLogged) return null
  return {
    level: 'error',
    text: `LOD "${lod}" failed to load; retrying up to ${maxAttempts} attempts, then again after ${cooldownMs / 1000} s or when the map moves`,
  }
}

export interface WholeTierLoaderOptions {
  maxAttempts?: number
  cooldownMs?: number
  /** Least time between a spent burst and a move-triggered fresh one ({@link WHOLE_TIER_MOVE_GAP_MS}). */
  moveGapMs?: number
  /** Clock (ms); injectable so Node tests need no real waiting. */
  now?: () => number
  setTimer?: (cb: () => void, ms: number) => unknown
  clearTimer?: (id: unknown) => void
  /** Once per burst of a wanted tier ({@link failureNotice}); default `console.error`. */
  report?: (msg: string, err: unknown) => void
  /** A failed optional take-off request ({@link failureNotice}); default `console.warn`. */
  warn?: (msg: string, err: unknown) => void
  /** A tier's {@link WholeTierState} changed (null: cleared). */
  onState?: (lod: string, state: WholeTierState | null) => void
}

/**
 * The stateful shell around {@link planWholeTierRequests}: what is loaded, in flight and
 * failing, the last view key, and the one retry timer. `want` hands it the plan and the
 * view key; `stop` (the hook's cleanup)
 * cancels the timer and makes it ignore late results; `start` resumes. Results are
 * dropped while stopped — not delivered, not booked — so a later `start` asks again.
 *
 * A flight's take-off tier (`want`'s third argument, {@link takeoffDue}) is requested after
 * the plan's tiers, at {@link TAKEOFF_PRIORITY}, and never by the retry timer. If it arrives
 * while a flight is under way ({@link setFlying}) and the plan does not want it, it is held
 * and delivered the moment the flight lands — in the store update that clears the flight, so
 * the landing frame draws it: delivered mid-flight it would replace the overview under the
 * tween and pay its first cull and boundaries on a flight frame, for frames the owner's
 * ruling (2026-12-02, "keep fast landing") already accepts as coarse.
 */
export class WholeTierLoader {
  private readonly loaded = new Set<string>()
  private readonly inflight = new Set<string>()
  private readonly failures = new Map<string, RetryFailure>()
  /** Tiers whose current burst has logged its error ({@link failureNotice}). */
  private readonly errorLogged = new Set<string>()
  /** Take-off tiers that arrived mid-flight, delivered at landing. */
  private readonly held = new Map<string, LodData>()
  private flying = false
  /** The last flight a take-off tier was considered for. */
  private lastTakeoff: number | null = null
  private wanted: readonly LodEntry[] = []
  private viewKey: string | null = null
  private timer: unknown = null
  private active = true
  private readonly load: (entry: LodEntry, priority?: RequestPriority) => Promise<LodData>
  private readonly deliver: (d: LodData) => void
  private readonly maxAttempts: number
  private readonly cooldownMs: number
  private readonly moveGapMs: number
  private readonly now: () => number
  private readonly setTimer: (cb: () => void, ms: number) => unknown
  private readonly clearTimer: (id: unknown) => void
  private readonly report: (msg: string, err: unknown) => void
  private readonly warn: (msg: string, err: unknown) => void
  private readonly onState: (lod: string, state: WholeTierState | null) => void

  constructor(
    load: (entry: LodEntry, priority?: RequestPriority) => Promise<LodData>,
    deliver: (d: LodData) => void,
    opts: WholeTierLoaderOptions = {},
  ) {
    this.load = load
    this.deliver = deliver
    this.maxAttempts = opts.maxAttempts ?? WHOLE_TIER_MAX_ATTEMPTS
    this.cooldownMs = opts.cooldownMs ?? WHOLE_TIER_COOLDOWN_MS
    this.moveGapMs = opts.moveGapMs ?? WHOLE_TIER_MOVE_GAP_MS
    this.now = opts.now ?? Date.now
    this.setTimer = opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms))
    this.clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>))
    this.report = opts.report ?? ((msg, err) => console.error(msg, err))
    this.warn = opts.warn ?? ((msg, err) => console.warn(msg, err))
    this.onState = opts.onState ?? (() => {})
  }

  /**
   * The plan (`wholeTiersFor`, coarsest first) and the key of the view it is for
   * (`planMoveKey`; null under auto-rotate or when unknown): request what is due — and,
   * when the key change is a map move ({@link isMapMove}), every wanted tier whose burst
   * was spent at least the move gap ago ({@link spentBursts}) — and arm the timer for the rest.
   * Then a flight's take-off tier (`tierPlan.ts` `takeoffTier`; null when none), if
   * {@link takeoffDue}: after the plan's requests, at {@link TAKEOFF_PRIORITY}.
   */
  want(entries: readonly LodEntry[], viewKey: string | null = null, takeoff: TakeoffRequest | null = null): void {
    const moved = isMapMove(this.viewKey, viewKey)
    this.viewKey = viewKey
    this.wanted = entries
    for (const e of entries) this.release(e.lod)
    this.pump(moved ? spentBursts(entries.map((e) => e.lod), this.failures, this.now(), this.maxAttempts, this.moveGapMs) : NONE)
    if (!takeoff || !this.active) return
    const { entry, flight } = takeoff
    const due = takeoffDue(entry.lod, flight, this.lastTakeoff, this.loaded, this.inflight, this.failures, this.now(), this.maxAttempts, this.cooldownMs)
    this.lastTakeoff = flight
    if (due) this.fetch(entry, TAKEOFF_PRIORITY)
  }

  /**
   * Whether a flight is under way (the store's `flyTarget` is set). Called synchronously from
   * the store update that changes it, so a take-off tier held through the flight is delivered
   * in the update that lands it.
   */
  setFlying(on: boolean): void {
    this.flying = on
    if (!on) for (const lod of [...this.held.keys()]) this.release(lod)
  }

  /** Resume after {@link stop} (a StrictMode re-mount): re-plan with the last plan. */
  start(): void {
    this.active = true
    this.pump()
  }

  /** Cancel the retry timer and ignore every result that arrives until {@link start}. */
  stop(): void {
    this.active = false
    this.disarm()
  }

  /** Failed attempts in `lod`'s current burst (0 once it loads). */
  failureCount(lod: string): number {
    return this.failures.get(lod)?.count ?? 0
  }

  /** Whether a retry timer is pending. */
  get armed(): boolean {
    return this.timer !== null
  }

  private disarm(): void {
    if (this.timer !== null) this.clearTimer(this.timer)
    this.timer = null
  }

  private pump(fresh: { has(lod: string): boolean } = NONE): void {
    this.disarm()
    if (!this.active) return
    const now = this.now()
    const plan = planWholeTierRequests(
      this.wanted.map((e) => e.lod),
      this.loaded,
      this.inflight,
      this.failures,
      now,
      this.maxAttempts,
      this.cooldownMs,
      fresh,
    )
    for (const lod of plan.request) this.fetch(this.wanted.find((e) => e.lod === lod)!)
    if (plan.wakeAt !== null) {
      this.timer = this.setTimer(() => {
        this.timer = null
        this.pump()
      }, plan.wakeAt - now)
    }
  }

  /** Deliver a held take-off tier (a no-op when none is held, or while stopped). */
  private release(lod: string): void {
    const d = this.held.get(lod)
    if (!d || !this.active) return
    this.held.delete(lod)
    this.deliver(d)
  }

  /** Request one tier; `priority` set only for a take-off tier, which may be held while flying. */
  private fetch(entry: LodEntry, priority?: RequestPriority): void {
    const { lod } = entry
    const startedAt = this.now()
    this.inflight.add(lod)
    if (this.failures.has(lod)) this.onState(lod, 'retrying')
    const load = priority ? this.load(entry, priority) : this.load(entry)
    load.then(
      (d) => {
        this.inflight.delete(lod)
        if (!this.active) return
        const failed = this.failures.delete(lod)
        this.errorLogged.delete(lod)
        this.loaded.add(lod)
        if (failed) this.onState(lod, null)
        if (priority && this.flying && !this.wanted.some((e) => e.lod === lod)) this.held.set(lod, d)
        else this.deliver(d)
      },
      (err: unknown) => {
        this.inflight.delete(lod)
        if (!this.active) return
        const f = bookFailure(this.failures.get(lod), startedAt, this.now(), this.maxAttempts, this.cooldownMs)
        this.failures.set(lod, f)
        if (f.count === 1) this.errorLogged.delete(lod) // a new burst
        const notice = failureNotice(
          lod,
          // `priority` is passed for a take-off request only (`want`).
          { takeoff: priority !== undefined, wanted: this.wanted.some((e) => e.lod === lod), errorLogged: this.errorLogged.has(lod) },
          this.maxAttempts,
          this.cooldownMs,
        )
        if (notice?.level === 'error') {
          this.errorLogged.add(lod)
          this.report(notice.text, err)
        } else if (notice) this.warn(notice.text, err)
        this.onState(lod, f.count < this.maxAttempts ? 'retrying' : 'failed')
        this.pump()
      },
    )
  }
}
