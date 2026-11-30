/**
 * The basemap's decisions, kept out of the hooks so Node can check them: what is asked for
 * and what each texture is doing (a small state machine), which basemap layers that puts on
 * screen, which texture file a device can take, and the luminance bound the textures are
 * encoded under (`scripts/texture/encode_black_marble.py`, `scripts/texture/encode_relief.py`).
 *
 * Nothing here imports deck.gl: the store (entry chunk) reads it, and deck.gl stays in the
 * lazy Globe chunk.
 */
import { inferno } from './colorRamp.ts'

/**
 * What the globe's surface shows: `flat` — the self-drawn ocean sphere + Natural Earth land
 * fill (the placeholder until the relief texture is held, and the fallback if it fails);
 * `relief` — the baked shaded relief (the default); `night` — NASA Black Marble.
 */
export type BasemapMode = 'flat' | 'relief' | 'night'

/** The two textured basemaps. The night toggle switches between them. */
export type BasemapTextureKind = 'relief' | 'night'

/** One texture: never asked for → being fetched → decoded and held | the fetch or decode failed. */
export type TextureStatus = 'idle' | 'loading' | 'ready' | 'failed'

export interface BasemapState {
  /** What is asked for: relief by default, night while the toggle is pressed. */
  want: BasemapTextureKind
  relief: TextureStatus
  night: TextureStatus
  /**
   * Whether the overview tier has painted (and the browser has gone idle once since). Nothing
   * under `basemap/` is fetched before: the data comes first.
   */
  painted: boolean
  /** A message for the user when the night lights they asked for could not be shown. */
  error: string | null
}

export type BasemapEvent =
  | { type: 'toggle' }
  | { type: 'painted' }
  | { type: 'loaded'; texture: BasemapTextureKind }
  | { type: 'failed'; texture: BasemapTextureKind; message: string }

export const INITIAL_BASEMAP: BasemapState = { want: 'relief', relief: 'idle', night: 'idle', painted: false, error: null }

/** Start the fetch of what is wanted, if it is due: after first paint, never fetched or failed (a retry). */
function startWanted(s: BasemapState): BasemapState {
  const status = s[s.want]
  if (!s.painted || (status !== 'idle' && status !== 'failed')) return s
  return { ...s, [s.want]: 'loading' }
}

/**
 * The state machine. The relief texture is fetched once the overview has painted; the night
 * texture on the first "on" (deferred to the same moment if the toggle is pressed earlier).
 * Switching to a texture that failed fetches it again — a retry; a texture that is held costs
 * no request. Switching away while a fetch runs lets it finish (the next switch is then
 * instant) but nothing is shown. A night failure while it is wanted drops back to relief (the
 * toggle is not left pressed over a basemap that is not there) with a message; a relief failure
 * leaves the flat basemap and says nothing — nothing the user asked for is missing.
 */
export function basemapReducer(s: BasemapState, e: BasemapEvent): BasemapState {
  switch (e.type) {
    case 'toggle':
      return startWanted({ ...s, want: s.want === 'night' ? 'relief' : 'night', error: null })
    case 'painted':
      return s.painted ? s : startWanted({ ...s, painted: true })
    case 'loaded':
      return s[e.texture] === 'loading' ? { ...s, [e.texture]: 'ready' } : s
    case 'failed': {
      if (s[e.texture] !== 'loading') return s
      const failed = { ...s, [e.texture]: 'failed' as const }
      if (e.texture === 'night' && s.want === 'night') {
        return startWanted({ ...failed, want: 'relief', error: e.message })
      }
      return failed
    }
  }
}

/**
 * The basemap actually on screen: what is wanted once its texture is held; until then the
 * relief if it is held (so turning night lights on keeps the relief while they load), else the
 * flat placeholder.
 */
export function shownBasemap(s: BasemapState): BasemapMode {
  if (s[s.want] === 'ready') return s.want
  return s.relief === 'ready' ? 'relief' : 'flat'
}

/** Which basemap layers draw. `bitmap` null means no textured layer is in the stack at all. */
export interface BasemapPlan {
  /** `earth-sphere`, the flat-colour ocean sphere. */
  sphere: boolean
  /** `earth-land`'s Natural Earth fill — it would cover a texture, so it goes under one. */
  landFill: boolean
  /** `earth-land`'s outline — kept over the relief (where it fades with zoom), gone at night. */
  landLine: boolean
  /** The textured layer: `earth-relief` or `earth-night`. Only the one shown is in the stack. */
  bitmap: BasemapTextureKind | null
}

/**
 * Layers for a basemap. The flat plan is the pre-relief stack, so the placeholder and the
 * fallback are exactly the old default render. Under a texture the sphere and the land fill stay
 * in the stack hidden (no re-fetch of the land GeoJSON, no re-init on the way back), and only
 * the bitmap shown is built — the one not shown is dropped, and deck frees its GPU texture.
 */
export function basemapPlan(shown: BasemapMode): BasemapPlan {
  switch (shown) {
    case 'flat':
      return { sphere: true, landFill: true, landLine: true, bitmap: null }
    case 'relief':
      return { sphere: false, landFill: false, landLine: true, bitmap: 'relief' }
    case 'night':
      return { sphere: false, landFill: false, landLine: false, bitmap: 'night' }
  }
}

/** Zoom over which the land outline fades out over the relief: the 110 m coast drifts off the DEM's. */
export const LAND_LINE_FADE: readonly [number, number] = [6, 7]

/**
 * Opacity of the land outline. Over the relief it carries the coast at overview zooms and fades
 * out between zoom 6 and 7, where Natural Earth's 110 m line visibly misses the relief's coast;
 * on the flat basemap it is the coast, so it stays.
 */
export function landLineOpacity(shown: BasemapMode, zoom: number): number {
  if (shown !== 'relief') return 1
  const [from, to] = LAND_LINE_FADE
  return Math.min(1, Math.max(0, (to - zoom) / (to - from)))
}

/** One encoded size of a basemap texture (both written by its encode script). */
export interface BasemapTexture {
  /** Relative to the app's base URL. */
  path: string
  width: number
  height: number
}

export const BASEMAP_TEXTURES: Readonly<Record<BasemapTextureKind, readonly BasemapTexture[]>> = {
  relief: [
    { path: 'basemap/relief-4096.jpg', width: 4096, height: 2048 },
    { path: 'basemap/relief-2048.jpg', width: 2048, height: 1024 },
  ],
  night: [
    { path: 'basemap/black-marble-4096.jpg', width: 4096, height: 2048 },
    { path: 'basemap/black-marble-2048.jpg', width: 2048, height: 1024 },
  ],
}

/**
 * The largest texture of a kind this device can hold. WebGL 2 guarantees MAX_TEXTURE_SIZE ≥
 * 2048, so the 2048×1024 file always fits; a device that reports less (not WebGL 2) still gets
 * it, and the upload is the device's to refuse.
 */
export function basemapTextureFor(kind: BasemapTextureKind, maxTextureSize: number): BasemapTexture {
  const files = BASEMAP_TEXTURES[kind]
  return files.find((t) => t.width <= maxTextureSize && t.height <= maxTextureSize) ?? files[files.length - 1]
}

/** WCAG relative luminance of an 8-bit sRGB colour (linear light, Rec. 709 weights). */
export function relativeLuminance([r, g, b]: readonly [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/**
 * data > basemap, as a number: no pixel of the night-lights texture may be brighter than
 * the Inferno ramp at its midpoint (≈ 0.140). The encode script holds the texture to 90 %
 * of it; `scripts/qa/basemap_qa.mjs` checks the decoded texture and the rendered frame.
 */
export const INFERNO_MID_LUMINANCE = relativeLuminance(inferno(0.5))
