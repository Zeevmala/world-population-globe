import { describe, expect, it } from 'vitest'
import {
  anchorProblems,
  categoryGrade,
  checkScorecard,
  currentJudgment,
  judgmentProblems,
  judgmentStaleness,
  lowest,
  stalenessBase,
  median,
  renderMarkdown,
  scoreFromAnchors,
} from './core.mjs'
import { CATEGORIES, PARAMS, registryProblems } from './registry.mjs'
import { inboxEntries, realMachineLines } from './measures/factory.mjs'
import { readFileSync } from 'node:fs'
import { contrast, hudPairs, over, parseCssColor, reportCurrent, resolvePairs, tailwindColors } from './measures/ui.mjs'
import { wholeTierRetryProbe } from './measures/tiling.mjs'

const LOWER = [[0, 100], [10, 50], [20, 0]] // fewer is better
const HIGHER = [[1, 0], [3, 60], [5, 100]] // more is better

describe('scoreFromAnchors', () => {
  it('interpolates piecewise-linearly when lower is better', () => {
    expect(scoreFromAnchors(0, LOWER)).toBe(100)
    expect(scoreFromAnchors(5, LOWER)).toBe(75)
    expect(scoreFromAnchors(10, LOWER)).toBe(50)
    expect(scoreFromAnchors(15, LOWER)).toBe(25)
  })
  it('interpolates piecewise-linearly when higher is better', () => {
    expect(scoreFromAnchors(2, HIGHER)).toBe(30)
    expect(scoreFromAnchors(4, HIGHER)).toBe(80)
    expect(scoreFromAnchors(5, HIGHER)).toBe(100)
  })
  it('clamps past either end in both directions', () => {
    expect(scoreFromAnchors(-5, LOWER)).toBe(100)
    expect(scoreFromAnchors(1e9, LOWER)).toBe(0)
    expect(scoreFromAnchors(-1, HIGHER)).toBe(0)
    expect(scoreFromAnchors(99, HIGHER)).toBe(100)
  })
  it('gives no score for a missing value', () => {
    expect(scoreFromAnchors(NaN, LOWER)).toBeNull()
    expect(scoreFromAnchors(undefined, LOWER)).toBeNull()
  })
})

describe('anchorProblems', () => {
  it('accepts anchors that agree with their direction', () => {
    expect(anchorProblems(LOWER, 'lower')).toEqual([])
    expect(anchorProblems(HIGHER, 'higher')).toEqual([])
  })
  it('rejects anchors that contradict the stated direction, or do not ascend', () => {
    expect(anchorProblems(LOWER, 'higher').length).toBeGreaterThan(0)
    expect(anchorProblems(HIGHER, 'lower').length).toBeGreaterThan(0)
    expect(anchorProblems([[5, 0], [1, 100]], 'higher').length).toBeGreaterThan(0)
    expect(anchorProblems([[0, 0]], 'higher').length).toBeGreaterThan(0)
    expect(anchorProblems([[0, 0], [1, 120]], 'higher').length).toBeGreaterThan(0)
  })
})

describe('categoryGrade', () => {
  it('averages graded parameters and lists, never zeroes, the ungraded ones', () => {
    const g = categoryGrade([
      { id: 'a', status: 'graded', score: 80 },
      { id: 'b', status: 'graded', score: 40 },
      { id: 'c', status: 'ungraded', score: null },
      { id: 'd', status: 'error' },
    ])
    expect(g.grade).toBe(60)
    expect(g.graded).toBe(2)
    expect(g.ungraded).toEqual(['c', 'd'])
  })
  it('is ungraded (null), not zero, when nothing in it is graded', () => {
    expect(categoryGrade([{ id: 'j', status: 'ungraded' }])).toEqual({ grade: null, graded: 0, ungraded: ['j'] })
  })
})

describe('judgments', () => {
  const J = (o) => ({ param: 'globe.terrain_realism', score: 50, reviewer: 'r', date: '2026-11-30', evidence: 'e', levelUp: 'l', paths: ['src/'], ...o })

  it('uses the latest grade, averaging two given the same day', () => {
    const j = currentJudgment([J({ score: 10, date: '2026-11-01' }), J({ score: 40, reviewer: 'a' }), J({ score: 60, reviewer: 'b' })], 'globe.terrain_realism')
    expect(j.score).toBe(50)
    expect(j.date).toBe('2026-11-30')
    expect(j.reviewers).toEqual(['a', 'b'])
    expect(currentJudgment([J()], 'ux.interaction')).toBeNull()
  })

  it('is stale when a file under its paths changed after its date, and not otherwise', () => {
    const calls = []
    const changed = (base, paths) => (calls.push([base, paths]), ['src/components/Globe.tsx'])
    expect(judgmentStaleness(J(), changed)).toEqual({ stale: true, changed: ['src/components/Globe.tsx'] })
    expect(calls).toEqual([[{ before: '2026-11-30 23:59:59' }, ['src/']]])
    expect(judgmentStaleness(J(), () => [])).toEqual({ stale: false, changed: [] })
  })

  it('measures staleness from the graded commit when the judgment names one, else from its day', () => {
    expect(stalenessBase(J({ commit: '6c1fddb3' }))).toEqual({ commit: '6c1fddb3' })
    expect(stalenessBase(J())).toEqual({ before: '2026-11-30 23:59:59' })
    // A change committed later on the grade's own day: invisible by date, caught by commit.
    const history = { '6c1fddb3': ['src/layers/populationLayer.ts'], '2026-11-30 23:59:59': [] }
    const changed = (base) => history[base.commit ?? base.before]
    expect(judgmentStaleness(J(), changed).stale).toBe(false)
    expect(judgmentStaleness(J({ commit: '6c1fddb3' }), changed)).toEqual({ stale: true, changed: ['src/layers/populationLayer.ts'] })
    expect(judgmentProblems([J({ commit: 'not-a-sha' })], new Set(['globe.terrain_realism']))).toHaveLength(1)
  })

  it('never goes stale when it names no paths', () => {
    expect(judgmentStaleness(J({ paths: [] }), () => ['anything'])).toEqual({ stale: false, changed: [] })
  })

  it('validates entries against the judged parameters', () => {
    const known = new Set(['globe.terrain_realism'])
    expect(judgmentProblems([J()], known)).toEqual([])
    expect(judgmentProblems([J({ param: 'render.recull_objects' })], known).length).toBe(1)
    expect(judgmentProblems([J({ score: 101, date: '30/11/2026', paths: 'src' })], known).length).toBe(3)
  })
})

describe('checkScorecard', () => {
  const det = (value, score) => ({ kind: 'measured', status: 'graded', noise: 'deterministic', direction: 'lower', unit: 'n', value, score })
  const noisy = (value, direction = 'lower') => ({ kind: 'measured', status: 'graded', noise: 'noisy', tolerance: 0.5, direction, unit: 'ms', value, score: 50 })
  const card = (params) => ({ params })

  it('passes an identical scorecard (the --update then --check case)', () => {
    const c = card({ a: det(3, 70), b: noisy(100) })
    expect(checkScorecard(c, structuredClone(c))).toEqual({ ok: true, failures: [], skipped: [], moved: [] })
  })

  it('fails a deterministic parameter whose score dropped at all, and names it', () => {
    const res = checkScorecard(card({ a: det(3, 70) }), card({ a: det(4, 69.99) }))
    expect(res.ok).toBe(false)
    expect(res.failures.map((f) => f.id)).toEqual(['a'])
    expect(checkScorecard(card({ a: det(3, 70) }), card({ a: det(2, 80) })).ok).toBe(true)
  })

  it('fails a deterministic parameter that got worse at a clamped score', () => {
    // 120,000 → 240,000 per-cell objects: both score 0 on anchors that end at 120,000.
    const res = checkScorecard(card({ a: det(120000, 0) }), card({ a: det(240000, 0) }))
    expect(res.ok).toBe(false)
    expect(res.failures.map((f) => f.id)).toEqual(['a'])
    const higher = (value) => ({ ...det(value, 100), direction: 'higher' })
    expect(checkScorecard(card({ h: higher(5) }), card({ h: higher(4) })).ok).toBe(false)
    expect(checkScorecard(card({ h: higher(5) }), card({ h: higher(6) })).ok).toBe(true)
  })

  it('reports an external-state parameter that moved without failing on it', () => {
    const ext = (value, score) => ({ ...det(value, score), external: true })
    const res = checkScorecard(card({ inbox: ext(23, 34) }), card({ inbox: ext(30, 20) }))
    expect(res.ok).toBe(true)
    expect(res.failures).toEqual([])
    expect(res.moved.map((m) => m.id)).toEqual(['inbox'])
    // ... but a crashed external measure still fails.
    expect(checkScorecard(card({ inbox: ext(23, 34) }), card({ inbox: { kind: 'measured', status: 'error', external: true, reason: 'x' } })).ok).toBe(false)
  })

  it('fails a noisy parameter only past its tolerance', () => {
    const base = card({ t: noisy(100) })
    expect(checkScorecard(base, card({ t: noisy(149) })).ok).toBe(true) // within 50 %
    const res = checkScorecard(base, card({ t: noisy(151) })) // past it
    expect(res.ok).toBe(false)
    expect(res.failures[0].id).toBe('t')
    expect(checkScorecard(base, card({ t: noisy(10) })).ok).toBe(true) // better is never a failure
  })

  it('reads tolerance in the parameter\'s direction when higher is better', () => {
    const base = card({ t: noisy(100, 'higher') })
    expect(checkScorecard(base, card({ t: noisy(51, 'higher') })).ok).toBe(true)
    expect(checkScorecard(base, card({ t: noisy(49, 'higher') })).ok).toBe(false)
  })

  it('skips what is ungraded on either side, ignores judged ones, and fails a crashed measure', () => {
    const base = card({ a: det(1, 90), f: { kind: 'measured', status: 'ungraded' }, j: { kind: 'judged', status: 'graded', score: 90 } })
    const now = card({ a: { kind: 'measured', status: 'ungraded' }, f: det(0, 100), j: { kind: 'judged', status: 'graded', score: 10 } })
    expect(checkScorecard(base, now)).toEqual({ ok: true, failures: [], skipped: ['a', 'f'], moved: [] })
    const crashed = checkScorecard(base, card({ a: { kind: 'measured', status: 'error', reason: 'boom' } }))
    expect(crashed.ok).toBe(false)
    expect(crashed.failures).toEqual([{ id: 'a', reason: 'boom' }])
  })
})

describe('the registry', () => {
  it('is consistent: anchors agree with directions, every category has a non-noisy measure', () => {
    expect(registryProblems(CATEGORIES, PARAMS, anchorProblems)).toEqual([])
  })
  it('covers every category the item names', () => {
    expect(CATEGORIES.map((c) => c.id)).toEqual(['render', 'tiling', 'data', 'carto', 'ux', 'globe', 'delivery', 'factory'])
  })
  it('flags a category whose only measure is noisy', () => {
    const cats = [{ id: 'x' }]
    const p = { id: 'x.t', category: 'x', kind: 'measured', group: 'g', command: 'c', format: String, title: 't', unit: 'ms', levelUp: 'l', target: 1, noise: 'noisy', tolerance: 0.5, direction: 'lower', anchors: LOWER }
    expect(registryProblems(cats, [p], anchorProblems)).toEqual(['x: a noisy parameter may not be a category\'s only measure'])
  })
})

describe('rendering and helpers', () => {
  it('takes the median of odd and even lists', () => {
    expect(median([5, 1, 3])).toBe(3)
    expect(median([4, 1, 3, 2])).toBe(2.5)
  })
  it('lists the lowest graded parameters, worst first, and renders every category', () => {
    const params = {
      'render.a': { id: 'render.a', category: 'render', kind: 'measured', noise: 'deterministic', status: 'graded', score: 20, display: '1', targetDisplay: '0', levelUp: 'x', title: 'A' },
      'globe.b': { id: 'globe.b', category: 'globe', kind: 'judged', status: 'ungraded', reason: 'r', targetDisplay: '70/100', levelUp: 'y', title: 'B' },
    }
    const categories = Object.fromEntries(CATEGORIES.map((c) => [c.id, categoryGrade(Object.values(params).filter((p) => p.category === c.id))]))
    const sc = { generatedAt: '2026-11-30T00:00:00Z', commit: 'abc', dirty: false, offline: true, categories, params }
    expect(lowest(sc).map((p) => p.id)).toEqual(['render.a'])
    const md = renderMarkdown(sc, null, CATEGORIES)
    for (const c of CATEGORIES) expect(md).toContain(`## ${c.id}`)
    expect(md).toContain('`globe.b` — judged, awaiting a grade')
  })
})

describe('factory counters', () => {
  it('counts inbox entries outside the format fence', () => {
    const text = '```\n- [missing] (maker) example\n```\n## Waiting\n- [wrong] (maker) a\n  continued\n- [owner] 2026 b\n- not an entry\n'
    expect(inboxEntries(text)).toBe(2)
  })
  it('counts real-machine lines in the Backlog only', () => {
    const text = '## Queue\n- (to look at on a real machine) no\n## Backlog (x)\n- (to look at on a real machine) a\n- other\n- (to look at on a real machine) b\n## Blocked\n'
    expect(realMachineLines(text)).toBe(2)
  })
})

describe('whole-tier retry probe', () => {
  // A loader that never asks again (the hook before this probe went behavioural: the tier
  // was added to `requested` and the failure only logged).
  class NeverRetries {
    constructor(load, deliver, opts) {
      Object.assign(this, { load, deliver, opts, done: new Set() })
    }
    want(entries) {
      for (const e of entries) {
        if (this.done.has(e.lod)) continue
        this.done.add(e.lod)
        this.load(e).then(this.deliver, (err) => this.opts.report('failed', err))
      }
    }
  }
  // A loader that retries at once on every failure — never waits, never stops.
  class TightLoop {
    constructor(load, deliver, opts) {
      Object.assign(this, { load, deliver, opts, n: 0 })
    }
    want(entries) {
      for (const e of entries) {
        const go = () => {
          if (this.n++ > 50) return
          this.load(e).then(this.deliver, (err) => {
            this.opts.report('failed', err)
            go()
          })
        }
        go()
      }
    }
  }
  it('says yes for the app’s loader, no for one that never retries or one that retries unbounded', async () => {
    expect((await wholeTierRetryProbe()).ok).toBe(true)
    // The app's loader on the tiles' values (3 per burst, 30 s rest): the old cost, now a no.
    const { WholeTierLoader } = await import('../../src/data/wholeTiers.ts')
    const { RETRY_COOLDOWN_MS, RETRY_MAX_ATTEMPTS } = await import('../../src/data/retryPolicy.ts')
    class TilesPolicy extends WholeTierLoader {
      constructor(load, deliver, opts) {
        super(load, deliver, { ...opts, maxAttempts: RETRY_MAX_ATTEMPTS, cooldownMs: RETRY_COOLDOWN_MS })
      }
    }
    const old = await wholeTierRetryProbe(TilesPolicy)
    expect(old.ok).toBe(false)
    expect(old.detail).toMatch(/→ 51 attempts in 10 min/)
    // The app's loader with no move gap (every key change after a spent burst starts one): no.
    class NoMoveGap extends WholeTierLoader {
      constructor(load, deliver, opts) {
        super(load, deliver, { ...opts, moveGapMs: 0 })
      }
    }
    const gapless = await wholeTierRetryProbe(NoMoveGap)
    expect(gapless.ok).toBe(false)
    expect(gapless.detail).toMatch(/continuous pan .*→ 300 attempts in 10 min/)
    expect((await wholeTierRetryProbe()).detail).toMatch(/continuous pan .*→ 20 attempts in 10 min/)
    expect((await wholeTierRetryProbe(NeverRetries)).ok).toBe(false)
    expect((await wholeTierRetryProbe(TightLoop)).ok).toBe(false)
  })
})

describe('render report currency', () => {
  const HEAD = '4b9dd5a7c0ffee00'
  const report = (o) => ({ generatedAt: '2026-11-30T20:36:25Z', target: { commit: '6c1fddb3', dirty: true }, ...o })
  const t = (iso) => Date.parse(iso)
  it('is current when taken on HEAD with a clean tree', () => {
    expect(reportCurrent(report({ target: { commit: '4b9dd5a7', dirty: false } }), HEAD, t('2026-12-01T00:00:00Z'), false)).toBe(true)
  })
  it('is current when newer than the last render-path commit, else stale', () => {
    expect(reportCurrent(report(), HEAD, t('2026-11-30T20:10:00Z'), false)).toBe(true)
    expect(reportCurrent(report(), HEAD, t('2026-11-30T21:00:00Z'), false)).toBe(false)
    expect(reportCurrent(report({ generatedAt: 'garbage' }), HEAD, 0, false)).toBe(false)
  })
  it('is never current while a render path has uncommitted changes (it would not reproduce)', () => {
    expect(reportCurrent(report(), HEAD, t('2026-11-30T20:10:00Z'), true)).toBe(false)
    expect(reportCurrent(report({ target: { commit: '4b9dd5a7', dirty: false } }), HEAD, 0, true)).toBe(false)
  })
})

describe('HUD surface resolution', () => {
  // The class strings of three components as they stand on 2026-11-30, trimmed to what the
  // model reads; the data under the HUD is inferno(1) = rgb(252, 255, 164).
  const DATA = [252 / 255, 255 / 255, 164 / 255, 1]
  const CSS = '@layer components {\n  .hud-panel {\n    border-radius: 0.5rem;\n    background: rgb(0 0 0 / 0.4);\n  }\n}\n'
  const SHORTCUTS = `<div className="absolute inset-0 z-50 flex items-center justify-center px-4">
    <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px]" />
    <div className="hud-panel hud-rise relative max-h-[80vh] w-full max-w-sm overflow-auto bg-black/70 p-4">
      <p className="mt-3 text-[11px] text-white/60">Press ? to open this again.</p>`
  const CUE = `<div className="hud-panel hud-rise w-full max-w-md bg-black/60 p-3.5 sm:p-4">
      <p className="mt-1 text-[12px] leading-snug text-white/60">Drag to spin.</p>`
  const ATTRIBUTION = `const LINE = 'text-[10px] leading-tight text-white/60 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] sm:text-[11px]'`
  const HEADER = `<div className="hud-panel px-3 py-2"><p className="text-[11px] leading-tight text-white/60 sm:text-xs">`
  const palette = tailwindColors()
  const ratioOf = (name, src, css = CSS) => resolvePairs({ files: [{ name, src }], css, backdrop: DATA, palette }).find((p) => p.where === name && p.text === 'text-white/60').ratio

  it('reads a dialog\'s text on its panel over its full-screen scrim (ShortcutsDialog ≈ 6.60:1)', () => {
    expect(ratioOf('ShortcutsDialog.tsx', SHORTCUTS)).toBeCloseTo(6.6, 1)
  })
  it('reads a text with no bg of its own on its component\'s panel (FirstRunCue ≈ 3.29:1)', () => {
    expect(ratioOf('FirstRunCue.tsx', CUE)).toBeCloseTo(3.29, 1)
  })
  it('puts the text of a component with no surface on the data itself (Attribution ≈ 1.03:1)', () => {
    expect(ratioOf('Attribution.tsx', ATTRIBUTION)).toBeCloseTo(1.03, 1)
  })
  it('takes the panel from .hud-panel in index.css, so a denser panel raises the score', () => {
    const before = ratioOf('Header.tsx', HEADER)
    const after = ratioOf('Header.tsx', HEADER, CSS.replace('rgb(0 0 0 / 0.4)', 'rgb(8 12 20 / 0.78)'))
    expect(before).toBeCloseTo(2.02, 1)
    expect(after).toBeGreaterThan(4.5)
    const scored = (r) => scoreFromAnchors(r, PARAMS.find((p) => p.id === 'ux.hud_min_contrast').anchors)
    expect(scored(after)).toBeGreaterThan(scored(before))
  })
  it('does so on the real tree as well: fewer pairs below AA with a denser .hud-panel', () => {
    // The tree now carries the denser panel, so the lighter one it replaced (black / 0.4,
    // 2026-11-30) is the comparison: lightening the real tree's panel must cost pairs.
    const css = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8')
    const below = (c) => hudPairs(DATA, c).filter((p) => p.ratio < 4.5).length
    expect(below(css)).toBeLessThan(below(css.replace(/(\.hud-panel\s*\{[^}]*background:\s*)[^;]+;/, '$1rgb(0 0 0 / 0.4);')))
  })
})

describe('contrast', () => {
  it('matches WCAG reference values', () => {
    expect(contrast([1, 1, 1], [0, 0, 0])).toBeCloseTo(21, 5)
    expect(contrast(parseCssColor('#777777'), [1, 1, 1])).toBeCloseTo(4.48, 2)
  })
  it('parses the colour syntaxes the HUD uses and composites alpha', () => {
    expect(parseCssColor('rgb(255 255 255 / 0.85)')).toEqual([1, 1, 1, 0.85])
    expect(parseCssColor('#fff')).toEqual([1, 1, 1, 1])
    const white = parseCssColor('oklch(100% 0 0)')
    expect(white[0]).toBeCloseTo(1, 3)
    expect(over([1, 1, 1, 0.5], [0, 0, 0, 1])).toEqual([0.5, 0.5, 0.5, 1])
  })
})
