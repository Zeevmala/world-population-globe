/**
 * Place search, as pure state — so Node can check when a geocoder request is made and what
 * the list shows. `Search.tsx` holds a {@link SearchState}, feeds it events through
 * {@link searchStep}, sends the request that returns (if any), and renders what
 * {@link searchListKind} / {@link searchListMessage} say.
 *
 * Search is on Enter only (owner's ruling 2026-12-02): typing never reaches the geocoder; it
 * shows the built-in suggestions that match and a hint. Enter, or the search button, sends
 * ONE request for the typed term. The list therefore distinguishes a term that was typed but
 * not searched (`idle`) from one that was searched and matched nothing (`empty`) — before,
 * "No places match" flashed for the ~350 ms debounce before the first request.
 */

/** Shown when the geocoder request fails (offline, blocked, HTTP error) — not "No places match". */
export const SEARCH_ERROR = 'Search is unavailable right now — check your connection.'

/** Shown under a typed term that has not been searched yet. */
export const SEARCH_HINT = 'Press Enter to search'

/** The geocoder's credit (OSM Nominatim — ODbL), shown wherever its results can appear. */
export const SEARCH_CREDIT = 'OpenStreetMap contributors'

/** Queries shorter than this show the curated suggestions and never hit the geocoder. */
export const MIN_QUERY = 2

export type SearchListKind = 'suggestions' | 'idle' | 'searching' | 'error' | 'empty' | 'results'

export interface SearchState<R> {
  /** The field's text, as typed. */
  query: string
  /** The trimmed term the last request was sent for ('' before any) — results belong to it. */
  submitted: string
  /** That request is in flight. */
  loading: boolean
  /** Its results, once it succeeded. */
  results: R[]
  /** It failed (not aborted). */
  failed: boolean
}

export type SearchEvent<R> =
  /** The field's text changed. */
  | { type: 'input'; query: string }
  /** Enter, or the search button. */
  | { type: 'submit' }
  /** The request for `term` succeeded. */
  | { type: 'done'; term: string; results: R[] }
  /** The request for `term` failed. */
  | { type: 'fail'; term: string }
  /** The request for `term` was aborted (superseded or cleared). */
  | { type: 'abort'; term: string }

export function initialSearchState<R>(): SearchState<R> {
  return { query: '', submitted: '', loading: false, results: [], failed: false }
}

/**
 * The next state, and the term to send to the geocoder (or null — nothing to send). Only
 * `submit` ever returns a term: one per Enter, never one for a term already in flight or
 * already answered (an error is answered by a retry).
 */
export function searchStep<R>(s: SearchState<R>, e: SearchEvent<R>): { state: SearchState<R>; request: string | null } {
  switch (e.type) {
    case 'input':
      return { state: { ...s, query: e.query }, request: null }
    case 'submit': {
      const term = s.query.trim()
      if (term.length < MIN_QUERY) return { state: s, request: null }
      if (term === s.submitted && (s.loading || !s.failed)) return { state: s, request: null }
      return { state: { ...s, submitted: term, loading: true, results: [], failed: false }, request: term }
    }
    case 'done':
      if (e.term !== s.submitted) return { state: s, request: null }
      return { state: { ...s, loading: false, results: e.results, failed: false }, request: null }
    case 'fail':
      if (e.term !== s.submitted) return { state: s, request: null }
      return { state: { ...s, loading: false, results: [], failed: true }, request: null }
    case 'abort':
      if (e.term !== s.submitted || !s.loading) return { state: s, request: null }
      // Nothing answered this term: forget it, so the next Enter sends it again.
      return { state: { ...s, submitted: '', loading: false }, request: null }
  }
}

/** What the list shows for a state. */
export function searchListKind<R>(s: SearchState<R>): SearchListKind {
  const term = s.query.trim()
  if (term.length < MIN_QUERY) return 'suggestions'
  if (term !== s.submitted) return 'idle'
  if (s.loading) return 'searching'
  if (s.failed) return 'error'
  return s.results.length === 0 ? 'empty' : 'results'
}

/** The one-line status the list prints for a kind, or null when it lists options instead. */
export function searchListMessage(kind: SearchListKind, term: string): string | null {
  switch (kind) {
    case 'idle':
      return SEARCH_HINT
    case 'searching':
      return 'Searching…'
    case 'error':
      return SEARCH_ERROR
    case 'empty':
      return `No places match “${term}”`
    default:
      return null
  }
}

/**
 * The built-in suggestions to list for a kind: all of them on a (near-)empty field, those
 * whose name contains the typed term while it is unsearched, none once the geocoder answered.
 */
export function suggestionsFor<P extends { name: string }>(kind: SearchListKind, term: string, all: readonly P[]): P[] {
  if (kind === 'suggestions') return [...all]
  if (kind !== 'idle') return []
  const t = term.toLowerCase()
  return all.filter((p) => p.name.toLowerCase().includes(t))
}

/**
 * What Enter does: pick the highlighted option, or search. With an unsearched term it
 * searches unless the user moved onto a matching suggestion (`active` ≥ 0) first.
 */
export function enterAction(kind: SearchListKind, active: number, optionCount: number): 'choose' | 'search' | 'none' {
  const onOption = active >= 0 && active < optionCount
  switch (kind) {
    case 'suggestions':
    case 'results':
      return onOption ? 'choose' : 'none'
    case 'idle':
      return onOption ? 'choose' : 'search'
    case 'error':
      return 'search'
    default:
      return 'none'
  }
}
