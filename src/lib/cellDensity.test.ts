import { describe, expect, it } from 'vitest'
import { cellArea, cellToLatLng, cellToParent, getPentagons, gridDisk, isPentagon, latLngToCell } from 'h3-js'

import { h3Column, packH3 } from '../data/h3Column'
import { MANIFEST, rng } from '../test/fixtures'
import type { LodData } from '../types'
import { cellDensities, isPentagonWords } from './cellDensity'
import { cellAreaKm2, densityDomainMax, makeDensityNorm } from './density'
import { HI_WORD, LO_WORD, h3Words } from './h3Boundary'
import { unitVectors } from './lod'
import { PENTAGON_AREA_RATIO } from './tierFit'

/** A tier of `ids` (one resolution) with the given populations, as the decoder builds it. */
function tier(ids: string[], population: number[]): LodData {
  const lng = new Float32Array(ids.length)
  const lat = new Float32Array(ids.length)
  ids.forEach((id, i) => {
    const [y, x] = cellToLatLng(id)
    lat[i] = y
    lng[i] = x
  })
  return {
    lod: 't',
    h3Res: Number.parseInt(ids[0][1], 16),
    approxKm: 1,
    h3: h3Column(packH3(ids)),
    population: Float32Array.from(population),
    lng,
    lat,
    maxPopulation: Math.max(...population),
  }
}

/** The encoding's density for every cell of `t` — the path `populationLayer.ts` draws. */
function modelled(t: LodData): Float32Array {
  return cellDensities(t.population, unitVectors(t), h3Words(t.h3.packed), null, t.population.length, cellAreaKm2(t.h3Res))
}

/** Random cells over the whole sphere plus three rings around every pentagon. */
function sample(res: number, n: number, seed: number): string[] {
  const next = rng(seed)
  const ids = new Set<string>()
  while (ids.size < n) {
    const z = 2 * next() - 1
    ids.add(latLngToCell((Math.asin(z) * 180) / Math.PI, 360 * next() - 180, res))
  }
  for (const p of getPentagons(res)) for (const c of gridDisk(p, 3)) ids.add(c)
  return [...ids]
}

describe('isPentagonWords', () => {
  it('finds exactly the twelve pentagons at every resolution, from the index bits alone', () => {
    for (let res = 0; res <= 15; res++) {
      // r0 has 122 cells and r1 842: sample fewer there than exist.
      const ids = [...getPentagons(res), ...sample(res, res < 2 ? 100 : 2000, 100 + res)]
      const w = h3Words(packH3(ids))
      ids.forEach((id, i) => expect(isPentagonWords(w[2 * i + LO_WORD], w[2 * i + HI_WORD]), id).toBe(isPentagon(id)))
    }
  })
})

describe('the area model behind the column encoding', () => {
  it('puts every cell within 2 % of population ÷ its exact area, r4–r8, around the vertices too (measured ≤ 0.4 %)', () => {
    for (let res = 4; res <= 8; res++) {
      const ids = sample(res, 10_000, res)
      const area = ids.map((id) => cellArea(id, 'km2'))
      // Uniform 1,000 people/km²: each cell's population is that over its exact area.
      const d = modelled(tier(ids, area.map((a) => 1000 * a)))
      let worst = 0
      let worstPent = 0
      ids.forEach((id, i) => {
        const err = Math.abs(d[i] / 1000 - 1)
        if (isPentagon(id)) worstPent = Math.max(worstPent, err)
        else worst = Math.max(worst, err)
      })
      expect(worst, `r${res} hexagons`).toBeLessThan(0.004)
      expect(worstPent, `r${res} pentagons`).toBeLessThan(0.004)
    }
  })

  it('pentagons: the model is their measured share of the mean', () => {
    for (let res = 4; res <= 8; res++) {
      for (const p of getPentagons(res)) {
        expect(cellArea(p, 'km2') / cellAreaKm2(res) / PENTAGON_AREA_RATIO).toBeCloseTo(1, 2)
      }
    }
  })

  it('reads the drawn cells through the cull indices, in draw order', () => {
    const ids = sample(6, 50, 9)
    const t = tier(ids, ids.map((_, i) => 100 * (i + 1)))
    const all = modelled(t)
    const idx = Uint32Array.from([7, 3, 41])
    const some = cellDensities(t.population, unitVectors(t), h3Words(t.h3.packed), idx, 3, cellAreaKm2(6))
    expect([...some]).toEqual([all[7], all[3], all[41]])
  })
})

describe('one place renders the same normalized value from every tier', () => {
  const norm = makeDensityNorm(densityDomainMax(MANIFEST))
  /**
   * What the encoding can guarantee. A parent's density is its children's population over
   * its area, so a parent and its child render alike only where the population is uniform —
   * that is the case asserted: the same density (people ÷ exact area) gives the same ramp
   * position (± 0.01) for every cell of an r8 → r4 parent chain, and for chains in a face
   * centre, at a pentagon and on a face edge — whatever the cell's size or place on H3's
   * icosahedron. Mean-area division failed this by up to 0.064 (a pentagon at 4,200/km²).
   */
  const chains = {
    tashkent: '8820a190e3fffff',
    // The r8 pentagon's centre child chain: every link is a pentagon.
    pentagon: getPentagons(8)[3],
    // Next to a vertex but not on it: a hexagon two rings out from an r8 pentagon.
    'by a vertex': gridDisk(getPentagons(8)[7], 2).filter((c) => !isPentagon(c))[9],
    'face centre': latLngToCell(9.897578191521, 96.150733929594, 8),
  }
  for (const density of [3, 120, 4200, 30_000]) {
    it(`${density.toLocaleString('en-US')} people/km²`, () => {
      const want = norm(density)
      for (const [name, r8] of Object.entries(chains)) {
        for (let res = 8; res >= 4; res--) {
          const id = cellToParent(r8, res)
          const [d] = modelled(tier([id], [density * cellArea(id, 'km2')]))
          expect(Math.abs(norm(d) - want), `${name} r${res} ${id}`).toBeLessThanOrEqual(0.01)
        }
      }
    })
  }
})
