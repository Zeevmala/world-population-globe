/**
 * delivery — payload and first paint, from a production build made for the eval.
 *
 * `vite build` runs with the repo's own config into a temporary directory (never `dist/`,
 * which may be stale or absent), without copying `public/` (the data is measured from
 * `public/` directly). Gzip sizes are Node's zlib at its default level (6), a typical
 * server setting; Vite's own build report prints ~1 % more for the same files (its
 * reporter uses another deflate implementation), so the two never match exactly. The CDN
 * (Fastly) gzips `.parquet` as well (CLAUDE.md, "Parquet over HTTP is fetched whole"), so the hero's wire bytes gzip
 * every file — an estimate of the transfer, not a measurement of it.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { CANVAS, PUBLIC, ROOT, importSrc, readManifest } from './io.mjs'

const gz = (buf) => gzipSync(buf).byteLength
const HERO = { longitude: 25, latitude: 20, zoom: 1.3 } // useGlobeStore.ts INITIAL_VIEW, landscape

let built = null

/** Build once per eval run; later callers share it. Removed by {@link cleanupBuild}. */
export async function productionBuild() {
  if (built) return built
  const outDir = mkdtempSync(path.join(tmpdir(), 'wpg-eval-build-'))
  const { build } = await import('vite')
  await build({
    root: ROOT,
    configFile: path.join(ROOT, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true, copyPublicDir: false, manifest: true },
  })
  const manifest = JSON.parse(readFileSync(path.join(outDir, '.vite', 'manifest.json'), 'utf8'))
  const assets = readdirSync(path.join(outDir, 'assets'))
  built = { outDir, manifest, assets }
  return built
}

export function cleanupBuild() {
  if (built) rmSync(built.outDir, { recursive: true, force: true })
  built = null
}

/** Chunk files reachable from a manifest key (static imports always; dynamic ones when asked). */
function closure(viteManifest, key, followDynamic, seen = new Set()) {
  if (seen.has(key)) return seen
  seen.add(key)
  const e = viteManifest[key]
  for (const k of e.imports ?? []) closure(viteManifest, k, followDynamic, seen)
  if (followDynamic) for (const k of e.dynamicImports ?? []) closure(viteManifest, k, followDynamic, seen)
  return seen
}

export async function measureDelivery() {
  const { outDir, manifest: vm, assets } = await productionBuild()
  const file = (rel) => readFileSync(path.join(outDir, rel))
  const entryKey = Object.keys(vm).find((k) => vm[k].isEntry)
  const globeKey = Object.keys(vm).find((k) => k.endsWith('components/Globe.tsx'))
  const cueKey = Object.keys(vm).find((k) => k.endsWith('components/FirstRunCue.tsx'))
  const entryGz = gz(file(vm[entryKey].file))
  const globeGz = gz(file(vm[globeKey].file))

  const dataManifest = await readManifest()
  const overview = dataManifest.lods[0]
  const overviewBytes = statSync(path.join(PUBLIC, overview.file)).size

  // What the hero needs before it is complete, for a first visit on 1280×800: the page, the
  // entry chunk + CSS, the Globe chunk and its static imports, luma.gl's WebGL device (below),
  // the first-run cue, the decode worker, the manifest, the land outline, and the whole tiers
  // the loader plans for the hero (`wholeTiersFor`). Not the Globe chunk's other dynamic
  // imports: those are the chunks a first visit never fetches — the GPU bench (`?bench=gpu`)
  // and the inline Parquet reader (only when a decode worker dies). `scripts/qa/first_use.mjs`
  // lists what a production first paint really requests; this set is the same files.
  const { wholeTiersFor, planView } = await importSrc('src/lib/tierPlan.ts')
  const planned = wholeTiersFor(planView(HERO, null), CANVAS, dataManifest, {})
  const chunks = new Set([...closure(vm, entryKey, false), ...closure(vm, globeKey, false), ...(cueKey ? closure(vm, cueKey, false) : [])])
  // Rolldown files luma.gl's lazily imported WebGL device as a dynamic entry that imports
  // the Globe chunk, not as one of the Globe chunk's dynamic imports.
  for (const [k, e] of Object.entries(vm)) if (e.isDynamicEntry && (e.imports ?? []).includes(globeKey)) chunks.add(k)
  const files = ['index.html']
  for (const k of chunks) {
    files.push(vm[k].file)
    for (const c of vm[k].css ?? []) files.push(c)
  }
  for (const a of assets) if (/^decode\.worker-.*\.js$/.test(a)) files.push(`assets/${a}`)
  let heroGz = 0
  for (const f of new Set(files)) heroGz += gz(file(f))
  const dataFiles = ['data/manifest.json', 'data/land.geojson', ...planned.map((l) => l.file)]
  for (const f of dataFiles) heroGz += gz(await readFile(path.join(PUBLIC, f)))

  return {
    'delivery.entry_gzip_kb': { value: entryGz / 1000, detail: `${vm[entryKey].file}, gzip` },
    'delivery.globe_gzip_kb': { value: globeGz / 1000, detail: `${vm[globeKey].file}, gzip` },
    'delivery.overview_mb': { value: overviewBytes / 1e6, detail: `${overview.file} as committed (${overviewBytes.toLocaleString('en-US')} B)` },
    'delivery.hero_total_mb': {
      value: heroGz / 1e6,
      detail: `gzip of ${new Set(files).size} build files + ${dataFiles.join(', ')} (whole tiers planned at the hero: ${planned.map((l) => l.lod).join(', ')})`,
    },
  }
}
