/**
 * The pure half of the eval scorecard (`npm run eval`): scoring, category grades,
 * judgment staleness, the `--check` comparison and the Markdown rendering. Nothing here
 * reads the tree or the clock, so `core.test.mjs` can hold all of it in plain Node.
 * What a parameter measures lives in `registry.mjs`; how it is measured, in `measures/`.
 */

/** Median of a non-empty list of numbers. */
export function median(xs) {
  if (!xs.length) throw new Error('median of nothing')
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Validate a parameter's anchors against its stated direction: `[[value, score], …]`,
 * values strictly ascending, scores in 0–100, non-decreasing for `higher` (more is
 * better), non-increasing for `lower`. Returns a list of problems (empty when valid).
 */
export function anchorProblems(anchors, direction) {
  const problems = []
  if (direction !== 'higher' && direction !== 'lower') problems.push(`direction must be "higher" or "lower", got ${direction}`)
  if (!Array.isArray(anchors) || anchors.length < 2) return [...problems, 'needs at least two anchors']
  for (let i = 0; i < anchors.length; i++) {
    const [v, s] = anchors[i]
    if (!Number.isFinite(v) || !Number.isFinite(s)) problems.push(`anchor ${i} is not two numbers`)
    if (s < 0 || s > 100) problems.push(`anchor ${i} score ${s} outside 0–100`)
    if (i === 0) continue
    const [pv, ps] = anchors[i - 1]
    if (!(v > pv)) problems.push(`anchor values must ascend (${pv} then ${v})`)
    if (direction === 'higher' && s < ps) problems.push(`direction "higher" but score falls from ${ps} to ${s}`)
    if (direction === 'lower' && s > ps) problems.push(`direction "lower" but score rises from ${ps} to ${s}`)
  }
  return problems
}

/**
 * Score a value on piecewise-linear anchors (`[[value, score], …]`, values ascending).
 * Below the first anchor the first score holds, above the last the last one does —
 * a value past the best anchor is not worth more than 100, nor one past the worst less
 * than its score. Direction is carried by the anchors themselves (validated against the
 * parameter's `direction` by {@link anchorProblems}).
 */
export function scoreFromAnchors(value, anchors) {
  if (!Number.isFinite(value)) return null
  const first = anchors[0]
  const last = anchors[anchors.length - 1]
  if (value <= first[0]) return first[1]
  if (value >= last[0]) return last[1]
  for (let i = 1; i < anchors.length; i++) {
    const [v1, s1] = anchors[i]
    if (value <= v1) {
      const [v0, s0] = anchors[i - 1]
      return s0 + ((value - v0) / (v1 - v0)) * (s1 - s0)
    }
  }
  return last[1]
}

/** Round a score for storage and comparison (scores are compared after this rounding). */
export const roundScore = (s) => (s == null ? null : Math.round(s * 100) / 100)

/**
 * A category's grade: the mean score of its graded parameters. An ungraded parameter
 * (no measurement possible here, or a judged one awaiting its grade) is listed and
 * never averaged in as a zero. `grade` is null when nothing in the category is graded.
 */
export function categoryGrade(params) {
  const graded = params.filter((p) => p.status === 'graded' && Number.isFinite(p.score))
  const ungraded = params.filter((p) => !(p.status === 'graded' && Number.isFinite(p.score))).map((p) => p.id)
  const grade = graded.length ? roundScore(graded.reduce((a, p) => a + p.score, 0) / graded.length) : null
  return { grade, graded: graded.length, ungraded }
}

/**
 * The judgment that grades a judged parameter: the latest by date; several on that same
 * date are averaged (two reviewers the same day). Null when the parameter has none.
 */
export function currentJudgment(judgments, paramId) {
  const mine = judgments.filter((j) => j.param === paramId)
  if (!mine.length) return null
  const latest = mine.reduce((d, j) => (j.date > d ? j.date : d), '')
  const same = mine.filter((j) => j.date === latest)
  const score = same.reduce((a, j) => a + j.score, 0) / same.length
  return {
    score,
    date: latest,
    reviewers: same.map((j) => j.reviewer),
    evidence: same.map((j) => j.evidence),
    levelUp: same.map((j) => j.levelUp).filter(Boolean).join(' / ') || null,
    paths: [...new Set(same.flatMap((j) => j.paths ?? []))],
    entries: same,
  }
}

/** Problems with a judgments file's entries (empty when every entry is well-formed). */
export function judgmentProblems(judgments, knownJudged) {
  const problems = []
  judgments.forEach((j, i) => {
    const at = `judgment ${i} (${j?.param ?? '?'})`
    if (!knownJudged.has(j?.param)) problems.push(`${at}: not a judged parameter in the registry`)
    if (!Number.isFinite(j?.score) || j.score < 0 || j.score > 100) problems.push(`${at}: score must be 0–100`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(j?.date ?? '')) problems.push(`${at}: date must be YYYY-MM-DD`)
    for (const k of ['reviewer', 'evidence', 'levelUp']) if (typeof j?.[k] !== 'string' || !j[k]) problems.push(`${at}: missing ${k}`)
    if (!Array.isArray(j?.paths)) problems.push(`${at}: paths must be a list`)
    if (j?.commit != null && !/^[0-9a-f]{7,40}$/.test(j.commit)) problems.push(`${at}: commit must be a hex commit id`)
  })
  return problems
}

/**
 * What a judgment's staleness is measured from: the commit it was graded on when it names
 * one (`commit`, exact), else the last commit made by the end of its `date` (day
 * granularity — a change committed later that same day is missed).
 */
export function stalenessBase(judgment) {
  return judgment.commit ? { commit: judgment.commit } : { before: `${judgment.date} 23:59:59` }
}

/**
 * Is one judgment entry stale? `changedSince(base, paths)` answers which of `paths` changed
 * after `base` ({@link stalenessBase}; git in `eval.mjs`, a fake in the tests). Stale grades
 * still count; they are listed for re-review. A judgment with no paths never goes stale —
 * it names nothing whose change would invalidate it.
 */
export function judgmentStaleness(judgment, changedSince) {
  if (!judgment.paths?.length) return { stale: false, changed: [] }
  const changed = changedSince(stalenessBase(judgment), judgment.paths)
  return { stale: changed.length > 0, changed }
}

/**
 * `--check`: compare a fresh scorecard to the committed one. A deterministic parameter
 * fails when its score is lower than the baseline's (exactly — counts, bytes and ratios
 * do not wobble). A noisy one fails only when its value has moved the wrong way by more
 * than its relative `tolerance` (0.5 = 50 % worse). Judged parameters come from the
 * judgments file, not from a measurement, and are not checked; a parameter ungraded on
 * either side is skipped (named in `skipped`), never failed. A measure that crashed
 * (`status: 'error'`) always fails — a broken measurement must not pass as "not compared".
 * A deterministic parameter also fails when its raw value moved the wrong way, even at a
 * clamped score. A parameter marked `external` (it reads state outside the code: the inbox,
 * the Backlog, upstream releases, a render report on disk) never fails: its regressions are
 * returned in `moved`, "moved, not a regression".
 */
export function checkScorecard(baseline, current) {
  const failures = []
  const skipped = []
  const moved = []
  for (const [id, now] of Object.entries(current.params)) {
    const was = baseline.params?.[id]
    if (now.kind !== 'measured') continue
    if (now.status === 'error') {
      failures.push({ id, reason: now.reason ?? 'its measure failed' })
      continue
    }
    if (!was) continue
    if (was.status !== 'graded' || now.status !== 'graded') {
      skipped.push(id)
      continue
    }
    const reason = regression(now, was)
    if (!reason) continue
    if (now.external) moved.push({ id, reason })
    else failures.push({ id, reason })
  }
  return { ok: failures.length === 0, failures, skipped, moved }
}

/** Worse values beyond this relative distance count; below it is float noise in a ratio. */
const EXACT = 1e-9

/** Why `now` is a regression against `was`, or null. */
function regression(now, was) {
  const lowerBetter = now.direction === 'lower'
  if (now.noise === 'noisy') {
    const tol = now.tolerance
    const worse = lowerBetter ? now.value > was.value * (1 + tol) : now.value < was.value * (1 - tol)
    return worse ? `noisy value ${fmt(now.value)} ${now.unit} vs baseline ${fmt(was.value)} — worse by more than its ${Math.round(tol * 100)} % tolerance` : null
  }
  // The score alone hides a move past a clamp (a value already at score 0 can get worse
  // and still score 0), so the raw value is compared in the parameter's direction too.
  const slack = EXACT * Math.max(1, Math.abs(was.value))
  const valueWorse = lowerBetter ? now.value > was.value + slack : now.value < was.value - slack
  if (roundScore(now.score) < roundScore(was.score) || valueWorse) {
    return `value ${fmt(now.value)} ${now.unit} vs baseline ${fmt(was.value)} (score ${fmt(now.score)} vs ${fmt(was.score)}), ${lowerBetter ? 'lower' : 'higher'} is better`
  }
  return null
}

/** Compact number formatting for the tables. */
export function fmt(v) {
  if (v == null || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a >= 1000) return Math.round(v).toLocaleString('en-US')
  if (a >= 100) return v.toFixed(0)
  if (a >= 10) return v.toFixed(1)
  if (a === 0 || Number.isInteger(v)) return String(v)
  return v.toFixed(a >= 1 ? 2 : 3)
}

/** Lowest-scoring graded parameters, worst first — "what to raise next". */
export function lowest(scorecard, n = 5) {
  return Object.values(scorecard.params)
    .filter((p) => p.status === 'graded' && Number.isFinite(p.score))
    .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
    .slice(0, n)
}

const delta = (now, was) => {
  if (!Number.isFinite(now) || !Number.isFinite(was)) return '—'
  const d = roundScore(now - was)
  return d === 0 ? '0' : d > 0 ? `+${fmt(d)}` : fmt(d)
}

/**
 * `evals/SCORECARD.md`: one table per category (value, score, target, Δ score against the
 * previous committed scorecard, level-up line), the judged parameters awaiting grades,
 * stale judgments, then the five lowest parameters.
 */
export function renderMarkdown(scorecard, previous, categories) {
  const out = []
  out.push('# Eval scorecard')
  out.push('')
  out.push(`Generated by \`npm run eval -- --update\` at commit \`${scorecard.commit}\`${scorecard.dirty ? ' (with uncommitted changes)' : ''}` +
    ` on ${scorecard.generatedAt.slice(0, 10)}${scorecard.offline ? ', offline' : ''}. A benchmark, not a gate — see [docs/evals.md](../docs/evals.md).`)
  out.push(`Δ is the score change against the previous committed scorecard${previous ? ` (commit \`${previous.commit}\`)` : ' (none yet)'}.`)
  out.push('')
  out.push('| Category | Grade | Graded | Ungraded |')
  out.push('|---|---:|---:|---:|')
  for (const c of categories) {
    const g = scorecard.categories[c.id]
    out.push(`| [${c.id}](#${c.id}) — ${c.title} | ${g.grade == null ? 'ungraded' : fmt(g.grade)} | ${g.graded} | ${g.ungraded.length} |`)
  }
  for (const c of categories) {
    const g = scorecard.categories[c.id]
    out.push('')
    out.push(`## ${c.id}`)
    out.push('')
    out.push(`${c.title} — ${c.means} Grade: **${g.grade == null ? 'ungraded' : fmt(g.grade)}**.`)
    out.push('')
    out.push('| Parameter | Value | Score | Target | Δ | Level up |')
    out.push('|---|---:|---:|---:|---:|---|')
    for (const p of Object.values(scorecard.params).filter((x) => x.category === c.id)) {
      const was = previous?.params?.[p.id]
      const value = p.status === 'graded' ? `${p.display}` : `*${p.kind === 'judged' ? 'awaiting grade' : 'ungraded'}*`
      const score = p.status === 'graded' ? fmt(p.score) + (p.stale ? ' (stale)' : '') : '—'
      const tag = (p.kind === 'judged' ? ' *(judged)*' : p.noise === 'noisy' ? ` *(noisy ±${Math.round(p.tolerance * 100)} %)*` : '') + (p.external ? ' *(external state)*' : '')
      const cell = (s) => String(s).replace(/\|/g, '\\|')
      out.push(`| \`${p.id}\` ${cell(p.title)}${tag} | ${cell(value)} | ${score} | ${cell(p.targetDisplay)} | ${delta(p.score, was?.score)} | ${cell(p.levelUp)} |`)
    }
  }
  const awaiting = Object.values(scorecard.params).filter((p) => p.kind === 'judged' && p.status !== 'graded')
  const ungradedMeasured = Object.values(scorecard.params).filter((p) => p.kind === 'measured' && p.status !== 'graded')
  const stale = Object.values(scorecard.params).filter((p) => p.stale)
  out.push('')
  out.push('## Not graded')
  out.push('')
  if (!awaiting.length && !ungradedMeasured.length) out.push('Every parameter is graded.')
  for (const p of awaiting) out.push(`- \`${p.id}\` — judged, awaiting a grade in \`evals/judgments.json\``)
  for (const p of ungradedMeasured) out.push(`- \`${p.id}\` — ${p.reason}`)
  out.push('')
  out.push('## Stale judgments (still counted; re-review)')
  out.push('')
  if (!stale.length) out.push('None.')
  for (const p of stale) out.push(`- \`${p.id}\` (graded ${p.judgment.date}) — changed since: ${p.staleFiles.slice(0, 8).join(', ')}${p.staleFiles.length > 8 ? ', …' : ''}`)
  out.push('')
  out.push('## What to raise next')
  out.push('')
  lowest(scorecard).forEach((p, i) => out.push(`${i + 1}. \`${p.id}\` — ${fmt(p.score)} (${p.display}; target ${p.targetDisplay}): ${p.levelUp}`))
  out.push('')
  return out.join('\n')
}
