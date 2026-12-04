import { create } from 'zustand'
import type { GlobeViewState, HoverInfo, LodData, Manifest, TileSet } from '../types'
import type { Canvas } from '../lib/footprint'
import { MAX_ZOOM, MIN_ZOOM, wrapLng } from '../lib/camera'
import { HERO_CENTER, heroZoom } from '../lib/hero'
import { wantedIndex } from '../lib/tierBands'
import { arrivalZoom } from '../lib/tierPlan'
import type { Flight } from '../lib/flight'
import { zoomNudge } from '../lib/autoRotate'
import { INITIAL_BASEMAP, basemapReducer } from '../lib/basemap'
import type { BasemapState, BasemapTextureKind } from '../lib/basemap'
import { SETTLE_MS, resizingCanvas } from '../lib/selectionCanvas'
import { parseHash } from '../lib/urlState'
import type { WholeTierState } from '../data/wholeTierStatus'
import { prefersReducedMotion } from '../lib/useReducedMotion'

// A `#lng/lat/zoom` deep-link (if present) seeds the camera and disables the
// idle auto-spin so the shared view stays put. `parseHash` has already validated it:
// longitude wrapped into [−180, 180), zoom clamped to [MIN_ZOOM, MAX_ZOOM].
const HASH_VIEW = parseHash()

// The hero is sized to the window the canvas fills (`lib/hero.ts`): the limb at 0.38 of
// its shorter side, clamped so the coarse `overview` tier stays the on-load tier (no eager
// r5 fetch). Load-time only — deep-links and user zoom always win.
const HERO_ZOOM = heroZoom({ width: window.innerWidth, height: window.innerHeight })

const INITIAL_VIEW: GlobeViewState = {
  longitude: HASH_VIEW?.longitude ?? HERO_CENTER.longitude,
  latitude: HASH_VIEW?.latitude ?? HERO_CENTER.latitude,
  zoom: HASH_VIEW?.zoom ?? HERO_ZOOM,
  minZoom: MIN_ZOOM,
  maxZoom: MAX_ZOOM,
}

type Status = 'idle' | 'loading' | 'ready' | 'error'

/**
 * A fixed cell set drawn instead of the selected tier's cull — set only by the GPU benchmark
 * (`src/bench/gpuBench.ts`, lazy-loaded under `?bench=gpu`); null in every normal load.
 */
export interface BenchCells {
  data: LodData
  indices: Uint32Array
  /** Distinguishes one set from the next in the layer's style key. */
  key: string
}

/** A requested camera destination; `id` makes repeat flights to the same place retrigger. */
export interface FlyTarget extends Flight {
  id: number
  /** Tween length; short for a zoom nudge, long for a cross-globe flight. */
  durationMs?: number
}

interface GlobeStore {
  manifest: Manifest | null
  /** Whole tiers, by tier name, once loaded. */
  data: Record<string, LodData>
  /** Tiled tiers, by tier name: what each tier's stream last published (`useTileStreaming`). */
  tiles: Record<string, TileSet>
  status: Status
  error: string | null
  /** Whole tiers that have failed to load and not loaded since, by tier name (`useGlobeData`). */
  wholeTierStates: Record<string, WholeTierState>
  hover: HoverInfo | null
  viewState: GlobeViewState
  autoRotate: boolean
  /** True while the user is actively dragging — disables hover picking so the
   * costly picking-buffer re-render doesn't fire on every pointermove. */
  isDragging: boolean
  /**
   * Fly-to destination while the flight is under way (animated by `Globe`, cleared by
   * {@link GlobeStore.landed} when it ends); null when nothing is flying. The loader and
   * the tile streams plan for it instead of the frames the tween passes through.
   */
  flyTarget: FlyTarget | null
  /** Tier currently on screen — feeds LOD hysteresis and the scale readout. */
  activeLod: string | null
  /**
   * The globe canvas's size in CSS px — part of the viewport cull's key, since the cull
   * keeps what this canvas shows. Seeded from the window (the canvas fills it) and kept
   * current by deck.gl's `onResize`.
   */
  canvas: Canvas
  /**
   * The canvas tier selection reads (`lib/selectionCanvas.ts`): the real one once it has not
   * changed for SETTLE_MS; while a window is being resized, a coarse canvas covering it, so a
   * drag computes new tier thresholds a handful of times instead of on every 16 px.
   */
  selectionCanvas: Canvas
  /** The basemap (relief by default, the night toggle) and its textures' load states (`lib/basemap.ts`). Not in the URL. */
  basemap: BasemapState
  /** The decoded textures, once loaded; kept so switching back costs no request. */
  basemapImages: Partial<Record<BasemapTextureKind, ImageBitmap>>
  /**
   * The relief's detail cells held, by key (`lib/reliefDetail.ts`; at most DETAIL_MAX_HELD,
   * managed by `data/useReliefDetail.ts`). A new Map on every change.
   */
  reliefDetail: ReadonlyMap<string, ImageBitmap>
  /** The GPU benchmark's cells ({@link BenchCells}); always null outside `?bench=gpu`. */
  benchCells: BenchCells | null

  setManifest: (m: Manifest) => void
  addData: (d: LodData) => void
  setTiles: (t: TileSet) => void
  setStatus: (s: Status) => void
  setError: (e: string) => void
  setWholeTierState: (lod: string, state: WholeTierState | null) => void
  setHover: (h: HoverInfo | null) => void
  setViewState: (v: GlobeViewState) => void
  setDragging: (on: boolean) => void
  setActiveLod: (lod: string | null) => void
  setCanvas: (width: number, height: number) => void
  rotateBy: (deg: number) => void
  zoomBy: (delta: number) => void
  flyTo: (lng: number, lat: number, zoom?: number) => void
  /** The flight `id` has ended (landed, or jumped under reduced motion): clear `flyTarget` if it is still that one. */
  landed: (id: number) => void
  toggleAutoRotate: () => void
  setAutoRotate: (on: boolean) => void
  /** Night lights on / off (the first "on" starts the texture fetch). */
  toggleBasemap: () => void
  /** The overview tier has painted and the browser has gone idle: textures may be fetched now. */
  basemapPainted: () => void
  basemapLoaded: (texture: BasemapTextureKind, image: ImageBitmap) => void
  basemapFailed: (texture: BasemapTextureKind, message: string) => void
  setReliefDetail: (held: ReadonlyMap<string, ImageBitmap>) => void
  setBenchCells: (cells: BenchCells | null) => void
}

/** Pending switch of `selectionCanvas` back to the real canvas once resizing stops. */
let settle: ReturnType<typeof setTimeout> | undefined

export const useGlobeStore = create<GlobeStore>((set, get) => ({
  manifest: null,
  data: {},
  tiles: {},
  status: 'idle',
  error: null,
  wholeTierStates: {},
  hover: null,
  viewState: INITIAL_VIEW,
  // Idle auto-spin on load, unless a deep-link pins the view or the user has asked
  // for reduced motion.
  autoRotate: !HASH_VIEW && !prefersReducedMotion(),
  isDragging: false,
  flyTarget: null,
  activeLod: null,
  canvas: { width: window.innerWidth, height: window.innerHeight },
  selectionCanvas: { width: window.innerWidth, height: window.innerHeight },
  basemap: INITIAL_BASEMAP,
  basemapImages: {},
  reliefDetail: new Map(),
  benchCells: null,

  setManifest: (manifest) => set({ manifest }),
  addData: (d) => set((s) => ({ data: { ...s.data, [d.lod]: d } })),
  setTiles: (t) => set((s) => (s.tiles[t.lod] === t ? s : { tiles: { ...s.tiles, [t.lod]: t } })),
  setStatus: (status) => set({ status }),
  setError: (error) => set({ error, status: 'error' }),
  setWholeTierState: (lod, state) =>
    set((s) => {
      if ((s.wholeTierStates[lod] ?? null) === state) return s
      const next = { ...s.wholeTierStates }
      if (state) next[lod] = state
      else delete next[lod]
      return { wholeTierStates: next }
    }),
  setHover: (hover) => set({ hover }),
  setViewState: (viewState) => set({ viewState }),
  // Idempotent guard: only write (and re-render) on an actual edge, so the
  // per-frame interaction callback doesn't churn the store while dragging.
  setDragging: (on) => set((s) => (s.isDragging === on ? s : { isDragging: on })),
  // Same idempotent-edge guard: written from a render effect, so it must not
  // re-enter when the tier is unchanged.
  setActiveLod: (lod) => set((s) => (s.activeLod === lod ? s : { activeLod: lod })),
  // Same guard: deck.gl reports a size on every resize check, the cull re-runs only on a change.
  // Selection moves to a coarse covering canvas at once and to the real one when resizing stops.
  setCanvas: (width, height) => {
    const s = get()
    if (s.canvas.width === width && s.canvas.height === height) return
    const canvas = { width, height }
    set({ canvas, selectionCanvas: resizingCanvas(s.selectionCanvas, canvas) })
    clearTimeout(settle)
    settle = setTimeout(() => {
      const { canvas: real, selectionCanvas: sel } = get()
      if (sel.width !== real.width || sel.height !== real.height) set({ selectionCanvas: real })
    }, SETTLE_MS)
  },
  rotateBy: (deg) =>
    set((s) => ({
      viewState: { ...s.viewState, longitude: wrapLng(s.viewState.longitude + deg) },
    })),
  // Center-only zoom (lng/lat fixed) — the zoom mode GlobeView supports, unlike
  // cursor-anchored scroll-zoom. Clamped to the view's min/max. Routed through the
  // fly tween rather than snapping the camera: an instant zoom jump reads as a glitch
  // and skips every LOD band in one frame, forcing a data load and a full re-cull on
  // the same tick. Repeat clicks accumulate, because each reads the live (mid-tween) zoom.
  // Stops auto-rotate, as a drag or a wheel zoom does (`lib/autoRotate.ts` `zoomNudge`).
  zoomBy: (delta) => set((s) => zoomNudge(s.viewState, delta, Date.now()) ?? s),
  // Request an animated flight (run by `Globe`); stops auto-rotation. Defaults to a
  // city-scale zoom inside the finest tier's band at the destination, on this canvas
  // (`arrivalZoom`), unless the current view is already deeper.
  flyTo: (lng, lat, zoom) =>
    set((s) => ({
      autoRotate: false,
      flyTarget: {
        longitude: lng,
        latitude: lat,
        zoom: zoom ?? Math.min(MAX_ZOOM, Math.max(s.viewState.zoom, arrivalZoom(s.manifest, lat, s.selectionCanvas))),
        id: Date.now(),
      },
    })),
  landed: (id) => set((s) => (s.flyTarget?.id === id ? { flyTarget: null } : s)),
  toggleAutoRotate: () => set((s) => ({ autoRotate: !s.autoRotate })),
  setAutoRotate: (autoRotate) => set({ autoRotate }),
  toggleBasemap: () => set((s) => ({ basemap: basemapReducer(s.basemap, { type: 'toggle' }) })),
  basemapPainted: () =>
    set((s) => {
      const basemap = basemapReducer(s.basemap, { type: 'painted' })
      return basemap === s.basemap ? s : { basemap }
    }),
  basemapLoaded: (texture, image) =>
    set((s) => {
      const basemap = basemapReducer(s.basemap, { type: 'loaded', texture })
      return basemap === s.basemap ? s : { basemap, basemapImages: { ...s.basemapImages, [texture]: image } }
    }),
  setReliefDetail: (reliefDetail) => set({ reliefDetail }),
  basemapFailed: (texture, message) =>
    set((s) => {
      const basemap = basemapReducer(s.basemap, { type: 'failed', texture, message })
      return basemap === s.basemap ? s : { basemap }
    }),
  setBenchCells: (benchCells) => set({ benchCells }),
}))

// Dev-only debug handle (stripped from production builds): lets tooling inspect
// state and drive the camera, e.g. `__globe.getState().setViewState(...)`.
if (import.meta.env.DEV) {
  ;(globalThis as unknown as { __globe?: typeof useGlobeStore }).__globe = useGlobeStore
  // The app's tier selection, for QA tooling that must agree with it (`scripts/qa/page-probe.mjs`).
  ;(globalThis as unknown as { __globeTiers?: { wantedIndex: typeof wantedIndex } }).__globeTiers = { wantedIndex }
}
