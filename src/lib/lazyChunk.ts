/**
 * A code-split chunk, as the app fetches it: one `import()` shared by every caller (the idle
 * preload and the first use get the same promise, so a chunk is never fetched twice), and a
 * failure forgotten, so the next call — the next press of `?`, the next mount — asks again
 * instead of replaying a rejection for the rest of the session (React's `lazy` keeps it).
 */
export function chunkLoader<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null
  return () =>
    (pending ??= load().catch((e: unknown) => {
      pending = null
      throw e
    }))
}

/**
 * Whether the idle preload of the UI chunks first paint does not need may start: once the
 * overview tier has painted (`BasemapState.painted` — the same signal that releases the relief
 * texture, so neither is fetched before the data is on screen), once per page.
 */
export function preloadDue(painted: boolean, started: boolean): boolean {
  return painted && !started
}
