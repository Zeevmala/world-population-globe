import { useEffect } from 'react'
import { basemapTextureFor } from '../lib/basemap'
import type { BasemapTexture, BasemapTextureKind } from '../lib/basemap'
import { useGlobeStore } from '../store/useGlobeStore'
import { BASE } from './load'

/** The fetches in flight by URL, shared by every caller (StrictMode runs effects twice). */
const inflight = new Map<string, Promise<ImageBitmap>>()

/** Fetch and decode one texture file, whole (a plain GET; no range reads anywhere in this app). */
async function fetchTexture(url: string, spec: BasemapTexture): Promise<ImageBitmap> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const image = await createImageBitmap(await res.blob())
  if (image.width !== spec.width || image.height !== spec.height) {
    image.close()
    throw new Error(`expected ${spec.width}×${spec.height}, got ${image.width}×${image.height}`)
  }
  return image
}

function loadOnce(url: string, spec: BasemapTexture): Promise<ImageBitmap> {
  let promise = inflight.get(url)
  if (!promise) {
    promise = fetchTexture(url, spec)
    inflight.set(url, promise)
    const clear = () => inflight.delete(url)
    promise.then(clear, clear)
  }
  return promise
}

const LABEL: Record<BasemapTextureKind, string> = { relief: 'relief', night: 'night-lights' }

/** One texture kind: fetched while the store says it is `loading`, never otherwise. */
function useTexture(kind: BasemapTextureKind, maxTextureSize: number | null): void {
  const status = useGlobeStore((s) => s.basemap[kind])
  const loaded = useGlobeStore((s) => s.basemapLoaded)
  const failed = useGlobeStore((s) => s.basemapFailed)

  useEffect(() => {
    if (status !== 'loading' || maxTextureSize === null) return
    const spec = basemapTextureFor(kind, maxTextureSize)
    loadOnce(`${BASE}${spec.path}`, spec).then(
      (image) => loaded(kind, image),
      (err: unknown) => {
        const reason = err instanceof Error ? err.message : String(err)
        // A warning, not an error: the flat basemap (or the relief) stays, and a night failure
        // is told to the user by the alert the store's message drives.
        console.warn(`${LABEL[kind]} texture ${spec.path} failed to load: ${reason}`)
        failed(kind, 'Night lights could not be loaded.')
      },
    )
  }, [kind, status, maxTextureSize, loaded, failed])
}

/**
 * Fetch the basemap textures when the store asks for them (`lib/basemap.ts`): the relief once
 * the overview has painted (`basemapPainted`), the night lights on the first "on". Each file is
 * the largest this device's MAX_TEXTURE_SIZE holds (`basemapTextureFor`), so it is known before
 * the request; `maxTextureSize` is null until the GPU device exists.
 */
export function useBasemapTexture(maxTextureSize: number | null): void {
  useTexture('relief', maxTextureSize)
  useTexture('night', maxTextureSize)
}
