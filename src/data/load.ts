import type { LodData, LodEntry, Manifest } from '../types'
import { decodeTable } from './decodeClient'
import { checkManifest } from '../lib/manifest'

/** Vite base path ('/' in dev, '/world-population-globe/' in prod). */
export const BASE = import.meta.env.BASE_URL

/**
 * Fetch, parse and check the data manifest (`lib/manifest.ts` `checkManifest`: a tier without
 * `maxDensity` falls back to an upper bound, logged; one with no density at all throws).
 */
export async function loadManifest(): Promise<Manifest> {
  const res = await fetch(`${BASE}data/manifest.json`)
  if (!res.ok) throw new Error(`manifest fetch failed: ${res.status}`)
  const { manifest, warnings } = checkManifest(await res.json())
  for (const w of warnings) console.warn(w)
  return manifest
}

/**
 * Load one whole (non-tiled) LOD tier into columnar typed arrays. The fetch and the
 * decode both run in a worker (see `decodeClient`), so entering the `mid` band no
 * longer freezes the camera for the duration of a 2 M-row parse. `priority`: the fetch's
 * (a flight's take-off tier asks for `low` — `wholeTiers.ts` `TAKEOFF_PRIORITY`).
 */
export async function loadLod(entry: LodEntry, priority?: RequestPriority): Promise<LodData> {
  if (!entry.file) throw new Error(`LOD "${entry.lod}" has no file (tiled tiers must stream)`)
  const cols = await decodeTable(`${BASE}${entry.file}`, entry.bytes, priority)
  return {
    lod: entry.lod,
    h3Res: entry.h3Res,
    approxKm: entry.approxKm,
    ...cols,
    maxPopulation: entry.maxPopulation,
  }
}
