/**
 * Copy that depends on how the visitor points — pure, so Node can check the choice. A touch
 * layout is one whose primary pointer is coarse (`(pointer: coarse)`, `useCoarsePointer`): a
 * phone or a tablet, whatever its width. The same media feature keys the HUD's 44 px targets
 * (`index.css`: `.hud-btn` and the `desk` variant shrink them only for a fine pointer from
 * `sm` up), so the words and the target sizes never disagree about the device.
 */

/** The media query a touch layout matches. */
export const COARSE_POINTER_QUERY = '(pointer: coarse)'

/** The first-run cue's gesture line: a touch screen pinches, a mouse scrolls. */
export function gestureHint(touch: boolean): string {
  return touch ? 'Drag to spin, pinch to zoom' : 'Drag to spin, scroll to zoom'
}
