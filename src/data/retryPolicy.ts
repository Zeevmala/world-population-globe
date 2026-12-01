/**
 * The bounded-retry policy shared by everything the data layer fetches and may have to
 * ask for again — a streamed tile (`tileStream.ts`) and a whole tier (`wholeTiers.ts`):
 * a burst of at most {@link RETRY_MAX_ATTEMPTS} attempts on a 2 s / 4 s backoff, then a
 * rest of {@link RETRY_COOLDOWN_MS} after the burst's last failure, after which a fresh
 * burst may start. One record per thing being fetched; a success deletes it. Pure, with
 * the clock passed in, so Node tests need no real waiting.
 */

/** Failed attempts in one burst, after which the thing rests for the cool-down. */
export const RETRY_MAX_ATTEMPTS = 3

/**
 * Rest after a burst's last failure before a new burst may start. 30 s: an order of
 * magnitude past the burst itself (attempts at 0, +2 s, +4 s), so something that is really
 * gone costs ~3 requests per half-minute of wanting it, while a blip (a phone in a tunnel,
 * a Wi-Fi hand-off, a CDN hiccup) heals within half a minute instead of never.
 */
export const RETRY_COOLDOWN_MS = 30_000

/** Failure record of one fetched thing; deleted when it loads. */
export interface RetryFailure {
  /** Failed attempts in the current burst. */
  count: number
  /** Clock time of the most recent failure. */
  lastAt: number
}

/**
 * Whether something with failure record `f` may be requested at `now`: no record, still
 * within its burst budget, or past the cool-down after a spent burst.
 */
export function retryEligible(
  f: RetryFailure | undefined,
  now: number,
  maxAttempts: number = RETRY_MAX_ATTEMPTS,
  cooldownMs: number = RETRY_COOLDOWN_MS,
): boolean {
  return !f || f.count < maxAttempts || now - f.lastAt >= cooldownMs
}

/** Wait before asking again for something that has failed `failures` times: 2 s, 4 s, … */
export function retryDelayMs(failures: number): number {
  return 2000 * 2 ** Math.max(0, failures - 1)
}

/**
 * When the next attempt for record `f` is due: the backoff after its last failure while
 * the burst has budget left, else the end of the cool-down.
 */
export function retryDueAt(
  f: RetryFailure,
  maxAttempts: number = RETRY_MAX_ATTEMPTS,
  cooldownMs: number = RETRY_COOLDOWN_MS,
): number {
  return f.count < maxAttempts ? f.lastAt + retryDelayMs(f.count) : f.lastAt + cooldownMs
}

/**
 * The record after an attempt that started at `startedAt` failed at `now`, given the
 * record `prev` it started with. A spent burst being tried again (it was only eligible
 * past the cool-down) starts a new burst with a fresh budget — and so does a partial
 * burst whose last failure is a cool-down or more older than this attempt. `count === 1`
 * therefore marks the first failure of a burst: the one to report.
 */
export function bookFailure(
  prev: RetryFailure | undefined,
  startedAt: number,
  now: number,
  maxAttempts: number = RETRY_MAX_ATTEMPTS,
  cooldownMs: number = RETRY_COOLDOWN_MS,
): RetryFailure {
  const n = prev && prev.count < maxAttempts && startedAt - prev.lastAt < cooldownMs ? prev.count + 1 : 1
  return { count: n, lastAt: now }
}
