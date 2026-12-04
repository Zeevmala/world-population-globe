import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import { geocode, type GeoResult } from '../lib/geocode'
import {
  MIN_QUERY,
  SEARCH_CREDIT,
  buttonPress,
  enterAction,
  escapeAction,
  footerHints,
  initialSearchState,
  searchListKind,
  searchListMessage,
  searchStep,
  suggestionsFor,
  type SearchEvent,
  type SearchState,
} from '../lib/searchState'
import { useCoarsePointer } from '../lib/useCoarsePointer'
import { useGlobeStore } from '../store/useGlobeStore'
import { IconClose, IconSearch } from './icons'

interface Place {
  name: string
  lng: number
  lat: number
}

/**
 * Shown on an empty field: the densest places in the dataset. Doubles as orientation —
 * a first-time visitor who doesn't know what to type still has a way in, and each one
 * lands in the finest (r8) tier where the data is most striking.
 */
const SUGGESTIONS: Place[] = [
  { name: 'Tokyo, Japan', lng: 139.69, lat: 35.69 },
  { name: 'Cairo, Egypt', lng: 31.24, lat: 30.04 },
  { name: 'Dhaka, Bangladesh', lng: 90.41, lat: 23.81 },
  { name: 'Mumbai, India', lng: 72.88, lat: 19.08 },
  { name: 'Lagos, Nigeria', lng: 3.38, lat: 6.52 },
  { name: 'Manila, Philippines', lng: 120.98, lat: 14.6 },
]

interface SearchProps {
  /** Owned by `App` so the `/` shortcut can focus the field from anywhere. */
  inputRef?: RefObject<HTMLInputElement | null>
  /** The search button — where `App` returns focus when the first-run cue is dismissed. */
  buttonRef?: RefObject<HTMLButtonElement | null>
}

/**
 * Place search: Nominatim geocode on Enter (or the search button) — one request per
 * submit, none while typing (`lib/searchState.ts` decides) → keyboard-navigable result list
 * → animated fly-to on select. A newer submit aborts the request before it. The empty field
 * offers curated dense cities instead of a blank dropdown; a typed term lists the ones that
 * match and says how to search.
 */
export function Search({ inputRef, buttonRef }: SearchProps) {
  const touch = useCoarsePointer()
  const flyTo = useGlobeStore((s) => s.flyTo)
  const [search, setSearch] = useState<SearchState<GeoResult>>(initialSearchState)
  const [open, setOpen] = useState(false)
  // The highlighted option; −1 = none (a typed term starts with none, so Enter searches).
  const [active, setActive] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const blurTimer = useRef<number | undefined>(undefined)
  const localRef = useRef<HTMLInputElement | null>(null)
  const field = inputRef ?? localRef

  const { query, loading } = search
  const term = query.trim()
  const kind = searchListKind(search)
  const suggestions = suggestionsFor(kind, term, SUGGESTIONS)
  const showSuggestions = suggestions.length > 0
  const options: Place[] = kind === 'results' ? search.results : suggestions
  const message = searchListMessage(kind, term, touch)
  const footer = footerHints(search, active, options.length)
  // The geocoder's results (or its answer that there are none) can be on screen.
  const geocoderShown = kind !== 'suggestions' && kind !== 'idle'

  useEffect(
    () => () => {
      window.clearTimeout(blurTimer.current)
      abortRef.current?.abort()
    },
    [],
  )

  /** Apply an answer to whatever the state is by then (a stale term is ignored). */
  const apply = (e: SearchEvent<GeoResult>) => setSearch((s) => searchStep(s, e).state)

  /** Enter / the search button: at most one geocoder request, for the typed term. */
  const submit = ({ state, request } = searchStep(search, { type: 'submit' })) => {
    setSearch(state)
    setOpen(true)
    if (request === null) return
    abortRef.current?.abort()
    const ac = new AbortController()
    abortRef.current = ac
    geocode(request, ac.signal)
      .then((results) => {
        apply({ type: 'done', term: request, results })
        setActive(0)
      })
      .catch((e: unknown) => apply({ type: (e as Error)?.name === 'AbortError' ? 'abort' : 'fail', term: request }))
  }

  const setQuery = (q: string) => {
    setSearch((s) => searchStep(s, { type: 'input', query: q }).state)
    setActive(q.trim().length < MIN_QUERY ? 0 : -1)
  }

  const choose = (p: Place) => {
    flyTo(p.lng, p.lat)
    setQuery(p.name.split(',')[0])
    setOpen(false)
    // Dismiss the on-screen keyboard so the flight is actually visible on a phone.
    field.current?.blur()
  }

  /** Empty the field and forget the term — a request still in flight for it is aborted. */
  const clear = () => {
    abortRef.current?.abort()
    abortRef.current = null
    setSearch((s) => searchStep(s, { type: 'clear' }).state)
    setActive(0)
    field.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      // `escapeAction` decides: a submitted search clears at once (list closed with it); an
      // unsearched term closes its list first; then clear; then release focus.
      e.stopPropagation()
      const action = escapeAction(search, open)
      if (action === 'close') setOpen(false)
      else if (action === 'clear') {
        clear()
        setOpen(false)
      } else field.current?.blur()
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const action = enterAction(kind, open ? active : -1, options.length)
      if (action === 'choose') choose(options[active])
      else if (action === 'search') submit()
      return
    }
    if (!open || options.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((i) => (i + 1) % options.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (i <= 0 ? options.length - 1 : i - 1))
    }
  }

  return (
    <div className="relative w-full sm:w-80">
      <div className="relative">
        <input
          ref={field}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          onKeyDown={onKeyDown}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            blurTimer.current = window.setTimeout(() => setOpen(false), 150)
          }}
          placeholder="Search a place…"
          aria-label="Search for a place"
          role="combobox"
          aria-expanded={open}
          aria-controls="place-results"
          aria-autocomplete="list"
          aria-busy={loading}
          aria-activedescendant={open && active >= 0 && active < options.length ? `place-opt-${active}` : undefined}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          className="hud-panel h-11 w-full pl-11 pr-12 text-sm text-white/90 outline-none placeholder:text-white/60 focus:border-white/30 desk:h-10 desk:pl-9 desk:pr-10"
        />
        {/* After the input, so it paints above it: the input's backdrop blur makes it a
            stacking context, which covered an icon declared before it. The search button —
            Enter's twin for a pointer; out of the tab order, as Enter in the field is the
            keyboard's way (tabbing to it would close the list). */}
        <button
          ref={buttonRef}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            // The field takes the keyboard first, so the list this opens closes as the field's list
            // does — Escape in it, or a click elsewhere (`buttonPress`).
            const { focusField, ...step } = buttonPress(search, document.activeElement === field.current)
            if (focusField) field.current?.focus()
            submit(step)
          }}
          aria-label="Search"
          tabIndex={-1}
          className="hud-btn absolute left-0 top-1/2 h-11 w-11 -translate-y-1/2 text-white/70 desk:left-0.5 desk:h-8 desk:w-8"
        >
          <IconSearch className="h-4 w-4" />
        </button>
        {loading ? (
          <span
            aria-hidden="true"
            className="absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 border-white/25 border-t-white/80 motion-safe:animate-spin desk:right-3"
          />
        ) : query ? (
          <button
            type="button"
            onClick={clear}
            aria-label="Clear search"
            className="hud-btn absolute right-0 top-1/2 h-11 w-11 -translate-y-1/2 desk:right-1 desk:h-8 desk:w-8"
          >
            <IconClose className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="hud-panel mt-1.5 overflow-hidden hud-fade">
          {message ? (
            <p role="status" className={`px-3 py-2.5 text-sm ${kind === 'error' ? 'text-white/85' : 'text-white/70'}`}>
              {message}
            </p>
          ) : null}
          {showSuggestions ? (
            <p className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-white/70">
              Dense places to try
            </p>
          ) : null}
          <ul id="place-results" role="listbox" aria-label="Place results" className="max-h-64 overflow-auto text-sm">
            {options.map((o, i) => (
              <li key={`${o.name}-${i}`}>
                <button
                  type="button"
                  role="option"
                  // Options are reached with the arrow keys from the field
                  // (aria-activedescendant), never by Tab.
                  tabIndex={-1}
                  id={`place-opt-${i}`}
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(o)}
                  className={`flex min-h-[44px] w-full items-center px-3 py-2 text-left text-white/85 transition hover:bg-white/10 desk:min-h-0 ${
                    i === active ? 'bg-white/10 text-white' : ''
                  }`}
                >
                  {o.name}
                </button>
              </li>
            ))}
          </ul>
          {/* Results come from OSM Nominatim (ODbL): credit it wherever they can appear. */}
          {geocoderShown ? (
            <p className="border-t border-white/10 px-3 text-[11px] text-white/70 desk:py-1">
              Search ©{' '}
              <a
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noreferrer"
                // Out of the tab order: tabbing away from the field closes this list, so the
                // link would vanish under the focus. "About the data" carries it for keyboards.
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                className="inline-flex min-h-11 items-center underline decoration-white/40 underline-offset-2 hover:text-white desk:min-h-0"
              >
                {SEARCH_CREDIT}
              </a>
            </p>
          ) : null}
          {/* The keyboard's footer: a mouse layout only (a touch layout names no key), and each key
              only for what it does now (`footerHints` — no arrows and no Enter while a search is in
              flight). */}
          <p className="hidden border-t border-white/10 px-3 py-1.5 text-[11px] text-white/70 desk:block">
            {footer.move ? (
              <>
                <kbd className="hud-kbd">↑</kbd> <kbd className="hud-kbd">↓</kbd> to move ·{' '}
              </>
            ) : null}
            {footer.enter ? (
              <>
                <kbd className="hud-kbd">↵</kbd> {footer.enter} ·{' '}
              </>
            ) : null}
            <kbd className="hud-kbd">Esc</kbd> {footer.escape}
          </p>
        </div>
      ) : null}
    </div>
  )
}
