import { useEffect, useState } from 'react'

export interface ChunkState<T> {
  /** The chunk's module once it has loaded (kept from then on, wanted or not). */
  mod: T | null
  /** The last attempt failed; a later `wanted` (or a new mount) asks again. */
  failed: boolean
}

/**
 * Load a code-split chunk while `wanted` (`lib/lazyChunk.ts` `chunkLoader` — one fetch, a failure
 * forgotten). Instead of React's `lazy`, whose rejected import is thrown to the nearest error
 * boundary — with none above it, React unmounts the whole app — a failure here is logged
 * (`console.error`: a missing chunk is a fault the user sees) and handed to `onError`, and the
 * caller decides what shows.
 */
export function useChunk<T>(
  load: () => Promise<T>,
  wanted: boolean,
  name: string,
  onError?: () => void,
): ChunkState<T> {
  const [state, setState] = useState<ChunkState<T>>({ mod: null, failed: false })
  useEffect(() => {
    if (!wanted || state.mod) return
    let live = true
    load().then(
      (mod) => {
        if (live) setState({ mod, failed: false })
      },
      (e: unknown) => {
        if (!live) return
        console.error(`could not load the ${name} (${e instanceof Error ? e.message : String(e)})`)
        setState({ mod: null, failed: true })
        onError?.()
      },
    )
    return () => {
      live = false
    }
  }, [load, wanted, name, onError, state.mod])
  return state
}
