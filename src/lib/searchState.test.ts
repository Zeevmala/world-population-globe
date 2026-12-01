import { describe, expect, it } from 'vitest'
import { SEARCH_ERROR, searchListKind, searchListMessage } from './searchState'

const at = (over: Partial<Parameters<typeof searchListKind>[0]>) =>
  searchListKind({ term: 'cairo', loading: false, resultCount: 0, failed: false, ...over })

describe('search list state', () => {
  it('shows the error copy, not "No places match", when the geocoder request failed', () => {
    const kind = at({ failed: true })
    expect(kind).toBe('error')
    expect(searchListMessage(kind, 'cairo')).toBe(SEARCH_ERROR)
    expect(searchListMessage(kind, 'cairo')).not.toMatch(/No places match/)
  })

  it('says "No places match" only for a request that succeeded with nothing', () => {
    expect(at({})).toBe('empty')
    expect(searchListMessage('empty', 'xyzzy')).toBe('No places match “xyzzy”')
  })

  it('a retry in flight replaces the error with "Searching…"', () => {
    expect(at({ failed: true, loading: true })).toBe('searching')
  })

  it('lists results, and the curated suggestions below two characters whatever the geocoder did', () => {
    expect(at({ resultCount: 3 })).toBe('results')
    expect(searchListMessage('results', 'cairo')).toBeNull()
    expect(at({ term: 'c', failed: true })).toBe('suggestions')
    expect(at({ term: '' })).toBe('suggestions')
  })
})
