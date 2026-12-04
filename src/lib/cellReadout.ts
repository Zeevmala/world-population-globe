// `.ts` extensions: `scripts/qa/keyboard_cell.mjs` imports this module under Node's native type stripping.
import { formatArea, formatLat, formatLng, formatPop } from './format.ts'
import { formatDensity } from './density.ts'
import type { HoverInfo } from '../types'

/**
 * The words a cell's value is given in — one formatter for the hover readout (`InfoPanel`) and
 * the keyboard announcement (`cellAnnouncement`, read out through the globe's live region), so
 * the two can never say different things about the same cell. No h3-js here: the readout is in
 * the eager shell.
 */
export interface CellReadout {
  /** "1.2M people" — the panel's headline. */
  people: string
  /** "5.3k people per km²" — the encoded quantity (colour and height). */
  density: string
  /** "36.1 km² cell" — the cell's exact area (h3-js `cellArea`, `lib/cellDensity.ts`). */
  area: string
  /** "28.61° N, 77.21° E" — the cell's centroid. */
  place: string
  /** The H3 index, as the panel prints it. */
  h3: string
}

export function cellReadout(h: HoverInfo): CellReadout {
  return {
    people: `${formatPop(h.population)} people`,
    density: `${formatDensity(h.density)} people per km²`,
    area: `${formatArea(h.areaKm2)} cell`,
    place: `${formatLat(h.lat)}, ${formatLng(h.lng)}`,
    h3: h.h3,
  }
}

/** What is announced where the drawn tier has no cell (Kontur omits unpopulated cells: ocean, ice, desert). */
export const NO_POPULATION = 'No population here'

/**
 * The announcement for a cell: the readout's sentences, density first (the encoded quantity,
 * as the panel's comment has it), then people, area and place. The H3 index is left out — a
 * 15-digit hex string read aloud is noise. Sentences, not "·": a screen reader may read the
 * middle dot aloud.
 */
export function cellAnnouncement(h: HoverInfo): string {
  const r = cellReadout(h)
  return `${r.density}. ${r.people}. ${r.area}. ${r.place}.`
}
