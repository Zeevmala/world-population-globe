/**
 * Shared IO for the eval measures: the repo root, whole-file Parquet reads exactly as the
 * app does them (the file read whole, never a range read — CLAUDE.md, "Parquet over HTTP
 * is fetched whole"), and the manifest.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parquetMetadataAsync } from 'hyparquet'
import { parquetReadColumn } from 'hyparquet/src/read.js'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const PUBLIC = path.join(ROOT, 'public')
export const CANVAS = { width: 1280, height: 800 }

/** Import a module of the app (`src/...`) by its repo-relative path. */
export const importSrc = (rel) => import(path.join(ROOT, rel))

export async function readManifest() {
  return JSON.parse(await readFile(path.join(PUBLIC, 'data', 'manifest.json'), 'utf8'))
}

export async function readJson(rel) {
  return JSON.parse(await readFile(path.join(PUBLIC, rel), 'utf8'))
}

const f32 = (c) => (c instanceof Float32Array ? c : Float32Array.from(c))

/**
 * Read the named columns of a committed Parquet file (path relative to `public/`), the
 * whole file at once (as `src/data/parquet.ts` does after its whole-file fetch). Float
 * columns come back as Float32Array, as `decode.worker.ts` hands them to the app; `h3`
 * stays the decoded string array.
 */
export async function readParquet(rel, columns) {
  const buf = await readFile(path.join(PUBLIC, rel))
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const file = { byteLength: bytes.byteLength, slice: (s, e) => bytes.slice(s, e) }
  const metadata = await parquetMetadataAsync(file)
  const out = { bytes: buf.byteLength }
  for (const name of columns) {
    const col = await parquetReadColumn({ file, metadata, columns: [name] })
    out[name] = name === 'h3' ? col : f32(col)
  }
  return out
}

/** A whole tier as the app's `LodData` (packed H3 column, Float32 columns). */
export async function loadTier(manifest, lod) {
  const entry = manifest.lods.find((l) => l.lod === lod)
  const { h3Column, packH3 } = await importSrc('src/data/h3Column.ts')
  const c = await readParquet(entry.file, ['h3', 'population', 'lng', 'lat'])
  return {
    lod,
    h3Res: entry.h3Res,
    approxKm: entry.approxKm ?? 1,
    h3: h3Column(packH3(c.h3)),
    population: c.population,
    lng: c.lng,
    lat: c.lat,
    maxPopulation: entry.maxPopulation,
  }
}
