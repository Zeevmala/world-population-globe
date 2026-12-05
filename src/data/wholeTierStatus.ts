/**
 * What `DataStatus` shows for a whole tier the view wants and does not have — split from
 * `wholeTiers.ts` so the HUD's entry chunk carries these few lines and not the loader, which
 * only the `Globe` chunk (`useGlobeData`) needs.
 */

/**
 * A failing whole tier, as `DataStatus` reports it. `retrying`: it has failed in this
 * burst and another attempt is scheduled or under way. `failed`: the burst is spent and the
 * tier rests until the cool-down ends or the map moves. No state (null): never failed, or
 * loaded.
 */
export type WholeTierState = 'retrying' | 'failed'

/** The `DataStatus` line for a whole tier the view wants and does not have. */
export function wholeTierMessage(
  label: string,
  bytes: number | undefined,
  state: WholeTierState | undefined,
): { text: string; busy: boolean } {
  const size = bytes ? ` · ${Math.round(bytes / 1e6)} MB` : ''
  if (state === 'failed') return { text: `Couldn’t load ${label} detail · will retry when you move the map`, busy: false }
  if (state === 'retrying') return { text: `Retrying ${label} detail${size}`, busy: true }
  return { text: `Loading ${label} detail${size}`, busy: true }
}
