import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RESULT_PATH, mimeFor, resolveStatic, startBenchServer } from './serve.mjs'

const BASE = '/world-population-globe/'
let dir, dist, pub

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'gpu-bench-serve-'))
  dist = join(dir, 'dist')
  pub = join(dir, 'public')
  mkdirSync(join(dist, 'assets'), { recursive: true })
  mkdirSync(join(pub, 'data'), { recursive: true })
  writeFileSync(join(dist, 'index.html'), '<html></html>')
  writeFileSync(join(dist, 'assets', 'a.js'), 'export {}')
  writeFileSync(join(pub, 'data', 'manifest.json'), '{}')
  writeFileSync(join(dir, 'secret.txt'), 'no')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('GPU bench server', () => {
  it('serves the build under the base path, then public/, and nothing outside them', () => {
    const roots = [dist, pub]
    expect(resolveStatic(BASE, BASE, roots)).toBe(join(dist, 'index.html'))
    expect(resolveStatic(`${BASE}?bench=gpu&short=1`, BASE, roots)).toBe(join(dist, 'index.html'))
    expect(resolveStatic(`${BASE}assets/a.js`, BASE, roots)).toBe(join(dist, 'assets', 'a.js'))
    expect(resolveStatic(`${BASE}data/manifest.json`, BASE, roots)).toBe(join(pub, 'data', 'manifest.json'))
    expect(resolveStatic('/assets/a.js', BASE, roots)).toBeNull()
    expect(resolveStatic(`${BASE}../secret.txt`, BASE, roots)).toBeNull()
    expect(resolveStatic(`${BASE}..%2fsecret.txt`, BASE, roots)).toBeNull()
    expect(resolveStatic(`${BASE}%E0%A4%A`, BASE, roots)).toBeNull()
    expect(resolveStatic(`${BASE}missing.js`, BASE, roots)).toBeNull()
    expect(mimeFor('x.parquet')).toBe('application/octet-stream')
    expect(mimeFor('A.JS')).toMatch(/javascript/)
  })

  it('takes the posted result and serves files over HTTP on 127.0.0.1', async () => {
    let got = null
    const srv = await startBenchServer({ port: 0, base: BASE, roots: [dist, pub], onResult: (b) => (got = b) })
    try {
      expect(srv.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/world-population-globe\/$/)
      const origin = new URL(srv.url).origin
      const page = await fetch(srv.url)
      expect(page.status).toBe(200)
      expect(page.headers.get('content-type')).toMatch(/text\/html/)
      expect((await fetch(`${origin}${BASE}data/manifest.json`)).status).toBe(200)
      expect((await fetch(`${origin}${BASE}nope`)).status).toBe(404)
      const root = await fetch(`${origin}/?bench=gpu`, { redirect: 'manual' })
      expect(root.status).toBe(302)
      expect(root.headers.get('location')).toBe(`${BASE}?bench=gpu`)
      const post = await fetch(`${origin}${RESULT_PATH}`, { method: 'POST', body: JSON.stringify({ mode: 'short' }) })
      expect(post.status).toBe(200)
      expect(got).toEqual({ mode: 'short' })
      expect((await fetch(`${origin}${RESULT_PATH}`, { method: 'POST', body: '{' })).status).toBe(400)
    } finally {
      await srv.close()
    }
  })
})
