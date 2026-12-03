import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RUNNER_MARKER, chunkReport, eagerAssets } from './chunks.mjs'
import { RESULT_PATH } from './serve.mjs'

const HTML = `<!doctype html><html><head>
<script type="module" crossorigin src="/world-population-globe/assets/index-AAA.js"></script>
<link rel="modulepreload" crossorigin href="/world-population-globe/assets/jsx-runtime-BBB.js">
<link rel="stylesheet" crossorigin href="/world-population-globe/assets/index-CCC.css">
</head><body></body></html>`

let dir
const dist = (files) => {
  const d = mkdtempSync(join(dir, 'dist-'))
  mkdirSync(join(d, 'assets'))
  writeFileSync(join(d, 'index.html'), HTML)
  for (const [f, body] of Object.entries(files)) writeFileSync(join(d, 'assets', f), body)
  return d
}
beforeAll(() => (dir = mkdtempSync(join(tmpdir(), 'gpu-bench-chunks-'))))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('GPU bench chunk check', () => {
  it('reads the entry and its modulepreloads as eager, in order', () => {
    expect(eagerAssets(HTML)).toEqual(['index-AAA.js', 'jsx-runtime-BBB.js'])
  })

  it('passes when the runner is in one lazy chunk only', () => {
    const rep = chunkReport(dist({ 'index-AAA.js': 'entry', 'jsx-runtime-BBB.js': 'react', 'Globe-X.js': 'globe', 'gpuBench-Y.js': `"${RUNNER_MARKER}"` }))
    expect(rep.ok).toBe(true)
    expect(rep.entry).toBe('index-AAA.js')
    expect(rep.chunks.find((c) => c.file === 'gpuBench-Y.js')).toMatchObject({ eager: false, hasRunner: true })
    expect(rep.chunks.every((c) => c.bytes > 0 && c.gzipBytes > 0)).toBe(true)
  })

  it('fails when the runner is in the entry or a modulepreload, or missing', () => {
    expect(chunkReport(dist({ 'index-AAA.js': RUNNER_MARKER, 'jsx-runtime-BBB.js': '' })).ok).toBe(false)
    expect(chunkReport(dist({ 'index-AAA.js': '', 'jsx-runtime-BBB.js': RUNNER_MARKER })).ok).toBe(false)
    expect(chunkReport(dist({ 'index-AAA.js': '', 'jsx-runtime-BBB.js': '', 'Globe-X.js': '' })).ok).toBe(false)
  })

  it('looks for the marker and posts to the path the runner really uses', () => {
    const runner = readFileSync(join(import.meta.dirname, '..', '..', '..', 'src', 'bench', 'gpuBench.ts'), 'utf8')
    expect(runner).toContain(`RUNNER_MARKER = '${RUNNER_MARKER}'`)
    expect(runner).toContain(`RESULT_PATH = '${RESULT_PATH}'`)
  })
})
