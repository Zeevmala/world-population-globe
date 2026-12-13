#!/usr/bin/env node
// Every Parquet cell's stored lng/lat must sit at its own H3 cell (the client culls on lng/lat,
// while the hexagon is drawn from the H3 index). Catches a lat/lon swap, metres leaking from the
// EPSG:3857 source, and centroids averaged across the antimeridian. Prints one JSON line.
// Usage (from the repo root): node .factory/evals-centroids.mjs [public/data]
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { cellToLatLng, getResolution, isValidCell } from 'h3-js'
import { parquetMetadataAsync } from 'hyparquet'
import { parquetReadColumn } from 'hyparquet/src/read.js'

const DATA = path.resolve(process.argv[2] ?? 'public/data')
const PUBLIC = path.dirname(DATA)
const manifest = JSON.parse(await readFile(path.join(DATA, 'manifest.json'), 'utf8'))

async function columns(abs) {
  const buf = await readFile(abs)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const file = { byteLength: ab.byteLength, slice: (s, e) => ab.slice(s, e) }
  const metadata = await parquetMetadataAsync(file)
  const col = (c) => parquetReadColumn({ file, metadata, columns: [c] })
  return { h3: await col('h3'), lng: await col('lng'), lat: await col('lat') }
}

/** Great-circle-ish distance in degrees of latitude, longitude wrapped at ±180. */
function offsetDeg(lng, lat, cLng, cLat) {
  const dLng = Math.abs(((lng - cLng + 540) % 360) - 180) * Math.cos((cLat * Math.PI) / 180)
  return Math.hypot(dLng, lat - cLat)
}

const result = { rows: 0, off: 0, swapped: 0, invalid: 0, tiers: [], examples: [] }
async function checkFile(abs, lod, counts) {
  const { h3, lng, lat } = await columns(abs)
  const tol = (lod.approxKm / 111) * 1.5
  for (let i = 0; i < h3.length; i++) {
    counts.rows++
    if (!isValidCell(h3[i]) || getResolution(h3[i]) !== lod.h3Res) { counts.invalid++; continue }
    const [cLat, cLng] = cellToLatLng(h3[i])
    if (offsetDeg(lng[i], lat[i], cLng, cLat) <= tol) continue
    counts.off++
    if (offsetDeg(lat[i], lng[i], cLng, cLat) <= tol) counts.swapped++
    if (result.examples.length < 3) result.examples.push(`${lod.lod} ${h3[i]} at ${lng[i].toFixed(2)},${lat[i].toFixed(2)} vs ${cLng.toFixed(2)},${cLat.toFixed(2)}`)
  }
}

for (const lod of manifest.lods) {
  const counts = { rows: 0, off: 0, swapped: 0, invalid: 0 }
  if (lod.tiled) {
    const index = JSON.parse(await readFile(path.join(PUBLIC, lod.indexFile), 'utf8'))
    for (const t of index.tiles) await checkFile(path.join(PUBLIC, t.file), lod, counts)
  } else {
    await checkFile(path.join(PUBLIC, lod.file), lod, counts)
  }
  for (const k of ['rows', 'off', 'swapped', 'invalid']) result[k] += counts[k]
  result.tiers.push(`${lod.lod} ${counts.off + counts.invalid}/${counts.rows}`)
}
console.log(JSON.stringify(result))
