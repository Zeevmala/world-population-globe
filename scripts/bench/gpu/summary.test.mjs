import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { LONG_FRAME_MS, SCHEMA, formatTable, pasteSummary, rendererSlug, resultFileName, summarise, summariseDeltas, validateResult } from './summary.mjs'

const NVIDIA = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)'
const SWIFT = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'

/** What the page posts: raw rAF intervals per phase. */
function payload(renderer = NVIDIA) {
  return {
    runner: 'wpg-gpu-bench-runner',
    mode: 'full',
    renderer,
    vendor: 'should not reach the file',
    maxTextureSize: 16384,
    browser: 'Edge',
    canvas: { cssWidth: 1920, cssHeight: 1080, bufferWidth: 2880, bufferHeight: 1620, dpr: 1.5 },
    runMs: 123_456,
    phases: [
      { id: 'cells:tokyo:120000', kind: 'cells', label: 'Tokyo 120k', place: 'Tokyo', cap: 120_000, cells: 120_000, zoom: 8.25, setupMs: 80.5, reached: true, deltas: [10, 20, 30, 40] },
      { id: 'tier:mid-r7', kind: 'tier', label: 'mid ↔ r7', zoom: 6.9, switches: 10, reached: true, deltas: [16, 16, 70, 16] },
      { id: 'basemap:night-on', kind: 'basemap', label: 'night lights on', zoom: 6, reached: true, toggleMaxMs: [90, 20, 18], deltas: [8, 9, 90] },
    ],
  }
}
const META = { date: '2026-12-03', launch: 'playwright-headed', frameRateLimit: 'off' }

describe('GPU bench summariser', () => {
  it('p50 / p95 interpolate between ranks; max, mean and long frames are exact', () => {
    // Sorted 10, 20, 30, 40: p50 at rank 1.5 → 25; p95 at rank 2.85 → 38.5.
    expect(summariseDeltas([40, 10, 30, 20])).toEqual({ frames: 4, p50Ms: 25, p95Ms: 38.5, maxMs: 40, meanMs: 25, longFrames: 0 })
    // 1..100: p50 at rank 49.5 → 50.5; p95 at rank 94.05 → 95.05 → 95.1 (one decimal).
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1)
    const s = summariseDeltas(hundred)
    expect(s.p50Ms).toBe(50.5)
    expect(s.p95Ms).toBe(95.1)
    expect(s.maxMs).toBe(100)
    expect(s.longFrames).toBe(100 - LONG_FRAME_MS) // 51..100 are over 50 ms; 50 itself is not
    expect(summariseDeltas([7])).toMatchObject({ frames: 1, p50Ms: 7, p95Ms: 7, maxMs: 7 })
    expect(summariseDeltas([])).toEqual({ frames: 0, p50Ms: null, p95Ms: null, maxMs: null, meanMs: null, longFrames: 0 })
  })

  it('summarises a payload into a schema-valid result with no raw intervals and nothing the schema does not name', () => {
    const r = summarise(payload(), META)
    expect(validateResult(r)).toEqual([])
    expect(r.schema).toBe(SCHEMA)
    expect(r.softwareRenderer).toBe(false)
    expect(r.phases[1]).toMatchObject({ frames: 4, p50Ms: 16, maxMs: 70, longFrames: 1, switches: 10 })
    const text = JSON.stringify(r)
    expect(text).not.toMatch(/deltas|vendor|runner/)
  })

  it('the schema rejects an unknown key, a missing one, a wrong type and an inconsistent phase', () => {
    const r = summarise(payload(), META)
    expect(validateResult({ ...r, hostname: 'my-pc' })).toContain('result.hostname: not in the schema')
    const { renderer: _drop, ...noRenderer } = r
    void _drop
    expect(validateResult(noRenderer)).toContain('result.renderer: missing')
    expect(validateResult({ ...r, canvas: { ...r.canvas, userAgent: 'x' } })).toContain('result.canvas.userAgent: not in the schema')
    expect(validateResult({ ...r, runMs: '5' })).toContain('result.runMs: string, expected number')
    const bad = { ...r, phases: [{ ...r.phases[0], p95Ms: 1 }, ...r.phases.slice(1)] }
    expect(validateResult(bad)).toContain('result.phases[0]: p50 ≤ p95 ≤ max does not hold')
    expect(validateResult({ ...r, softwareRenderer: true })).toContain('result.softwareRenderer: disagrees with the renderer string')
    expect(validateResult({ ...r, phases: r.phases.filter((p) => p.kind !== 'tier') })).toContain('result.phases: no tier phase')
    expect(validateResult(null)).not.toEqual([])
  })

  it('names the file by date and renderer, and marks a short run and a software rasterizer', () => {
    expect(rendererSlug(NVIDIA)).toBe('nvidia-nvidia-geforce-rtx-3070-direct3d11-vs-5-0-ps-5-0-d3d11')
    expect(rendererSlug('')).toBe('unknown-renderer')
    expect(resultFileName(summarise(payload(), META))).toBe('2026-12-03-nvidia-nvidia-geforce-rtx-3070-direct3d11-vs-5-0-ps-5-0-d3d11.json')
    const smoke = summarise({ ...payload(SWIFT), mode: 'short' }, { ...META, launch: 'playwright-headless', frameRateLimit: 'browser-default' })
    expect(smoke.softwareRenderer).toBe(true)
    expect(validateResult(smoke)).toEqual([])
    expect(resultFileName(smoke)).toMatch(/^2026-12-03-google-vulkan-1-3-0-swiftshader-.*-short-software-smoke\.json$/)
  })

  it('prints a table and a paste-ready Markdown summary with every phase', () => {
    const r = summarise(payload(), META)
    const table = formatTable(r)
    const md = pasteSummary(r)
    for (const p of r.phases) {
      expect(table).toContain(p.label)
      expect(md).toContain(`| ${p.label} |`)
    }
    expect(table).toContain('25.0') // Tokyo p50
    expect(md).toContain('| --- |')
    expect(pasteSummary(summarise(payload(SWIFT), META))).toContain('SOFTWARE RENDERER')
  })

  it('every results file committed under evals/gpu/ is schema-valid and named by its content', () => {
    const dir = join(import.meta.dirname, '..', '..', '..', 'evals', 'gpu')
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []
    for (const f of files) {
      const r = JSON.parse(readFileSync(join(dir, f), 'utf8'))
      expect(validateResult(r), f).toEqual([])
      expect(f.replace(/-\d+\.json$/, '.json').startsWith(resultFileName(r).replace(/\.json$/, '')), f).toBe(true)
    }
  })
})
