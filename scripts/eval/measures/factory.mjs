/**
 * factory — the loop's own health: the unit suite (size and wall-clock), the queue's lint,
 * flags waiting in the knowledge inbox, and Backlog questions only a real machine can
 * settle.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ROOT } from './io.mjs'
import { median } from '../core.mjs'

const SUITE_RUNS = 5

/** Entries waiting in `knowledge/INBOX.md`: `- [missing|wrong|stale|owner] …` list items outside code fences. */
export function inboxEntries(text) {
  let fence = false
  let n = 0
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('```')) fence = !fence
    else if (!fence && /^- \[(missing|wrong|stale|owner)\]/.test(line)) n++
  }
  return n
}

/** Backlog items in `specs/TODO.md` marked "(to look at on a real machine)". */
export function realMachineLines(text) {
  const backlog = /^## Backlog[^\n]*\n([\s\S]*?)(?=^## )/m.exec(text)
  if (!backlog) return 0
  return backlog[1].split(/\r?\n/).filter((l) => /^- \(to look at on a real machine\)/.test(l)).length
}

export async function measureFactoryStatic() {
  const { parseQueue, lintQueue } = await import(path.join(ROOT, 'scripts', 'factory', 'queue.mjs'))
  const todo = readFileSync(path.join(ROOT, 'specs', 'TODO.md'), 'utf8')
  const problems = lintQueue(parseQueue(todo))
  const inbox = inboxEntries(readFileSync(path.join(ROOT, 'knowledge', 'INBOX.md'), 'utf8'))
  return {
    'factory.queue_lint': { value: problems.length, detail: problems.length ? problems.join('; ') : 'npm run queue -- lint: clean' },
    'factory.inbox_waiting': { value: inbox, detail: `${inbox} flags / owner rulings waiting to be curated in knowledge/INBOX.md` },
    'factory.real_machine_backlog': { value: realMachineLines(todo), detail: 'Backlog items in specs/TODO.md marked "(to look at on a real machine)"' },
  }
}

/** Run the unit suite SUITE_RUNS times: test count (must agree across runs) and median wall-clock. */
export async function measureSuite() {
  const dir = mkdtempSync(path.join(tmpdir(), 'wpg-eval-vitest-'))
  const secs = []
  let count = null
  let failed = 0
  try {
    for (let r = 0; r < SUITE_RUNS; r++) {
      const json = path.join(dir, `run${r}.json`)
      const t0 = performance.now()
      spawnSync(process.execPath, [path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--reporter=json', `--outputFile=${json}`], { cwd: ROOT, stdio: 'ignore' })
      secs.push((performance.now() - t0) / 1000)
      const res = JSON.parse(readFileSync(json, 'utf8'))
      if (count != null && res.numTotalTests !== count) throw new Error(`test count changed between runs (${count} → ${res.numTotalTests})`)
      count = res.numTotalTests
      failed = Math.max(failed, res.numFailedTests)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  return {
    'factory.unit_tests': { value: count - failed, detail: `vitest run: ${count} tests${failed ? `, ${failed} FAILING (not counted)` : ', all passing'}` },
    'factory.unit_seconds': { value: median(secs), detail: `median of ${SUITE_RUNS} runs of \`vitest run\`: ${secs.map((s) => s.toFixed(1)).join(', ')} s` },
  }
}
