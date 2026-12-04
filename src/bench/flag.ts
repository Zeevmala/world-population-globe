/**
 * The GPU benchmark's URL flag, read by `Globe` (a lazy chunk, not the entry). The runner
 * (`gpuBench.ts`) is a dynamic import behind it, so a normal load fetches none of it
 * (`npm run bench:gpu -- --chunks-only` prints the check: `scripts/bench/gpu/chunks.mjs`).
 *
 * `?bench=gpu` runs the full plan, `?bench=gpu&short=1` the short one. Anything else —
 * no `bench`, or `bench` with another value — is a normal load.
 */
export interface BenchFlag {
  short: boolean
}

export function parseBenchFlag(search: string): BenchFlag | null {
  const q = new URLSearchParams(search)
  if (q.get('bench') !== 'gpu') return null
  return { short: q.get('short') === '1' }
}
