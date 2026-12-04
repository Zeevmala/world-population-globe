import { describe, expect, it, vi } from 'vitest'
import { DecodePool, LARGE_DECODE_BYTES } from './decodePool'
import type { CreateWorker, DecodeInline, DecodedTable, WorkerEvents } from './decodePool'
import type { DecodeRequest, DecodeResult } from './decode.worker'
import { h3Column } from './h3Column'

/** A hand-driven fake worker: records what it was sent, and fires events on demand. */
interface FakeWorker {
  events: WorkerEvents
  posted: DecodeRequest[]
  terminated: number
}

/** Columns tagged with `tag`, so a result can be traced to who produced it. */
function cols(tag: number) {
  return {
    h3: BigUint64Array.of(0x8828308281fffffn + BigInt(tag)),
    population: Float32Array.of(tag),
    lng: Float32Array.of(tag),
    lat: Float32Array.of(-tag),
  }
}

const workerResult = (id: number, tag: number): DecodeResult => ({ id, ok: true, ...cols(tag) })

const inlineTable = (tag: number): DecodedTable => {
  const c = cols(tag)
  return { ...c, h3: h3Column(c.h3) }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

function harness(size = 2, inlineImpl?: DecodeInline) {
  const workers: FakeWorker[] = []
  const createWorker = vi.fn<CreateWorker>((events) => {
    const w: FakeWorker = { events, posted: [], terminated: 0 }
    workers.push(w)
    return {
      post: (req) => {
        w.posted.push(req)
      },
      terminate: () => {
        w.terminated++
      },
    }
  })
  // Inline result tag = 1000 + the number in the URL ("u7" → 1007).
  const decodeInline = vi.fn<DecodeInline>(
    inlineImpl ?? (async (url) => inlineTable(1000 + Number(url.slice(1)))),
  )
  const report = vi.fn<(msg: string) => void>()
  const pool = new DecodePool(createWorker, decodeInline, size, report)
  return { pool, workers, createWorker, decodeInline, report }
}

/** Track a promise's settlement without awaiting it. */
function track<T>(p: Promise<T>) {
  const s: { state: 'pending' | 'resolved' | 'rejected'; value?: T; error?: unknown } = {
    state: 'pending',
  }
  p.then(
    (v) => {
      s.state = 'resolved'
      s.value = v
    },
    (e: unknown) => {
      s.state = 'rejected'
      s.error = e
    },
  )
  return s
}

describe('DecodePool — healthy workers', () => {
  it('spreads requests over the pool and resolves with the worker result (d)', async () => {
    const { pool, workers, decodeInline } = harness()
    const a = pool.decode('u1')
    const b = pool.decode('u2')
    expect(workers).toHaveLength(2)
    expect(workers[0].posted).toEqual([{ id: 1, url: 'u1' }])
    expect(workers[1].posted).toEqual([{ id: 2, url: 'u2' }])

    const res = workerResult(2, 7)
    workers[1].events.message(res)
    workers[0].events.message(workerResult(1, 3))
    const tb = await b
    // The transferred buffers are used as-is — no copy on the healthy path.
    expect(tb.population).toBe(res.population)
    expect(tb.h3.packed).toBe(res.h3)
    expect(tb.h3.length).toBe(1)
    expect((await a).population[0]).toBe(3)
    expect(decodeInline).not.toHaveBeenCalled()
  })

  it('rejects with the worker’s failure message and does not fall back (d)', async () => {
    const { pool, workers, decodeInline } = harness()
    const p = pool.decode('u1')
    workers[0].events.message({ id: 1, ok: false, error: 'fetch failed: 404 u1' })
    await expect(p).rejects.toThrow('fetch failed: 404 u1')
    expect(decodeInline).not.toHaveBeenCalled()
    expect(pool.healthy).toBe(2)
  })

  it('picks the least-loaded worker', () => {
    const { pool, workers } = harness()
    pool.decode('u1')
    pool.decode('u2')
    pool.decode('u3')
    workers[1].events.message(workerResult(2, 2))
    pool.decode('u4')
    expect(workers[0].posted.map((r) => r.url)).toEqual(['u1', 'u3'])
    expect(workers[1].posted.map((r) => r.url)).toEqual(['u2', 'u4'])
  })
})

describe('DecodePool — a fetch priority (a flight\'s take-off tier)', () => {
  it('goes to the worker with the request, and to the inline fallback if the worker dies; none is sent when none is given', async () => {
    const { pool, workers, decodeInline } = harness(1)
    const p = pool.decode('u5', 6_428_136, 'low')
    pool.decode('u6')
    expect(workers[0].posted).toEqual([
      { id: 1, url: 'u5', priority: 'low' },
      { id: 2, url: 'u6' },
    ])
    workers[0].events.fail('script failed to load')
    await p
    expect(decodeInline).toHaveBeenCalledWith('u5', 'low')
    expect(decodeInline).toHaveBeenCalledWith('u6')
  })

  it('a large take-off tier posted first keeps the tiles posted after it off its worker', () => {
    const { pool, workers } = harness(2)
    pool.decode('u1', 6_428_136, 'low')
    for (let i = 2; i <= 8; i++) pool.decode(`u${i}`)
    expect(workers[0].posted.map((r) => r.url)).toEqual(['u1'])
    expect(workers[1].posted).toHaveLength(7)
  })
})

describe('DecodePool — a worker that dies', () => {
  it('a worker that errors after postMessage → the pending promise resolves inline (a)', async () => {
    const { pool, workers, decodeInline } = harness(1)
    const p = pool.decode('u5')
    expect(workers[0].posted).toHaveLength(1)
    workers[0].events.fail('script failed to load')
    const t = await p
    expect(t.population[0]).toBe(1005)
    expect(decodeInline).toHaveBeenCalledWith('u5')
    expect(workers[0].terminated).toBe(1)
  })

  it('re-runs every request in flight on the dead worker, each with its own URL', async () => {
    const { pool, workers, decodeInline } = harness(1)
    const ps = [pool.decode('u1'), pool.decode('u2'), pool.decode('u3')]
    workers[0].events.fail('messageerror')
    const out = await Promise.all(ps)
    expect(out.map((t) => t.population[0])).toEqual([1001, 1002, 1003])
    expect(decodeInline.mock.calls.map((c) => c[0])).toEqual(['u1', 'u2', 'u3'])
  })

  it('a worker that dies after serving some requests re-runs only the unsettled ones', async () => {
    const { pool, workers, decodeInline } = harness(1)
    const a = pool.decode('u1')
    const b = pool.decode('u2')
    workers[0].events.message(workerResult(1, 9))
    workers[0].events.fail('crashed')
    expect((await a).population[0]).toBe(9)
    expect((await b).population[0]).toBe(1002)
    expect(decodeInline.mock.calls.map((c) => c[0])).toEqual(['u2'])
  })

  it('with every worker dead, later calls go inline without touching the pool (b)', async () => {
    const { pool, workers, createWorker, decodeInline } = harness(2)
    const a = pool.decode('u1')
    const b = pool.decode('u2')
    workers[0].events.fail('load error')
    workers[1].events.fail('load error')
    await Promise.all([a, b])
    expect(pool.healthy).toBe(0)

    const before = workers.map((w) => w.posted.length)
    const c = await pool.decode('u3')
    expect(c.population[0]).toBe(1003)
    expect(workers.map((w) => w.posted.length)).toEqual(before)
    expect(createWorker).toHaveBeenCalledTimes(2) // no respawn
    expect(decodeInline).toHaveBeenLastCalledWith('u3')
  })

  it('one dead worker does not take the healthy one’s requests down (c)', async () => {
    const { pool, workers, decodeInline } = harness(2)
    const a = pool.decode('u1') // → worker 0
    const b = pool.decode('u2') // → worker 1
    workers[0].events.fail('crashed')
    expect((await a).population[0]).toBe(1001)

    const tb = track(b)
    await flush()
    expect(tb.state).toBe('pending') // still owned by the healthy worker, not re-run
    workers[1].events.message(workerResult(2, 42))
    expect((await b).population[0]).toBe(42)
    expect(decodeInline.mock.calls.map((c) => c[0])).toEqual(['u1'])
    expect(workers[1].terminated).toBe(0)
  })

  it('a dead worker is never picked for new work, even when it looks least loaded', async () => {
    const { pool, workers } = harness(2)
    pool.decode('u1') // → 0
    pool.decode('u2') // → 1
    pool.decode('u3') // → 0
    workers[0].events.fail('crashed') // worker 0 now has 0 pending, worker 1 has 1
    pool.decode('u4')
    pool.decode('u5')
    expect(workers[0].posted.map((r) => r.url)).toEqual(['u1', 'u3'])
    expect(workers[1].posted.map((r) => r.url)).toEqual(['u2', 'u4', 'u5'])
    expect(pool.healthy).toBe(1)
  })

  it('a late message from a dead worker does not double-settle', async () => {
    const { pool, workers } = harness(1)
    const p = pool.decode('u1')
    workers[0].events.fail('crashed')
    workers[0].events.message(workerResult(1, 5)) // arrives after the death
    const t = await p
    expect(t.population[0]).toBe(1001) // the inline result, not the late one
  })

  it('a second error from the same worker is a no-op', async () => {
    const { pool, workers, decodeInline } = harness(1)
    const p = pool.decode('u1')
    workers[0].events.fail('one')
    workers[0].events.fail('two')
    await p
    expect(decodeInline).toHaveBeenCalledTimes(1)
    expect(workers[0].terminated).toBe(1)
  })

  it('the inline decoder rejecting during a fallback rejects the promise, not hangs', async () => {
    const { pool, workers } = harness(1, async () => {
      throw new Error('inline fetch failed')
    })
    const p = pool.decode('u1')
    workers[0].events.fail('crashed')
    await expect(p).rejects.toThrow('inline fetch failed')
  })

  it('a synchronously throwing inline decoder also rejects', async () => {
    const { pool, workers } = harness(1, (() => {
      throw new Error('sync boom')
    }) as DecodeInline)
    const p = pool.decode('u1')
    workers[0].events.fail('crashed')
    await expect(p).rejects.toThrow('sync boom')
  })

  it('a worker that errors before any request is dropped; requests go to the other', async () => {
    const { pool, workers, decodeInline } = harness(2)
    const a = pool.decode('u1') // spawns both; → worker 0
    workers[1].events.fail('load error') // worker 1 never got a request
    const b = pool.decode('u2') // worker 0 is busier, but it is the only one left
    expect(workers[1].posted).toHaveLength(0)
    expect(workers[0].posted.map((r) => r.url)).toEqual(['u1', 'u2'])
    workers[0].events.message(workerResult(1, 8))
    workers[0].events.message(workerResult(2, 9))
    expect((await a).population[0]).toBe(8)
    expect((await b).population[0]).toBe(9)
    expect(decodeInline).not.toHaveBeenCalled()
  })

  it('postMessage throwing synchronously falls back inline', async () => {
    const decodeInline = vi.fn<DecodeInline>(async () => inlineTable(1))
    const pool = new DecodePool(
      () => ({
        post: () => {
          throw new Error('DataCloneError')
        },
        terminate: () => {},
      }),
      decodeInline,
      1,
      () => {},
    )
    expect((await pool.decode('u1')).population[0]).toBe(1)
    expect(pool.healthy).toBe(0)
  })
})

describe('DecodePool — workers unavailable', () => {
  it('a factory that throws leaves an empty pool and every call goes inline', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const report = vi.fn()
    const decodeInline = vi.fn<DecodeInline>(async () => inlineTable(1))
    const createWorker = vi.fn<CreateWorker>(() => {
      throw new Error('SecurityError')
    })
    const pool = new DecodePool(createWorker, decodeInline, 2, report)
    await pool.decode('u1')
    await pool.decode('u2')
    expect(decodeInline).toHaveBeenCalledTimes(2)
    expect(createWorker).toHaveBeenCalledTimes(2) // tried once per slot, never again
    // An environment limit, not a death: a warning, never the death reporter.
    expect(report).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})

describe('DecodePool — worker deaths are reported', () => {
  it('reports once per dead worker — not per orphaned request, not per repeat error', async () => {
    const { pool, workers, report } = harness(2)
    const ps = [pool.decode('u1'), pool.decode('u2'), pool.decode('u3'), pool.decode('u4')]
    workers[0].events.fail('script failed to load') // owns u1, u3
    workers[0].events.fail('script failed to load') // repeat from the same worker
    workers[0].events.message(workerResult(1, 1)) // late message from the dead worker
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0][0]).toMatch(/decode worker failed \(script failed to load\)/)
    expect(report.mock.calls[0][0]).toMatch(/2 request\(s\) re-run inline, 1 worker\(s\) left/)

    workers[1].events.fail('messageerror') // owns u2, u4
    expect(report).toHaveBeenCalledTimes(2)
    expect(report.mock.calls[1][0]).toMatch(/\(messageerror\).*0 worker\(s\) left/)
    await Promise.all(ps)
    await pool.decode('u5') // inline from here on: nothing more to report
    expect(report).toHaveBeenCalledTimes(2)
  })

  it('never reports on the healthy path or on an ordinary {ok:false} decode failure', async () => {
    const { pool, workers, report } = harness(2)
    const a = pool.decode('u1')
    const b = pool.decode('u2')
    workers[0].events.message(workerResult(1, 1))
    workers[1].events.message({ id: 2, ok: false, error: 'fetch failed: 404 u2' })
    await a
    await expect(b).rejects.toThrow('404')
    expect(report).not.toHaveBeenCalled()
    expect(pool.healthy).toBe(2)
  })

  it('reports through console.error by default', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    let events: WorkerEvents | null = null
    const pool = new DecodePool(
      (ev) => {
        events = ev
        return { post: () => {}, terminate: () => {} }
      },
      async () => inlineTable(1),
      1,
    )
    const p = pool.decode('u1')
    events!.fail('boom')
    await p
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0][0])).toMatch(/decode worker failed \(boom\)/)
    error.mockRestore()
  })

  it('healthy does not spawn workers', () => {
    const { pool, createWorker } = harness(2)
    expect(pool.healthy).toBe(0)
    expect(createWorker).not.toHaveBeenCalled()
  })
})

describe('DecodePool — routing by cost hint (manifest bytes)', () => {
  const MID = 31_212_977
  const R5 = 6_428_136
  const urls = (w: FakeWorker) => w.posted.map((r) => r.url)

  it('(b) with a large decode in flight, N tiles all go to the other slot', () => {
    const { pool, workers } = harness()
    pool.decode('mid', MID)
    for (let t = 0; t < 8; t++) pool.decode(`t${t}`)
    expect(urls(workers[0])).toEqual(['mid'])
    expect(urls(workers[1])).toEqual(['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7'])
  })

  it('(b) with both slots idle, routing is unchanged: least pending, first on a tie', () => {
    // The same calls with and without hints for small jobs route identically, and as the
    // pre-hint pool did (alternating while nothing settles).
    const plain = harness()
    const hinted = harness()
    for (let t = 0; t < 6; t++) {
      plain.pool.decode(`u${t}`)
      hinted.pool.decode(`u${t}`, 200_000)
    }
    expect(urls(plain.workers[0])).toEqual(['u0', 'u2', 'u4'])
    expect(urls(plain.workers[1])).toEqual(['u1', 'u3', 'u5'])
    expect(hinted.workers.map(urls)).toEqual(plain.workers.map(urls))
    // A single large job on idle slots goes where any first job goes.
    const big = harness()
    big.pool.decode('mid', MID)
    expect(urls(big.workers[0])).toEqual(['mid'])
  })

  it('with r5 and mid both in flight, tiles go to r5’s slot — the one that frees up first', () => {
    // The 2026-11-30 probe: r5 → w0, mid → w1, then 8 tiles routed w0 w1 w0 w1 … so half
    // queued behind mid. Now all of them queue behind the 6 MB decode, none behind 31 MB.
    const { pool, workers } = harness()
    pool.decode('r5', R5)
    pool.decode('mid', MID)
    for (let t = 0; t < 8; t++) pool.decode(`t${t}`)
    expect(urls(workers[0])).toEqual(['r5', 't0', 't1', 't2', 't3', 't4', 't5', 't6', 't7'])
    expect(urls(workers[1])).toEqual(['mid'])
  })

  it('a large job avoids a slot holding another; once it settles, routing is by count again', () => {
    const { pool, workers } = harness()
    pool.decode('t0')
    pool.decode('t1')
    pool.decode('t2') // w0: t0 t2, w1: t1
    pool.decode('r5', R5) // → w1 (fewer pending)
    pool.decode('mid', MID) // both hold… w0 holds no large job → w0
    expect(urls(workers[0])).toEqual(['t0', 't2', 'mid'])
    expect(urls(workers[1])).toEqual(['t1', 'r5'])
    pool.decode('t3') // w1 holds 6 MB, w0 31 MB → w1
    expect(urls(workers[1]).at(-1)).toBe('t3')
    // mid settles: w0 holds no large job any more → the next tile goes there.
    workers[0].events.message(workerResult(5, 5))
    pool.decode('t4')
    expect(urls(workers[0]).at(-1)).toBe('t4')
  })

  it('the threshold sits between the largest tile and r5; a hint below it is small', () => {
    expect(LARGE_DECODE_BYTES).toBeGreaterThan(270_000)
    expect(LARGE_DECODE_BYTES).toBeLessThan(R5)
    const { pool, workers } = harness()
    pool.decode('t0', LARGE_DECODE_BYTES - 1)
    pool.decode('t1')
    pool.decode('t2')
    expect(urls(workers[0])).toEqual(['t0', 't2'])
  })

  it('the slot taking every tile dies: its tiles re-run inline and new ones go to the busy slot — nothing hangs', async () => {
    const { pool, workers, decodeInline, report } = harness()
    pool.decode('mid', MID)
    const tiles = [1, 2, 3].map((k) => track(pool.decode(`u${k}`)))
    expect(urls(workers[1])).toEqual(['u1', 'u2', 'u3'])
    workers[1].events.fail('boom')
    await flush()
    expect(tiles.map((t) => t.state)).toEqual(['resolved', 'resolved', 'resolved'])
    expect(decodeInline.mock.calls.map((c) => c[0])).toEqual(['u1', 'u2', 'u3'])
    expect(report).toHaveBeenCalledTimes(1)
    pool.decode('u4')
    expect(urls(workers[0])).toEqual(['mid', 'u4'])
    expect(pool.healthy).toBe(1)
  })
})
