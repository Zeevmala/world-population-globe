// `.ts` extensions: `scripts/qa/render_qa.mjs` imports this module under Node's native type stripping.
import { MIN_ZOOM } from './camera.ts'
import { zoomForLimbRadius } from './footprint.ts'
import type { Canvas } from './footprint.ts'

/**
 * The hero view — what the app opens on (`useGlobeStore` `INITIAL_VIEW`) and what "Reset
 * view" (`Controls` `home`, the `H` key) flies back to. Pure, so Node can check it.
 */

/** Where the hero looks: Africa–Europe–India in one disc. */
export const HERO_CENTER = { longitude: 25, latitude: 20 } as const

/**
 * The hero's limb radius as a share of the canvas's shorter side, on every canvas: the whole
 * disc stays on screen with 12 % of that side to spare at each end, on a phone (width-bound)
 * as on a desktop (height-bound). GlobeView's disc is absolute pixels set by the canvas height
 * and the zoom (`footprint.ts` `limbRadiusPx`), so a fixed hero zoom gave a 46 %-of-height disc
 * on 1280×800 and a disc wider than a 390 px phone.
 *
 * On a phone the disc's right edge runs under the control rail (≈ 296 px across on 390×844,
 * the rail's 44 px buttons over its limb): the owner's ruling of 2026-12-02 ("Larger", over the
 * 238 px disc a 76 px rail clearance gave) — knowledge/INBOX.md. Nothing here keeps it clear.
 */
export const HERO_LIMB_SHARE = 0.38

/**
 * Deepest hero zoom: on any canvas the on-load tier stays the overview (no eager r5 parse
 * on load). The first finer tier cannot start before its nominal band moved by the hero's
 * latitude (`tierBands.ts` `floorEntry`: 3.78 + log2 cos 20° ≈ 3.69 with today's manifest);
 * this keeps a quarter zoom clear of it. `hero.test.ts` asks the app's own tier selection,
 * against the committed manifest's tier table, at this zoom on canvases up to 7680×4320.
 * Only screens taller than ~1900 CSS px reach it.
 */
export const HERO_MAX_ZOOM = 3.45

/** The hero's limb radius on a canvas, CSS px: {@link HERO_LIMB_SHARE} × its shorter side. */
export function heroLimbRadius(canvas: Canvas): number {
  return HERO_LIMB_SHARE * Math.min(canvas.width, canvas.height)
}

/** The hero zoom for a canvas: the limb at {@link heroLimbRadius}, clamped (≥ MIN_ZOOM, ≤ {@link HERO_MAX_ZOOM}). */
export function heroZoom(canvas: Canvas): number {
  const r = heroLimbRadius(canvas)
  const z = zoomForLimbRadius(r, HERO_CENTER.latitude, canvas)
  return Math.min(HERO_MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(z) ? z : MIN_ZOOM))
}
