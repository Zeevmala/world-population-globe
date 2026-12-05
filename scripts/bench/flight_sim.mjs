#!/usr/bin/env node
/**
 * What the data layer asks for during a place-search flight, simulated frame by frame on
 * the committed manifest and tile indexes with the app's own decisions — the tween
 * (`src/lib/flight.ts`, the one `Globe.tsx` runs), the hero (`src/lib/hero.ts` `heroZoom`),
 * the arrival zoom (`tierPlan.ts` `arrivalZoom`), the key each tiled tier's stream serves
 * (`lod.ts` `streamView` → `tiles.ts` `tileKey`, re-served only when it changes, as
 * `useTileStreaming` does), the parents it selects (`selectParents`), and the whole tiers the
 * loader requests (`wholeTiersFor` of `planView`). Simulated 60 fps time, so the numbers are
 * deterministic. `flyTarget` is set on every frame but the last, where `landed` clears it;
 * the landing frame is what the camera then keeps, so a key served there is a second serve.
 *
 * One simulation, two users: this CLI, and the eval's tiling measure
 * (`scripts/eval/measures/tiling.mjs`), which imports {@link simulateFlights}.
 *
 * Usage: node scripts/bench/flight_sim.mjs [--canvas=1280x800]
 * Prints per city: the tier it lands on, when the destination tier's stream first serves,
 * the keys served in flight and at landing, the tiles requested (and their bytes) against
 * the tiles the destination needs, and anything requested for a tier the flight only
 * crosses; then the zoom nudges ({@link simulateNudges}) and the frames each leaves the tier on
 * screen uncovered. Exit 1 if a flight requests a tile or tier its destination does not need,
 * serves again at landing, or a nudge uncovers the tier on screen on any frame.
 */
import { readFile } from 'node:fs/promises'
import { register } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const src = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const FLIGHT_DESTINATIONS = [
  ['Tokyo', 139.7, 35.68],
  ['Delhi', 77.2, 28.6],
  ['São Paulo', -46.63, -23.55],
  ['Cairo', 31.24, 30.04],
]

const FRAME_MS = 1000 / 60

/**
 * Fly from the hero to each destination on `canvas`. `readJson(rel)` reads a file under
 * `public/`; `fileBytes(rel)`, if given, its size (for the byte columns). Needs a module
 * loader that resolves `src/`'s extensionless imports (`scripts/eval/ts-hooks.mjs`).
 */
export async function simulateFlights({ manifest, canvas, readJson, fileBytes, destinations = FLIGHT_DESTINATIONS }) {
  const { streamView } = await src('src/lib/lod.ts')
  const { selectParents, tileKey } = await src('src/lib/tiles.ts')
  const { arrivalZoom, flightTier, planView, wholeTiersFor } = await src('src/lib/tierPlan.ts')
  const { HERO_CENTER, heroZoom } = await src('src/lib/hero.ts')
  const { FLIGHT_MS, flightTween } = await src('src/lib/flight.ts')
  const { TILE_CACHE_MAX } = await src('src/data/tileStream.ts')
  const lods = manifest.lods
  const tiers = lods.flatMap((l, i) => (l.tiled ? [i] : []))
  const index = {}
  for (const i of tiers) index[lods[i].lod] = new Map((await readJson(lods[i].indexFile)).tiles.map((t) => [t.parent, t.file]))
  const parentsOf = (i, view) => selectParents(view, canvas, lods[i].tileParentRes, TILE_CACHE_MAX).visible.filter((p) => index[lods[i].lod].has(p))
  const bytes = async (lod, parents) => {
    if (!fileBytes) return null
    let b = 0
    for (const p of parents) b += await fileBytes(index[lod].get(p))
    return b
  }

  const hero = { longitude: HERO_CENTER.longitude, latitude: HERO_CENTER.latitude, zoom: heroZoom(canvas) }
  const flights = []
  for (const [name, lng, lat] of destinations) {
    const target = { longitude: lng, latitude: lat, zoom: arrivalZoom(manifest, lat, canvas) }
    const tier = flightTier(target, canvas, manifest)
    const { at } = flightTween(hero, target)
    const n = Math.round(FLIGHT_MS / FRAME_MS)
    const keys = Object.fromEntries(tiers.map((i) => [i, '']))
    const requested = Object.fromEntries(tiers.map((i) => [lods[i].lod, new Set()]))
    const wholeRequested = new Set()
    let firstMs = null
    let servedInFlight = 0
    let servedAtLanding = 0
    for (let f = 0; f <= n; f++) {
      const view = at(f / n)
      const flight = f < n ? target : null
      for (const e of wholeTiersFor(planView(view, flight), canvas, manifest, {})) wholeRequested.add(e.lod)
      for (const i of tiers) {
        const v = streamView(lods, i, view, canvas, 'overview', flight)
        if (!v) {
          keys[i] = ''
          continue
        }
        if (lods[i].lod === tier && firstMs === null) firstMs = f * FRAME_MS
        const key = tileKey(v, canvas)
        if (key === keys[i]) continue
        keys[i] = key
        if (flight) servedInFlight++
        else servedAtLanding++
        for (const p of parentsOf(i, v)) requested[lods[i].lod].add(p)
      }
    }
    const ti = lods.findIndex((l) => l.lod === tier)
    const needed = lods[ti].tiled ? parentsOf(ti, target) : []
    const want = requested[tier] ?? new Set()
    const crossed = Object.entries(requested).filter(([lod, s]) => lod !== tier && s.size).map(([lod, s]) => `${lod} ${s.size}`)
    const wholeCrossed = [...wholeRequested].filter((lod) => !wholeTiersFor(target, canvas, manifest, {}).some((e) => e.lod === lod))
    flights.push({
      name,
      tier,
      tiled: !!lods[ti].tiled,
      zoom: target.zoom,
      firstMs,
      servedInFlight,
      servedAtLanding,
      requested: want.size,
      needed: needed.length,
      extra: [...want].filter((p) => !needed.includes(p)).length,
      missing: needed.filter((p) => !want.has(p)).length,
      requestedBytes: await bytes(tier, want),
      neededBytes: await bytes(tier, needed),
      crossedTiles: crossed,
      crossedWhole: wholeCrossed,
    })
  }
  return { hero, durationMs: FLIGHT_MS, flights }
}

/**
 * Zoom nudges (+/−: the store's `zoomBy`, which sets `flyTarget` too — a `zoomOnly` flight of
 * `NUDGE_ZOOM` over `NUDGE_MS`) at each destination: in and out from its arrival zoom, and in
 * from just inside r7's band across r8's threshold. The tier on screen at take-off starts
 * with its tiles for the camera published; every key a stream serves is then published at
 * once, as `serve` does when the tiles are cached (`settled` = the key's visible parents) —
 * the worst case. Reports the frames on which that tier's published set no longer covers the
 * camera (`tiles.ts` `tileSetCovers`); any such frame drops the tier on screen for the tier
 * below, a visible flicker.
 */
export async function simulateNudges({ manifest, canvas, destinations = FLIGHT_DESTINATIONS }) {
  const { streamView } = await src('src/lib/lod.ts')
  const { selectParents, tileKey, tileSetCovers } = await src('src/lib/tiles.ts')
  const { arrivalZoom } = await src('src/lib/tierPlan.ts')
  const { tierEntry, wantedIndex } = await src('src/lib/tierBands.ts')
  const { MAX_ZOOM, MIN_ZOOM } = await src('src/lib/camera.ts')
  const { NUDGE_MS, NUDGE_ZOOM, flightTween } = await src('src/lib/flight.ts')
  const { TILE_CACHE_MAX } = await src('src/data/tileStream.ts')
  const lods = manifest.lods
  const finest = lods.length - 1
  const publish = (i, view) => {
    const sel = selectParents(view, canvas, lods[i].tileParentRes, TILE_CACHE_MAX)
    return { lod: lods[i].lod, parentRes: lods[i].tileParentRes, status: 'ready', key: sel.key, settled: new Set(sel.visible), data: { h3: { length: 1 } }, parents: sel.visible }
  }
  const n = Math.round(NUDGE_MS / FRAME_MS)
  const nudges = []
  for (const [name, lng, lat] of destinations) {
    const arrival = arrivalZoom(manifest, lat, canvas)
    const cases = [
      ['in', arrival, NUDGE_ZOOM],
      ['out', arrival, -NUDGE_ZOOM],
      ['into ' + lods[finest].lod, tierEntry(lods, finest, lat, canvas) - NUDGE_ZOOM / 2, NUDGE_ZOOM],
    ]
    for (const [what, zoom, dz] of cases) {
      const start = { longitude: lng, latitude: lat, zoom }
      const target = { longitude: lng, latitude: lat, zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom + dz)), zoomOnly: true }
      const active = wantedIndex(start, canvas, lods)
      if (!lods[active].tiled) throw new Error(`${name} ${what}: starts on whole tier ${lods[active].lod}, not a tiled one`)
      const { at } = flightTween(start, target)
      let set = publish(active, start)
      const uncovered = []
      for (let f = 0; f <= n; f++) {
        const view = at(f / n)
        const v = streamView(lods, active, view, canvas, lods[active].lod, f < n ? target : null)
        if (v && tileKey(v, canvas) !== set.key) set = publish(active, v)
        if (!tileSetCovers(set, view, canvas)) uncovered.push(f)
      }
      nudges.push({ name, what, from: start.zoom, to: target.zoom, tier: lods[active].lod, frames: n + 1, uncovered: uncovered.length })
    }
  }
  return { durationMs: NUDGE_MS, nudges }
}

/** One line per nudge. */
export function describeNudge(r) {
  return `${r.name} ${r.what} z${r.from.toFixed(2)}→${r.to.toFixed(2)} (${r.tier} on screen): uncovered ${r.uncovered}/${r.frames} frames`
}

/** One line per flight. */
export function describeFlight(r) {
  const mb = (b) => (b == null ? '' : ` (${(b / 1e6).toFixed(2)} MB)`)
  return (
    `${r.name} → ${r.tier} z${r.zoom.toFixed(2)}: first served at ${r.firstMs == null ? 'never' : `${Math.round(r.firstMs)} ms`}; ` +
    `keys served in flight ${r.servedInFlight}, at landing ${r.servedAtLanding}; ` +
    `tiles requested ${r.requested}${mb(r.requestedBytes)}, destination needs ${r.needed}${mb(r.neededBytes)}` +
    ` (extra ${r.extra}, missing ${r.missing}); crossed bands: ${[...r.crossedTiles, ...r.crossedWhole].join(', ') || 'nothing'}`
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  register('../eval/ts-hooks.mjs', import.meta.url)
  const arg = process.argv.find((a) => a.startsWith('--canvas='))
  const [width, height] = arg ? arg.split('=')[1].split('x').map(Number) : [1280, 800]
  const canvas = { width, height }
  const pub = (rel) => path.join(ROOT, 'public', rel)
  const manifest = JSON.parse(await readFile(pub('data/manifest.json'), 'utf8'))
  const res = await simulateFlights({
    manifest,
    canvas,
    readJson: async (rel) => JSON.parse(await readFile(pub(rel), 'utf8')),
    fileBytes: async (rel) => (await readFile(pub(rel))).byteLength,
  })
  console.log(`hero (${res.hero.longitude}, ${res.hero.latitude}, z${res.hero.zoom.toFixed(2)}) on ${width}×${height}, ${res.durationMs} ms flights at 60 fps`)
  for (const r of res.flights) console.log(describeFlight(r))
  const nudged = await simulateNudges({ manifest, canvas })
  console.log(`zoom nudges (${nudged.durationMs} ms): frames the tier on screen at take-off does not cover the camera`)
  for (const r of nudged.nudges) console.log(describeNudge(r))
  const bad = res.flights.filter((r) => r.extra || r.missing || r.servedAtLanding || r.crossedTiles.length || r.crossedWhole.length)
  process.exit(bad.length || nudged.nudges.some((r) => r.uncovered) ? 1 : 0)
}
