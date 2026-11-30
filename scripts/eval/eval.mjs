#!/usr/bin/env node
/**
 * eval — the factory's scorecard: how good the app is, per category, and whether it is
 * getting better. A benchmark, not a gate: `npm run gate` does not run it (docs/evals.md).
 *
 * Usage: npm run eval -- [options]
 *   (none)          measure everything, print the tables; writes nothing tracked
 *   --update        also write evals/scorecard.json and evals/SCORECARD.md (needs every category)
 *   --check         exit 1 when a deterministic parameter scores lower than in
 *                   evals/scorecard.json, or a noisy one is worse past its tolerance
 *   --offline       skip what needs the network (check:freshness → ungraded, never a zero)
 *   --full          re-run verify:data even when a result for this exact data is cached
 *                   (scripts/eval/out/verify-data.json, untracked)
 *   --only=a,b      measure these categories only (no --update)
 *   --json=<path>   also write this run's scorecard JSON here
 *
 * Runs in plain Node, no browser: the app's TypeScript is imported directly (Node strips
 * the types; `ts-hooks.mjs` resolves `src/`'s extensionless imports). Deterministic
 * measures run first, overlapping the verify:data child; the wall-clock ones run last,
 * alone, so the child's CPU does not inflate them.
 *
 * Exit: 0 done (and --check passed) · 1 --check failed · 2 usage / registry / judgments error
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  anchorProblems,
  categoryGrade,
  checkScorecard,
  currentJudgment,
  fmt,
  judgmentProblems,
  judgmentStaleness,
  lowest,
  renderMarkdown,
  roundScore,
  scoreFromAnchors,
} from './core.mjs'
import { CATEGORIES, PARAMS, registryProblems } from './registry.mjs'

register('./ts-hooks.mjs', import.meta.url)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const EVALS = path.join(ROOT, 'evals')
const SCORECARD_JSON = path.join(EVALS, 'scorecard.json')
const SCORECARD_MD = path.join(EVALS, 'SCORECARD.md')
const JUDGMENTS = path.join(EVALS, 'judgments.json')

const args = process.argv.slice(2)
const has = (f) => args.includes(`--${f}`)
const valueOf = (f) => args.find((a) => a.startsWith(`--${f}=`))?.slice(f.length + 3)
const KNOWN = ['update', 'check', 'offline', 'full', 'only', 'json']
for (const a of args) {
  const name = a.replace(/^--/, '').split('=')[0]
  if (!a.startsWith('--') || !KNOWN.includes(name)) {
    console.error(`eval: unknown option ${a}\nusage: npm run eval -- [--update] [--check] [--offline] [--full] [--only=cat,…] [--json=path]`)
    process.exit(2)
  }
}
const only = valueOf('only')?.split(',').filter(Boolean) ?? null
if (only && has('update')) {
  console.error('eval: --update writes the whole scorecard; it cannot be combined with --only')
  process.exit(2)
}
if (only) for (const c of only) if (!CATEGORIES.some((x) => x.id === c)) {
  console.error(`eval: unknown category ${c} (${CATEGORIES.map((x) => x.id).join(', ')})`)
  process.exit(2)
}

const git = (a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const tryGit = (a) => {
  try {
    return git(a)
  } catch {
    return null
  }
}

function fail(msg) {
  console.error(`eval: ${msg}`)
  process.exit(2)
}

const regProblems = registryProblems(CATEGORIES, PARAMS, anchorProblems)
if (regProblems.length) fail(`registry problems:\n  ${regProblems.join('\n  ')}`)

const judgmentsDoc = existsSync(JUDGMENTS) ? JSON.parse(readFileSync(JUDGMENTS, 'utf8')) : { judgments: [] }
const judgments = judgmentsDoc.judgments ?? []
const jProblems = judgmentProblems(judgments, new Set(PARAMS.filter((p) => p.kind === 'judged').map((p) => p.id)))
if (jProblems.length) fail(`evals/judgments.json problems:\n  ${jProblems.join('\n  ')}`)

/** Files under `paths` changed after `base` (a commit, or the last commit before a time), incl. uncommitted and untracked. */
function changedSince(base, paths) {
  const from = base.commit ? tryGit(['rev-parse', '--verify', `${base.commit}^{commit}`]) : tryGit(['rev-list', '-1', `--before=${base.before}`, 'HEAD'])
  if (!from) return [...paths] // no such commit, or nothing committed by then: everything it names is newer
  const diff = tryGit(['diff', '--name-only', from, '--', ...paths]) ?? ''
  const untracked = tryGit(['ls-files', '--others', '--exclude-standard', '--', ...paths]) ?? ''
  return [...new Set([...diff.split('\n'), ...untracked.split('\n')].filter(Boolean))]
}

const selected = PARAMS.filter((p) => !only || only.includes(p.category))
const groupsNeeded = new Set(selected.filter((p) => p.kind === 'measured').map((p) => p.group))
const results = {}
const groupErrors = {}
const t0 = performance.now()

async function runGroup(name, fn) {
  if (!groupsNeeded.has(name)) return
  const t = performance.now()
  process.stderr.write(`eval: measuring ${name} …`)
  try {
    Object.assign(results, await fn())
    process.stderr.write(` ${((performance.now() - t) / 1000).toFixed(1)} s\n`)
  } catch (err) {
    groupErrors[name] = err
    process.stderr.write(` FAILED: ${err.stack ?? err}\n`)
  }
}

const data = await import('./measures/data.mjs')
const delivery = await import('./measures/delivery.mjs')
// verify:data runs in a child, overlapping the deterministic measures below.
const verifyPromise = groupsNeeded.has('verifyData') ? data.startVerifyData({ full: has('full') }) : null
try {
  await runGroup('factoryStatic', async () => (await import('./measures/factory.mjs')).measureFactoryStatic())
  await runGroup('tiling', async () => (await import('./measures/tiling.mjs')).measureTiling())
  await runGroup('delivery', () => delivery.measureDelivery())
  await runGroup('ui', async () => (await import('./measures/ui.mjs')).measureUi())
  await runGroup('data', () => data.measureData({ offline: has('offline') }))
  await runGroup('verifyData', async () => data.verifyDataParam(await verifyPromise))
  // Wall-clock measures last, with nothing else of ours running.
  await runGroup('render', async () => (await import('./measures/render.mjs')).measureRender())
  await runGroup('suite', async () => (await import('./measures/factory.mjs')).measureSuite())
} finally {
  delivery.cleanupBuild()
}

// ---------------------------------------------------------------- assemble

const scorecard = {
  schema: 'eval-scorecard/1',
  generatedAt: new Date().toISOString(),
  commit: tryGit(['rev-parse', '--short', 'HEAD']) ?? 'unknown',
  dirty: Boolean(tryGit(['status', '--porcelain'])),
  offline: has('offline'),
  categories: {},
  params: {},
}

for (const p of selected) {
  const rec = {
    id: p.id, category: p.category, kind: p.kind, title: p.title, unit: p.unit,
    levelUp: p.levelUp, target: p.target,
  }
  if (p.kind === 'measured') {
    Object.assign(rec, { noise: p.noise, direction: p.direction, anchors: p.anchors, command: p.command, targetDisplay: p.format(p.target) })
    if (p.noise === 'noisy') rec.tolerance = p.tolerance
    if (p.external) rec.external = true
    const r = results[p.id]
    if (groupErrors[p.group]) Object.assign(rec, { status: 'error', reason: `measure "${p.group}" failed: ${groupErrors[p.group].message}` })
    else if (!r) Object.assign(rec, { status: 'error', reason: `measure "${p.group}" returned no value` })
    else if (r.ungraded) Object.assign(rec, { status: 'ungraded', reason: r.ungraded })
    else {
      const score = roundScore(scoreFromAnchors(r.value, p.anchors))
      Object.assign(rec, { status: 'graded', value: r.value, display: p.format(r.value), score, detail: r.detail })
    }
  } else {
    rec.targetDisplay = `${p.target}/100`
    const j = currentJudgment(judgments, p.id)
    if (!j) Object.assign(rec, { status: 'ungraded', reason: 'judged — awaiting a grade in evals/judgments.json' })
    else {
      const changed = [...new Set(j.entries.flatMap((e) => judgmentStaleness(e, changedSince).changed))]
      const st = { stale: changed.length > 0, changed }
      Object.assign(rec, {
        status: 'graded', value: j.score, score: roundScore(j.score), display: `${fmt(j.score)}/100 (${j.reviewers.join(', ')}, ${j.date})`,
        detail: j.evidence.join(' / '), judgment: { date: j.date, reviewers: j.reviewers, paths: j.paths }, stale: st.stale, staleFiles: st.changed,
      })
      if (j.levelUp) rec.levelUp = j.levelUp
    }
  }
  scorecard.params[p.id] = rec
}
const categories = CATEGORIES.filter((c) => !only || only.includes(c.id))
for (const c of categories) scorecard.categories[c.id] = categoryGrade(Object.values(scorecard.params).filter((p) => p.category === c.id))

// ---------------------------------------------------------------- print

const previousRaw = tryGit(['show', 'HEAD:evals/scorecard.json'])
const previous = previousRaw ? JSON.parse(previousRaw) : null
for (const c of categories) {
  const g = scorecard.categories[c.id]
  console.log(`\n${c.id.toUpperCase()} — ${c.title}: ${g.grade == null ? 'ungraded' : fmt(g.grade)}${g.ungraded.length ? `  (ungraded: ${g.ungraded.join(', ')})` : ''}`)
  for (const p of Object.values(scorecard.params).filter((x) => x.category === c.id)) {
    const was = previous?.params?.[p.id]
    const d = p.status === 'graded' && was?.status === 'graded' ? roundScore(p.score - was.score) : null
    const head = `  ${p.id.padEnd(32)} `
    if (p.status !== 'graded') console.log(`${head}${p.status.toUpperCase()}: ${p.reason}`)
    else {
      console.log(`${head}${String(p.display).padEnd(14)} score ${fmt(p.score).padStart(5)}  target ${p.targetDisplay}${d ? `  Δ ${d > 0 ? '+' : ''}${fmt(d)}` : ''}${p.stale ? '  STALE' : ''}${p.noise === 'noisy' ? `  (noisy ±${Math.round(p.tolerance * 100)} %)` : ''}${p.external ? '  (external state)' : ''}`)
      if (p.detail) console.log(`  ${''.padEnd(32)} ${p.detail}`)
    }
  }
}
console.log('\nWhat to raise next:')
for (const p of lowest(scorecard)) console.log(`  ${fmt(p.score).padStart(5)}  ${p.id} — ${p.levelUp}`)
console.log(`\neval: ${((performance.now() - t0) / 1000).toFixed(0)} s${has('offline') ? ' (offline)' : ''}`)

const jsonOut = valueOf('json')
if (jsonOut) writeFileSync(path.resolve(jsonOut), `${JSON.stringify(scorecard, null, 2)}\n`)

if (has('update')) {
  writeFileSync(SCORECARD_JSON, `${JSON.stringify(scorecard, null, 2)}\n`)
  writeFileSync(SCORECARD_MD, renderMarkdown(scorecard, previous, CATEGORIES))
  console.log(`eval: wrote ${path.relative(ROOT, SCORECARD_JSON)} and ${path.relative(ROOT, SCORECARD_MD)}`)
}

let exit = 0
if (has('check')) {
  if (!existsSync(SCORECARD_JSON)) fail('--check: no evals/scorecard.json to compare against (run --update first)')
  const baseline = JSON.parse(readFileSync(SCORECARD_JSON, 'utf8'))
  const res = checkScorecard(baseline, scorecard)
  for (const m of res.moved) console.log(`  moved, not a regression (external state): ${m.id}: ${m.reason}`)
  if (res.ok) console.log(`eval --check: OK against evals/scorecard.json (${baseline.commit}, ${baseline.generatedAt})${res.skipped.length ? ` — not compared (ungraded on one side): ${res.skipped.join(', ')}` : ''}`)
  else {
    console.log(`eval --check: FAILED against evals/scorecard.json (${baseline.commit}):`)
    for (const f of res.failures) console.log(`  ${f.id}: ${f.reason}`)
    exit = 1
  }
}
process.exit(exit)
