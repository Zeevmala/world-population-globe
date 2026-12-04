/**
 * Is the GPU benchmark out of a normal load? Reads a production build's `index.html` for
 * what loads eagerly (the entry script and its modulepreloads) and lists every JS chunk's
 * size. The bench runner carries a marker string (`src/bench/gpuBench.ts` RUNNER_MARKER):
 * it must be in exactly one lazy chunk and in nothing that loads eagerly.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { gzipSync } from 'node:zlib'

export const RUNNER_MARKER = 'wpg-gpu-bench-runner'

/** The asset file names `index.html` loads eagerly: the module entry, then its modulepreloads. */
export function eagerAssets(html) {
  const out = []
  const re = /<(script|link)\b[^>]*>/g
  for (const [tag, kind] of html.matchAll(re)) {
    if (kind === 'script' && !/type="module"/.test(tag)) continue
    if (kind === 'link' && !/rel="modulepreload"/.test(tag)) continue
    const m = /(?:src|href)="([^"]+\.js)"/.exec(tag)
    if (m) out.push(posix.basename(m[1]))
  }
  return out
}

export function chunkReport(distDir, marker = RUNNER_MARKER) {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8')
  const eager = eagerAssets(html)
  const assets = join(distDir, 'assets')
  const chunks = readdirSync(assets)
    .filter((f) => f.endsWith('.js'))
    .sort()
    .map((file) => {
      const buf = readFileSync(join(assets, file))
      return {
        file,
        bytes: buf.length,
        gzipBytes: gzipSync(buf, { level: 9 }).length,
        eager: eager.includes(file),
        entry: file === eager[0],
        hasRunner: buf.includes(marker),
      }
    })
  const problems = []
  if (!eager.length) problems.push('index.html loads no module script')
  for (const c of chunks) if (c.eager && c.hasRunner) problems.push(`${c.file} loads eagerly and holds the bench runner`)
  const holders = chunks.filter((c) => c.hasRunner)
  if (holders.length !== 1) problems.push(`the bench runner is in ${holders.length} chunks, expected 1`)
  return { entry: eager[0] ?? null, chunks, ok: problems.length === 0, problems }
}

export function formatChunkReport(rep) {
  const kb = (b) => `${(b / 1024).toFixed(1)} kB`
  const lines = rep.chunks.map(
    (c) =>
      `  ${c.file.padEnd(36)} ${kb(c.bytes).padStart(10)}  gzip ${kb(c.gzipBytes).padStart(9)}  ${c.entry ? 'ENTRY' : c.eager ? 'eager' : 'lazy '}${c.hasRunner ? '  ← bench runner' : ''}`,
  )
  return [`chunks (entry ${rep.entry}):`, ...lines, rep.ok ? '  bench runner: lazy only — OK' : `  PROBLEM: ${rep.problems.join('; ')}`].join('\n')
}
