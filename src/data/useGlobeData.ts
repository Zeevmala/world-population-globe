import { useEffect, useRef } from 'react'
import { loadLod, loadManifest } from './load'
import { WholeTierLoader } from './wholeTiers'
import { warmOneBand } from '../lib/tierBands'
import { planMoveKey, planView, takeoffTier, wholeTiersFor } from '../lib/tierPlan'
import { useGlobeStore } from '../store/useGlobeStore'

/**
 * Drives data loading: fetches the manifest + the coarsest tier on mount, then requests
 * each finer whole tier when the view the loader plans for — the camera, or the
 * destination of a flight under way — reaches its band or comes within the prefetch lead
 * of it, plus an interim tier under a whole tier that has not arrived
 * ({@link wholeTiersFor}). The finer whole tiers go through a {@link WholeTierLoader}: it
 * dedupes in-flight loads (incl. React 19 StrictMode double-invoke) and asks again for a
 * tier that failed — one retry, then after a rest or as soon as the user moves the map,
 * and only while the plan still wants it — and publishes a failing tier's state for
 * `DataStatus`. A search flight also asks it, once, for the coarsest whole tier finer than
 * the overview ({@link takeoffTier}), at low priority and held until the flight lands.
 */
export function useGlobeData(): void {
  const setManifest = useGlobeStore((s) => s.setManifest)
  const addData = useGlobeStore((s) => s.addData)
  const setStatus = useGlobeStore((s) => s.setStatus)
  const setError = useGlobeStore((s) => s.setError)
  const setWholeTierState = useGlobeStore((s) => s.setWholeTierState)
  const manifest = useGlobeStore((s) => s.manifest)
  // The plan as a primitive (tier names), so this hook's host re-renders when the plan
  // changes, not on every camera frame.
  const plan = useGlobeStore((s) =>
    wholeTiersFor(planView(s.viewState, s.flyTarget), s.selectionCanvas, s.manifest, s.data)
      .map((l) => l.lod)
      .join(','),
  )
  // The planned view's key, for "the user moved the map" (`planMoveKey`): changes once per
  // re-cull bucket, not per frame, and not on a window resize; null under auto-rotate.
  const moveKey = useGlobeStore((s) => planMoveKey(s.viewState, s.flyTarget, s.autoRotate))
  // A flight's take-off tier, as `<flight id>:<tier>` ('' when none): changes once per flight.
  const takeoff = useGlobeStore((s) => {
    const t = takeoffTier(s.flyTarget, s.selectionCanvas, s.manifest, s.data)
    return t && s.flyTarget ? `${s.flyTarget.id}:${t.lod}` : ''
  })
  const loader = useRef<WholeTierLoader | null>(null)
  // Selection's canvas (`selectionCanvas.ts`): changes when a resize settles, not per frame.
  const canvas = useGlobeStore((s) => s.selectionCanvas)
  const settled = useGlobeStore((s) => s.selectionCanvas.width === s.canvas.width && s.selectionCanvas.height === s.canvas.height)

  // Fill the tier-threshold cache (`tierBands.ts`: one window search per canvas key and 1°
  // latitude band, ~12 ms each) in idle time, nearest the camera's latitude first, so a pan
  // across latitudes rarely pays for a band on the spot. Restarts when selection's canvas
  // changes — not during a window drag, where it is a coarse canvas held until the drag stops.
  useEffect(() => {
    if (!manifest || !settled) return
    const w = globalThis as {
      requestIdleCallback?: (cb: () => void) => number
      cancelIdleCallback?: (id: number) => void
    }
    let id = 0
    let stopped = false
    const step = () => {
      if (stopped) return
      const more = warmOneBand(manifest.lods, canvas, useGlobeStore.getState().viewState.latitude)
      if (more) id = w.requestIdleCallback ? w.requestIdleCallback(step) : (setTimeout(step, 50) as unknown as number)
    }
    id = w.requestIdleCallback ? w.requestIdleCallback(step) : (setTimeout(step, 50) as unknown as number)
    return () => {
      stopped = true
      if (w.cancelIdleCallback) w.cancelIdleCallback(id)
      else clearTimeout(id)
    }
  }, [manifest, canvas, settled])

  useEffect(() => {
    let alive = true
    setStatus('loading')
    void (async () => {
      try {
        const m = await loadManifest()
        if (!alive) return
        setManifest(m)
        const first = m.lods[0]
        const d = await loadLod(first)
        if (!alive) return
        addData(d)
        setStatus('ready')
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => {
      alive = false
    }
  }, [setManifest, addData, setStatus, setError])

  // The loader lives as long as the hook: its retry timer is cancelled on unmount, and a
  // StrictMode re-mount resumes the same loader (no second download of a tier in flight).
  // It learns of a flight's start and landing in the store update itself (not in an effect a
  // render later), so a take-off tier held through the flight is in the landing's render.
  useEffect(() => {
    const l = (loader.current ??= new WholeTierLoader(loadLod, addData, { onState: setWholeTierState }))
    l.start()
    l.setFlying(useGlobeStore.getState().flyTarget !== null)
    const unsubscribe = useGlobeStore.subscribe((s, prev) => {
      if ((s.flyTarget === null) !== (prev.flyTarget === null)) l.setFlying(s.flyTarget !== null)
    })
    return () => {
      unsubscribe()
      l.stop()
    }
  }, [addData, setWholeTierState])

  useEffect(() => {
    // Tiled tiers stream via useTileStreaming; whole tiers are requested coarsest first.
    // The overview is the mount effect's (its failure is the page's error, not a retry).
    if (!manifest || !plan || !loader.current) return
    const first = manifest.lods[0].lod
    const entries = plan
      .split(',')
      .filter((lod) => lod !== first)
      .map((lod) => manifest.lods.find((l) => l.lod === lod))
      .filter((e) => e !== undefined)
    const sep = takeoff.indexOf(':')
    const entry = takeoff ? manifest.lods.find((l) => l.lod === takeoff.slice(sep + 1)) : undefined
    loader.current.want(entries, moveKey, entry ? { entry, flight: Number(takeoff.slice(0, sep)) } : null)
  }, [plan, manifest, moveKey, takeoff])
}
