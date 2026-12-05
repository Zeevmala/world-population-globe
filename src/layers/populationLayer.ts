import type { Color, Layer, PickingInfo } from '@deck.gl/core'
import { SolidPolygonLayer } from '@deck.gl/layers'

import { densityColor } from '../lib/colorRamp'
import { cellDensitySteps } from '../lib/cellDensity'
import { hoverInfoAt } from '../lib/centreCell'
import { columnGeometrySteps } from '../lib/columnGeometry'
import { cellAreaKm2, makeDensityNorm } from '../lib/density'
import type { Canvas } from '../lib/footprint'
import { MATTE_MATERIAL } from '../lib/lighting'
import { BoundaryCache, h3Words } from '../lib/h3Boundary'
import { cullSteps, drain, unitVectorSteps } from '../lib/lod'
import type { CullResult } from '../lib/lod'
import type { WarmChunks } from '../lib/tierWarm'
import type { GlobeViewState, HoverInfo, LodData } from '../types'

type AccessorInfo = { index: number }

/** Matte columns: the view-attached lights (`lib/lighting.ts`) carry the shading. */
export const POPULATION_MATERIAL = MATTE_MATERIAL

// One boundary cache for the session, shared by every tier: it is keyed on the H3
// index itself, so it survives the r8 tile merges and the overview ↔ mid ↔ r8 switches.
// Allocated (≈ 32 MB, fixed) on the first population layer.
let sessionBoundaries: BoundaryCache | null = null
const boundaries = () => (sessionBoundaries ??= new BoundaryCache())

/**
 * deck.gl's binary data for one (tier, cull): the cell count, each cell's vertex start, and
 * the geometry as external buffers (`lib/columnGeometry.ts`). With `_normalize: false`
 * `SolidPolygonLayer` reads no polygon and runs no earcut: `attributes.getPolygon` becomes the
 * `vertexPositions` attribute as is, `attributes.indices` the index buffer. Typed arrays and a
 * handful of wrapper objects — nothing per cell. Beside what deck.gl reads, it carries the
 * drawn cells' people/km² over their modelled true area (`density`, in draw order —
 * `lib/cellDensity.ts`), which the height and colour accessors read.
 */
export type DataContainer = {
  length: number
  startIndices: Uint32Array
  attributes: {
    getPolygon: { value: Float64Array; size: 2 }
    indices: { value: Uint32Array; size: 1 }
  }
  density: Float32Array
}

/**
 * Each container's tier and the drawn cells' rows in it (null: row = draw index) — references, not
 * copies, kept beside the container rather than in it, so the object deck.gl holds stays the fixed
 * handful the "no per-cell JS object" test counts.
 */
const sourceOf = new WeakMap<DataContainer, { data: LodData; rows: Uint32Array | null }>()

/**
 * The readout for the cell drawn at `renderIndex` of a container — the one path from a pick to a
 * {@link HoverInfo}: the layer's `onHover` and the keyboard's centre pick (`Globe.tsx`, through
 * {@link pickedHoverInfo}) both come here, so the two can never name different cells.
 */
export function hoverAtRender(c: DataContainer, renderIndex: number): HoverInfo | null {
  const src = sourceOf.get(c)
  if (!src || renderIndex < 0 || renderIndex >= c.length) return null
  return hoverInfoAt(src.data, src.rows ? src.rows[renderIndex] : renderIndex)
}

/** The readout for a deck.gl pick on the population layer, or null (no pick, another layer). */
export function pickedHoverInfo(info: Pick<PickingInfo, 'index' | 'layer'> | null): HoverInfo | null {
  if (!info || info.layer?.id !== 'population') return null
  return hoverAtRender(info.layer.props.data as DataContainer, info.index)
}

// deck.gl diffs `data` by reference: a new container is a full data change — geometry
// re-uploaded, every attribute rebuilt. The layer is rebuilt on every zoom frame (new
// `elevationScale`) and drag start/stop (new `pickable`), so the container must outlive the
// instance: one per (tier object, cull indices), which are exactly what the geometry depends
// on, and it carries that geometry, built once. A new cull, an r8 tile merge (new `LodData`)
// or a tier switch gets a new container, hence a data change; nothing else does. Restyles (the
// density domain) go through `updateTriggers`. Weak on both keys: a container never keeps a
// tier or a cull alive once the app has dropped it. The whole-tier container (the overview,
// alive all session) is held through a `WeakRef`, so its geometry goes once no layer draws it.
const containers = new WeakMap<
  LodData,
  { whole: WeakRef<DataContainer> | null; culled: WeakMap<Uint32Array, DataContainer> }
>()

function makeContainer(data: LodData, indices: Uint32Array | null, cache: BoundaryCache): DataContainer {
  return drain(containerSteps(data, indices, cache))
}

/** One-shot chunking: the loops never pause. */
const WHOLE: WarmChunks = { cells: Infinity, rings: Infinity, densities: Infinity }

/**
 * {@link makeContainer} as resumable steps (`chunks` says how many cells each loop does
 * between pauses): what the idle-time warming of the next tier runs a slice at a time
 * (`tierWarm.ts`). The container is the one-shot build's, value for value.
 */
function* containerSteps(
  data: LodData,
  indices: Uint32Array | null,
  cache: BoundaryCache,
  chunks: WarmChunks = WHOLE,
): Generator<void, DataContainer> {
  const count = indices ? indices.length : data.population.length
  const words = h3Words(data.h3.packed)
  const unit = yield* unitVectorSteps(data, chunks.cells)
  const g = yield* columnGeometrySteps(words, indices, count, cache, chunks.rings)
  const density = yield* cellDensitySteps(data.population, unit, words, indices, count, cellAreaKm2(data.h3Res), chunks.densities)
  const container: DataContainer = {
    length: count,
    startIndices: g.startIndices,
    attributes: { getPolygon: { value: g.positions, size: 2 }, indices: { value: g.indices, size: 1 } },
    density,
  }
  sourceOf.set(container, { data, rows: indices })
  return container
}

function byTierOf(data: LodData) {
  let byTier = containers.get(data)
  if (!byTier) containers.set(data, (byTier = { whole: null, culled: new WeakMap() }))
  return byTier
}

function dataContainer(data: LodData, indices: Uint32Array | null, cache: BoundaryCache): DataContainer {
  const byTier = byTierOf(data)
  if (!indices) {
    let c = byTier.whole?.deref()
    if (!c) byTier.whole = new WeakRef((c = makeContainer(data, null, cache)))
    return c
  }
  let c = byTier.culled.get(indices)
  if (!c) byTier.culled.set(indices, (c = makeContainer(data, indices, cache)))
  return c
}

/** What the idle-time warming of the next tier hands the layer hook: the cull and its geometry. */
export interface WarmedColumns {
  cull: CullResult
  /** Held here so a whole-tier container (kept by `WeakRef` alone) outlives the wait for the swap. */
  container: DataContainer
}

/**
 * Everything the population layer's JS does on a tier's first frame for one view — the tier's
 * unit vectors, the cull ({@link cullSteps}), the boundaries of the culled cells (into the
 * session's {@link BoundaryCache}) and the data container (geometry + densities) — as resumable
 * steps, so `useTierWarm` can run it in idle slices before the swap. The container is registered
 * exactly where {@link dataContainer} looks for (`data`, `cull.indices`), so when the layer hook
 * draws this cull (`useGlobeLayers`, through `tierWarm.ts` `WarmSlot.peek`) the swap frame builds
 * nothing. The values are the one-shot path's: the same functions, run to the same end
 * (`tierWarm.test.ts`).
 */
export function* warmColumnsSteps(
  data: LodData,
  view: GlobeViewState,
  canvas: Canvas,
  chunks: WarmChunks,
  cache: BoundaryCache = boundaries(),
): Generator<void, WarmedColumns> {
  const cull = yield* cullSteps(data, view, canvas, undefined, chunks.cells)
  const byTier = byTierOf(data)
  const held = cull.indices ? byTier.culled.get(cull.indices) : byTier.whole?.deref()
  if (held) return { cull, container: held }
  const container = yield* containerSteps(data, cull.indices, cache, chunks)
  // A one-shot build may have registered one meanwhile (same values): keep the one drawn.
  const raced = cull.indices ? byTier.culled.get(cull.indices) : byTier.whole?.deref()
  if (raced) return { cull, container: raced }
  if (cull.indices) byTier.culled.set(cull.indices, container)
  else byTier.whole = new WeakRef(container)
  return { cull, container }
}

/**
 * The population columns: one extruded `SolidPolygonLayer` with each cell's true H3 geometry,
 * fed deck.gl's binary data path.
 *
 * Lineage: `H3HexagonLayer` on a `_GlobeView` always took its per-cell polygon path
 * (`highPrecision: 'auto'` with `viewport.resolution` set), i.e. a `PolygonLayer` whose
 * extruded fill sublayer is this `SolidPolygonLayer`; that `PolygonLayer` was then rendered
 * directly (boundaries from a cache); now its fill is. What is the same as that tree: the
 * drawing layer class and every prop it received (`_normalize: false`, `_windingOrder:
 * 'CCW'`, `positionFormat: 'XY'`, extrusion, `elevationScale`, material, accessors), and the
 * geometry — positions, triangle indices and `vertexValid` equal the stock tesselator's
 * (`lib/columnGeometry.test.ts`). What had to be compensated: the depth bias, which deck.gl
 * derives from the layer's position in the layer tree rather than from any prop (see
 * `getPolygonOffset` below). What changed on purpose: no `PolygonLayer._getPaths` (one
 * `{path, __source}` row per cell that an extruded layer never draws) and no per-cell
 * `getPolygon` + earcut in the tesselator — the geometry is built once per (tier, cull) from
 * the {@link BoundaryCache} into typed arrays (see `dataContainer`).
 * `populationLayer.test.ts` holds this layer to the props, picking and effective polygon
 * offset the `H3HexagonLayer` tree produced.
 *
 * Keep the per-cell true geometry. The instanced ColumnLayer (`highPrecision: false`)
 * gives every hexagon prism the same face orientation; lit by the fixed directional sun
 * on the GlobeView, those uniform faces produced an N-fold radial "star" of shading
 * across the sphere (docs/architecture.md).
 */
export function buildPopulationLayer(
  data: LodData,
  indices: Uint32Array | null,
  styleKey: string,
  pickable: boolean,
  domainMax: number,
  elevationScale: number,
  setHover: (h: HoverInfo | null) => void,
  cache: BoundaryCache = boundaries(),
): Layer {
  // Population per cell isn't comparable across tiers — cell area changes by 2,400×
  // between r4 and r8 — so every tier is normalized on people/km² over each cell's true
  // area against one shared domain. Same place, same color and height, whichever tier is
  // drawing it and wherever on H3's icosahedron the cell sits.
  const norm = makeDensityNorm(domainMax)
  const container = dataContainer(data, indices, cache)
  const { density } = container
  const normAt = (renderIndex: number) => norm(density[renderIndex])

  // Non-iterable binary data ({length, startIndices, attributes}) + index-based accessors:
  // deck.gl iterates indices without materializing per-cell objects, so 2M-cell tiers stay
  // cheap. The container is stable per (tier, cull) — see `dataContainer`. The accessors and
  // `onHover` below are fresh closures every build, which is safe: deck.gl's prop diff
  // ignores accessor and callback identity (it only reads the current instance's), and
  // they close over the same `data` / `indices` the container is keyed on.
  return new SolidPolygonLayer({
    id: 'population',
    data: container,
    extruded: true,
    // Off while dragging: a pickable layer re-renders the picking buffer on every
    // pointermove, doubling per-frame GPU work during a pan. Hover resumes on release.
    pickable,
    // getElevation returns the normalized 0–1 density and this uniform carries the
    // zoom-dependent height, so zooming re-scales every column without touching a
    // single attribute buffer.
    elevationScale,
    material: POPULATION_MATERIAL,
    // What H3HexagonLayer's hi-fi path set on its PolygonLayer, which passed them to this
    // fill: the rings are already closed, longitude-normalized CCW rings of flat [lng, lat]
    // pairs. `_normalize: false` is also what lets deck take the binary geometry as is.
    // Depth bias: deck.gl's default `getPolygonOffset` is `[0, -layerIndex * 100]`, and
    // `layerIndexResolver` (core/passes/layers-pass.js) numbers EVERY layer in the
    // flattened tree, composites included. Under the old wrapper the fill sat three levels
    // deep (H3HexagonLayer → PolygonLayer → fill); here it is the top level, so its
    // layerIndex is exactly 2 lower and it would be pulled toward the camera 200 units
    // less — enough for a few near-coplanar column slivers to lose the depth test to the
    // land fill. `layerIndex + 2` restores the old offset exactly. It is tied to the tree
    // shape: revisit it if a layer is inserted or removed around this one, or the layer
    // is nested differently (populationLayer.test.ts pins the effective value).
    getPolygonOffset: ({ layerIndex }: { layerIndex: number }) => [0, -(layerIndex + 2) * 100],
    _normalize: false,
    _windingOrder: 'CCW',
    positionFormat: 'XY',
    // Height: the full 0–1 log1p density. Colour: the same position on the ramp re-mapped
    // above the basemap's ceiling (`densityColor`), so no cell is darker than the land under
    // it. Opaque (alpha 255): the terrain shows only where there is no column.
    getElevation: (_: unknown, info: AccessorInfo) => normAt(info.index),
    getFillColor: (_: unknown, info: AccessorInfo): Color => {
      const [r, g, b] = densityColor(normAt(info.index))
      return [r, g, b, 255]
    },
    // The one hovered cell gets its exact area (h3-js), not the drawn columns' model.
    onHover: (info: PickingInfo) => setHover(hoverAtRender(container, info.index)),
    updateTriggers: {
      getPolygon: styleKey,
      getElevation: styleKey,
      getFillColor: styleKey,
    },
  })
}
