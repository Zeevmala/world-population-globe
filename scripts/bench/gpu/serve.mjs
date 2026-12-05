/**
 * The GPU benchmark's server: the production build under the Pages base path, the committed
 * `public/` files beside it (the bench build skips copying 700 MB of tiles), and one POST
 * endpoint the page sends its results to. `node:http` only — the same on Windows, macOS and
 * Linux. Bound to 127.0.0.1: nothing on the network can reach it.
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, relative, isAbsolute } from 'node:path'

export const RESULT_PATH = '/__gpu-bench/result'
export const BENCH_HOST = '127.0.0.1'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.parquet': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
}

export const mimeFor = (file) => MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'

/**
 * The file a GET for `urlPath` serves: under `base`, from the first of `roots` holding it (a
 * directory serves its `index.html`); null when outside `base`, escaping a root, or absent.
 */
export function resolveStatic(urlPath, base, roots) {
  let path
  try {
    path = decodeURIComponent(urlPath.split('?')[0].split('#')[0])
  } catch {
    return null
  }
  if (!path.startsWith(base)) return null
  const rel = path.slice(base.length)
  if (rel.includes('\0')) return null
  for (const root of roots) {
    const file = normalize(join(root, rel))
    const back = relative(root, file)
    if (back.startsWith('..') || isAbsolute(back)) return null
    if (!existsSync(file)) continue
    const st = statSync(file)
    if (st.isFile()) return file
    if (st.isDirectory()) {
      const index = join(file, 'index.html')
      if (existsSync(index)) return index
    }
  }
  return null
}

/**
 * Start the server; `onResult(json)` gets each POSTed result (bodies over `maxBody` bytes
 * are refused). Resolves once it is listening.
 */
export function startBenchServer({ port, base, roots, onResult, maxBody = 16 * 1024 * 1024 }) {
  const server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (req.method === 'POST' && url.split('?')[0] === RESULT_PATH) {
      const chunks = []
      let size = 0
      req.on('data', (c) => {
        size += c.length
        if (size > maxBody) {
          res.writeHead(413).end()
          req.destroy()
        } else chunks.push(c)
      })
      req.on('end', () => {
        if (size > maxBody) return
        let body
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          res.writeHead(400).end('bad json')
          return
        }
        res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
        onResult(body)
      })
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end()
      return
    }
    if (url === '/' || url.startsWith('/?')) {
      res.writeHead(302, { location: base + url.slice(1) }).end()
      return
    }
    const file = resolveStatic(url, base, roots)
    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found')
      return
    }
    res.writeHead(200, { 'content-type': mimeFor(file), 'content-length': statSync(file).size, 'cache-control': 'no-store' })
    if (req.method === 'HEAD') res.end()
    else createReadStream(file).pipe(res)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, BENCH_HOST, () => {
      server.off('error', reject)
      resolve({
        url: `http://${BENCH_HOST}:${server.address().port}${base}`,
        close: () => new Promise((r) => server.close(() => r())),
        server,
      })
    })
  })
}
