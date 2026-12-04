import { useEffect } from 'react'
import { shownBasemap } from '../lib/basemap'
import {
  DETAIL_INDEX_PATH,
  DETAIL_MAX_HELD,
  DETAIL_PX,
  cellsInView,
  detailPath,
  detailToEvict,
  detailToFetch,
  parseDetailIndex,
} from '../lib/reliefDetail'
import { useGlobeStore } from '../store/useGlobeStore'
import { BASE } from './load'

/**
 * Session state of the detail level, shared by every caller (StrictMode runs effects twice):
 * the index (which cells exist), the cells in flight, the ones that failed (never asked again —
 * the globe relief stays there), and when each held cell was last wanted (the eviction order).
 */
let index: ReadonlySet<string> | null | 'failed' = null
let indexInFlight = false
const pending = new Set<string>()
const failed = new Set<string>()
const lastWanted = new Map<string, number>()
let clock = 0
/** The plan of every mounted hook: an index load that settles re-plans the live ones only. */
const liveRuns = new Set<() => void>()

/** How long an evicted cell's ImageBitmap is kept before `close()`: the frame that drops its layer has drawn. */
const CLOSE_AFTER_MS = 1000

/** One cell, fetched whole (a plain GET) and decoded; its size is checked against the grid. */
async function fetchCell(key: string): Promise<ImageBitmap> {
  const res = await fetch(`${BASE}${detailPath(key)}`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const image = await createImageBitmap(await res.blob())
  if (image.width !== DETAIL_PX || image.height !== DETAIL_PX) {
    image.close()
    throw new Error(`expected ${DETAIL_PX}×${DETAIL_PX}, got ${image.width}×${image.height}`)
  }
  return image
}

/**
 * Hold a fetched cell, then drop cells beyond the budget (DETAIL_MAX_HELD; 13 for one arrival when a cell in flight lands on a full, all-wanted set): the
 * least recently wanted out of view first, then in view but not wanted (`detailToEvict`).
 */
function hold(key: string, image: ImageBitmap): void {
  const s = useGlobeStore.getState()
  const next = new Map(s.reliefDetail)
  next.set(key, image)
  lastWanted.set(key, lastWanted.get(key) ?? ++clock)
  const order = [...next.keys()].sort((a, b) => (lastWanted.get(a) ?? 0) - (lastWanted.get(b) ?? 0))
  const inView = cellsInView(s.viewState, s.canvas)
  const cells = typeof index === 'object' ? index : null
  const wanted = new Set(inView.filter((k) => cells?.has(k)).slice(0, DETAIL_MAX_HELD))
  wanted.add(key)
  const evicted = detailToEvict(order, new Set(inView), wanted)
  const closing: ImageBitmap[] = []
  for (const k of evicted) {
    closing.push(next.get(k)!)
    next.delete(k)
  }
  s.setReliefDetail(next)
  if (closing.length) setTimeout(() => closing.forEach((b) => b.close()), CLOSE_AFTER_MS)
}

/**
 * The relief's detail level (`lib/reliefDetail.ts`): on every camera, canvas or basemap change,
 * ask the pure plan what to fetch — nothing below zoom 6.5, off the relief (so never before the
 * overview has painted), or on a device that cannot take a 512 px texture; else the index once,
 * then the in-view cells that exist. A failure is a `console.warn` and leaves the globe relief
 * (the user asked for nothing that is missing); that cell, or the whole level if the index
 * failed, is not asked again this session. `maxTextureSize` is null until the GPU device exists.
 */
export function useReliefDetail(maxTextureSize: number | null): void {
  useEffect(() => {
    // Set on cleanup: nothing settles into a dead effect's plan (StrictMode's second mount, a
    // device change) — the live one has its own subscription and is in `liveRuns`.
    let disposed = false
    const run = (): void => {
      if (disposed) return
      const s = useGlobeStore.getState()
      const plan = detailToFetch({
        view: s.viewState,
        canvas: s.canvas,
        shown: shownBasemap(s.basemap),
        maxTextureSize,
        index,
        held: s.reliefDetail,
        pending,
        failed,
      })
      for (const k of plan.wanted) lastWanted.set(k, ++clock)
      if (plan.loadIndex && !indexInFlight) {
        indexInFlight = true
        fetch(`${BASE}${DETAIL_INDEX_PATH}`)
          .then((res) => {
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            return res.json()
          })
          .then((json: unknown) => parseDetailIndex(json))
          .then(
            (cells) => {
              index = cells
            },
            (err: unknown) => {
              index = 'failed'
              console.warn(`relief detail index ${DETAIL_INDEX_PATH} failed to load: ${err instanceof Error ? err.message : String(err)}`)
            },
          )
          .finally(() => {
            indexInFlight = false
            // Not `run()`: this effect may have been cleaned up (StrictMode remounts) while the
            // index loaded, and the live hook would otherwise wait for the next camera move.
            liveRuns.forEach((r) => r())
          })
      }
      for (const key of plan.fetch) {
        pending.add(key)
        fetchCell(key).then(
          (image) => {
            pending.delete(key)
            hold(key, image)
          },
          (err: unknown) => {
            pending.delete(key)
            failed.add(key)
            console.warn(`relief detail ${detailPath(key)} failed to load: ${err instanceof Error ? err.message : String(err)}`)
          },
        )
      }
    }
    liveRuns.add(run)
    run()
    const unsubscribe = useGlobeStore.subscribe((s, prev) => {
      if (s.viewState !== prev.viewState || s.canvas !== prev.canvas || s.basemap !== prev.basemap) run()
    })
    return () => {
      disposed = true
      liveRuns.delete(run)
      unsubscribe()
    }
  }, [maxTextureSize])
}
