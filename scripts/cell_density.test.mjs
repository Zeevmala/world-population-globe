/**
 * The density encoding's area model against the COMMITTED whole tiers (`src/lib/cellDensity.ts`):
 * on a 10 k-cell strided sample of each of overview / r5 / mid, plus every published cell
 * within 3° of an icosahedron vertex (where H3's cells are smallest), the column's density
 * (population ÷ modelled area) is within 2 % of population ÷ h3-js `cellArea`. The `src/**`
 * tests cannot read files (no Node types there), so the real-data half lives here; the
 * synthetic r4–r8 half is `src/lib/cellDensity.test.ts`.
 *
 * Cells whose STORED centroid is more than one cell edge from their H3 centre are left out
 * and counted: the model places a cell by its stored lng/lat (the cull's unit vectors), and
 * 27 cells of these tiers store a centroid on the wrong side of the antimeridian (Fiji,
 * Chukotka — the queued "Antimeridian centroids" item; e.g. 849b5d7ffffffff stored at
 * 21.5° E, its centre at 179.98° E, modelled 23 % off). That item's fix makes this count 0.
 */
import { readFileSync } from 'node:fs'
import { cellArea, cellToLatLng, getHexagonEdgeLengthAvg, getPentagons } from 'h3-js'
import { parquetMetadataAsync } from 'hyparquet'
import { parquetReadColumn } from 'hyparquet/src/read.js'
import { describe, expect, it } from 'vitest'
import { h3Column, packH3 } from '../src/data/h3Column.ts'
import { cellDensities } from '../src/lib/cellDensity.ts'
import { cellAreaKm2 } from '../src/lib/density.ts'
import { h3Words } from '../src/lib/h3Boundary.ts'
import { unitVectors } from '../src/lib/lod.ts'

const manifest = JSON.parse(readFileSync(new URL('../public/data/manifest.json', import.meta.url), 'utf8'))
const SAMPLE = 10_000
const NEAR_VERTEX_DEG = 3
/** Cells per tier known to store an antimeridian-split centroid (2026-11-30 data audit). */
const KNOWN_OFF = { overview: 18, r5: 0, mid: 9 }

async function readTier(entry) {
  const b = readFileSync(new URL(`../public/${entry.file}`, import.meta.url))
  const bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  const file = { byteLength: bytes.byteLength, slice: (s, e) => bytes.slice(s, e) }
  const metadata = await parquetMetadataAsync(file)
  const col = (name) => parquetReadColumn({ file, metadata, columns: [name] })
  const f32 = (c) => (c instanceof Float32Array ? c : Float32Array.from(c))
  const ids = await col('h3')
  return {
    ids,
    data: {
      lod: entry.lod,
      h3Res: entry.h3Res,
      approxKm: entry.approxKm,
      h3: h3Column(packH3(ids)),
      population: f32(await col('population')),
      lng: f32(await col('lng')),
      lat: f32(await col('lat')),
      maxPopulation: entry.maxPopulation,
    },
  }
}

const DEG = Math.PI / 180
const vertices = getPentagons(0).map((p) => {
  const [la, ln] = cellToLatLng(p)
  return [Math.cos(la * DEG) * Math.cos(ln * DEG), Math.cos(la * DEG) * Math.sin(ln * DEG), Math.sin(la * DEG)]
})

describe('the column density on the committed whole tiers', () => {
  for (const entry of manifest.lods.filter((e) => e.file)) {
    it(`${entry.lod}: within 2 % of population ÷ exact area on a ${SAMPLE.toLocaleString('en-US')}-cell sample + every cell by a vertex`, async () => {
      const { ids, data } = await readTier(entry)
      const n = ids.length
      const u = unitVectors(data)
      const cos = Math.cos(NEAR_VERTEX_DEG * DEG)
      const pick = new Set()
      for (let k = 0; k < SAMPLE; k++) pick.add(Math.floor((k * n) / SAMPLE))
      let nearVertex = 0
      for (let i = 0; i < n; i++) {
        if (vertices.some(([x, y, z]) => u.x[i] * x + u.y[i] * y + u.z[i] * z >= cos)) {
          pick.add(i)
          nearVertex++
        }
      }
      // Stored centroid vs the H3 centre (great-circle km).
      const edgeKm = getHexagonEdgeLengthAvg(entry.h3Res, 'km')
      let off = 0
      const placed = (i) => {
        const [la, ln] = cellToLatLng(ids[i])
        const c = Math.cos(la * DEG)
        const dot = u.x[i] * c * Math.cos(ln * DEG) + u.y[i] * c * Math.sin(ln * DEG) + u.z[i] * Math.sin(la * DEG)
        const ok = 6371 * Math.acos(Math.min(1, dot)) <= edgeKm
        if (!ok) off++
        return ok
      }
      const idx = Uint32Array.from([...pick].filter((i) => data.population[i] > 0 && placed(i)))
      const d = cellDensities(data.population, u, h3Words(data.h3.packed), idx, idx.length, cellAreaKm2(entry.h3Res))
      let worst = { err: 0, h3: '' }
      idx.forEach((i, k) => {
        const exact = data.population[i] / cellArea(ids[i], 'km2')
        const err = Math.abs(d[k] / exact - 1)
        if (err > worst.err) worst = { err, h3: ids[i] }
      })
      console.log(`${entry.lod}: ${idx.length} cells (${nearVertex} within ${NEAR_VERTEX_DEG}° of a vertex; ${off} left out, stored centroid off its cell), worst |model ÷ exact − 1| = ${(worst.err * 100).toFixed(3)} % at ${worst.h3}`)
      expect(nearVertex).toBeGreaterThan(0)
      expect(off).toBeLessThanOrEqual(KNOWN_OFF[entry.lod])
      expect(worst.err).toBeLessThan(0.02)
    }, 60_000)
  }
})
