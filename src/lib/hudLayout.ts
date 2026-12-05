// `.ts` extension: `scripts/qa/hud_layout.mjs` imports this module under Node's native type stripping.
import { LEGEND_PANEL_PX } from './legendTicks.ts'

/**
 * Phone HUD geometry (below `sm`, 640 px) — pure, so Node can check it. A phone's HUD is two
 * columns: the control rail down the right edge and everything else (first-run cue, legend,
 * credits) in the column left of it. Nothing in the left column may reach under the rail: at
 * 360 px with "About the data" open the fixed 296 px legend rose beside Zoom in / Zoom out / Help
 * and took their taps, and at 320 px it covered Help in the hero view (tick 27).
 */

/** Below this width (CSS px) the HUD is the phone layout — Tailwind's `sm`. */
export const PHONE_MAX_PX = 640
/** The HUD's gutter on a phone (`inset-x-3`, `right-3`), CSS px. */
export const PHONE_GUTTER_PX = 12
/**
 * The rail's column on a phone, CSS px: its panel (a 44 px `.hud-btn`, `p-1` and a 1 px border
 * each side = 54 px) and 2 px of air on its left.
 */
export const RAIL_COLUMN_PX = 56

/** The right edge of the phone's left column, CSS px from the left: W − 12 − 56. */
export function phoneColumnRight(viewportWidth: number): number {
  return viewportWidth - PHONE_GUTTER_PX - RAIL_COLUMN_PX
}

/**
 * The legend panel's width, CSS px: {@link LEGEND_PANEL_PX} wherever it fits, and on a phone
 * never past the rail — the panel starts at the 12 px gutter and ends by W − 12 − 56, so it is
 * W − 80 wide on a phone narrower than 376 px (280 px at 360, 240 at 320). The first-run cue and
 * the credits keep to the same column (`App.tsx`, `w-[calc(100%-3.5rem)]`: W − 24 − 56).
 */
export function legendPanelWidth(viewportWidth: number): number {
  if (viewportWidth >= PHONE_MAX_PX) return LEGEND_PANEL_PX
  return Math.max(0, Math.min(LEGEND_PANEL_PX, phoneColumnRight(viewportWidth) - PHONE_GUTTER_PX))
}
