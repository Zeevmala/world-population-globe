import { useCallback, useEffect, useRef, useState } from 'react'
import { Header } from './components/Header'
import { Search } from './components/Search'
import { Controls } from './components/Controls'
import type { ShareState } from './components/Controls'
import { Legend } from './components/Legend'
import { InfoPanel } from './components/InfoPanel'
import { Attribution } from './components/Attribution'
import { Atmosphere } from './components/Atmosphere'
import { Starfield } from './components/Starfield'
import { Loader } from './components/Loader'
import type { LoadStep } from './components/Loader'
import { DataStatus } from './components/DataStatus'
import { KeyboardShortcuts } from './components/KeyboardShortcuts'
import { useGlobeStore } from './store/useGlobeStore'
import { viewUrl } from './lib/urlState'
import { cellWidthLabel } from './lib/cellSize'
import { chunkLoader, preloadDue } from './lib/lazyChunk'
import { useChunk } from './lib/useChunk'

// deck.gl + luma.gl + h3-js (~0.9 MB) are reachable only through `Globe`. It is a chunk of its
// own, so the UI shell + a spinner paint from a small entry chunk while the heavy globe chunk
// streams in. Neither the help dialog nor the first-run cue is on the first-paint path either —
// the dialog opens on `?` or the help button, and the cue only renders once data is ready and
// only for a first-time visitor. Each chunk is fetched once (`lib/lazyChunk.ts`); a failed fetch
// is logged and leaves the rest of the app working (`lib/useChunk.ts`), never an unmounted page.
const loadGlobe = chunkLoader(() => import('./components/Globe'))
const loadHelp = chunkLoader(() => import('./components/ShortcutsDialog'))
const loadCue = chunkLoader(() => import('./components/FirstRunCue'))

/**
 * Run once the browser is idle (bounded), else after a second — Safari has no
 * `requestIdleCallback`. Used for the help dialog's preload: after the overview has painted (the
 * signal that also releases the relief texture), so the first `?` opens it at once even on a slow
 * link. The cue needs no preload: it is fetched as the data lands, the only moment it is shown.
 */
function whenIdle(fn: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 5000 })
  else setTimeout(fn, 1000)
}

/** Bumped when the intro copy changes materially, so returning visitors see it again. */
const INTRO_KEY = 'wpg.intro.v1'

/** Storage access throws outright in some privacy modes — never let that break boot. */
function introUnseen(): boolean {
  try {
    return localStorage.getItem(INTRO_KEY) !== 'seen'
  } catch {
    return true
  }
}

export default function App() {
  const status = useGlobeStore((s) => s.status)
  const error = useGlobeStore((s) => s.error)
  const manifest = useGlobeStore((s) => s.manifest)
  const data = useGlobeStore((s) => s.data)

  const [helpOpen, setHelpOpen] = useState(false)
  const [introOpen, setIntroOpen] = useState(introUnseen)
  const [shareState, setShareState] = useState<ShareState>('idle')
  const searchRef = useRef<HTMLInputElement>(null)
  const searchButtonRef = useRef<HTMLButtonElement>(null)
  const cueRef = useRef<HTMLDivElement>(null)
  const shareTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(shareTimer.current), [])

  const focusSearch = useCallback(() => {
    searchRef.current?.focus()
    searchRef.current?.select()
  }, [])

  const toggleHelp = useCallback(() => setHelpOpen((v) => !v), [])
  const openHelp = useCallback(() => setHelpOpen(true), [])
  const closeHelp = useCallback(() => setHelpOpen(false), [])

  // The code-split parts of the page. A help chunk that fails to load closes the (still
  // invisible) dialog, so the next `?` or Help press asks again; a cue that fails is simply not
  // shown; a globe that fails says so in place of the globe, with the HUD still working.
  const globe = useChunk(loadGlobe, true, 'globe')
  const help = useChunk(loadHelp, helpOpen, 'help dialog', closeHelp)
  const cue = useChunk(loadCue, introOpen && status === 'ready', 'first-run cue')
  const painted = useGlobeStore((s) => s.basemap.painted)
  const preloaded = useRef(false)
  useEffect(() => {
    if (!preloadDue(painted, preloaded.current)) return
    preloaded.current = true
    // A failed preload stays quiet: the first real use asks again and reports it.
    whenIdle(() => void loadHelp().catch(() => {}))
  }, [painted])

  const dismissIntro = useCallback(() => {
    // Dismissed from inside the cue (its ✕, "Start exploring", Escape on one of them): the focused
    // button goes with it and focus would fall to BODY. Hand it to the search button instead —
    // the next thing a first-time visitor does, and a button, so it neither opens the suggestion
    // list nor the on-screen keyboard as the field would. A dismissal by the first pick (hover /
    // tap) leaves focus where it is.
    if (cueRef.current?.contains(document.activeElement)) searchButtonRef.current?.focus()
    setIntroOpen(false)
    try {
      localStorage.setItem(INTRO_KEY, 'seen')
    } catch {
      /* storage blocked — the cue simply returns next visit */
    }
  }, [])

  // Copy-the-view lives here, not in `Controls`, so the button and the `C` shortcut
  // share one implementation and one piece of feedback state.
  const share = useCallback(() => {
    const url = viewUrl(useGlobeStore.getState().viewState)
    const done = (state: ShareState) => {
      setShareState(state)
      window.clearTimeout(shareTimer.current)
      shareTimer.current = window.setTimeout(() => setShareState('idle'), 2000)
    }
    if (!navigator.clipboard) {
      done('failed')
      return
    }
    navigator.clipboard.writeText(url).then(
      () => done('copied'),
      () => done('failed'),
    )
  }, [])

  // One Escape, one owner: the dialog first, then the intro card.
  const onEscape = useCallback(() => {
    if (helpOpen) setHelpOpen(false)
    else if (introOpen) dismissIntro()
  }, [helpOpen, introOpen, dismissIntro])

  const first = manifest?.lods[0]
  const bootSteps: LoadStep[] = [
    { label: 'Dataset manifest', done: Boolean(manifest) },
    {
      label: first
        ? `${first.cellCount.toLocaleString()} cells · ${(Math.round((first.bytes ?? 0) / 1e5) / 10).toFixed(1)} MB`
        : 'Population grid',
      done: Boolean(first && data[first.lod]),
    },
  ]

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#05070d]">
      {/* Orientation for assistive tech: the WebGL canvas itself is opaque to a screen
          reader, so state the encoding and the keyboard model up front. */}
      <p className="sr-only">
        An interactive 3D globe of world population. Every hexagon is drawn as a column whose
        height and colour both encode people per square kilometre on a logarithmic scale, from{' '}
        {cellWidthLabel(4)} cells at globe scale down to {cellWidthLabel(8)} city blocks. Use the search field to fly to a
        place, the arrow keys to pan, plus and minus to zoom, and press question mark for the
        full list of keyboard shortcuts.
      </p>

      {/* Stars sit behind the (transparent) globe canvas, so they show in the space
          around the planet; the opaque sphere occludes those behind it. */}
      <Starfield />

      {/* The atmosphere's rim on the limb, also behind the canvas: the sphere and its
          columns cover it, so it can never tint the data. */}
      <Atmosphere />

      {globe.mod ? (
        <globe.mod.Globe />
      ) : globe.failed ? null : (
        <Loader message="Loading globe…" detail="Starting the WebGL renderer" />
      )}

      <KeyboardShortcuts
        onFocusSearch={focusSearch}
        onToggleHelp={toggleHelp}
        onShare={share}
        onEscape={onEscape}
        modalOpen={helpOpen}
      />

      {/* HUD. The layer is inert by default and each island opts back in, so the globe
          stays draggable everywhere between the panels. */}
      <div className="pointer-events-none absolute inset-0 z-20">
        {/* Identity + search. Phones stack them; from `sm` the search centres on the
            viewport and the header keeps the corner. */}
        <div className="absolute inset-x-3 top-3 flex flex-col gap-2 sm:inset-x-4 sm:top-4 sm:block">
          <div className="pointer-events-auto w-fit self-start">
            <Header />
          </div>
          {/* `z-10`: on a phone the open result list runs the full width, and it must
              paint over the control rail rather than under it. */}
          <div className="pointer-events-auto relative z-10 sm:absolute sm:left-1/2 sm:top-0 sm:w-80 sm:-translate-x-1/2">
            <Search inputRef={searchRef} buttonRef={searchButtonRef} />
            <DataStatus />
          </div>
          {/* The readout on a phone: under the search, left-aligned — in the sky above the hero
              disc, never under the control rail (a 224 px panel ends ~60 px short of it on a
              360 px phone), and out of the bottom stack, so a tap moves nothing under the thumb.
              The same on a short landscape phone (under the header), where the top-right rail
              runs down past the bottom-right corner. With room (`roomy`, index.css) it sits
              bottom-right (below). */}
          <div className="pointer-events-auto w-fit self-start sm:mt-2 roomy:hidden">
            <InfoPanel />
          </div>
        </div>

        {/* Control rail: the right edge's column. On a phone it is centred (thumb reach) between
            the search field and the credits' closed row, so neither full-width box runs over it; on a short
            `sm` canvas (a landscape phone) it is centred in the whole height, with its zoom ladder
            hidden (`Controls`); with room (`roomy`) it is tucked into the top-right corner. The
            column itself lets drags through; the rail takes them. */}
        <div className="absolute bottom-[4.125rem] right-3 top-[7.75rem] flex items-center sm:bottom-2 sm:right-4 sm:top-2 roomy:items-start roomy:pt-2">
          <Controls onShowHelp={openHelp} onShare={share} shareState={shareState} />
        </div>

        {/* Read-out zone: two independent stacks, so one growing ("About the data" opening) never
            moves the other. Phones put them one above the other in the column left of the rail
            (`hudLayout.ts`: cue and legend end by W − 12 − 56) — first-run cue → legend → credits;
            the readout sits up top, as on any canvas short of `roomy`. From `sm` the cue + legend
            stack bottom-left and the readout + credits bottom-right — left of the rail's column
            on a canvas too short for them to sit under it (`cramped`). The credits stack comes
            first in the DOM and the cue last (and last in the tab order); `-reverse` draws them
            bottom-up. */}
        <div className="absolute inset-x-3 bottom-3 flex flex-col-reverse gap-2 sm:inset-x-4 sm:bottom-4 sm:flex-row-reverse sm:items-end sm:justify-between cramped:mr-[4.5rem]">
          <div className="flex flex-col items-end gap-2">
            <div className="pointer-events-auto hidden roomy:block">
              <InfoPanel />
            </div>
            {/* On a phone the closed credits are one 44 px row along the bottom, under the rail's
                column (the rail is centred above it); opened, they move into the left column
                (W − 80 wide), since "About the data" grows them up beside the rail. */}
            <div className="pointer-events-auto max-sm:has-[[aria-expanded=true]]:w-[calc(100%-3.5rem)] max-sm:has-[[aria-expanded=true]]:self-start">
              <Attribution />
            </div>
          </div>
          <div className="flex flex-col-reverse items-start gap-2">
            <div className="pointer-events-auto">
              <Legend />
            </div>

            {/* First-run cue, docked above the legend: covering neither the legend nor more than
                a sliver of the hero disc. On phones it keeps to the rail's left (W − 80 wide);
                with room it is the full card (`FirstRunCue`). */}
            {introOpen && status === 'ready' && cue.mod ? (
              <div ref={cueRef} className="pointer-events-auto w-[calc(100%-3.5rem)] sm:w-80 sm:max-w-full">
                <cue.mod.FirstRunCue onDismiss={dismissIntro} onShowHelp={openHelp} />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {helpOpen && help.mod && <help.mod.ShortcutsDialog open={helpOpen} onClose={closeHelp} />}

      {status === 'loading' && !globe.failed && (
        <Loader
          message="Loading population data…"
          detail="Parquet decoded in your browser — no server"
          steps={bootSteps}
        />
      )}
      {globe.failed && (
        <div className="absolute inset-0 z-40 flex items-center justify-center px-6">
          <div
            role="alert"
            className="hud-panel max-w-sm border-red-500/30 bg-red-950/80 px-4 py-3 text-sm text-red-100"
          >
            <p className="font-medium">Couldn’t load the globe</p>
            <p className="mt-1 text-[12px] text-red-200/90">Check your connection and reload the page.</p>
          </div>
        </div>
      )}
      {status === 'error' && (
        <div className="absolute inset-0 z-40 flex items-center justify-center px-6">
          <div
            role="alert"
            className="hud-panel max-w-sm border-red-500/30 bg-red-950/80 px-4 py-3 text-sm text-red-100"
          >
            <p className="font-medium">Failed to load population data</p>
            <p className="mt-1 text-[12px] text-red-200/90">{error}</p>
          </div>
        </div>
      )}
    </div>
  )
}
