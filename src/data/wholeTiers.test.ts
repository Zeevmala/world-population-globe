import { describe, expect, it, vi } from 'vitest'
import { RETRY_COOLDOWN_MS, RETRY_MAX_ATTEMPTS, WHOLE_TIER_COOLDOWN_MS, WHOLE_TIER_MAX_ATTEMPTS, WHOLE_TIER_MOVE_GAP_MS, retryDelayMs } from './retryPolicy'
import { TAKEOFF_PRIORITY, WholeTierLoader, failureNotice, isMapMove, planWholeTierRequests, spentBursts, takeoffDue, wholeTierMessage } from './wholeTiers'
import type { WholeTierState } from './wholeTiers'
import type { LodData, LodEntry } from '../types'

const entry = (lod: string, bytes: number): LodEntry =>
  ({ lod, file: `data/${lod}.parquet`, h3Res: 6, approxKm: 3, minZoom: 0, maxZoom: 1, cellCount: 1, maxPopulation: 1, maxDensity: 1, sumPopulation: 1, bytes }) as LodEntry
const R5 = entry('r5', 6_428_136)
const MID = entry('mid', 31_212_977)

const data = (lod: string) => ({ lod }) as unknown as LodData
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

/**
 * A loader over a scripted fetch (`fail(lod, attempt)`), a hand-advanced clock and a fake
 * timer queue: `advance(ms)` moves the clock and fires every timer due by then.
 */
function harness(fail: (lod: string, attempt: number) => boolean = () => false, latencyMs = 0) {
  const clock = { t: 1_000_000 }
  const timers = new Map<number, { at: number; cb: () => void }>()
  let nextTimer = 1
  const attempts = new Map<string, number>()
  const delivered: string[] = []
  const report = vi.fn<(msg: string, err: unknown) => void>()
  const warn = vi.fn<(msg: string, err: unknown) => void>()
  const states: [string, WholeTierState | null][] = []
  const load = vi.fn(async (e: LodEntry) => {
    const n = (attempts.get(e.lod) ?? 0) + 1
    attempts.set(e.lod, n)
    await Promise.resolve()
    // A late failure (a download that dies part-way): settles `latencyMs` later on the fake clock.
    if (latencyMs > 0) await new Promise<void>((resolve) => timers.set(nextTimer++, { at: clock.t + latencyMs, cb: resolve }))
    if (fail(e.lod, n)) throw new Error(`fetch failed: ${e.lod}#${n}`)
    return data(e.lod)
  })
  const loader = new WholeTierLoader(load, (d) => delivered.push(d.lod), {
    now: () => clock.t,
    setTimer: (cb, ms) => {
      const id = nextTimer++
      timers.set(id, { at: clock.t + ms, cb })
      return id
    },
    clearTimer: (id) => timers.delete(id as number),
    report,
    warn,
    onState: (lod, s) => states.push([lod, s]),
  })
  const advance = async (ms: number) => {
    const end = clock.t + ms
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      clock.t = due[1].at
      timers.delete(due[0])
      due[1].cb()
      await flush()
    }
    clock.t = end
    await flush()
  }
  return { loader, load, attempts, delivered, report, warn, states, timers, clock, advance }
}

describe('planWholeTierRequests — the request / retry decision', () => {
  const none = new Set<string>()
  it('requests every wanted tier not loaded, not in flight and not waiting out a backoff', () => {
    const failures = new Map([['mid', { count: 1, lastAt: 1000 }]])
    expect(planWholeTierRequests(['r5', 'mid'], none, none, failures, 1000)).toEqual({ request: ['r5'], wakeAt: 1000 + retryDelayMs(1) })
    expect(planWholeTierRequests(['r5', 'mid'], new Set(['r5']), none, failures, 1000 + retryDelayMs(1))).toEqual({ request: ['mid'], wakeAt: null })
    expect(planWholeTierRequests(['mid'], none, new Set(['mid']), new Map(), 0)).toEqual({ request: [], wakeAt: null })
  })
  it('a spent burst waits out the cool-down; a tier the plan does not want is never requested', () => {
    const failures = new Map([['mid', { count: WHOLE_TIER_MAX_ATTEMPTS, lastAt: 0 }]])
    expect(planWholeTierRequests(['mid'], none, none, failures, WHOLE_TIER_COOLDOWN_MS - 1)).toEqual({ request: [], wakeAt: WHOLE_TIER_COOLDOWN_MS })
    expect(planWholeTierRequests(['mid'], none, none, failures, WHOLE_TIER_COOLDOWN_MS).request).toEqual(['mid'])
    expect(planWholeTierRequests(['r5'], none, none, failures, 10 * WHOLE_TIER_COOLDOWN_MS)).toEqual({ request: ['r5'], wakeAt: null })
  })
  it('a fresh burst granted by a map move is due at once, a backoff inside a burst is not', () => {
    const now = 1000 + WHOLE_TIER_MOVE_GAP_MS
    const failures = new Map([
      ['r5', { count: 1, lastAt: now - 1 }],
      ['mid', { count: WHOLE_TIER_MAX_ATTEMPTS, lastAt: 1000 }],
    ])
    const fresh = spentBursts(['r5', 'mid'], failures, now)
    expect([...fresh]).toEqual(['mid'])
    expect(planWholeTierRequests(['r5', 'mid'], none, none, failures, now, WHOLE_TIER_MAX_ATTEMPTS, WHOLE_TIER_COOLDOWN_MS, fresh)).toEqual({
      request: ['mid'],
      wakeAt: now - 1 + retryDelayMs(1),
    })
    expect([...spentBursts(['r5'], failures, now)]).toEqual([])
  })
  it('(a) a map move grants a fresh burst only once the move gap has passed since the burst was spent', () => {
    const spentAt = 1000
    const failures = new Map([['mid', { count: WHOLE_TIER_MAX_ATTEMPTS, lastAt: spentAt }]])
    for (let s = 1; s < 60; s++) expect(spentBursts(['mid'], failures, spentAt + s * 1000).size).toBe(0)
    expect(spentBursts(['mid'], failures, spentAt + WHOLE_TIER_MOVE_GAP_MS - 1).size).toBe(0)
    expect([...spentBursts(['mid'], failures, spentAt + WHOLE_TIER_MOVE_GAP_MS)]).toEqual(['mid'])
    expect(WHOLE_TIER_MOVE_GAP_MS).toBe(60_000)
  })
  it('the whole tiers are gentler than the tiles (whose values are their own)', () => {
    expect(WHOLE_TIER_MAX_ATTEMPTS).toBe(2)
    expect(WHOLE_TIER_COOLDOWN_MS).toBe(5 * 60_000)
    expect(RETRY_MAX_ATTEMPTS).toBe(3)
    expect(RETRY_COOLDOWN_MS).toBe(30_000)
  })
})

describe('isMapMove — what counts as the user moving the map', () => {
  it('a change between two steered view keys; never to, from or out of auto-rotate (null)', () => {
    expect(isMapMove('a', 'b')).toBe(true)
    expect(isMapMove('a', 'a')).toBe(false)
    expect(isMapMove(null, 'a')).toBe(false) // first key, or the first after rotation stops
    expect(isMapMove('a', null)).toBe(false) // rotation starts
    expect(isMapMove(null, null)).toBe(false)
  })
})

describe('WholeTierLoader — a failed whole tier', () => {
  it('(a) a tier that fails once is re-requested after the backoff and loads; one console.error', async () => {
    const h = harness((lod, n) => lod === 'mid' && n === 1)
    h.loader.want([R5, MID])
    await flush()
    expect(h.delivered).toEqual(['r5'])
    expect(h.attempts.get('mid')).toBe(1)
    expect(h.report).toHaveBeenCalledTimes(1)
    expect(h.report.mock.calls[0][0]).toMatch(/LOD "mid" failed to load; retrying up to 2 attempts, then again after 300 s or when the map moves/)
    expect(h.states).toEqual([['mid', 'retrying']])
    // Not before the backoff…
    await h.advance(retryDelayMs(1) - 1)
    expect(h.attempts.get('mid')).toBe(1)
    // …and at it.
    await h.advance(1)
    expect(h.attempts.get('mid')).toBe(2)
    expect(h.delivered).toEqual(['r5', 'mid'])
    expect(h.states.at(-1)).toEqual(['mid', null])
    expect(h.report).toHaveBeenCalledTimes(1)
    expect(h.timers.size).toBe(0)
    expect(h.attempts.get('r5')).toBe(1)
  })

  it('(a) fail → one retry at the backoff → spent; nothing more for 5 min with a still view; a fresh burst at 5 min', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([MID], 'still')
    await flush()
    expect(h.attempts.get('mid')).toBe(1)
    expect(h.states.at(-1)).toEqual(['mid', 'retrying'])
    // The one retry: not before the backoff, at it.
    await h.advance(retryDelayMs(1) - 1)
    expect(h.attempts.get('mid')).toBe(1)
    await h.advance(1)
    expect(h.attempts.get('mid')).toBe(2)
    expect(h.states.at(-1)).toEqual(['mid', 'failed'])
    const spentAt = h.clock.t
    // The rest: the same plan re-handed with the same key (a re-render) asks for nothing.
    h.loader.want([MID], 'still')
    await h.advance(WHOLE_TIER_COOLDOWN_MS - 1)
    expect(h.attempts.get('mid')).toBe(2)
    expect(h.report).toHaveBeenCalledTimes(1)
    // A fresh burst at 5 min, reported once.
    await h.advance(1)
    expect(h.clock.t - spentAt).toBe(WHOLE_TIER_COOLDOWN_MS)
    expect(h.attempts.get('mid')).toBe(3)
    expect(h.states.at(-1)).toEqual(['mid', 'retrying'])
    expect(h.report).toHaveBeenCalledTimes(2)
    await h.advance(retryDelayMs(1))
    expect(h.attempts.get('mid')).toBe(4)
    expect(h.states.at(-1)).toEqual(['mid', 'failed'])
    expect(h.delivered).toEqual([])
  })

  it('(b) a dead tier with a still view: at most 6 attempts in 10 minutes, one console.error per burst', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([MID], 'still')
    await flush()
    await h.advance(10 * 60_000)
    const attempts = h.attempts.get('mid')!
    const bursts = h.report.mock.calls.length
    console.log(`dead whole tier, still view: ${attempts} attempts in 10 min (${bursts} bursts)`)
    expect(attempts).toBeLessThanOrEqual(6)
    expect(attempts).toBe(bursts * WHOLE_TIER_MAX_ATTEMPTS)
    const period = WHOLE_TIER_COOLDOWN_MS + retryDelayMs(1)
    expect(bursts).toBe(1 + Math.floor((10 * 60_000 - retryDelayMs(1)) / period))
    // A burst after the cool-down says `retrying` again, never `loading` and never loaded.
    expect(h.states.every(([, s]) => s === 'retrying' || s === 'failed')).toBe(true)
    expect(h.delivered).toEqual([])
  })

  it('(a) after a spent burst, moves at +1 s … +59 s start nothing; the first move at ≥ 60 s starts one burst', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([MID], 'k0')
    await flush()
    await h.advance(retryDelayMs(1))
    expect(h.attempts.get('mid')).toBe(2)
    expect(h.states.at(-1)).toEqual(['mid', 'failed'])
    const spentAt = h.clock.t
    for (let s = 1; s <= 59; s++) {
      await h.advance(1000)
      h.loader.want([MID], `k${s}`)
      await flush()
      expect(h.attempts.get('mid')).toBe(2)
    }
    // Just short of the gap, still nothing; at it, one burst (first try, then its one retry).
    await h.advance(999)
    h.loader.want([MID], 'k59b')
    await flush()
    expect(h.attempts.get('mid')).toBe(2)
    await h.advance(1)
    expect(h.clock.t - spentAt).toBe(WHOLE_TIER_MOVE_GAP_MS)
    h.loader.want([MID], 'k60')
    await flush()
    expect(h.attempts.get('mid')).toBe(3)
    expect(h.report).toHaveBeenCalledTimes(2)
    // Moves inside that burst's backoff do not stack a second burst on it.
    h.loader.want([MID], 'k61')
    await flush()
    expect(h.attempts.get('mid')).toBe(3)
    await h.advance(retryDelayMs(1))
    expect(h.attempts.get('mid')).toBe(4)
    // …and the gap starts over from this burst's end.
    await h.advance(WHOLE_TIER_MOVE_GAP_MS - 1)
    h.loader.want([MID], 'k62')
    await flush()
    expect(h.attempts.get('mid')).toBe(4)
  })

  it('(a) a map move after a spent burst starts a fresh burst at once while the tier is still wanted', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([R5, MID], 'k1')
    await flush()
    // A move during the burst is not "since the burst was spent": the backoff still holds.
    h.loader.want([R5, MID], 'k2')
    await flush()
    expect(h.attempts.get('mid')).toBe(1)
    await h.advance(retryDelayMs(1))
    expect(h.attempts.get('mid')).toBe(2)
    expect(h.states.at(-1)).toEqual(['mid', 'failed'])
    await h.advance(WHOLE_TIER_MOVE_GAP_MS)
    expect(h.attempts.get('mid')).toBe(2)
    // The user moves the map (a new plan key) the move gap after the burst was spent, and
    // the view still wants mid: at once.
    h.loader.want([R5, MID], 'k3')
    await flush()
    expect(h.attempts.get('mid')).toBe(3)
    expect(h.report).toHaveBeenCalledTimes(2) // a fresh burst: one console.error
    expect(h.states.at(-1)).toEqual(['mid', 'retrying']) // its first try failed; its one retry is due at the backoff
    await h.advance(retryDelayMs(1))
    expect(h.attempts.get('mid')).toBe(4)
    expect(h.states.at(-1)).toEqual(['mid', 'failed'])
    expect(h.attempts.get('r5')).toBe(1)
  })

  it('(a) a map move to a view that no longer wants the tier starts nothing', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([R5, MID], 'k1')
    await flush()
    await h.advance(retryDelayMs(1))
    expect(h.attempts.get('mid')).toBe(2) // spent
    h.loader.want([R5], 'k2') // zoomed out of mid's band
    await flush()
    expect(h.attempts.get('mid')).toBe(2)
    expect(h.timers.size).toBe(0)
    // Back in the band past the move gap, before the rest ends: another move, and it wants mid → a burst.
    await h.advance(WHOLE_TIER_MOVE_GAP_MS)
    expect(h.attempts.get('mid')).toBe(2)
    h.loader.want([R5, MID], 'k1')
    await flush()
    expect(h.attempts.get('mid')).toBe(3)
  })

  it('(b) a dead tier under a continuous pan (a new move key every 2 s): at most 24 attempts in 10 min', async () => {
    // Failures at once (an unreachable host) and 5 s late (a download that dies part-way).
    const runs = []
    for (const latencyMs of [0, 5000]) {
      const h = harness((lod) => lod === 'mid', latencyMs)
      for (let i = 0; i < (10 * 60_000) / 2000; i++) {
        h.loader.want([MID], `pan${i}`)
        await h.advance(2000)
      }
      h.loader.stop()
      const attempts = h.attempts.get('mid') ?? 0
      console.log(`dead whole tier, pan (key every 2 s, failures ${latencyMs / 1000} s late): ${attempts} attempts in 10 min (${h.report.mock.calls.length} bursts)`)
      runs.push({ attempts, bursts: h.report.mock.calls.length, delivered: h.delivered })
    }
    for (const r of runs) {
      expect(r.attempts).toBeLessThanOrEqual(24)
      expect(r.attempts).toBeLessThanOrEqual(r.bursts * WHOLE_TIER_MAX_ATTEMPTS)
      expect(r.delivered).toEqual([])
    }
  })

  it('(a) auto-rotate alone never starts a fresh burst — not while turning, not when it stops', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([MID], 'k1')
    await flush()
    await h.advance(retryDelayMs(1))
    expect(h.attempts.get('mid')).toBe(2) // spent
    // Auto-rotate on: the hook hands no key, however far the globe turns.
    for (let i = 0; i < WHOLE_TIER_MOVE_GAP_MS / 1000 + 10; i++) {
      h.loader.want([MID], null)
      await h.advance(1000)
    }
    // Rotation stops somewhere else: the new key is a baseline, not a move.
    h.loader.want([MID], 'k9')
    await flush()
    expect(h.attempts.get('mid')).toBe(2)
    // The user then moves the map: a fresh burst.
    h.loader.want([MID], 'k10')
    await flush()
    expect(h.attempts.get('mid')).toBe(3)
  })

  it('no retry is started for a tier the view no longer wants, and it is asked for again when wanted', async () => {
    const h = harness((lod, n) => lod === 'mid' && n === 1)
    h.loader.want([R5, MID])
    await flush()
    h.loader.want([R5]) // zoomed out of mid's band before the backoff ran out
    expect(h.timers.size).toBe(0)
    await h.advance(60_000)
    expect(h.attempts.get('mid')).toBe(1)
    h.loader.want([R5, MID]) // back: its backoff has long passed → at once
    await flush()
    expect(h.attempts.get('mid')).toBe(2)
    expect(h.delivered).toEqual(['r5', 'mid'])
  })

  it('a plan that re-asks inside the backoff does not start a second 31 MB download early', async () => {
    const h = harness((lod, n) => lod === 'mid' && n === 1)
    h.loader.want([MID])
    await flush()
    h.loader.want([R5, MID])
    h.loader.want([MID])
    await flush()
    expect(h.attempts.get('mid')).toBe(1)
    expect(h.timers.size).toBe(1)
    await h.advance(retryDelayMs(1))
    expect(h.attempts.get('mid')).toBe(2)
  })

  it('dedupes a tier in flight across repeated plans', async () => {
    const h = harness()
    h.loader.want([R5, MID])
    h.loader.want([R5, MID])
    h.loader.want([MID])
    await flush()
    expect(h.load).toHaveBeenCalledTimes(2)
    h.loader.want([R5, MID])
    await flush()
    expect(h.load).toHaveBeenCalledTimes(2)
  })
})

describe('WholeTierLoader — (d) nothing outlives the hook', () => {
  it('stop cancels the pending retry timer, and a result arriving after stop arms nothing and reports nothing', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([MID])
    await flush()
    expect(h.timers.size).toBe(1)
    h.loader.stop()
    expect(h.timers.size).toBe(0)
    expect(h.loader.armed).toBe(false)
    await h.advance(10 * 60_000)
    expect(h.attempts.get('mid')).toBe(1)

    // A load in flight at unmount that fails afterwards: no timer, no error, no state.
    const g = harness((lod) => lod === 'mid')
    g.loader.want([MID])
    g.loader.stop()
    await flush()
    expect(g.timers.size).toBe(0)
    expect(g.report).not.toHaveBeenCalled()
    expect(g.states).toEqual([])
  })

  it('a StrictMode re-mount (stop → start) neither downloads twice nor drops the result', async () => {
    const h = harness()
    h.loader.want([MID]) // mount
    h.loader.stop() // StrictMode cleanup
    h.loader.start() // re-mount
    h.loader.want([MID])
    await flush()
    expect(h.load).toHaveBeenCalledTimes(1)
    expect(h.delivered).toEqual(['mid'])
  })

  it('a map-move burst leaves no timer behind once stopped, and a move while stopped requests nothing', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([MID], 'k1')
    await flush()
    await h.advance(retryDelayMs(1))
    expect(h.timers.size).toBe(1) // the rest
    await h.advance(WHOLE_TIER_MOVE_GAP_MS)
    h.loader.want([MID], 'k2')
    await flush()
    expect(h.attempts.get('mid')).toBe(3)
    expect(h.timers.size).toBe(1) // the fresh burst's backoff
    h.loader.stop()
    expect(h.timers.size).toBe(0)
    h.loader.want([MID], 'k3')
    await h.advance(30 * 60_000)
    expect(h.attempts.get('mid')).toBe(3)
    expect(h.timers.size).toBe(0)
  })

  it('real timers: stop leaves no pending timer behind', async () => {
    vi.useFakeTimers()
    try {
      let fails = 0
      const loader = new WholeTierLoader(
        async () => {
          fails++
          throw new Error('down')
        },
        () => {},
        { report: () => {} },
      )
      loader.want([MID])
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(1)
      loader.stop()
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(fails).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('takeoffDue — a flight\'s take-off tier, once', () => {
  const none = new Set<string>()
  it('due for a new flight; never twice for one flight; never when loaded or in flight', () => {
    expect(takeoffDue('r5', 7, null, none, none, new Map(), 0)).toBe(true)
    expect(takeoffDue('r5', 7, 6, none, none, new Map(), 0)).toBe(true)
    expect(takeoffDue('r5', 7, 7, none, none, new Map(), 0)).toBe(false)
    expect(takeoffDue('r5', 8, 7, new Set(['r5']), none, new Map(), 0)).toBe(false)
    expect(takeoffDue('r5', 8, 7, none, new Set(['r5']), new Map(), 0)).toBe(false)
  })
  it('a failure record is honoured as the planned requests honour it: the backoff, then the rest after a spent burst', () => {
    const once = new Map([['r5', { count: 1, lastAt: 1000 }]])
    expect(takeoffDue('r5', 8, 7, none, none, once, 1000 + retryDelayMs(1) - 1)).toBe(false)
    expect(takeoffDue('r5', 8, 7, none, none, once, 1000 + retryDelayMs(1))).toBe(true)
    const spent = new Map([['r5', { count: WHOLE_TIER_MAX_ATTEMPTS, lastAt: 1000 }]])
    expect(takeoffDue('r5', 8, 7, none, none, spent, 1000 + WHOLE_TIER_COOLDOWN_MS - 1)).toBe(false)
    expect(takeoffDue('r5', 8, 7, none, none, spent, 1000 + WHOLE_TIER_COOLDOWN_MS)).toBe(true)
  })
  it('asks for a lower fetch priority than the tiles, which go at the browser default', () => {
    expect(TAKEOFF_PRIORITY).toBe('low')
  })
})

describe('WholeTierLoader — (a) the take-off tier of a search flight', () => {
  const OVERVIEW_ONLY: never[] = [] // the plan for a destination in a tiled band (the overview is the mount's)
  it('is requested once at take-off, at low priority, after the plan\'s own requests — and never again in that flight', async () => {
    const h = harness()
    h.loader.setFlying(true)
    h.loader.want([MID], 'k1', { entry: R5, flight: 1 })
    expect(h.load.mock.calls.map((c) => c[0].lod)).toEqual(['mid', 'r5'])
    expect(h.load).toHaveBeenNthCalledWith(1, MID)
    expect(h.load).toHaveBeenNthCalledWith(2, R5, 'low')
    // Re-planned during the same flight (a new key, a plan change): nothing more.
    h.loader.want(OVERVIEW_ONLY, 'k2', { entry: R5, flight: 1 })
    await flush()
    h.loader.want(OVERVIEW_ONLY, 'k3', { entry: R5, flight: 1 })
    await h.advance(60_000)
    expect(h.attempts.get('r5')).toBe(1)
  })

  it('is absent when the tier is loaded, and when it is still in flight from an earlier flight', async () => {
    const h = harness(() => false, 5000)
    h.loader.setFlying(true)
    h.loader.want(OVERVIEW_ONLY, 'k1', { entry: R5, flight: 1 })
    h.loader.want(OVERVIEW_ONLY, 'k2', { entry: R5, flight: 2 }) // replaced while r5 downloads
    await flush()
    expect(h.attempts.get('r5')).toBe(1)
    await h.advance(5000)
    h.loader.setFlying(false)
    expect(h.delivered).toEqual(['r5'])
    h.loader.setFlying(true)
    h.loader.want(OVERVIEW_ONLY, 'k3', { entry: R5, flight: 3 })
    await h.advance(10_000)
    expect(h.attempts.get('r5')).toBe(1)
  })

  it('arriving mid-flight it is held, and delivered when the flight lands (setFlying(false)), once', async () => {
    const h = harness()
    h.loader.setFlying(true)
    h.loader.want(OVERVIEW_ONLY, 'k1', { entry: R5, flight: 1 })
    await flush()
    expect(h.delivered).toEqual([])
    h.loader.setFlying(true) // a flight replaced by another: still flying
    expect(h.delivered).toEqual([])
    h.loader.setFlying(false)
    expect(h.delivered).toEqual(['r5'])
    h.loader.setFlying(false)
    h.loader.want(OVERVIEW_ONLY, 'k1', null)
    expect(h.delivered).toEqual(['r5'])
  })

  it('arriving after the landing, or wanted by the plan meanwhile, it is delivered at once', async () => {
    const late = harness(() => false, 3000)
    late.loader.setFlying(true)
    late.loader.want(OVERVIEW_ONLY, 'k1', { entry: R5, flight: 1 })
    await flush()
    late.loader.setFlying(false)
    await late.advance(3000)
    expect(late.delivered).toEqual(['r5'])

    const wanted = harness()
    wanted.loader.setFlying(true)
    wanted.loader.want(OVERVIEW_ONLY, 'k1', { entry: R5, flight: 1 })
    await flush()
    expect(wanted.delivered).toEqual([])
    wanted.loader.want([R5], 'k2', null) // e.g. a new flight into r5's band
    expect(wanted.delivered).toEqual(['r5'])
    expect(wanted.attempts.get('r5')).toBe(1)
  })

  it('a failed take-off request is not retried by the timer, books one attempt of the tier\'s burst, and a run of searches cannot storm', async () => {
    const h = harness((lod) => lod === 'r5')
    h.loader.setFlying(true)
    h.loader.want(OVERVIEW_ONLY, 'k1', { entry: R5, flight: 1 })
    await flush()
    expect(h.attempts.get('r5')).toBe(1)
    // An optional prefetch: a warning that says it is not retried — not the error a wanted tier gets.
    expect(h.report).not.toHaveBeenCalled()
    expect(h.warn).toHaveBeenCalledTimes(1)
    expect(h.warn.mock.calls[0][0]).toBe(failureNotice('r5', { takeoff: true, wanted: false, errorLogged: false })!.text)
    expect(h.warn.mock.calls[0][0]).toContain('not retried')
    expect(h.timers.size).toBe(0) // nothing armed for it
    await h.advance(10 * 60_000)
    expect(h.attempts.get('r5')).toBe(1)
    // A search every second for ten minutes, each a new flight with a new key: the policy's
    // pace (the backoff, then the 5-min rest), never one per flight.
    let flight = 2
    for (let s = 0; s < 600; s++) {
      h.loader.want(OVERVIEW_ONLY, `k${flight}`, { entry: R5, flight })
      flight++
      await h.advance(1000)
    }
    // 600 flights, 4 requests: a burst of two (the first flight, the one after the 2 s backoff)
    // and, after its 5-min rest, another — the same pace as a planned request; one warning per
    // failed request, never an error (the view wanted none of them).
    expect(h.attempts.get('r5')).toBe(1 + 2 * WHOLE_TIER_MAX_ATTEMPTS)
    expect(h.warn).toHaveBeenCalledTimes(1 + 2 * WHOLE_TIER_MAX_ATTEMPTS)
    expect(h.report).not.toHaveBeenCalled()
  })

  it('a burst opened by a failed take-off request still logs the error when a request the view made fails', async () => {
    const h = harness((lod) => lod === 'r5')
    h.loader.setFlying(true)
    h.loader.want(OVERVIEW_ONLY, 'k1', { entry: R5, flight: 1 })
    await flush()
    expect(h.warn).toHaveBeenCalledTimes(1)
    h.loader.setFlying(false)
    await h.advance(retryDelayMs(1)) // past the burst's backoff
    h.loader.want([R5], 'k2', null) // the view now wants r5: attempt 2 of the burst
    await flush()
    expect(h.attempts.get('r5')).toBe(2)
    expect(h.report).toHaveBeenCalledTimes(1)
    expect(h.report.mock.calls[0][0]).toContain('retrying up to')
  })

  it('stopped (unmount): requests nothing, and a held tier is not delivered', async () => {
    const h = harness()
    h.loader.setFlying(true)
    h.loader.want(OVERVIEW_ONLY, 'k1', { entry: R5, flight: 1 })
    await flush()
    h.loader.stop()
    h.loader.setFlying(false)
    h.loader.want(OVERVIEW_ONLY, 'k2', { entry: R5, flight: 2 })
    expect(h.delivered).toEqual([])
    expect(h.attempts.get('r5')).toBe(1)
  })
})

describe('failureNotice — what a failed request logs', () => {
  it('a take-off request the plan does not want: a warning, every time, that claims no retry', () => {
    for (const errorLogged of [false, true]) {
      const n = failureNotice('r5', { takeoff: true, wanted: false, errorLogged })
      expect(n?.level).toBe('warn')
      expect(n?.text).toContain('optional prefetch')
      expect(n?.text).not.toContain('retrying')
    }
  })
  it('a wanted tier (also when its request was the take-off one): one error per burst', () => {
    for (const takeoff of [false, true]) {
      expect(failureNotice('mid', { takeoff, wanted: true, errorLogged: false })).toEqual({
        level: 'error',
        text: `LOD "mid" failed to load; retrying up to ${WHOLE_TIER_MAX_ATTEMPTS} attempts, then again after ${WHOLE_TIER_COOLDOWN_MS / 1000} s or when the map moves`,
      })
      expect(failureNotice('mid', { takeoff, wanted: true, errorLogged: true })).toBeNull()
    }
    expect(failureNotice('mid', { takeoff: false, wanted: false, errorLogged: false })?.level).toBe('error')
  })
})

describe('wholeTierMessage — what DataStatus says', () => {
  it('Loading while the first attempt runs; Retrying in a burst; never Loading once a burst is spent', () => {
    expect(wholeTierMessage('≈ 6.5 km', MID.bytes, undefined)).toEqual({ text: 'Loading ≈ 6.5 km detail · 31 MB', busy: true })
    expect(wholeTierMessage('≈ 6.5 km', MID.bytes, 'retrying')).toEqual({ text: 'Retrying ≈ 6.5 km detail · 31 MB', busy: true })
    const spent = wholeTierMessage('≈ 6.5 km', MID.bytes, 'failed')
    expect(spent.busy).toBe(false)
    expect(spent.text).not.toMatch(/Loading|Retrying/)
    // A spent burst says plainly what happens next.
    expect(spent.text).toBe('Couldn’t load ≈ 6.5 km detail · will retry when you move the map')
  })
})
