import { cellArea, cellToLatLng, gridDisk, latLngToCell } from 'h3-js'
import { describe, expect, it } from 'vitest'
import { h3Column, packH3 } from '../../../src/data/h3Column.ts'
import { buildPopulationLayer } from '../../../src/layers/populationLayer.ts'
import { BoundaryCache } from '../../../src/lib/h3Boundary.ts'
import { cellAreaKm2 } from '../../../src/lib/density.ts'
import { hoverOf, worstHoverRatio } from './data.mjs'

// `data.tooltip_area_ratio` drives the population layer's own `onHover`; it must score 1 on the
// real layer and fall on each way a hover path has been (or could be) wrong — the form it
// replaced compared `trueCellAreaKm2` with `cellArea`, one call with itself, and was 1 always.
const exact = (id) => cellArea(id, 'km2')

function tier(h3Res) {
  // A pentagon's neighbourhood (base cell 4) and Delhi's: the pentagon sets the worst mean-area ratio.
  const ids = [...new Set([...gridDisk(latLngToCell(64.7, 10.5, h3Res), 1), ...gridDisk(latLngToCell(28.6, 77.2, h3Res), 1)])]
  const ll = ids.map((id) => cellToLatLng(id))
  return {
    ids,
    t: {
      lod: `r${h3Res}`,
      h3Res,
      approxKm: 0,
      h3: h3Column(packH3(ids)),
      population: Float32Array.from(ids, (_, i) => 1000 + 37 * i),
      lng: Float32Array.from(ll, ([, x]) => x),
      lat: Float32Array.from(ll, ([y]) => y),
      maxPopulation: 1000 + 37 * ids.length,
    },
  }
}

describe('data.tooltip_area_ratio — probes the layer’s real hover path', () => {
  const { ids, t } = tier(5)
  const cull = Uint32Array.from(ids.map((_, i) => i).filter((i) => i % 3 !== 1).reverse())

  it('scores 1 on the real population layer, drawn whole and through a cull', () => {
    for (const indices of [null, cull]) {
      const hover = hoverOf(buildPopulationLayer, t, indices, 40_000, new BoundaryCache(256))
      expect(worstHoverRatio(t, ids, indices, hover, exact).r).toBeCloseTo(1, 6)
    }
  })

  it('falls when the hover divides by the mean cell area', () => {
    const real = hoverOf(buildPopulationLayer, t, null, 40_000, new BoundaryCache(256))
    const mean = (k) => {
      const h = real(k)
      return h && { ...h, density: h.population / cellAreaKm2(t.h3Res) }
    }
    expect(worstHoverRatio(t, ids, null, mean, exact).r).toBeLessThan(0.9)
  })

  it('counts 0 when the hover names another row (render index taken as the row through a cull)', () => {
    const real = hoverOf(buildPopulationLayer, t, null, 40_000, new BoundaryCache(256))
    expect(worstHoverRatio(t, ids, cull, real, exact).r).toBe(0)
  })

  it('counts 0 when the hover reports nothing', () => {
    expect(worstHoverRatio(t, ids, null, () => null, exact).r).toBe(0)
  })
})
