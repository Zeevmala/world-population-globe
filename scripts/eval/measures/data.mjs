/**
 * data — integrity (verify:data), positional accuracy (stored centroids against h3-js),
 * presented-number accuracy (legend domain, tooltip density, bounding-box sums against
 * UN WPP) and freshness (check:freshness). Promoted from the 2026-11-30 data review's
 * `audit.mjs` / `audit2.mjs`.
 *
 * Cost: every committed cell is read once (whole files, as the app reads them) and gets one
 * h3-js `cellToLatLng`. The per-cell `cellArea` (~3–6 µs a call) is the expensive one:
 * the r8 density maximum only calls it for cells that could beat the running maximum
 * (true area is never below half the nominal area — the pentagon, H3's smallest cell),
 * and the columns' modelled area (`cellDensities`) is held to it for every cell of the whole
 * tiers only (r4–r6, 2.5 M cells). The tooltip ratio drives the population layer's own
 * `onHover` (`src/layers/populationLayer.ts`, the path a pointer and the keyboard's centre pick
 * take): the real layer is built for each whole tier — r4 and r5 whole as they are drawn, mid
 * through a cull-sized index set (every pentagon cell + every 16th row, as mid is always drawn
 * culled) — and every drawn cell is hovered; what it reports (cell, people/km²) is compared with
 * the row's own population over h3-js `cellArea`. A hover that named the wrong row, divided by
 * a model or the mean area, or read the wrong population would show here; the old form compared
 * `trueCellAreaKm2` with `cellArea` — the same call — and was 1 by construction. For r7/r8 the
 * exact areas would be ~42 M calls (~2–4 min), which `npm run eval` cannot afford; neither tier
 * holds a pentagon (verify:data / the review's audit), and the pentagons set the worst ratio.
 */
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ROOT, importSrc, readJson, readManifest, readParquet } from './io.mjs'

const h3 = createRequire(path.join(ROOT, 'package.json'))('h3-js')
const OUT_DIR = path.join(ROOT, 'scripts', 'eval', 'out')
const VERIFY_JSON = path.join(OUT_DIR, 'verify-data.json')
const R_KM = 6371.0088
const RAD = Math.PI / 180

function havKm(lat1, lng1, lat2, lng2) {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lng2 - lng1) * RAD) / 2) ** 2
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

/**
 * What a cached verify:data result is valid for: the committed data tree and checker, and
 * no uncommitted change under either. Null when the tree is dirty there (never cached).
 */
function verifyFingerprint() {
  try {
    if (git(['status', '--porcelain', '--', 'public/data', 'scripts/verify_data.mjs'])) return null
    const h = createHash('sha256')
    h.update(git(['rev-parse', 'HEAD:public/data']))
    h.update(git(['rev-parse', 'HEAD:scripts/verify_data.mjs']))
    return h.digest('hex').slice(0, 16)
  } catch {
    return null
  }
}

/**
 * Start `verify:data` in a child process unless a result for this exact data exists in
 * `scripts/eval/out/verify-data.json` (untracked) and `full` is not set. Returns a promise
 * of `{ failures, exitCode, cached, durationMs, failLines }`. Started early by `eval.mjs`
 * so its ~70 s overlaps the other deterministic measures.
 */
export function startVerifyData({ full = false } = {}) {
  const fingerprint = verifyFingerprint()
  if (!full && fingerprint && existsSync(VERIFY_JSON)) {
    try {
      const cached = JSON.parse(readFileSync(VERIFY_JSON, 'utf8'))
      if (cached.fingerprint === fingerprint) return Promise.resolve({ ...cached, cached: true })
    } catch {
      /* unreadable cache: run it */
    }
  }
  const t0 = Date.now()
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'verify_data.mjs')], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stdout += d))
    child.on('close', (code) => {
      const failLines = stdout.split('\n').filter((l) => l.startsWith('FAIL'))
      const passed = stdout.split('\n').filter((l) => l.startsWith('PASS')).length
      const result = { fingerprint, generatedAt: new Date().toISOString(), exitCode: code, failures: failLines.length, passed, failLines, durationMs: Date.now() - t0 }
      // A non-zero exit with no FAIL line (a crash) is still a failure.
      if (code !== 0 && !failLines.length) result.failures = 1
      if (fingerprint) {
        mkdirSync(OUT_DIR, { recursive: true })
        writeFileSync(VERIFY_JSON, `${JSON.stringify(result, null, 2)}\n`)
      }
      resolve({ ...result, cached: false })
    })
  })
}

/** Run `check:freshness` (network). Resolves to its exit code: 0 current · 1 newer · 2 inconclusive. */
export function runFreshness() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'check_freshness.mjs')], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('close', (code) => resolve({ code, last: out.trim().split('\n').pop() }))
    child.on('error', () => resolve({ code: 2, last: 'could not start check_freshness.mjs' }))
  })
}

/**
 * The population layer's real hover for render index k: what its `onHover` hands the store
 * (`buildPopulationLayer` passed in, so a test can build it from `src/` under vitest).
 */
export function hoverOf(buildPopulationLayer, tier, indices, domainMax, cache) {
  let reported = null
  const layer = buildPopulationLayer(tier, indices, `eval-${tier.lod}`, true, domainMax, 1, (h) => (reported = h), cache)
  return (k) => {
    reported = null
    layer.props.onHover({ index: k })
    return reported
  }
}

/**
 * The tooltip's worst density factor over every drawn cell (render index k → row `indices[k]`,
 * or k when drawn whole): the people/km² `hover(k)` reports ÷ the row's population over its
 * exact area (`cellArea(id)`), folded to ≤ 1. A hover that names another cell, or none, counts 0.
 */
export function worstHoverRatio(tier, ids, indices, hover, cellArea) {
  let worst = { r: Infinity, ratio: NaN, cell: null }
  const n = indices ? indices.length : ids.length
  for (let k = 0; k < n; k++) {
    const row = indices ? indices[k] : k
    const h = hover(k)
    const truth = tier.population[row] / cellArea(ids[row])
    const ratio = h && h.h3 === ids[row] ? h.density / truth : 0
    const folded = ratio > 0 ? Math.min(ratio, 1 / ratio) : 0
    if (folded < worst.r) worst = { r: folded, ratio, cell: ids[row] }
  }
  return worst
}

/** Inside any include box and no exclude box (strict bounds). */
const inBoxes = (x, y, boxes) => boxes.some(([w, s, e, n]) => x > w && x < e && y > s && y < n)

export async function measureData({ offline }) {
  const manifest = await readManifest()
  const { cellAreaKm2, densityDomainMax } = await importSrc('src/lib/density.ts')
  const { cellDensities, isPentagonWords } = await importSrc('src/lib/cellDensity.ts')
  const { buildPopulationLayer } = await importSrc('src/layers/populationLayer.ts')
  const { BoundaryCache, HI_WORD, LO_WORD } = await importSrc('src/lib/h3Boundary.ts')
  const { unitVectors } = await importSrc('src/lib/lod.ts')
  const { h3Words } = await importSrc('src/lib/h3Boundary.ts')
  const { h3Column, packH3 } = await importSrc('src/data/h3Column.ts')
  const out = {}

  // Positional: stored centroid vs h3-js cellToLatLng, every cell of every tier.
  const offByTier = {}
  const hoverTiers = []
  let worstModel = { err: 0 }
  let modelSkipped = 0
  let maxTrue = { d: 0 }
  let mid = null
  for (const entry of manifest.lods) {
    const res = entry.h3Res
    const edgeKm = h3.getHexagonEdgeLengthAvg(res, 'km')
    const nominal = cellAreaKm2(res)
    let off = 0
    let cells = 0
    const scan = (c, wholeTier) => {
      const { h3: ids, lng, lat, population } = c
      // The columns' modelled area for every cell of a whole tier: 1 person per cell → 1 / area.
      let model = null
      if (wholeTier) {
        const t = { lod: entry.lod, h3Res: res, approxKm: 1, h3: h3Column(packH3(ids)), population: c.population, lng: Float32Array.from(lng), lat: Float32Array.from(lat), maxPopulation: 0 }
        model = cellDensities(new Float32Array(ids.length).fill(1), unitVectors(t), h3Words(t.h3.packed), null, ids.length, nominal)
        hoverTiers.push({ t, ids })
      }
      for (let i = 0; i < ids.length; i++) {
        const [la, ln] = h3.cellToLatLng(ids[i])
        const misplaced = havKm(la, ln, lat[i], lng[i]) > edgeKm
        if (misplaced) off++
        if (wholeTier) {
          const exact = h3.cellArea(ids[i], 'km2')
          // The model places a cell by its stored centroid: a misplaced one is the centroid's fault.
          if (misplaced) modelSkipped++
          else {
            const err = Math.abs(1 / model[i] / exact - 1)
            if (err > worstModel.err) worstModel = { err, cell: ids[i], lod: entry.lod }
          }
        }
        // r8 density maximum: true area ≥ half the nominal area, so a cell can beat the
        // running maximum only if population / (nominal / 2) does.
        if (res === 8 && population[i] / (0.5 * nominal) > maxTrue.d) {
          const d = population[i] / h3.cellArea(ids[i], 'km2')
          if (d > maxTrue.d) maxTrue = { d, cell: ids[i] }
        }
      }
      cells += ids.length
    }
    if (entry.tiled) {
      const index = await readJson(entry.indexFile)
      for (const t of index.tiles) scan(await readParquet(t.file, ['h3', 'population', 'lng', 'lat']), false)
    } else {
      const c = await readParquet(entry.file, ['h3', 'population', 'lng', 'lat'])
      scan(c, true)
      if (entry.lod === 'mid') mid = c
    }
    offByTier[entry.lod] = { off, cells, edgeKm }
  }
  const offTotal = Object.values(offByTier).reduce((a, t) => a + t.off, 0)
  out['data.centroid_off_edge'] = {
    value: offTotal,
    detail:
      Object.entries(offByTier).map(([lod, t]) => `${lod} ${t.off} of ${t.cells.toLocaleString('en-US')} (edge ${t.edgeKm.toFixed(2)} km)`).join(', ') +
      ' — "one cell edge" is h3-js v4 getHexagonEdgeLengthAvg; every cell is scanned (the 2026-11-30 review\'s 31 sampled r8 and found 4 there)',
  }

  // Presented numbers: the legend's top stop and the tooltip's density.
  const domainMax = densityDomainMax(manifest)
  out['data.legend_domain_ratio'] = {
    value: domainMax / maxTrue.d,
    detail: `legend domain max ${Math.round(domainMax).toLocaleString('en-US')} people/km² (the manifest's maxDensity, src/lib/density.ts) ÷ the densest r8 cell by true area ${Math.round(maxTrue.d).toLocaleString('en-US')} (${maxTrue.cell})`,
  }
  // The tooltip: hover every drawn cell of the real population layer, per whole tier.
  let worstRatio = { r: Infinity }
  let hovered = 0
  for (const { t, ids } of hoverTiers) {
    let indices = null
    if (t.lod === 'mid') {
      const words = h3Words(t.h3.packed)
      const rows = []
      for (let i = 0; i < ids.length; i++) if (i % 16 === 0 || isPentagonWords(words[2 * i + LO_WORD], words[2 * i + HI_WORD])) rows.push(i)
      indices = Uint32Array.from(rows)
    }
    const w = worstHoverRatio(t, ids, indices, hoverOf(buildPopulationLayer, t, indices, densityDomainMax(manifest), new BoundaryCache(1 << 16)), (id) => h3.cellArea(id, 'km2'))
    if (w.r < worstRatio.r) worstRatio = { ...w, lod: t.lod }
    hovered += indices ? indices.length : ids.length
  }
  out['data.tooltip_area_ratio'] = {
    value: worstRatio.r,
    detail:
      `worst people/km² the population layer's onHover reports ÷ (the row's population ÷ h3-js cellArea), folded ≤ 1, over ${hovered.toLocaleString('en-US')} hovered cells of the whole tiers (r4, r5 whole; mid's pentagons + every 16th row): ${worstRatio.ratio.toFixed(4)} at ${worstRatio.cell} (${worstRatio.lod}). ` +
      `The columns' modelled area (cellDensities) is within ${(worstModel.err * 100).toFixed(2)} % of it at worst (${worstModel.cell}, ${worstModel.lod}; ${modelSkipped} cells with a misplaced stored centroid left out). r7/r8 not scanned (cost, see measures/data.mjs)`,
  }

  // Bounding-box sums on r6 against UN WPP 2022 (mid-2023).
  const ref = JSON.parse(readFileSync(path.join(ROOT, 'evals', 'reference', 'un-wpp-2022-mid2023.json'), 'utf8'))
  const sums = ref.places.map(() => 0)
  for (let i = 0; i < mid.population.length; i++) {
    const x = mid.lng[i]
    const y = mid.lat[i]
    for (let k = 0; k < ref.places.length; k++) {
      const p = ref.places[k]
      if (inBoxes(x, y, p.include) && !inBoxes(x, y, p.exclude)) sums[k] += mid.population[i]
    }
  }
  const deltas = ref.places.map((p, k) => ({ name: p.name, pct: (sums[k] / p.ref - 1) * 100 }))
  const worst = deltas.reduce((a, d) => (Math.abs(d.pct) > Math.abs(a.pct) ? d : a))
  out['data.wpp_max_delta_pct'] = {
    value: Math.abs(worst.pct),
    detail: `worst ${worst.name} ${worst.pct.toFixed(2)} % — ${deltas.map((d) => `${d.name} ${d.pct >= 0 ? '+' : ''}${d.pct.toFixed(2)}`).join(', ')}`,
  }

  // Freshness: needs the network; never a zero when it cannot be asked.
  if (offline) {
    out['data.freshness'] = { ungraded: '`--offline`: check:freshness needs the network' }
  } else {
    const f = await runFreshness()
    if (f.code === 0 || f.code === 1) out['data.freshness'] = { value: f.code === 0 ? 1 : 0, detail: f.last }
    else out['data.freshness'] = { ungraded: `check:freshness was inconclusive (exit ${f.code}): ${f.last}` }
  }
  return out
}

/** The verify:data parameter, from a `startVerifyData` result. */
export function verifyDataParam(r) {
  return {
    'data.verify_failures': {
      value: r.failures,
      detail: `${r.passed} PASS, ${r.failures} FAIL (exit ${r.exitCode}${r.cached ? `, cached result of ${r.generatedAt}` : ''})${r.failLines.length ? ' — ' + r.failLines.slice(0, 3).join(' | ') : ''}`,
    },
  }
}
