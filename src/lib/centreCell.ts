import { cellToParent, latLngToCell } from 'h3-js'

import { trueCellAreaKm2 } from './cellDensity'
import { NO_POPULATION, cellAnnouncement } from './cellReadout'
import type { GlobeViewState, HoverInfo, LodData, TileSet } from '../types'

/**
 * The keyboard route to a cell's value (WCAG 2.1.1): what to announce for the cell under the
 * centre reticle, which the globe shows under keyboard focus. Pure; `Globe.tsx` runs it once the
 * view has settled.
 *
 * The cell is the one DRAWN under the reticle, found by one deck.gl pick at the canvas centre and
 * turned into a {@link HoverInfo} by the same function the layer's `onHover` uses
 * (`populationLayer.ts` `pickedHoverInfo` → `hoverAtRender` → {@link hoverInfoAt}) — so the
 * announcement and a pointer hover at the centre cannot differ. Not a geographic lookup of the
 * view centre: on `_GlobeView` the columns are drawn several px away from where the JS projection
 * puts them from about zoom 9 (docs/architecture.md, "What is under the pointer comes from a
 * pick"), so `latLngToCell(view centre)` names a neighbour of the drawn cell there.
 */

/** The tier on screen, as the layer hook draws it (`lod.ts` `selectActive`). */
export interface DrawnTier {
  data: LodData
  /** The tiled tier's published set, when the drawn tier is a tiled one. */
  tiles?: TileSet
}

/**
 * The tier `useGlobeLayers` is drawing: `activeLod` is what it publishes after `selectActive`,
 * which returns a whole tier's `data[lod]` or a tiled tier's merged `tiles[lod].data` — the same
 * objects read here. Null before the first tier is drawn.
 */
export function drawnTier(
  activeLod: string | null,
  data: Record<string, LodData>,
  tiles: Record<string, TileSet>,
): DrawnTier | null {
  if (!activeLod) return null
  const set = tiles[activeLod]
  if (set?.data) return { data: set.data, tiles: set }
  const whole = data[activeLod]
  return whole ? { data: whole } : null
}

/**
 * Whether the drawn tier is complete at the view centre, so that an empty pick there means "no
 * population" rather than "not loaded yet": a whole tier always is; a tiled tier once the centre's
 * parent tile has settled (merged, absent from the index — all ocean — or failed, which the screen
 * shows as empty too). Nothing drawn yet: not ready.
 */
export function centreReady(view: Pick<GlobeViewState, 'longitude' | 'latitude'>, drawn: DrawnTier | null): boolean {
  if (!drawn) return false
  const { tiles } = drawn
  if (!tiles) return true
  const parent = cellToParent(latLngToCell(view.latitude, view.longitude, drawn.data.h3Res), tiles.parentRes)
  return tiles.settled.has(parent)
}

/**
 * The text for the live region: the picked cell's readout; "No population here" when nothing is
 * drawn under the reticle and the tier is complete there; null (say nothing yet) while it is not.
 */
export function centreAnnouncement(picked: HoverInfo | null, ready: boolean): string | null {
  if (picked) return cellAnnouncement(picked)
  return ready ? NO_POPULATION : null
}

/**
 * What the hover readout panel shows after a settle pick, so that it never disagrees with the live
 * region: the picked cell; nothing (`null`) when the region says "No population here" — a pointer
 * readout left from before would name a cell the keyboard user is told is not there; `undefined`
 * (leave the panel as it is) while nothing is announced yet (`centreAnnouncement` → null).
 */
export function settleReadout(picked: HoverInfo | null, announced: string | null): HoverInfo | null | undefined {
  if (picked) return picked
  return announced === null ? undefined : null
}

/**
 * The readout for row `i` of a tier — what a pick resolves to (`populationLayer.ts`
 * `hoverAtRender`): the cell's exact area (h3-js), not the drawn columns' model, and people/km²
 * over it.
 */
export function hoverInfoAt(data: LodData, i: number): HoverInfo {
  const cell = data.h3.at(i)
  const areaKm2 = trueCellAreaKm2(cell)
  return {
    h3: cell,
    population: data.population[i],
    lng: data.lng[i],
    lat: data.lat[i],
    approxKm: data.approxKm,
    areaKm2,
    density: data.population[i] / areaKm2,
  }
}

/** How long the view must hold still before the centre cell is picked and announced. */
export const ANNOUNCE_SETTLE_MS = 700

/**
 * Whether a pick + announcement may be scheduled: only while the globe holds KEYBOARD focus (a
 * pointer user has the hover readout, and the live region must not chatter at them), and never
 * while the view is moving by itself or by drag — during the idle spin or a flight the centre
 * changes every frame, and a settle timer would only ever announce a cell already gone.
 */
export function announceAllowed(s: { keyboardFocus: boolean; autoRotate: boolean; flying: boolean; dragging: boolean }): boolean {
  return s.keyboardFocus && !s.autoRotate && !s.flying && !s.dragging
}
