/**
 * The GPU benchmark's results: the summariser (raw frame intervals → p50 / p95 / max per
 * phase), the schema the results file is held to, the table on screen, the paste-ready
 * summary and the file name. Plain Node, no browser — `summary.test.mjs` tests all of it.
 *
 * The page (`src/bench/gpuBench.ts`) posts raw intervals; nothing here trusts it beyond
 * what the schema allows. The schema forbids any key it does not name, so nothing personal
 * can reach the file by accident: the most it holds about the machine is the WebGL renderer
 * string, the canvas size and DPR, the max texture size and the browser's family.
 */
import { frameStats } from '../../qa/report.mjs'

export const SCHEMA = 'wpg-gpu-bench/1'

/** A frame this long is a visible hitch on any display. */
export const LONG_FRAME_MS = 50

/** Renderer strings of software rasterizers: their frame times say nothing about a GPU. */
export const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render/i

const round1 = (v) => Math.round(v * 10) / 10

/**
 * One phase's frame statistics. p50 / p95 interpolate linearly between ranks (the render
 * harness's `frameStats`, `scripts/qa/report.mjs`), so p50 of [10, 20] is 15.
 */
export function summariseDeltas(deltas) {
  const s = frameStats(deltas)
  if (!s.frames) return { frames: 0, p50Ms: null, p95Ms: null, maxMs: null, meanMs: null, longFrames: 0 }
  let sum = 0
  let long = 0
  for (const d of deltas) {
    sum += d
    if (d > LONG_FRAME_MS) long++
  }
  return { frames: s.frames, p50Ms: round1(s.p50), p95Ms: round1(s.p95), maxMs: round1(s.max), meanMs: round1(sum / s.frames), longFrames: long }
}

const PHASE_EXTRAS = ['place', 'cap', 'cells', 'zoom', 'setupMs', 'switches', 'reached', 'toggleMaxMs']

/**
 * The results file from the page's payload and what the launcher knows (`date`, how the
 * browser was launched and whether its frame-rate limit was lifted).
 */
export function summarise(payload, { date, launch, frameRateLimit }) {
  const phases = payload.phases.map((p) => {
    const out = { id: p.id, kind: p.kind, label: p.label, ...summariseDeltas(p.deltas) }
    for (const k of PHASE_EXTRAS) if (p[k] !== undefined) out[k] = p[k]
    return out
  })
  return {
    schema: SCHEMA,
    date,
    mode: payload.mode,
    softwareRenderer: SOFTWARE_RENDERER.test(payload.renderer),
    renderer: payload.renderer,
    browser: payload.browser,
    launch,
    frameRateLimit,
    canvas: { ...payload.canvas },
    maxTextureSize: payload.maxTextureSize,
    runMs: payload.runMs,
    method: 'requestAnimationFrame intervals while the camera is written every frame (deck.gl gets a new view each frame; its redraws are not counted); cells phases draw real r8 cells from the committed tiles',
    phases,
  }
}

const TOP_KEYS = {
  schema: 'string',
  date: 'string',
  mode: 'string',
  softwareRenderer: 'boolean',
  renderer: 'string',
  browser: 'string',
  launch: 'string',
  frameRateLimit: 'string',
  canvas: 'object',
  maxTextureSize: 'number|null',
  runMs: 'number',
  method: 'string',
  phases: 'array',
}
const CANVAS_KEYS = { cssWidth: 'number', cssHeight: 'number', bufferWidth: 'number|null', bufferHeight: 'number|null', dpr: 'number' }
const PHASE_KEYS = {
  id: 'string',
  kind: 'string',
  label: 'string',
  frames: 'number',
  p50Ms: 'number|null',
  p95Ms: 'number|null',
  maxMs: 'number|null',
  meanMs: 'number|null',
  longFrames: 'number',
  place: 'string?',
  cap: 'number?',
  cells: 'number?',
  zoom: 'number?',
  setupMs: 'number?',
  switches: 'number?',
  reached: 'boolean?',
  toggleMaxMs: 'array?',
}

function typeOf(v) {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  return typeof v
}

function checkKeys(obj, spec, where, errors) {
  if (typeOf(obj) !== 'object') {
    errors.push(`${where}: not an object`)
    return
  }
  for (const k of Object.keys(obj)) if (!(k in spec)) errors.push(`${where}.${k}: not in the schema`)
  for (const [k, t] of Object.entries(spec)) {
    const optional = t.endsWith('?')
    const allowed = t.replace('?', '').split('|')
    if (!(k in obj)) {
      if (!optional) errors.push(`${where}.${k}: missing`)
      continue
    }
    const actual = typeOf(obj[k])
    if (!allowed.includes(actual)) errors.push(`${where}.${k}: ${actual}, expected ${allowed.join(' or ')}`)
    else if (actual === 'number' && !Number.isFinite(obj[k])) errors.push(`${where}.${k}: not finite`)
  }
}

/** Every way `r` departs from the results schema; empty when it is valid. */
export function validateResult(r) {
  const errors = []
  checkKeys(r, TOP_KEYS, 'result', errors)
  if (errors.length && typeOf(r) !== 'object') return errors
  if (r.schema !== SCHEMA) errors.push(`result.schema: ${r.schema}, expected ${SCHEMA}`)
  if (typeof r.date === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) errors.push('result.date: not YYYY-MM-DD')
  if (!['full', 'short'].includes(r.mode)) errors.push(`result.mode: ${r.mode}`)
  if (!['playwright-headless', 'playwright-headed', 'manual'].includes(r.launch)) errors.push(`result.launch: ${r.launch}`)
  if (!['off', 'browser-default'].includes(r.frameRateLimit)) errors.push(`result.frameRateLimit: ${r.frameRateLimit}`)
  if (typeof r.renderer === 'string' && typeof r.softwareRenderer === 'boolean' && SOFTWARE_RENDERER.test(r.renderer) !== r.softwareRenderer) {
    errors.push('result.softwareRenderer: disagrees with the renderer string')
  }
  checkKeys(r.canvas, CANVAS_KEYS, 'result.canvas', errors)
  if (Array.isArray(r.phases)) {
    if (!r.phases.length) errors.push('result.phases: empty')
    const kinds = new Set()
    r.phases.forEach((p, i) => {
      checkKeys(p, PHASE_KEYS, `result.phases[${i}]`, errors)
      if (typeOf(p) !== 'object') return
      kinds.add(p.kind)
      if (!['cells', 'tier', 'basemap'].includes(p.kind)) errors.push(`result.phases[${i}].kind: ${p.kind}`)
      if (p.frames > 0 && !(p.p50Ms <= p.p95Ms && p.p95Ms <= p.maxMs)) errors.push(`result.phases[${i}]: p50 ≤ p95 ≤ max does not hold`)
      if (p.longFrames > p.frames) errors.push(`result.phases[${i}].longFrames: more than frames`)
      if (Array.isArray(p.toggleMaxMs) && p.toggleMaxMs.some((v) => typeof v !== 'number')) errors.push(`result.phases[${i}].toggleMaxMs: not numbers`)
    })
    for (const k of ['cells', 'tier', 'basemap']) if (!kinds.has(k)) errors.push(`result.phases: no ${k} phase`)
  }
  return errors
}

/** `ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 …)` → `nvidia-nvidia-geforce-rtx-3070-direct3d11-…`, ≤ 80 chars. */
export function rendererSlug(renderer) {
  const inner = renderer
    .replace(/^\s*ANGLE\s*\(/i, '')
    .replace(/\)\s*$/, '')
    .replace(/\(0x[0-9a-f]+\)/gi, '')
  const slug = inner
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '')
  return slug || 'unknown-renderer'
}

/** The results file's name: date + renderer, marked when it is a short run or a software rasterizer's. */
export function resultFileName(r) {
  return `${r.date}-${rendererSlug(r.renderer)}${r.mode === 'short' ? '-short' : ''}${r.softwareRenderer ? '-software-smoke' : ''}.json`
}

const fmt = (v) => (v === null || v === undefined ? '—' : typeof v === 'number' ? (Number.isInteger(v) ? v.toLocaleString('en-US') : v.toFixed(1)) : String(v))

const ms = (v) => (v === null || v === undefined ? '—' : v.toFixed(1))

function rows(r) {
  return r.phases.map((p) => [
    p.label,
    p.cells !== undefined ? p.cells : '',
    p.zoom !== undefined ? p.zoom.toFixed(2) : '',
    p.frames,
    ms(p.p50Ms),
    ms(p.p95Ms),
    ms(p.maxMs),
    p.longFrames,
    p.setupMs !== undefined ? ms(p.setupMs) : p.toggleMaxMs ? p.toggleMaxMs.map(ms).join(' / ') : '',
    p.reached === false ? 'not reached' : p.switches !== undefined ? `${p.switches} switches` : '',
  ])
}

const HEADER = ['phase', 'cells', 'zoom', 'frames', 'p50 ms', 'p95 ms', 'max ms', '>50 ms', 'setup / toggle max ms', 'note']

function headline(r) {
  const c = r.canvas
  const buffer = c.bufferWidth ? `, buffer ${c.bufferWidth}×${c.bufferHeight}` : ''
  return [
    `GPU bench ${r.date} (${r.mode}) — ${r.renderer}`,
    `${r.browser}, ${r.launch}, frame-rate limit ${r.frameRateLimit} · canvas ${c.cssWidth}×${c.cssHeight} CSS px${buffer}, DPR ${c.dpr}`,
    ...(r.softwareRenderer ? ['SOFTWARE RENDERER — a smoke run of the harness; these frame times say nothing about a GPU.'] : []),
  ]
}

/** The table printed on screen. */
export function formatTable(r) {
  const body = rows(r).map((row) => row.map(fmt))
  const widths = HEADER.map((h, i) => Math.max(h.length, ...body.map((row) => row[i].length)))
  const line = (cells) => cells.map((c, i) => (i === 0 || i === cells.length - 1 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ')
  return [...headline(r), '', line(HEADER), widths.map((w) => '-'.repeat(w)).join('  '), ...body.map(line)].join('\n')
}

/** A Markdown block to paste into a chat or an issue. */
export function pasteSummary(r) {
  const md = (cells) => `| ${cells.join(' | ')} |`
  const body = rows(r).map((row) => md(row.map(fmt)))
  const head = headline(r).flatMap((l, i) => [i === 0 ? `**${l}**` : l, ''])
  return [...head, md(HEADER), md(HEADER.map(() => '---')), ...body].join('\n')
}
