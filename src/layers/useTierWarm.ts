import { useEffect } from 'react'

import { SLICE_BUDGET_MS, WARM_CHUNKS, WARM_IDLE_TIMEOUT_MS, WarmSlot } from '../lib/tierWarm'
import type { WarmTarget } from '../lib/tierWarm'
import { warmColumnsSteps } from './populationLayer'
import type { WarmedColumns } from './populationLayer'

/**
 * The session's one warm slot (`lib/tierWarm.ts`): at most one tier's cull for one window and
 * its container. `useGlobeLayers` reads it when it culls; {@link useTierWarm} fills it.
 */
export const tierWarmSlot = new WarmSlot<WarmedColumns>()

type IdleDeadline = { didTimeout: boolean; timeRemaining(): number }
type Idle = {
  requestIdleCallback?: (cb: (d: IdleDeadline) => void, o?: { timeout: number }) => number
  cancelIdleCallback?: (id: number) => void
}

// Dev builds only: a handle for the QA script (`scripts/qa/tier_warm.mjs`), and its switch to
// run the same page with no warming (`window.__noTierWarm = true` before the app loads).
const devOff = (): boolean => import.meta.env.DEV && (globalThis as { __noTierWarm?: boolean }).__noTierWarm === true
if (import.meta.env.DEV) (globalThis as { __globeWarm?: WarmSlot<WarmedColumns> }).__globeWarm = tierWarmSlot

/**
 * Warm `target` (`lib/tierWarm.ts` `planWarm`, computed by the layer hook) in idle slices of
 * ≤ SLICE_BUDGET_MS: `requestIdleCallback`, run anyway after WARM_IDLE_TIMEOUT_MS (a timer
 * where the browser has none). A different target — or none — drops the old work and result
 * (`WarmSlot.start` / `clear`); the same target resumes where it stopped.
 * Runs as an effect, after the render that may already have drawn the warmed result.
 */
export function useTierWarm(target: WarmTarget | null): void {
  useEffect(() => {
    const want = devOff() ? null : target
    if (!want) {
      tierWarmSlot.clear()
      return
    }
    if (!tierWarmSlot.holds(want)) tierWarmSlot.start(want, warmColumnsSteps(want.data, want.view, want.canvas, WARM_CHUNKS))
    if (tierWarmSlot.state.status === 'ready') return
    const w = globalThis as Idle
    let id: number | null = null
    let cancelled = false
    const slice = (d?: IdleDeadline) => {
      id = null
      if (cancelled || !tierWarmSlot.holds(want)) return
      const budget = !d || d.didTimeout ? SLICE_BUDGET_MS : Math.min(SLICE_BUDGET_MS, d.timeRemaining())
      if (!tierWarmSlot.step(() => performance.now(), budget)) schedule()
    }
    const schedule = () => {
      id = w.requestIdleCallback
        ? w.requestIdleCallback(slice, { timeout: WARM_IDLE_TIMEOUT_MS })
        : (setTimeout(slice, 50) as unknown as number)
    }
    schedule()
    // Cancels only the pending slice: the slot keeps the target and its progress, so a re-render
    // that plans the same target resumes it; a different one replaces it above.
    return () => {
      cancelled = true
      if (id === null) return
      if (w.cancelIdleCallback) w.cancelIdleCallback(id)
      else clearTimeout(id)
    }
  }, [target])
}
