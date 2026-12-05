/**
 * Cells whose H3 polygon crosses the antimeridian, on the COMMITTED data: they store their
 * H3 cell centre (`pipeline/kontur_common.py` `antimeridian_centres`, applied to the
 * committed files by `pipeline/repair_antimeridian.py`), so the tooltip prints the right
 * place and the app's own cull (`cullForView`) keeps them in a view over Fiji.
 *
 * Until 2026-12 they stored `ST_Centroid` of the polygon split across ±180° in EPSG:3857 —
 * up to 16,166 km away (e.g. 869b436f7ffffff at 8.18° W). The "before" cases below put that
 * stored value back into a copy of the tier and show the same cull dropping the cell.
 * `verify:data` holds every tier to "within one cell edge of the H3 centre"; this is the
 * user-visible half.
 */
import { readFileSync } from 'node:fs'
import { cellToLatLng } from 'h3-js'
import { parquetMetadataAsync } from 'hyparquet'
import { parquetReadColumn } from 'hyparquet/src/read.js'
import { describe, expect, it } from 'vitest'
import { h3Column, packH3 } from '../src/data/h3Column.ts'
import { cullForView, cullWindowCells } from '../src/lib/lod.ts'

const manifest = JSON.parse(readFileSync(new URL('../public/data/manifest.json', import.meta.url), 'utf8'))
const byLod = Object.fromEntries(manifest.lods.map((e) => [e.lod, e]))
const CANVAS = { width: 1280, height: 800 }
/** Over Fiji (Vanua Levu / Taveuni), where the crossing cells are. */
const FIJI = { longitude: 179.5, latitude: -16.8 }

async function readFile(rel) {
  const b = readFileSync(new URL(`../public/${rel}`, import.meta.url))
  const bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  const file = { byteLength: bytes.byteLength, slice: (s, e) => bytes.slice(s, e) }
  const metadata = await parquetMetadataAsync(file)
  const col = (name) => parquetReadColumn({ file, metadata, columns: [name] })
  const f32 = (c) => (c instanceof Float32Array ? c : Float32Array.from(c))
  return { ids: await col('h3'), population: f32(await col('population')), lng: f32(await col('lng')), lat: f32(await col('lat')) }
}

/** A LodData over decoded columns, as the decode worker hands the app one. */
function tier(entry, cols, lng = cols.lng, lat = cols.lat) {
  return {
    lod: entry.lod,
    h3Res: entry.h3Res,
    approxKm: entry.approxKm,
    h3: h3Column(packH3(cols.ids)),
    population: cols.population,
    lng,
    lat,
    maxPopulation: entry.maxPopulation,
  }
}

/** A copy of the tier with row `i` placed at the split-polygon centroid it used to store. */
function withOldCentroid(entry, cols, i, [lng, lat]) {
  const l = Float32Array.from(cols.lng)
  const p = Float32Array.from(cols.lat)
  l[i] = lng
  p[i] = lat
  return tier(entry, cols, l, p)
}

const kept = (data, view, i) => {
  const { indices } = cullForView(data, view, CANVAS)
  return indices === null || indices.includes(i)
}

describe('antimeridian-crossing cells on the committed data', () => {
  it('849a5d1ffffffff (r4) reports its H3 centre, ≈ 179.97° E', async () => {
    const cols = await readFile(byLod.overview.file)
    const i = cols.ids.indexOf('849a5d1ffffffff')
    expect(i).toBeGreaterThanOrEqual(0)
    const [lat, lng] = cellToLatLng('849a5d1ffffffff')
    expect(cols.lng[i]).toBe(Math.fround(lng))
    expect(cols.lat[i]).toBe(Math.fround(lat))
    expect(cols.lng[i]).toBeCloseTo(179.97, 2)
    expect(cols.lat[i]).toBeCloseTo(-9.21, 2)
    // The overview (71 k cells, under the cap) is never culled: cullForView renders it whole.
    const data = tier(byLod.overview, cols)
    expect(cullForView(data, { ...FIJI, zoom: 3 }, CANVAS).indices).toBeNull()
    // Its cull window over Fiji holds the cell now, and did not with the old centroid (29.97° E).
    expect(cullWindowCells(data, { ...FIJI, zoom: 3 }, CANVAS)).toContain(i)
    const before = withOldCentroid(byLod.overview, cols, i, [29.970064163208008, -9.215052604675293])
    expect(cullWindowCells(before, { ...FIJI, zoom: 3 }, CANVAS)).not.toContain(i)
  })

  it('mid (r6): every crossing cell is kept by cullForView over Fiji; 869b436f7ffffff was dropped before', async () => {
    const entry = byLod.mid
    const cols = await readFile(entry.file)
    const data = tier(entry, cols)
    const view = { ...FIJI, zoom: 6 }
    expect(entry.minZoom).toBeLessThan(view.zoom)
    expect(view.zoom).toBeLessThan(entry.maxZoom)
    const { indices } = cullForView(data, view, CANVAS)
    expect(indices).not.toBeNull() // 2 M cells: really culled
    const keep = new Set(indices)
    const crossing = ['869b4361fffffff', '869b43637ffffff', '869b436d7ffffff', '869b436f7ffffff', '869b5d087ffffff', '869b5d09fffffff', '869b5dc47ffffff', '869b5dc57ffffff', '869b5dc77ffffff']
    for (const h of crossing) {
      const i = cols.ids.indexOf(h)
      expect(i, h).toBeGreaterThanOrEqual(0)
      expect(keep.has(i), h).toBe(true)
    }
    const i = cols.ids.indexOf('869b436f7ffffff')
    expect(cols.lng[i]).toBeCloseTo(-180, 1)
    const before = withOldCentroid(entry, cols, i, [-8.178139686584473, -16.83319854736328])
    expect(kept(before, view, i)).toBe(false)
  }, 60_000)

  it('r8: 889b5d09cdfffff stores ≈ 179.9995° E and is in the cull window over Fiji; at 26.38° E it was not', async () => {
    const entry = byLod.r8
    const cols = await readFile('data/tiles/r8/parent=839b5dfffffffff/data_0.parquet')
    const i = cols.ids.indexOf('889b5d09cdfffff')
    expect(cols.lng[i]).toBeCloseTo(179.9995, 3)
    const view = { longitude: 179.9, latitude: -16.2, zoom: 9 }
    expect(cullWindowCells(tier(entry, cols), view, CANVAS)).toContain(i)
    const before = withOldCentroid(entry, cols, i, [26.38491439819336, -16.1662540435791])
    expect(cullWindowCells(before, view, CANVAS)).not.toContain(i)
  })
})
