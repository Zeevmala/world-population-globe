/**
 * tiling — what the tile stream does during a place-search flight: the flight simulation
 * `scripts/bench/flight_sim.mjs` (`simulateFlights`), run on the committed manifest and tile
 * indexes with the app's own decisions — the tween and its duration (`src/lib/flight.ts`, the
 * one `Globe.tsx` runs), the hero (`src/lib/hero.ts` `heroZoom` for this canvas), the key each
 * tiled tier serves (`lod.ts` `streamView`) and its parents (`selectParents`). Simulated
 * time, so the numbers are deterministic. Promoted from the 2026-11-30 review's
 * `flight_sim.mjs`; nothing here copies an app constant.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { CANVAS, ROOT, readJson, readManifest } from './io.mjs'
import { FLIGHT_DESTINATIONS, describeFlight, describeNudge, simulateFlights, simulateNudges } from '../../bench/flight_sim.mjs'

/** Does a failure handler in this source remove the tier from `requested`? (see measureTiling) */
export function wholeTierRetryProbe(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  for (const m of code.matchAll(/\.catch\(|\bcatch\s*\(/g)) {
    if (/requested\.current\.delete\(/.test(code.slice(m.index, m.index + 600))) return true
  }
  return false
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

  // A failed whole tier: `useGlobeData.ts` adds the tier to its `requested` ref before the
  // fetch and only logs a failure, so the tier is never asked for again. The decision lives
  // inside a React hook, which no Node test can drive, so this is a static probe — made hard
  // to satisfy by accident: "yes" only when a failure handler (`.catch(` or `catch (`) itself
  // takes the tier back out of `requested` (`requested.current.delete(`) within the handler's
  // next 600 characters, comments stripped. A word like "retry" elsewhere does not count.
  // The queued item "Retry a failed whole tier" moves the decision into a pure function;
  // this probe should then call that function instead (registry levelUp).
  const retries = wholeTierRetryProbe(await readFile(path.join(ROOT, 'src/data/useGlobeData.ts'), 'utf8'))

  return {
    'tiling.flight_stream_start_ms': { value: worstStart, detail: `worst of ${FLIGHT_DESTINATIONS.length} ${durationMs} ms flights from the hero on ${CANVAS.width}×${CANVAS.height} — ${rows.join('; ')}` },
    'tiling.flight_overfetch_ratio': { value: requestedSum / neededSum, detail: `Σ tiles requested in flight ${requestedSum} ÷ Σ tiles the destinations need ${neededSum} — ${rows.join('; ')}` },
    'tiling.nudge_uncovered_frames': { value: uncovered, detail: `${nudges.length} nudges on ${CANVAS.width}×${CANVAS.height}, the tiles of every served key published at once — ${nudges.map(describeNudge).join('; ')}` },
    'tiling.whole_tier_retry': { value: retries ? 1 : 0, detail: retries ? 'a failure handler in useGlobeData.ts takes the tier out of `requested`, so it can be asked for again (static probe)' : 'useGlobeData.ts never re-requests a failed whole tier: no failure handler takes it out of `requested` (static probe of the hook)' },
  }
}
