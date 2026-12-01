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
 * The hero's limb radius as a share of the canvas's shorter side: the whole disc stays on
 * screen with 12 % of that side to spare at each end, on a phone (width-bound) as on a
 * desktop (height-bound) — less on a phone, where the rail bounds it first
 * ({@link HERO_RAIL_CLEARANCE_PX}). GlobeView's disc is absolute pixels set by the canvas height and
 * the zoom (`footprint.ts` `limbRadiusPx`), so a fixed hero zoom gave a 46 %-of-height disc
 * on 1280×800 and a disc wider than a 390 px phone.
 */
export const HERO_LIMB_SHARE = 0.38

/**
 * Room the disc leaves on its right for the control rail, CSS px from the canvas's right
 * edge: the rail's 44 px buttons plus gutters (`App.tsx` keeps the first-run cue
 * `right-[4.25rem]`, 68 px, clear of it for the same reason) and an 8 px gap. GlobeView
 * centres the disc, so this caps the radius at W/2 − 76. It binds only on narrow
 * portrait canvases — a 390 px phone, where 0.38 × 390 = 148 px would run the disc
 * 20 px under the rail (headless screenshot, 390×844) — never from Tailwind's `sm` (640 px) up.
 */
export const HERO_RAIL_CLEARANCE_PX = 76

/**
 * Deepest hero zoom: on any canvas the on-load tier stays the overview (no eager r5 parse
 * on load). The first finer tier cannot start before its nominal band moved by the hero's
 * latitude (`tierBands.ts` `floorEntry`: 3.78 + log2 cos 20° ≈ 3.69 with today's manifest);
 * this keeps a quarter zoom clear of it. `hero.test.ts` asks the app's own tier selection,
 * against the committed manifest's tier table, at this zoom on canvases up to 7680×4320.
 * Only screens taller than ~1900 CSS px reach it.
 */
export const HERO_MAX_ZOOM = 3.45

/** The hero's limb radius on a canvas, CSS px: {@link HERO_LIMB_SHARE} × its shorter side, clear of the rail. */
export function heroLimbRadius(canvas: Canvas): number {
  return Math.min(HERO_LIMB_SHARE * Math.min(canvas.width, canvas.height), canvas.width / 2 - HERO_RAIL_CLEARANCE_PX)
}

/** The hero zoom for a canvas: the limb at {@link heroLimbRadius}, clamped (≥ MIN_ZOOM, ≤ {@link HERO_MAX_ZOOM}). */
export function heroZoom(canvas: Canvas): number {
  const r = heroLimbRadius(canvas)
  const z = zoomForLimbRadius(r, HERO_CENTER.latitude, canvas)
  return Math.min(HERO_MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(z) ? z : MIN_ZOOM))
}
