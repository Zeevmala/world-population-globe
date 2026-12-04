import { useEffect, useMemo } from 'react'
import { COORDINATE_SYSTEM } from '@deck.gl/core'
import type { Color, Layer } from '@deck.gl/core'
import { GeoJsonLayer } from '@deck.gl/layers'
import { SimpleMeshLayer } from '@deck.gl/mesh-layers'
import { SphereGeometry } from '@luma.gl/engine'

import { BASE } from '../data/load'
import { basemapPlan, landLineOpacity, shownBasemap } from '../lib/basemap'
import { densityDomainMax } from '../lib/density'
import { MATTE_MATERIAL } from '../lib/lighting'
import { bucketKey, cullBucket } from '../lib/footprint'
import { cullForView, cullKeyFor, selectActive } from '../lib/lod'
import { cellBounds, detailToDraw } from '../lib/reliefDetail'
import type { TileCoverage } from '../lib/lod'
import { EARTH_RADIUS_M, maxColumnHeightM } from '../lib/scales'
import { planWarm, warmView } from '../lib/tierWarm'
import { tileSetCovers } from '../lib/tiles'
import { useGlobeStore } from '../store/useGlobeStore'
import { LIMB_SHADE } from './limbShadeExtension'
import { buildNightLayer, buildReliefDetailLayer, buildReliefLayer } from './nightLayer'
import { buildPopulationLayer } from './populationLayer'
import { tierWarmSlot, useTierWarm } from './useTierWarm'

const OCEAN: Color = [8, 18, 33]
const LAND_FILL: Color = [24, 34, 50]
const LAND_LINE: Color = [44, 60, 84]

// Background sphere is built once (CARTESIAN, centered at the origin) and reused.
const SPHERE_MESH = new SphereGeometry({ radius: EARTH_RADIUS_M, nlat: 36, nlong: 72 })
const ORIGIN: [number, number, number] = [0, 0, 0]
const LAND_URL = `${BASE}data/land.geojson`

/**
 * Assemble the globe layer stack: the basemap, then the population columns. The basemap is the
 * shaded relief (default) with the land outline over it, or the Black Marble night lights, or
 * — until a texture is held, and if it fails — the flat ocean sphere and land fill, which stay
 * in the stack hidden under a texture (`lib/basemap.ts` `basemapPlan`).
 */
export function useGlobeLayers(): Layer[] {
  const data = useGlobeStore((s) => s.data)
  const tiles = useGlobeStore((s) => s.tiles)
  const manifest = useGlobeStore((s) => s.manifest)
  const viewState = useGlobeStore((s) => s.viewState)
  const canvas = useGlobeStore((s) => s.canvas)
  // Tier selection reads a canvas that changes only when a resize settles (`selectionCanvas.ts`);
  // the cull and the tile-coverage test follow the real one.
  const selectionCanvas = useGlobeStore((s) => s.selectionCanvas)
  const isDragging = useGlobeStore((s) => s.isDragging)
  const activeLod = useGlobeStore((s) => s.activeLod)
  const setActiveLod = useGlobeStore((s) => s.setActiveLod)
  const setHover = useGlobeStore((s) => s.setHover)
  const shown = useGlobeStore((s) => shownBasemap(s.basemap))
  const plan = basemapPlan(shown)
  const images = useGlobeStore((s) => s.basemapImages)
  // Only the bitmap shown is built; the other one's layer (and its GPU texture) is dropped.
  const bitmapImage = plan.bitmap ? (images[plan.bitmap] ?? null) : null
  const bitmapKind = plan.bitmap
  const { sphere: showSphere, landFill } = plan
  // The relief's detail cells in view, drawn over it (`lib/reliefDetail.ts`); keyed so a camera
  // move that keeps the same cells does not rebuild them.
  const detailImages = useGlobeStore((s) => s.reliefDetail)
  const detailKey = bitmapKind === 'relief' && bitmapImage ? detailToDraw(viewState, canvas, shown, detailImages).join(',') : ''
  const detailLayers = useMemo(
    () => (detailKey ? detailKey.split(',').map((k) => buildReliefDetailLayer(k, detailImages.get(k)!, cellBounds(k))) : []),
    [detailKey, detailImages],
  )
  // The outline fades out over the relief between zoom 6 and 7; quantised so a zoom drag does
  // not rebuild the layer stack on every frame.
  const lineOpacity = plan.landLine ? Math.round(landLineOpacity(shown, viewState.zoom) * 20) / 20 : 0

  const domainMax = useMemo(() => densityDomainMax(manifest), [manifest])
  const covers: TileCoverage = (set, view) => tileSetCovers(set, view, canvas)
  const { entry, data: lodData } = selectActive(viewState, selectionCanvas, manifest, data, tiles, activeLod, covers)

  // Publish the tier actually on screen. Feeding it back as `activeLod` is what gives
  // `selectActive` its hysteresis, and the UI reads it for the scale readout. The
  // store guards on equality, so this settles after one pass instead of looping.
  const shownLod = entry?.lod ?? null
  useEffect(() => {
    setActiveLod(shownLod)
  }, [shownLod, setActiveLod])

  // The GPU benchmark's fixed cell set (null in every normal load) replaces the cull: the
  // tier selection above still runs, so `activeLod` and the streams behave as they would.
  const bench = useGlobeStore((s) => s.benchCells)
  const cullKey = bench ? `bench:${bench.key}` : cullKeyFor(lodData, viewState, canvas)
  const cull = useMemo(() => {
    if (bench) return { indices: bench.indices, key: cullKey }
    // The next tier warmed in idle time (`lib/tierWarm.ts`): used only for exactly this data
    // object and key, and then its container is already registered — this frame only uploads.
    const warmed = tierWarmSlot.peek(lodData, cullKey)
    if (warmed) return warmed.cull
    return cullForView(lodData, viewState, canvas)
    // cullKey encodes lodData + coarse view + canvas size; recompute only when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lodData, cullKey, bench])

  // Warm the next finer tier while the view sits just below its threshold (`lib/tierWarm.ts`).
  // Planned once per threshold view's cull bucket (a pan of a sixth of the screen), not per frame.
  const flying = useGlobeStore((s) => s.flyTarget !== null)
  const nextView = manifest ? warmView(viewState, selectionCanvas, manifest.lods, activeLod) : null
  const warmKey = nextView ? `${nextView.index}:${bucketKey(cullBucket(nextView.view, canvas))}` : ''
  const warmTarget = useMemo(
    () => (warmKey ? planWarm(viewState, canvas, selectionCanvas, manifest, data, tiles, activeLod, covers, flying) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- warmKey stands for the view: it encodes the threshold view's cull key
    [warmKey, manifest, data, tiles, activeLod, flying, selectionCanvas],
  )
  useTierWarm(bench ? null : warmTarget)
  const drawData = bench ? bench.data : lodData

  // Height is continuous in zoom (not stepped per tier), so tier switches change the
  // mesh resolution without changing column scale — no collapse at a threshold.
  const elevationScale = maxColumnHeightM(viewState.zoom)
  const styleKey = `${cull.key}|${Math.round(domainMax)}`

  return useMemo(() => {
    const layers: Layer[] = [
      new SimpleMeshLayer({
        id: 'earth-sphere',
        data: [ORIGIN],
        mesh: SPHERE_MESH,
        coordinateSystem: COORDINATE_SYSTEM.CARTESIAN,
        getPosition: () => ORIGIN,
        getColor: OCEAN,
        // Matte, like the columns: deck's default material (shininess 32) drew a grey glare blob.
        material: MATTE_MATERIAL,
        // Every basemap layer is limb-shaded alike (`lib/limbShade.ts`); never the columns.
        extensions: LIMB_SHADE,
        visible: showSphere,
      }),
      ...(bitmapImage ? [bitmapKind === 'night' ? buildNightLayer(bitmapImage) : buildReliefLayer(bitmapImage)] : []),
      // After the globe relief, on the same vertices: each cell replaces it exactly over its bounds.
      ...detailLayers,
      new GeoJsonLayer({
        id: 'earth-land',
        data: LAND_URL,
        stroked: true,
        filled: landFill,
        getFillColor: LAND_FILL,
        getLineColor: LAND_LINE,
        lineWidthMinPixels: 0.5,
        // Under the relief the fill is off, so the layer's opacity is the outline's alone.
        opacity: landFill ? 1 : lineOpacity,
        visible: landFill || lineOpacity > 0,
        extensions: LIMB_SHADE,
      }),
    ]
    if (drawData) {
      layers.push(
        buildPopulationLayer(
          drawData,
          cull.indices,
          styleKey,
          !isDragging,
          domainMax,
          elevationScale,
          setHover,
        ),
      )
    }
    return layers
  }, [drawData, cull, styleKey, isDragging, domainMax, elevationScale, setHover, showSphere, landFill, lineOpacity, bitmapImage, bitmapKind, detailLayers])
}
