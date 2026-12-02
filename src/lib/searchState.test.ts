import { describe, expect, it } from 'vitest'
import {
  SEARCH_ERROR,
  SEARCH_HINT,
  enterAction,
  initialSearchState,
  searchListKind,
  searchListMessage,
  searchStep,
  suggestionsFor,
  type SearchEvent,
  type SearchState,
} from './searchState'

type S = SearchState<string>

/** Run events from `s`, collecting every request the machine asks for and every list kind it shows. */
function run(events: SearchEvent<string>[], s: S = initialSearchState<string>()) {
  const requests: string[] = []
  const kinds = [searchListKind(s)]
  for (const e of events) {
    const out = searchStep(s, e)
    s = out.state
    if (out.request !== null) requests.push(out.request)
    kinds.push(searchListKind(s))
  }
  return { s, requests, kinds }
}

/** Typing "cairo" one keystroke at a time. */
const typing = (word: string): SearchEvent<string>[] =>
  [...word].map((_, i) => ({ type: 'input', query: word.slice(0, i + 1) }))

describe('search on Enter only (searchState)', () => {
  it('typing fires no request and never shows the empty state', () => {
    const { requests, kinds, s } = run(typing('xyzzy plugh'))
    expect(requests).toEqual([])
    expect(kinds).not.toContain('empty')
    expect(kinds).not.toContain('searching')
    expect(searchListKind(s)).toBe('idle')
    expect(searchListMessage('idle', 'xyzzy plugh')).toBe(SEARCH_HINT)
  })

  it('Enter fires exactly one request, and Enter again while it is in flight or answered fires none', () => {
    const { requests, kinds, s } = run([...typing('cairo'), { type: 'submit' }, { type: 'submit' }])
    expect(requests).toEqual(['cairo'])
    expect(kinds.at(-1)).toBe('searching')
    const answered = run([{ type: 'done', term: 'cairo', results: ['Cairo, Egypt'] }, { type: 'submit' }], s)
    expect(answered.requests).toEqual([])
    expect(searchListKind(answered.s)).toBe('results')
  })

  it('a term too short to search sends nothing on Enter', () => {
    expect(run([{ type: 'input', query: ' c ' }, { type: 'submit' }]).requests).toEqual([])
  })

  it('"No places match" only after a request for that term came back empty', () => {
    const { kinds, s } = run([...typing('xyzzy'), { type: 'submit' }, { type: 'done', term: 'xyzzy', results: [] }])
    expect(kinds.indexOf('empty')).toBe(kinds.length - 1)
    expect(searchListMessage(searchListKind(s), 'xyzzy')).toBe('No places match “xyzzy”')
  })

  it('a failed request yields the error copy, and Enter retries it with one request', () => {
    const { s } = run([...typing('cairo'), { type: 'submit' }, { type: 'fail', term: 'cairo' }])
    const kind = searchListKind(s)
    expect(kind).toBe('error')
    expect(searchListMessage(kind, 'cairo')).toBe(SEARCH_ERROR)
    expect(enterAction(kind, -1, 0)).toBe('search')
    const retry = run([{ type: 'submit' }], s)
    expect(retry.requests).toEqual(['cairo'])
    expect(searchListKind(retry.s)).toBe('searching')
  })

  it('a new term after results resets to idle, and its Enter sends a request for it', () => {
    const { s } = run([...typing('cairo'), { type: 'submit' }, { type: 'done', term: 'cairo', results: ['Cairo, Egypt'] }])
    expect(searchListKind(s)).toBe('results')
    const edited = run([{ type: 'input', query: 'cairns' }], s)
    expect(edited.requests).toEqual([])
    expect(searchListKind(edited.s)).toBe('idle')
    expect(run([{ type: 'submit' }], edited.s).requests).toEqual(['cairns'])
  })

  it('a late answer for an older term is ignored', () => {
    const { s } = run([...typing('cairo'), { type: 'submit' }, { type: 'input', query: 'lagos' }, { type: 'submit' }])
    const late = run([{ type: 'done', term: 'cairo', results: ['Cairo, Egypt'] }], s)
    expect(searchListKind(late.s)).toBe('searching')
    expect(late.s.results).toEqual([])
  })

  it('an aborted request is forgotten, so Enter sends it again', () => {
    const { s } = run([...typing('cairo'), { type: 'submit' }, { type: 'abort', term: 'cairo' }])
    expect(searchListKind(s)).toBe('idle')
    expect(run([{ type: 'submit' }], s).requests).toEqual(['cairo'])
  })

  it('the curated suggestions below two characters, the matching ones while a term is unsearched', () => {
    const all = [{ name: 'Tokyo, Japan' }, { name: 'Cairo, Egypt' }]
    expect(searchListKind(run([{ type: 'input', query: 'c' }]).s)).toBe('suggestions')
    expect(suggestionsFor('suggestions', 'c', all)).toEqual(all)
    expect(suggestionsFor('idle', 'CAI', all)).toEqual([{ name: 'Cairo, Egypt' }])
    expect(suggestionsFor('idle', 'xyz', all)).toEqual([])
    for (const k of ['searching', 'error', 'empty', 'results'] as const) expect(suggestionsFor(k, 'cairo', all)).toEqual([])
  })

  it('Enter searches an unsearched term unless an option is highlighted, and picks options otherwise', () => {
    expect(enterAction('idle', -1, 1)).toBe('search')
    expect(enterAction('idle', 0, 1)).toBe('choose')
    expect(enterAction('results', 0, 3)).toBe('choose')
    expect(enterAction('suggestions', 0, 6)).toBe('choose')
    expect(enterAction('searching', -1, 0)).toBe('none')
    expect(enterAction('empty', -1, 0)).toBe('none')
  })
})
