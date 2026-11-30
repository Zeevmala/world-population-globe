/**
 * carto / ux — what Node can read without a browser: the WCAG contrast of the HUD's text
 * colours on its surfaces, the disclosure strings in the production build, and — for what
 * needs pixels — the last render-gate report (`scripts/qa/out/render-qa.json`) if one
 * exists; otherwise those parameters are ungraded.
 *
 * Contrast model — static and stated, not read from pixels ({@link resolvePairs}). HUD text
 * sits over the data, so the bottom layer is the ramp's brightest colour (`inferno(1)`,
 * `src/lib/colorRamp.ts`), the worst case for light text. Each component file's class
 * strings are read in source order:
 *  - a string with `inset-0` and a plain `bg-*` is a full-screen backdrop (a dialog's scrim);
 *    every backdrop in the file is stacked, in order, over the data;
 *  - a string with `hud-panel`, or with `rounded…` and a `bg-black…` / `bg-[#…]` token, is a
 *    panel: `.hud-panel`'s background as `src/index.css` declares it, replaced by the
 *    string's own `bg-*` (a utility overrides the components layer);
 *  - a text colour is read against its own string's surface when that string is a panel or
 *    has a `bg-*` (over the panel below it), else against the nearest panel before it in the
 *    file (or the file's first panel when none precedes it), over the backdrops, over the data. A file with no panel puts its text on the
 *    backdrops / the data itself (today `Attribution.tsx`).
 * `@layer components` rules of `index.css` that set `color` are read on their own
 * background over a `.hud-panel` over the data. Limits: surfaces nest in JSX, and "nearest
 * panel before it" is a source-order stand-in for nesting; a component whose panel is drawn
 * in another file (a parent) is read as bare; text shadows are not counted (WCAG does not).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { ROOT, importSrc } from './io.mjs'
import { productionBuild } from './delivery.mjs'

/** oklch(L% C H) → sRGB (gamma-encoded, clamped to the gamut), via OKLab. */
export function oklchToSrgb(L, C, H) {
  const h = (H * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ]
  return lin.map((c) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055
    return Math.min(1, Math.max(0, v))
  })
}

/** Parse a CSS colour (hex, rgb()/rgba() in either syntax, oklch()) to [r, g, b, a] in 0–1. */
export function parseCssColor(s) {
  s = s.trim()
  let m = /^#([0-9a-f]{3,8})$/i.exec(s)
  if (m) {
    let h = m[1]
    if (h.length <= 4) h = [...h].map((c) => c + c).join('')
    const n = (i) => parseInt(h.slice(i, i + 2), 16) / 255
    return [n(0), n(2), n(4), h.length === 8 ? n(6) : 1]
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[/,]\s*([\d.]+%?))?\s*\)$/i.exec(s)
  if (m) {
    const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
    return [m[1] / 255, m[2] / 255, m[3] / 255, a]
  }
  m = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(s)
  if (m) return [...oklchToSrgb(m[2] ? m[1] / 100 : +m[1], +m[3], +m[4]), 1]
  return null
}

/** Source-over composite in sRGB of `top` (with alpha) over an opaque `under`. */
export const over = (top, under) => [0, 1, 2].map((i) => top[3] * top[i] + (1 - top[3]) * under[i]).concat(1)

const luminance = ([r, g, b]) => {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG 2 contrast ratio of two opaque colours. */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Tailwind v4's colour tokens (`--color-<name>: …`) from the installed theme. */
export function tailwindColors() {
  const css = readFileSync(path.join(ROOT, 'node_modules', 'tailwindcss', 'theme.css'), 'utf8')
  const out = new Map()
  for (const m of css.matchAll(/--color-([a-z]+(?:-\d+)?):\s*([^;]+);/g)) out.set(m[1], m[2].trim())
  return out
}

/** A `text-…` / `bg-…` colour utility to [r, g, b, a], or null when it is not a colour. */
function utilityColor(name, alpha, palette) {
  let c = null
  const arb = /^\[(#[0-9a-f]{3,8})\]$/i.exec(name)
  if (arb) c = parseCssColor(arb[1])
  else if (palette.has(name)) c = parseCssColor(palette.get(name))
  if (!c) return null
  if (alpha != null) c[3] = alpha / 100
  return c
}

const TOKEN = /(?:^|\s)((?:[a-z-]+:)*)(text|bg)-(\[#[0-9a-fA-F]{3,8}\]|[a-z]+(?:-\d{2,3})?)(?:\/(\d+))?(?=\s|$)/g

/** `.hud-panel`'s declared background in index.css (the CSS text), as [r, g, b, a]. */
export function hudPanelBackground(css) {
  const rule = /\.hud-panel\s*\{([^{}]*)\}/.exec(css)
  const decl = rule && /background(?:-color)?:\s*([^;]+);/.exec(rule[1])
  const c = decl && parseCssColor(decl[1])
  if (!c) throw new Error('src/index.css: no parseable `.hud-panel { background: … }`')
  return c
}

/**
 * Pure surface resolution (see the module comment). `files`: [{ name, src }] component
 * sources; `css`: src/index.css; `backdrop`: opaque [r, g, b, 1] the HUD sits on;
 * `palette`: Tailwind colour tokens. Returns one { where, text, surface, ratio } per text
 * colour token.
 */
export function resolvePairs({ files, css, backdrop, palette }) {
  const panelBg = hudPanelBackground(css)
  const pairs = []
  for (const { name, src } of files) {
    const strings = []
    for (const lit of src.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)) {
      const s = lit[1] ?? lit[2] ?? lit[3]
      const texts = []
      let bg = null
      for (const m of s.matchAll(TOKEN)) {
        const [, variants, kind, tok, alpha] = m
        const c = utilityColor(tok, alpha == null ? null : +alpha, palette)
        if (!c) continue
        if (kind === 'text') texts.push({ token: `${variants}text-${tok}${alpha ? '/' + alpha : ''}`, c })
        else if (!variants && !bg) bg = { token: `bg-${tok}${alpha ? '/' + alpha : ''}`, c, dark: tok === 'black' || tok.startsWith('[#') }
      }
      const words = new Set(s.split(/\s+/))
      const backdropLayer = words.has('inset-0') && bg
      const isPanel = !backdropLayer && (words.has('hud-panel') || (bg?.dark && [...words].some((w) => w.startsWith('rounded'))))
      strings.push({ texts, bg, backdropLayer, isPanel, hud: words.has('hud-panel') })
    }
    // The backdrops this component draws, stacked over the data.
    let base = backdrop
    const baseNames = []
    for (const st of strings) if (st.backdropLayer) {
      base = over(st.bg.c, base)
      baseNames.push(st.bg.token)
    }
    const baseName = baseNames.length ? `${baseNames.join(' over ')} over the data` : 'the data (no panel)'
    const panelOf = (st) => (st.bg ? { c: over(st.bg.c, base), name: `${st.hud ? 'hud-panel ' : ''}${st.bg.token}` } : { c: over(panelBg, base), name: 'hud-panel' })
    // Before the first panel in source order (an icon positioned over an input that is
    // declared after it), the component's first panel stands in.
    const first = strings.find((st) => st.isPanel)
    let nearest = first ? panelOf(first) : null
    for (const st of strings) {
      let surface
      if (st.isPanel) {
        surface = panelOf(st)
        nearest = surface
      } else if (st.bg && !st.backdropLayer) {
        const under = nearest ?? { c: base, name: baseName }
        surface = { c: over(st.bg.c, under.c), name: `${st.bg.token} on ${under.name}` }
      } else surface = nearest ?? { c: base, name: baseName }
      for (const t of st.texts) pairs.push({ where: name, text: t.token, surface: surface.name, ratio: contrast(over(t.c, surface.c), surface.c) })
    }
  }
  // The component-layer recipes in index.css: `color` on the rule's own background, over a panel.
  const panel = over(panelBg, backdrop)
  for (const m of css.matchAll(/([.\w\-[\]="]+(?::[\w-]+)?)\s*\{([^{}]*)\}/g)) {
    const [, selector, body] = m
    const color = /(?:^|[;\s])color:\s*([^;]+);/.exec(body)
    if (!color || !selector.startsWith('.hud')) continue
    const fg = parseCssColor(color[1])
    const bgDecl = /background(?:-color)?:\s*([^;]+);/.exec(body)
    const bgc = bgDecl ? parseCssColor(bgDecl[1]) : null
    const surface = bgc ? over(bgc, panel) : panel
    if (fg) pairs.push({ where: 'src/index.css', text: `${selector} color`, surface: bgc ? `${selector} background` : 'hud-panel', ratio: contrast(over(fg, surface), surface) })
  }
  return pairs
}

/** Every text-colour / surface pair the HUD declares, read from the tree, over `backdrop`. */
export function hudPairs(backdrop, css = readFileSync(path.join(ROOT, 'src', 'index.css'), 'utf8')) {
  const dir = path.join(ROOT, 'src', 'components')
  const paths = [...readdirSync(dir).filter((f) => f.endsWith('.tsx')).map((f) => path.join(dir, f)), path.join(ROOT, 'src', 'App.tsx')]
  const files = paths.map((f) => ({ name: path.relative(ROOT, f), src: readFileSync(f, 'utf8') }))
  return resolvePairs({ files, css, backdrop, palette: tailwindColors() })
}

/** The disclosure strings a map credit line owes its sources and its readers. */
export const DISCLOSURES = [
  ['OpenStreetMap credit (search runs on OSM Nominatim)', /OpenStreetMap/],
  ['modelled-estimate statement', /modell?ed[^.]{0,60}estimate|estimate[^.]{0,60}modell?ed/i],
  ['CC-BY licence', /CC[- ]BY/],
]

/** Paths whose change can change what the render gate sees (the gate's own RENDER_PATHS). */
const RENDER_PATHS = ['src', 'public', 'index.html', 'vite.config.ts', 'package.json', 'package-lock.json', 'scripts/qa']

/**
 * Is a render-gate report current for this tree? Pure. Never while a render path has an
 * uncommitted change (`dirtyRenderPaths`): such a report describes a tree no checkout will
 * have once the change is committed, so a scorecard written from it would not reproduce.
 * Otherwise current when taken on HEAD's commit with a clean tree, or generated after
 * `lastRenderCommitMs`, the last commit touching the render paths.
 */
export function reportCurrent(report, headCommit, lastRenderCommitMs, dirtyRenderPaths) {
  if (dirtyRenderPaths) return false
  const commit = report?.target?.commit ?? ''
  if (commit && !report.target.dirty && (headCommit.startsWith(commit) || commit.startsWith(headCommit))) return true
  const at = Date.parse(report?.generatedAt ?? '')
  return Number.isFinite(at) && at > lastRenderCommitMs
}

function renderPathState() {
  const git = (a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim()
  return {
    lastCommitMs: Number(git(['log', '-1', '--format=%ct', '--', ...RENDER_PATHS]) || 0) * 1000,
    dirty: git(['status', '--porcelain', '--', ...RENDER_PATHS]).length > 0,
  }
}

export async function measureUi() {
  const out = {}
  const { inferno } = await importSrc('src/lib/colorRamp.ts')
  const top = inferno(1)
  const pairs = hudPairs([top[0] / 255, top[1] / 255, top[2] / 255, 1])
  const worst = pairs.reduce((a, p) => (p.ratio < a.ratio ? p : a))
  const below = pairs.filter((p) => p.ratio < 4.5)
  out['ux.hud_min_contrast'] = { value: worst.ratio, detail: `${pairs.length} pairs over the ramp's brightest colour rgb(${top.join(',')}); worst ${worst.text} on ${worst.surface} (${worst.where}) ${worst.ratio.toFixed(2)}:1` }
  out['ux.hud_pairs_below_aa'] = {
    value: below.length,
    detail: below.length ? below.map((p) => `${p.text} on ${p.surface} ${p.ratio.toFixed(2)}:1 (${p.where})`).join('; ') : `all ${pairs.length} pairs ≥ 4.5:1`,
  }

  const { outDir, assets } = await productionBuild()
  const text = ['index.html', ...assets.filter((a) => /\.(js|css)$/.test(a)).map((a) => `assets/${a}`)].map((f) => readFileSync(path.join(outDir, f), 'utf8')).join('\n')
  const found = DISCLOSURES.filter(([, re]) => re.test(text))
  out['carto.disclosures'] = {
    value: found.length,
    detail: `${found.length} of ${DISCLOSURES.length} in the built JS/CSS/HTML: ${DISCLOSURES.map(([n, re]) => `${n} ${re.test(text) ? 'present' : 'MISSING'}`).join(', ')}`,
  }

  const reportPath = path.join(ROOT, 'scripts', 'qa', 'out', 'render-qa.json')
  if (!existsSync(reportPath)) {
    const why = 'needs pixels: no render-gate report (scripts/qa/out/render-qa.json) on this machine'
    out['carto.capture_nonblank'] = { ungraded: why }
    out['ux.render_gate_errors'] = { ungraded: why }
  } else {
    const r = JSON.parse(readFileSync(reportPath, 'utf8'))
    const from = `render-qa.json of ${r.generatedAt} (commit ${r.target?.commit ?? '?'}${r.target?.dirty ? ', dirty' : ''})`
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
    const state = renderPathState()
    if (!reportCurrent(r, head, state.lastCommitMs, state.dirty)) {
      const why = state.dirty
        ? `stale report: the render paths have uncommitted changes, so ${from} would not reproduce on a checkout — commit, then run \`npm run qa:render\``
        : `stale report: ${from} predates the last commit to the render paths — run \`npm run qa:render\``
      out['carto.capture_nonblank'] = { ungraded: why }
      out['ux.render_gate_errors'] = { ungraded: why }
      return out
    }
    const shots = (r.samples ?? []).filter((s) => s.screenshot)
    if (shots.length) out['carto.capture_nonblank'] = { value: shots.filter((s) => s.screenshot.ok).length / shots.length, detail: `${shots.filter((s) => s.screenshot.ok).length} of ${shots.length} captures not blank — ${from}` }
    else out['carto.capture_nonblank'] = { ungraded: `${from} has no captures` }
    const errors = (r.consoleErrors?.length ?? 0) + (r.pageErrors?.length ?? 0)
    out['ux.render_gate_errors'] = { value: errors, detail: `console errors + uncaught page errors — ${from}` }
  }
  return out
}
