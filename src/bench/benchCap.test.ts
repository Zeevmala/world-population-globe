import { describe, expect, it } from 'vitest'
import { MAX_RENDERED_CELLS, cullForView } from '../lib/lod'
import { CAP } from '../lib/tierBands'
import { makeLod, rng } from '../test/fixtures'
import { view } from '../test/cullHarness'
import { parseBenchFlag } from './flag'

// Accept (a) of "One-command GPU benchmark": the bench flag is inert in a normal load — the
// shipped cap and every caller that passes none keep 120 k; only an explicit cap moves it.
describe('the shipped cell cap under the GPU bench', () => {
  // 150 k cells, all inside the z3 window on 1280×800 at the equator (as in lod.test.ts).
  const rand = rng(7)
  const data = makeLod('mid', 6, 150_000, () => [(rand() - 0.5) * 40, (rand() - 0.5) * 40, Math.floor(rand() * 5000)])
  const canvas = { width: 1280, height: 800 }

  it('is 120 k, and the same constant tier selection fits windows to', () => {
    expect(MAX_RENDERED_CELLS).toBe(120_000)
    expect(CAP).toBe(MAX_RENDERED_CELLS)
  })

  it('a cull with no cap passed keeps exactly 120 k, the same cells as the shipped path always did', () => {
    const plain = cullForView(data, view(0, 0, 3), canvas)
    const explicit = cullForView(data, view(0, 0, 3), canvas, MAX_RENDERED_CELLS)
    expect(plain.indices!.length).toBe(120_000)
    expect(Array.from(plain.indices!)).toEqual(Array.from(explicit.indices!))
    expect(plain.key).toBe(explicit.key)
  })

  it('a bench cap keeps that many cells, as a typed index array', () => {
    const more = cullForView(data, view(0, 0, 3), canvas, 140_000)
    expect(more.indices).toBeInstanceOf(Uint32Array)
    expect(more.indices!.length).toBe(140_000)
    expect(new Set(more.indices!).size).toBe(140_000)
    // A cap above the window's count keeps the whole window.
    expect(cullForView(data, view(0, 0, 3), canvas, 300_000).indices!.length).toBe(150_000)
  })

  it('the flag is off unless the URL says bench=gpu', () => {
    expect(parseBenchFlag('')).toBeNull()
    expect(parseBenchFlag('?bench')).toBeNull()
    expect(parseBenchFlag('?bench=1')).toBeNull()
    expect(parseBenchFlag('?short=1')).toBeNull()
    expect(parseBenchFlag('?bench=gpu')).toEqual({ short: false })
    expect(parseBenchFlag('?bench=gpu&short=1')).toEqual({ short: true })
  })
})
