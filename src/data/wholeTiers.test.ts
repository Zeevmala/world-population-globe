import { describe, expect, it, vi } from 'vitest'
import { RETRY_COOLDOWN_MS, RETRY_MAX_ATTEMPTS, retryDelayMs } from './retryPolicy'
import { WholeTierLoader, planWholeTierRequests, wholeTierMessage } from './wholeTiers'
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
function harness(fail: (lod: string, attempt: number) => boolean = () => false) {
  const clock = { t: 1_000_000 }
  const timers = new Map<number, { at: number; cb: () => void }>()
  let nextTimer = 1
  const attempts = new Map<string, number>()
  const delivered: string[] = []
  const report = vi.fn<(msg: string, err: unknown) => void>()
  const states: [string, WholeTierState | null][] = []
  const load = vi.fn(async (e: LodEntry) => {
    const n = (attempts.get(e.lod) ?? 0) + 1
    attempts.set(e.lod, n)
    await Promise.resolve()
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
  return { loader, load, attempts, delivered, report, states, timers, clock, advance }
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
    const failures = new Map([['mid', { count: RETRY_MAX_ATTEMPTS, lastAt: 0 }]])
    expect(planWholeTierRequests(['mid'], none, none, failures, RETRY_COOLDOWN_MS - 1)).toEqual({ request: [], wakeAt: RETRY_COOLDOWN_MS })
    expect(planWholeTierRequests(['mid'], none, none, failures, RETRY_COOLDOWN_MS).request).toEqual(['mid'])
    expect(planWholeTierRequests(['r5'], none, none, failures, 10 * RETRY_COOLDOWN_MS)).toEqual({ request: ['r5'], wakeAt: null })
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
    expect(h.report.mock.calls[0][0]).toMatch(/LOD "mid" failed to load; retrying up to 3 attempts/)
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

  it('(a) attempts are bounded: a dead tier costs one burst per cool-down and one console.error per burst', async () => {
    const h = harness((lod) => lod === 'mid')
    h.loader.want([MID])
    await flush()
    // The burst: 0, +2 s, +4 s — then the rest.
    await h.advance(retryDelayMs(1) + retryDelayMs(2))
    expect(h.attempts.get('mid')).toBe(RETRY_MAX_ATTEMPTS)
    expect(h.states.at(-1)).toEqual(['mid', 'failed'])
    await h.advance(RETRY_COOLDOWN_MS - 1)
    expect(h.attempts.get('mid')).toBe(RETRY_MAX_ATTEMPTS)
    expect(h.report).toHaveBeenCalledTimes(1)
    // Ten minutes of wanting it: one burst per cool-down + backoff, never a tight loop.
    await h.advance(10 * 60_000)
    const bursts = h.report.mock.calls.length
    expect(h.attempts.get('mid')).toBe(bursts * RETRY_MAX_ATTEMPTS)
    const period = RETRY_COOLDOWN_MS + retryDelayMs(1) + retryDelayMs(2)
    expect(bursts).toBe(1 + Math.floor((RETRY_COOLDOWN_MS - 1 + 10 * 60_000) / period))
    // A burst after the cool-down says `retrying` again, never `loading` and never loaded.
    expect(h.states.every(([, s]) => s === 'retrying' || s === 'failed')).toBe(true)
    expect(h.delivered).toEqual([])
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

describe('wholeTierMessage — what DataStatus says', () => {
  it('Loading while the first attempt runs; Retrying in a burst; never Loading once a burst is spent', () => {
    expect(wholeTierMessage('3 km', MID.bytes, undefined)).toEqual({ text: 'Loading 3 km detail · 31 MB', busy: true })
    expect(wholeTierMessage('3 km', MID.bytes, 'retrying')).toEqual({ text: 'Retrying 3 km detail · 31 MB', busy: true })
    const spent = wholeTierMessage('3 km', MID.bytes, 'failed')
    expect(spent.busy).toBe(false)
    expect(spent.text).not.toMatch(/Loading|Retrying/)
    expect(spent.text).toMatch(/Couldn’t load 3 km detail/)
  })
})
