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

/** Shown under a typed term that has not been searched yet (a keyboard layout). */
export const SEARCH_HINT = 'Press Enter to search'

/**
 * The same hint on a touch layout (`(pointer: coarse)`): it names no key — the on-screen
 * keyboard's key is labelled "search" (`enterKeyHint`), and so is the field's own button.
 */
export const SEARCH_HINT_TOUCH = 'Tap search'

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
  /** The field was cleared (the ✕ button, or Escape): forget the term and anything sent for it. */
  | { type: 'clear' }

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
    case 'clear':
      // An answer still in flight is for a term that is gone: `submitted` no longer names it,
      // so `done` / `fail` / `abort` for it are ignored (the caller aborts the request too).
      return { state: initialSearchState<R>(), request: null }
  }
}

/** The state shows a term that was sent to the geocoder — pending, answered or failed. */
export function isSubmitted<R>(s: SearchState<R>): boolean {
  const kind = searchListKind(s)
  return kind === 'searching' || kind === 'error' || kind === 'empty' || kind === 'results'
}

/**
 * What Escape in the field does (owner's ruling 2026-12-03, "Clear the field"):
 *   - a submitted search — pending, answered, failed or empty, list open or not → `clear`: the
 *     field empties, the list closes and a pending request is aborted, in ONE press;
 *   - an unsearched term, or the suggestions, with the list open → `close` the list (the text
 *     stays — Escape while typing must not throw away what was typed);
 *   - list closed, text in the field → `clear`;
 *   - list closed, field empty → `blur` (hand the keyboard back to the globe).
 * So a picked place ("Cairo", list closed) clears on the first press, as before.
 */
export function escapeAction<R>(s: SearchState<R>, listOpen: boolean): 'clear' | 'close' | 'blur' {
  if (isSubmitted(s)) return 'clear'
  if (listOpen) return 'close'
  return s.query ? 'clear' : 'blur'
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

/**
 * The one-line status the list prints for a kind, or null when it lists options instead. `touch`:
 * a touch layout (`(pointer: coarse)`), whose hint names no key.
 */
export function searchListMessage(kind: SearchListKind, term: string, touch = false): string | null {
  switch (kind) {
    case 'idle':
      return touch ? SEARCH_HINT_TOUCH : SEARCH_HINT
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

/**
 * The keyboard footer's word for Enter: "to search", "to fly" (pick the highlighted place), or
 * null when Enter does nothing — a search in flight, or an answer with no places — so the footer
 * never promises a flight Enter will not make.
 */
export function enterHint(kind: SearchListKind, active: number, optionCount: number): 'to search' | 'to fly' | null {
  switch (enterAction(kind, active, optionCount)) {
    case 'search':
      return 'to search'
    case 'choose':
      return 'to fly'
    default:
      return null
  }
}

/**
 * The keyboard footer under the open list: each key it names, only for what that key does now —
 * ↑ ↓ only while there are options to move through (the field's handler ignores the arrows on an
 * empty list: a search in flight, an answer with no places, an unsearched term no suggestion
 * matches), Enter's word from {@link enterHint}, Escape's from {@link escapeAction}.
 */
export function footerHints<R>(
  s: SearchState<R>,
  active: number,
  optionCount: number,
): { move: boolean; enter: 'to search' | 'to fly' | null; escape: 'to clear' | 'to close' } {
  return {
    move: optionCount > 0,
    enter: enterHint(searchListKind(s), active, optionCount),
    escape: escapeAction(s, true) === 'clear' ? 'to clear' : 'to close',
  }
}

/**
 * The search button, pressed (a click, or Enter / Space while it holds focus — the first-run cue
 * hands focus to it). Intended: it does what Enter in the field does with nothing highlighted —
 * search the typed term ({@link searchStep} `submit`; nothing to send for an empty or one-letter
 * field, which then just shows the suggestions) — AND it gives the field the keyboard first when
 * the field does not have it (`focusField`). The list it opens is the field's list and closes the
 * way that one does: Escape in the field, or a click elsewhere blurring the field. Pressed beside
 * an unfocused field it once opened a list that neither Escape (handled by the field) nor a click
 * on the globe (the field had no focus to lose) could close.
 */
export function buttonPress<R>(
  s: SearchState<R>,
  fieldFocused: boolean,
): { focusField: boolean; state: SearchState<R>; request: string | null } {
  return { focusField: !fieldFocused, ...searchStep(s, { type: 'submit' }) }
}
