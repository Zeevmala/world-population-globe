/**
 * tiling — what the tile stream does during a place-search flight, simulated frame by
 * frame on the committed tile indexes with the app's own decisions (`streamWanted`,
 * `selectParents`, `tileKey`, `flightTier`, `arrivalZoom`). Simulated time, so the numbers
 * are deterministic. Promoted from the 2026-11-30 review's `flight_sim.mjs`.
 *
 * The tween is `Globe.tsx`'s fly-to: 1600 ms (`flyTarget.durationMs ?? 1600`), cubic
 * ease-in-out, from the hero (25, 20, z1.3 — `useGlobeStore.ts` INITIAL_VIEW) at 60 fps.
 * Both constants live inside a component; if they change there, change them here.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { CANVAS, ROOT, importSrc, readJson, readManifest } from './io.mjs'

const DURATION_MS = 1600
const FRAME_MS = 1000 / 60
const HERO = { longitude: 25, latitude: 20, zoom: 1.3 }
const DESTINATIONS = [
  ['Tokyo', 139.7, 35.68],
  ['Delhi', 77.2, 28.6],
  ['São Paulo', -46.63, -23.55],
  ['Cairo', 31.24, 30.04],
]
/** Does a failure handler in this source remove the tier from `requested`? (see measureTiling) */
export function wholeTierRetryProbe(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  for (const m of code.matchAll(/\.catch\(|\bcatch\s*\(/g)) {
    if (/requested\.current\.delete\(/.test(code.slice(m.index, m.index + 600))) return true
  }
  return false
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

export async function measureTiling() {
  const manifest = await readManifest()
  const lods = manifest.lods
  const { streamWanted } = await importSrc('src/lib/lod.ts')
  const { selectParents, tileKey } = await importSrc('src/lib/tiles.ts')
  const { flightTier, arrivalZoom } = await importSrc('src/lib/tierPlan.ts')
  const { TILE_CACHE_MAX } = await importSrc('src/data/tileStream.ts')
  const idx = {}
  for (const l of lods) if (l.tiled) idx[l.lod] = new Set((await readJson(l.indexFile)).tiles.map((t) => t.parent))

  let worstStart = -1
  let requestedSum = 0
  let neededSum = 0
  const rows = []
  for (const [name, lng, lat] of DESTINATIONS) {
    const target = { longitude: lng, latitude: lat, zoom: arrivalZoom(manifest, lat, CANVAS) }
    const flight = flightTier(target, CANVAS, manifest)
    const i = lods.findIndex((l) => l.lod === flight)
    if (!lods[i].tiled) throw new Error(`${name}: the flight lands on whole tier ${flight}, not a tiled one`)
    let dLng = lng - HERO.longitude
    dLng -= 360 * Math.round(dLng / 360)
    let firstMs = null
    let lastKey = ''
    const requested = new Set()
    for (let f = 0; f * FRAME_MS <= DURATION_MS; f++) {
      const ms = f * FRAME_MS
      const e = ease(Math.min(1, ms / DURATION_MS))
      const view = { longitude: HERO.longitude + dLng * e, latitude: HERO.latitude + (lat - HERO.latitude) * e, zoom: HERO.zoom + (target.zoom - HERO.zoom) * e }
      if (!streamWanted(lods, i, view, CANVAS, 'overview', flight)) continue
      if (firstMs === null) firstMs = ms
      const key = tileKey(view, CANVAS)
      if (key === lastKey) continue
      lastKey = key
      for (const p of selectParents(view, CANVAS, lods[i].tileParentRes, TILE_CACHE_MAX).visible) if (idx[flight].has(p)) requested.add(p)
    }
    const needed = selectParents(target, CANVAS, lods[i].tileParentRes, TILE_CACHE_MAX).visible.filter((p) => idx[flight].has(p))
    worstStart = Math.max(worstStart, firstMs ?? DURATION_MS)
    requestedSum += requested.size
    neededSum += needed.length
    rows.push(`${name} → ${flight}: wanted at ${firstMs == null ? 'never' : Math.round(firstMs)} ms, ${requested.size}/${needed.length} tiles`)
  }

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
    'tiling.flight_stream_start_ms': { value: worstStart, detail: `worst of ${DESTINATIONS.length} flights from the hero on 1280×800 — ${rows.join('; ')}` },
    'tiling.flight_overfetch_ratio': { value: requestedSum / neededSum, detail: `Σ tiles requested in flight ${requestedSum} ÷ Σ tiles the destinations need ${neededSum} — ${rows.join('; ')}` },
    'tiling.whole_tier_retry': { value: retries ? 1 : 0, detail: retries ? 'a failure handler in useGlobeData.ts takes the tier out of `requested`, so it can be asked for again (static probe)' : 'useGlobeData.ts never re-requests a failed whole tier: no failure handler takes it out of `requested` (static probe of the hook)' },
  }
}
