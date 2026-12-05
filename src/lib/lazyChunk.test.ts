import { describe, expect, it, vi } from 'vitest'
import { chunkLoader, preloadDue } from './lazyChunk'

describe('chunkLoader — one fetch per chunk, and a failed one is asked again', () => {
  it('shares one import between every caller while it is pending and after it resolved', async () => {
    const load = vi.fn(() => Promise.resolve({ Help: 1 }))
    const get = chunkLoader(load)
    const [a, b] = await Promise.all([get(), get()])
    expect(await get()).toBe(a)
    expect(b).toBe(a)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('forgets a failed import, so the next call fetches again (React.lazy kept the rejection)', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ Help: 1 })
    const get = chunkLoader(load)
    await expect(get()).rejects.toThrow('offline')
    await expect(get()).resolves.toEqual({ Help: 1 })
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('preloadDue — idle preloads start only after the overview has painted, and once', () => {
  it('waits for first paint and does not start twice', () => {
    expect(preloadDue(false, false)).toBe(false)
    expect(preloadDue(true, false)).toBe(true)
    expect(preloadDue(true, true)).toBe(false)
  })
})
