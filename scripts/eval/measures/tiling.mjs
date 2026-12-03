/**
 * tiling — what the tile stream does during a place-search flight: the flight simulation
 * `scripts/bench/flight_sim.mjs` (`simulateFlights`), run on the committed manifest and tile
 * indexes with the app's own decisions — the tween and its duration (`src/lib/flight.ts`, the
 * one `Globe.tsx` runs), the hero (`src/lib/hero.ts` `heroZoom` for this canvas), the key each
 * tiled tier serves (`lod.ts` `streamView`) and its parents (`selectParents`). Simulated
 * time, so the numbers are deterministic. Promoted from the 2026-11-30 review's
 * `flight_sim.mjs`; nothing here copies an app constant.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { CANVAS, ROOT, readJson, readManifest } from './io.mjs'
import { FLIGHT_DESTINATIONS, describeFlight, describeNudge, simulateFlights, simulateNudges } from '../../bench/flight_sim.mjs'

const srcModule = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

/**
 * A failed whole tier, behaviourally: drive a whole-tier loader — the app's
 * `WholeTierLoader` (`src/data/wholeTiers.ts`, the one `useGlobeData` runs) unless a test
 * passes another — on a hand-advanced clock with a fake timer queue, through two scenarios:
 *  1. mid fails once: it must not be asked for again before the backoff, must be asked for
 *     again at it, and must load — with one error reported;
 *  2. mid is dead for ten minutes of wanting it with a still view (one view key): attempts
 *     stay within one burst per cool-down (plus the first), one error per burst, and nothing
 *     is delivered — the detail prints the attempt count (the tiles' policy cost 51);
 *  3. mid is dead for ten minutes of a continuous pan (a new view key every 2 s, failures
 *     at once): attempts stay within one burst per move gap (plus the first) — the detail
 *     prints the count (a burst per key change, before the gap, cost 300).
 * Deterministic (no real time). The backoff and the whole tiers' burst, cool-down and move
 * gap (`WHOLE_TIER_*`) come from `src/data/retryPolicy.ts`; nothing here copies them.
 */
export async function wholeTierRetryProbe(Loader) {
  const policy = await srcModule('src/data/retryPolicy.ts')
  Loader ??= (await srcModule('src/data/wholeTiers.ts')).WholeTierLoader
  const MID = { lod: 'mid', file: 'data/mid.parquet', bytes: 31_212_977 }
  const run = (fail) => {
    const clock = { t: 1_000_000 }
    const timers = new Map()
    let id = 0
    let attempts = 0
    let errors = 0
    const delivered = []
    const loader = new Loader(
      async (e) => {
        attempts++
        await Promise.resolve()
        if (fail(attempts)) throw new Error(`probe: ${e.lod} #${attempts} failed`)
        return { lod: e.lod }
      },
      (d) => delivered.push(d.lod),
      {
        now: () => clock.t,
        setTimer: (cb, ms) => {
          timers.set(++id, { at: clock.t + ms, cb })
          return id
        },
        clearTimer: (k) => timers.delete(k),
        report: () => errors++,
      },
    )
    const flush = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve()
    }
    const advance = async (ms) => {
      const end = clock.t + ms
      for (let guard = 0; guard < 100_000; guard++) {
        let next = null
        for (const [k, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [k, t]
        if (!next) break
        clock.t = next[1].at
        timers.delete(next[0])
        next[1].cb()
        await flush()
      }
      clock.t = end
      await flush()
    }
    return { loader, advance, flush, stats: () => ({ attempts, errors, delivered: [...delivered] }) }
  }

  const backoff = policy.retryDelayMs(1)
  const once = run((n) => n === 1)
  once.loader.want([MID])
  await once.flush()
  await once.advance(backoff - 1)
  const early = once.stats().attempts
  await once.advance(1)
  const a = once.stats()
  const healed = early === 1 && a.attempts === 2 && a.delivered.includes('mid') && a.errors === 1

  const WINDOW = 10 * 60_000
  const dead = run(() => true)
  dead.loader.want([MID], 'still')
  await dead.flush()
  await dead.advance(WINDOW)
  dead.loader.stop?.()
  const b = dead.stats()
  const maxBursts = 1 + Math.floor(WINDOW / policy.WHOLE_TIER_COOLDOWN_MS)
  const bound = maxBursts * policy.WHOLE_TIER_MAX_ATTEMPTS
  const bursts = Math.ceil(b.attempts / policy.WHOLE_TIER_MAX_ATTEMPTS)
  const bounded = b.attempts > 0 && b.attempts <= bound && b.errors === bursts && b.delivered.length === 0

  const PAN_STEP = 2000
  const pan = run(() => true)
  for (let i = 0; i < WINDOW / PAN_STEP; i++) {
    pan.loader.want([MID], `pan${i}`)
    await pan.advance(PAN_STEP)
  }
  pan.loader.stop?.()
  const p = pan.stats()
  const panBound = (1 + Math.floor(WINDOW / policy.WHOLE_TIER_MOVE_GAP_MS)) * policy.WHOLE_TIER_MAX_ATTEMPTS
  const panBounded = p.attempts > 0 && p.attempts <= panBound && p.delivered.length === 0

  return {
    ok: healed && bounded && panBounded,
    detail:
      `fail once → ${early === 1 ? 'not re-requested before' : `${early} attempts before`} the ${backoff} ms backoff, ` +
      `${a.attempts} attempts by its end, ${a.delivered.includes('mid') ? 'loaded' : 'not loaded'}, ${a.errors} error(s); ` +
      `dead for ${WINDOW / 60_000} min with a still view → ${b.attempts} attempts in 10 min (bound ${bound}), ${b.errors} error(s) for ${bursts} burst(s); ` +
      `dead under a continuous pan (a new view key every ${PAN_STEP / 1000} s) → ${p.attempts} attempts in 10 min (bound ${panBound}), ${p.errors} error(s)`,
  }
}

export async function measureTiling() {
  const manifest = await readManifest()
  const { flights, durationMs } = await simulateFlights({ manifest, canvas: CANVAS, readJson })
  for (const f of flights) if (!f.tiled) throw new Error(`${f.name}: the flight lands on whole tier ${f.tier}, not a tiled one`)
  const worstStart = Math.max(...flights.map((f) => f.firstMs ?? durationMs))
  const requestedSum = flights.reduce((a, f) => a + f.requested, 0)
  const neededSum = flights.reduce((a, f) => a + f.needed, 0)
  const rows = flights.map(describeFlight)
  const { nudges } = await simulateNudges({ manifest, canvas: CANVAS })
  const uncovered = nudges.reduce((a, r) => a + r.uncovered, 0)

  // A failed whole tier: the app's whole-tier loader, driven on a fake clock (behavioural).
  const retry = await wholeTierRetryProbe()

  return {
    'tiling.flight_stream_start_ms': { value: worstStart, detail: `worst of ${FLIGHT_DESTINATIONS.length} ${durationMs} ms flights from the hero on ${CANVAS.width}×${CANVAS.height} — ${rows.join('; ')}` },
    'tiling.flight_overfetch_ratio': { value: requestedSum / neededSum, detail: `Σ tiles requested in flight ${requestedSum} ÷ Σ tiles the destinations need ${neededSum} — ${rows.join('; ')}` },
    'tiling.nudge_uncovered_frames': { value: uncovered, detail: `${nudges.length} nudges on ${CANVAS.width}×${CANVAS.height}, the tiles of every served key published at once — ${nudges.map(describeNudge).join('; ')}` },
    'tiling.whole_tier_retry': { value: retry.ok ? 1 : 0, detail: `WholeTierLoader on a fake clock (src/data/wholeTiers.ts): ${retry.detail}` },
  }
}
