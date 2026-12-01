/**
 * What the search list shows — pure, so Node can check it. `Search.tsx` holds the state
 * (the query, the geocoder's last answer, whether a request is in flight or failed) and
 * renders whatever this returns.
 */

/** Shown when the geocoder request fails (offline, blocked, HTTP error) — not "No places match". */
export const SEARCH_ERROR = 'Search is unavailable right now — check your connection.'

/** The geocoder's credit (OSM Nominatim — ODbL), shown wherever its results can appear. */
export const SEARCH_CREDIT = 'OpenStreetMap contributors'

export type SearchListKind = 'suggestions' | 'searching' | 'error' | 'empty' | 'results'

export interface SearchListInput {
  /** The trimmed query. */
  term: string
  /** A geocoder request for `term` is in flight. */
  loading: boolean
  /** Results of the last request that succeeded. */
  resultCount: number
  /** The last request failed (not aborted) and no newer one has succeeded. */
  failed: boolean
}

/** Queries shorter than this show the curated suggestions and never hit the geocoder. */
export const MIN_QUERY = 2

export function searchListKind({ term, loading, resultCount, failed }: SearchListInput): SearchListKind {
  if (term.length < MIN_QUERY) return 'suggestions'
  if (loading && resultCount === 0) return 'searching'
  if (failed) return 'error'
  return resultCount === 0 ? 'empty' : 'results'
}

/** The one-line status the list prints for a kind, or null when it lists options instead. */
export function searchListMessage(kind: SearchListKind, term: string): string | null {
  switch (kind) {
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
