import { describe, expect, it } from 'vitest'
import {
  SEARCH_ERROR,
  SEARCH_HINT,
  SEARCH_HINT_TOUCH,
  buttonPress,
  enterAction,
  enterHint,
  escapeAction,
  footerHints,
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

describe('Escape in the field (owner 2026-12-03: "Clear the field")', () => {
  const submitted = run([...typing('cairo'), { type: 'submit' }]).s

  it('after a submitted search, one Escape clears — pending, answered, failed or empty, list open or closed', () => {
    const answered = run([{ type: 'done', term: 'cairo', results: ['Cairo, Egypt'] }], submitted).s
    const failed = run([{ type: 'fail', term: 'cairo' }], submitted).s
    const empty = run([{ type: 'done', term: 'cairo', results: [] }], submitted).s
    for (const [name, s] of [['pending', submitted], ['answered', answered], ['failed', failed], ['empty', empty]] as const) {
      expect(escapeAction(s, true), name).toBe('clear')
      expect(escapeAction(s, false), name).toBe('clear')
    }
  })

  it('clearing forgets the term: the field is empty, the list shows the suggestions, a late answer is ignored', () => {
    const cleared = run([{ type: 'clear' }], submitted).s
    expect(cleared).toEqual(initialSearchState<string>())
    expect(searchListKind(cleared)).toBe('suggestions')
    const late = run([{ type: 'done', term: 'cairo', results: ['Cairo, Egypt'] }, { type: 'fail', term: 'cairo' }, { type: 'abort', term: 'cairo' }], cleared)
    expect(late.s).toEqual(initialSearchState<string>())
    // …and the same term typed again is a new search, not an answer already held.
    expect(run([...typing('cairo'), { type: 'submit' }], cleared).requests).toEqual(['cairo'])
  })

  it('while typing (nothing submitted) Escape closes an open list first and keeps the text, then clears, then blurs', () => {
    const typed = run(typing('cai')).s
    expect(escapeAction(typed, true)).toBe('close')
    expect(escapeAction(typed, false)).toBe('clear')
    const suggestions = run([{ type: 'input', query: 'c' }]).s
    expect(escapeAction(suggestions, true)).toBe('close')
    expect(escapeAction(initialSearchState<string>(), true)).toBe('close')
    expect(escapeAction(initialSearchState<string>(), false)).toBe('blur')
  })

  it('an edited term after an answer is unsearched again: Escape closes its list first', () => {
    const answered = run([{ type: 'done', term: 'cairo', results: ['Cairo, Egypt'] }], submitted).s
    const edited = run([{ type: 'input', query: 'cairns' }], answered).s
    expect(escapeAction(edited, true)).toBe('close')
  })
})

describe('the keyboard footer and the touch hint', () => {
  it('names Enter only for what Enter does: nothing while a search is pending or came back empty', () => {
    expect(enterHint('searching', 0, 0)).toBeNull()
    expect(enterHint('searching', -1, 0)).toBeNull()
    expect(enterHint('empty', 0, 0)).toBeNull()
    expect(enterHint('idle', -1, 2)).toBe('to search')
    expect(enterHint('error', 0, 0)).toBe('to search')
    expect(enterHint('idle', 0, 2)).toBe('to fly')
    expect(enterHint('results', 0, 3)).toBe('to fly')
    expect(enterHint('suggestions', 0, 6)).toBe('to fly')
  })

  it('a touch layout\'s hint names no key; a keyboard layout\'s says Enter', () => {
    expect(searchListMessage('idle', 'cairo', true)).toBe(SEARCH_HINT_TOUCH)
    expect(SEARCH_HINT_TOUCH).toBe('Tap search')
    expect(SEARCH_HINT_TOUCH).not.toMatch(/enter|press|↵/i)
    expect(searchListMessage('idle', 'cairo', false)).toBe(SEARCH_HINT)
    expect(searchListMessage('idle', 'cairo')).toBe(SEARCH_HINT)
    // Only the hint changes with the layout.
    for (const k of ['searching', 'error', 'empty'] as const) expect(searchListMessage(k, 'cairo', true)).toBe(searchListMessage(k, 'cairo', false))
  })
})

describe('footerHints — the footer names a key only for what it does now', () => {
  it('a search in flight: no arrows (nothing to move through), no Enter, Esc clears', () => {
    const { s } = run([...typing('Cairo'), { type: 'submit' }])
    expect(searchListKind(s)).toBe('searching')
    expect(footerHints(s, 0, 0)).toEqual({ move: false, enter: null, escape: 'to clear' })
  })
  it('an answer with places: arrows and Enter to fly; with none: neither', () => {
    const { s } = run([...typing('Cairo'), { type: 'submit' }, { type: 'done', term: 'Cairo', results: ['Cairo, Egypt'] }])
    expect(footerHints(s, 0, 1)).toEqual({ move: true, enter: 'to fly', escape: 'to clear' })
    const none = run([...typing('Zzyx'), { type: 'submit' }, { type: 'done', term: 'Zzyx', results: [] }]).s
    expect(footerHints(none, 0, 0)).toEqual({ move: false, enter: null, escape: 'to clear' })
  })
  it('the empty field’s suggestions: arrows, Enter to fly, Esc closes', () => {
    expect(footerHints(initialSearchState<string>(), 0, 6)).toEqual({ move: true, enter: 'to fly', escape: 'to close' })
  })
  it('an unsearched term no suggestion matches: Enter to search, no arrows', () => {
    const { s } = run(typing('Zzyx'))
    expect(footerHints(s, -1, 0)).toEqual({ move: false, enter: 'to search', escape: 'to close' })
  })
})

describe('buttonPress — the search button never leaves a list nothing can close', () => {
  it('beside an unfocused field it hands the field the keyboard first — the empty field included', () => {
    const empty = initialSearchState<string>()
    expect(buttonPress(empty, false)).toEqual({ focusField: true, state: empty, request: null })
    const one = run(typing('C')).s
    expect(buttonPress(one, false)).toEqual({ focusField: true, state: one, request: null })
  })
  it('it searches the typed term, as Enter does — focused or not', () => {
    const typed = run(typing('Cairo')).s
    for (const focused of [false, true]) {
      const p = buttonPress(typed, focused)
      expect(p.focusField).toBe(!focused)
      expect(p.request).toBe('Cairo')
      expect(p.state).toEqual(searchStep(typed, { type: 'submit' }).state)
    }
  })
  it('with the field focused it takes nothing from it', () => {
    expect(buttonPress(initialSearchState<string>(), true).focusField).toBe(false)
  })
})
