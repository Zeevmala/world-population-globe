import { concatPacked, h3Column } from './h3Column'
import { RETRY_COOLDOWN_MS, RETRY_MAX_ATTEMPTS, bookFailure, retryDelayMs, retryEligible } from './retryPolicy'
import type { RetryFailure } from './retryPolicy'
import type { LodData, TileIndex, TileSet } from '../types'

/**
 * The tile bookkeeping of one tiled tier behind `useTileStreaming`, kept free of React, the DOM and
 * the decode worker (the loader is injected) so Node can test it: tile selection,
 * LRU eviction, in-flight dedupe, the merge, and bounded retry of failed tiles.
 *
 * Failure policy: the visible tiles are awaited with `allSettled`, so one failed fetch
 * no longer rejects the lot — the tiles that did load are merged and published. A
 * failed tile is retried (on a backoff timer, and on any later view that wants it) up
 * to {@link TILE_MAX_ATTEMPTS} attempts — one burst — then left alone for
 * {@link TILE_RETRY_COOLDOWN_MS} after its last failure, after which it is eligible for
 * a fresh burst. So a dead tile costs at most 3 requests per cool-down, never a tight
 * loop, and a short outage cannot leave a permanent hole: the tile comes back once the
 * network does. A successful load clears the tile's record entirely, and a record older
 * than the cool-down is stale: the next failure starts a fresh burst (full budget, one
 * warning) rather than resuming a burst that ended long ago.
 *
 * Eviction protects the *current* view — the visible set of the latest `loadVisible`
 * call — whoever triggers it, so a late tile from an abandoned run can never evict a
 * tile the current view just loaded (that tile would have no failure record, so no
 * retry timer would ever bring it back).
 */

/** A cached tile's columns. `h3` stays packed so merging is a typed-array copy. */
export interface TileCols {
  h3: BigUint64Array
  population: Float32Array
  lng: Float32Array
  lat: Float32Array
}

/** Fetch + decode one tile file (path relative to the data base URL). */
export type LoadTile = (file: string) => Promise<TileCols>

export const TILE_CACHE_MAX = 64

/** Failed attempts in one burst, after which a tile rests for the cool-down (`retryPolicy.ts`). */
export const TILE_MAX_ATTEMPTS = RETRY_MAX_ATTEMPTS

/** Rest after a burst's last failure before the tile may be tried again (`retryPolicy.ts`). */
export const TILE_RETRY_COOLDOWN_MS = RETRY_COOLDOWN_MS

/** Failure record of one tile; deleted when the tile loads. */
export type TileFailure = RetryFailure

/**
 * Whether a tile with failure record `f` may be requested at `now`: no record, still
 * within its burst budget, or past the cool-down after a spent burst. A tile, unlike a
 * whole tier, is not held to its backoff when a view asks for it again: it is ~32 KB.
 */
export const tileEligible = retryEligible

export { retryDelayMs }

/** `parent → file` for the whole index, built once (not a 12,761-tile scan per tile). */
export function tileFiles(idx: TileIndex): Map<string, string> {
  return new Map(idx.tiles.map((t) => [t.parent, t.file]))
}

/**
 * Of `candidates`, the parents worth requesting: those that exist in the index
 * (ocean parents have no tile) and are not resting after a spent burst.
 */
export function selectTiles(
  candidates: readonly string[],
  files: ReadonlyMap<string, string>,
  failures: ReadonlyMap<string, TileFailure>,
  now: number,
  maxAttempts: number = TILE_MAX_ATTEMPTS,
  cooldownMs: number = TILE_RETRY_COOLDOWN_MS,
): string[] {
  return candidates.filter((p) => files.has(p) && tileEligible(failures.get(p), now, maxAttempts, cooldownMs))
}

/** Evict least-recently-used tiles past `max`, never one in `protect` (visible). */
export function evictLru(
  cache: Map<string, TileCols>,
  protect: { has(key: string): boolean },
  max: number = TILE_CACHE_MAX,
): void {
  while (cache.size > max) {
    let victim: string | undefined
    for (const key of cache.keys()) {
      if (!protect.has(key)) {
        victim = key
        break
      }
    }
    if (victim === undefined) break // everything left is currently visible
    cache.delete(victim)
  }
}

/** Concatenate the cached tiles `parents` (all resident) into one columnar tier named `lod`. */
export function mergeTiles(
  parents: readonly string[],
  cache: ReadonlyMap<string, TileCols>,
  idx: TileIndex,
  lod: string,
): LodData {
  let total = 0
  for (const p of parents) total += cache.get(p)!.population.length
  const population = new Float32Array(total)
  const lng = new Float32Array(total)
  const lat = new Float32Array(total)
  let off = 0
  for (const p of parents) {
    const t = cache.get(p)!
    population.set(t.population, off)
    lng.set(t.lng, off)
    lat.set(t.lat, off)
    off += t.population.length
  }
  // Every column is a typed-array `set()` — the old merge copied H3 strings one at a
  // time, on the main thread, on every view-key change.
  const h3 = h3Column(concatPacked(parents.map((p) => cache.get(p)!.h3), total))
  return {
    lod,
    h3Res: idx.h3Res,
    approxKm: idx.approxKm,
    h3,
    population,
    lng,
    lat,
    maxPopulation: idx.maxPopulation,
  }
}

/**
 * Whether a view whose resident visible tiles are `loaded` needs a new merge, given the
 * parents of the merge being drawn (`published`; null if none): yes if a loaded tile is
 * missing from it, or if it holds more than twice as many tiles (a zoom-in shrank the
 * set: drop the cells no view on this key can show). Otherwise the drawn merge is a
 * superset and is kept — a pan back and forth across a parent boundary, or a zoom-in by a
 * step, re-merges nothing. Every merge is a new tier object, which the cull then pays
 * 12 B/cell of unit vectors for (`lod.ts`), so merging only when the set really grows or
 * halves is what bounds that churn.
 */
export function needsMerge(published: readonly string[] | null, loaded: readonly string[]): boolean {
  if (!published) return true
  if (published.length > 2 * loaded.length) return true
  const have = new Set(published)
  return loaded.some((p) => !have.has(p))
}

/** Outcome of one visible-set load. */
export interface VisibleLoad {
  /**
   * The merged tier of every visible tile that is resident; null if none is, or if the
   * merge was skipped (`merged: false`).
   */
  data: LodData | null
  /** The visible parents that are resident, in merge order. */
  loaded: string[]
  /**
   * False when the caller's published merge (`loadVisible`'s `published`) already holds
   * every loaded tile and is not more than twice their number ({@link needsMerge}), so
   * no new tier was built: the caller keeps drawing what it has.
   */
  merged: boolean
  /** Parents that failed this time and are still within their burst budget. */
  failed: string[]
  /**
   * When to load again (ms): the backoff for `failed`, else the time until the first
   * resting candidate's cool-down ends; null when every candidate is resident.
   */
  retryInMs: number | null
}

export interface TileStreamOptions {
  /** Tier name the merged data carries (the manifest entry's `lod`); default `r<h3Res>`. */
  lod?: string
  maxTiles?: number
  maxAttempts?: number
  cooldownMs?: number
  /** Clock (ms) for the cool-down; injectable so Node tests need no real waiting. */
  now?: () => number
  warn?: (msg: string, err: unknown) => void
}

/**
 * The tile cache plus its in-flight and failure bookkeeping, for one tile index.
 * Lives as long as the hook that owns it; the loader does the network + decode.
 */
export class TileStream {
  readonly lod: string
  readonly idx: TileIndex
  readonly files: Map<string, string>
  readonly cache = new Map<string, TileCols>()
  private readonly inflight = new Map<string, Promise<TileCols>>()
  private readonly failures = new Map<string, TileFailure>()
  /** The current view's visible set: the `wanted` of the latest `loadVisible` call. */
  private visible: ReadonlySet<string> = new Set()
  private readonly maxTiles: number
  private readonly maxAttempts: number
  private readonly cooldownMs: number
  private readonly now: () => number
  private readonly warn: (msg: string, err: unknown) => void
  private readonly load: LoadTile

  constructor(idx: TileIndex, load: LoadTile, opts: TileStreamOptions = {}) {
    this.idx = idx
    this.lod = opts.lod ?? `r${idx.h3Res}`
    this.load = load
    this.files = tileFiles(idx)
    this.maxTiles = opts.maxTiles ?? TILE_CACHE_MAX
    this.maxAttempts = opts.maxAttempts ?? TILE_MAX_ATTEMPTS
    this.cooldownMs = opts.cooldownMs ?? TILE_RETRY_COOLDOWN_MS
    this.now = opts.now ?? Date.now
    this.warn = opts.warn ?? ((msg, err) => console.warn(msg, err))
  }

  get parentRes(): number {
    return this.idx.parentRes
  }

  /** Failed attempts in `p`'s current burst (reset when it loads). */
  failureCount(p: string): number {
    return this.failures.get(p)?.count ?? 0
  }

  /** Requests currently in flight. */
  get inflightCount(): number {
    return this.inflight.size
  }

  /** Of `candidates`, those in the index and not resting after a spent burst. */
  select(candidates: readonly string[]): string[] {
    return selectTiles(candidates, this.files, this.failures, this.now(), this.maxAttempts, this.cooldownMs)
  }

  /** One network+decode per parent at a time; the failure is booked once per attempt. */
  private fetchTile(p: string): Promise<TileCols> {
    const pending = this.inflight.get(p)
    if (pending) return pending
    const startedAt = this.now()
    const job = this.load(this.files.get(p)!)
      .then(
        (cols) => {
          this.failures.delete(p)
          return cols
        },
        (err: unknown) => {
          // A spent burst being tried again, or a partial one gone stale, starts a new
          // burst (`bookFailure`). The record cannot change while this attempt is in
          // flight (one per tile).
          const f = bookFailure(this.failures.get(p), startedAt, this.now(), this.maxAttempts, this.cooldownMs)
          this.failures.set(p, f)
          const n = f.count
          // One warning per burst: the first failure says what will happen next; the
          // follow-up attempts of the same burst stay quiet.
          if (n === 1) {
            this.warn(
              `${this.lod} tile ${p} failed to load; retrying up to ${this.maxAttempts} attempts, then again after ${this.cooldownMs / 1000} s`,
              err,
            )
          }
          throw err
        },
      )
      .finally(() => this.inflight.delete(p))
    this.inflight.set(p, job)
    return job
  }

  /**
   * Make `p` resident: bump LRU recency on a hit, else fetch (deduped) and insert,
   * evicting LRU tiles that are neither in `protect` nor in the current view's visible
   * set — read when the tile arrives, not when it was requested, so a load that
   * outlived its view cannot evict the view that replaced it. Rejects if the fetch fails.
   */
  async ensure(p: string, protect: ReadonlySet<string>): Promise<void> {
    const hit = this.cache.get(p)
    if (hit) {
      this.cache.delete(p)
      this.cache.set(p, hit)
      return
    }
    const cols = await this.fetchTile(p)
    this.cache.set(p, cols)
    const visible = this.visible
    evictLru(this.cache, { has: (k) => visible.has(k) || protect.has(k) }, this.maxTiles)
  }

  /**
   * Load the visible `candidates` and merge whatever loaded — never rejects. With
   * `published` (the parents of the merge the caller is drawing), the merge is skipped
   * when that one will do ({@link needsMerge}).
   */
  async loadVisible(candidates: readonly string[], published?: readonly string[] | null): Promise<VisibleLoad> {
    const wanted = this.select(candidates)
    // This call is now the current view: every later eviction protects its set, and
    // its own loads add no protection of their own (once a newer view takes over they
    // are stale, and must not pin this set against it).
    this.visible = new Set(wanted)
    const none: ReadonlySet<string> = new Set()
    const settled = await Promise.allSettled(wanted.map((p) => this.ensure(p, none)))
    const loaded = wanted.filter((p) => this.cache.has(p))
    const failed = wanted.filter(
      (p, i) => settled[i].status === 'rejected' && this.failureCount(p) < this.maxAttempts,
    )
    const worst = failed.reduce((m, p) => Math.max(m, this.failureCount(p)), 0)
    let retryInMs: number | null = failed.length ? retryDelayMs(worst) : null
    if (retryInMs === null) {
      // Nothing in a burst: wake when the first resting candidate may be tried again,
      // so a view that still shows a hole heals without needing a camera move.
      const now = this.now()
      for (const p of candidates) {
        const f = this.failures.get(p)
        if (!f || this.cache.has(p) || tileEligible(f, now, this.maxAttempts, this.cooldownMs)) continue
        const wait = f.lastAt + this.cooldownMs - now
        retryInMs = retryInMs === null ? wait : Math.min(retryInMs, wait)
      }
    }
    const merged = published === undefined || needsMerge(published, loaded)
    return {
      data: merged && loaded.length ? mergeTiles(loaded, this.cache, this.idx, this.lod) : null,
      loaded,
      merged,
      failed,
      retryInMs,
    }
  }

  /** Warm the cache with `candidates` (no merge), never evicting `protect` — never rejects. */
  async prefetch(candidates: readonly string[], protect: ReadonlySet<string>): Promise<void> {
    await Promise.allSettled(this.select(candidates).map((p) => this.ensure(p, protect)))
  }
}

/**
 * What a stream serving a key publishes before its load, given what it has published
 * (`published`): a `loading` copy of the drawn set when some wanted tile must be fetched
 * (`fetching`), else nothing (null) — nothing to fetch, or it already says `loading`. A
 * `failed` set (no index) is not carried over: it has nothing to draw.
 */
export function loadingTileSet(
  published: TileSet | null,
  lod: string,
  parentRes: number,
  fetching: boolean,
): TileSet | null {
  const prev = published?.status === 'failed' ? null : published
  if (!fetching || prev?.status === 'loading') return null
  return {
    ...(prev ?? { lod, parentRes, key: '', settled: new Set<string>(), data: null, parents: [] }),
    status: 'loading',
  }
}

/**
 * What a stream publishes once the load of `key` (visible parents `visible`, outcome
 * `res`) has settled, given what it has published (`published` — possibly the `loading`
 * set {@link loadingTileSet} put up for this very load): a `ready` set for `key`, or null
 * when the published set already is exactly that (`ready`, same key, same merge) — a
 * retry that failed again would otherwise only re-render. The comparison is against what
 * is published NOW, not what was published before the load: a same-key retry that put up
 * `loading` and failed again must still publish `ready`, or the set says `loading` until
 * the next retry (up to a cool-down) for a load that has settled.
 */
export function settledTileSet(
  published: TileSet | null,
  lod: string,
  parentRes: number,
  key: string,
  visible: readonly string[],
  res: Pick<VisibleLoad, 'data' | 'loaded' | 'merged'>,
): TileSet | null {
  const prev = published?.status === 'failed' ? null : published
  const data = res.merged ? res.data : (prev?.data ?? null)
  const parents = res.merged ? res.loaded : (prev?.parents ?? [])
  if (prev && prev.status === 'ready' && prev.key === key && prev.data === data) return null
  return { lod, parentRes, status: 'ready', key, settled: new Set(visible), data, parents }
}
