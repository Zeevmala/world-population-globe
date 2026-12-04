import { useEffect, useId, useState } from 'react'
import { cellWidthLabel } from '../lib/cellSize'
import { gestureHint } from '../lib/touchLayout'
import { useCoarsePointer } from '../lib/useCoarsePointer'
import { useGlobeStore } from '../store/useGlobeStore'
import { HudButton } from './HudButton'
import { IconClose, IconDrag, IconSearch, IconZoomIn } from './icons'

interface FirstRunCueProps {
  onDismiss: () => void
  onShowHelp: () => void
}

/**
 * First-run orientation. A visitor who lands on a rotating field of orange spikes has
 * no way to know the height is density, that places are searchable, or that the data
 * goes down to r8's sub-kilometre cells — this says all three in one restrained card, then gets out of the
 * way for good (dismissal is remembered by `App` in localStorage).
 *
 * Two forms of the same content, by room (`roomy`, `index.css`: ≥ 640 px wide and ≥ 576 px
 * tall). With room it is the full card, docked by `App` above the legend, clear of the globe.
 * Without — a phone, a short landscape phone — it is a one-line toast above the legend whose
 * title is a disclosure button: the explanation, the hints and "Start exploring" open under
 * it on a tap. The open card covered the whole legend and the lower half of a phone's globe
 * (390×844, 2026-12-01); the legend below the toast states the encoding in the meantime.
 */
export function FirstRunCue({ onDismiss, onShowHelp }: FirstRunCueProps) {
  // Reading a cell *is* the thing the card is explaining, so the first pick (a hover on
  // desktop, a tap on a phone) retires it — and on a phone that also keeps the card from
  // standing in for the readout it just earned.
  const picked = useGlobeStore((s) => s.hover !== null)
  useEffect(() => {
    if (picked) onDismiss()
  }, [picked, onDismiss])

  const [expanded, setExpanded] = useState(false)
  const bodyId = useId()
  const touch = useCoarsePointer()

  return (
    <section aria-label="How to read this globe" className="hud-panel hud-rise w-full p-1 roomy:p-3">
      <div className="flex items-center justify-between gap-1">
        <h2 className="min-w-0 flex-1 text-sm font-semibold text-white">
          {/* The toast's disclosure (no room); with room the title is plain text and the body shows. */}
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={bodyId}
            onClick={() => setExpanded((v) => !v)}
            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 text-left transition hover:bg-white/10 roomy:hidden"
          >
            Every column is people
            <span aria-hidden="true" className="text-[11px] font-normal text-white/70">
              {expanded ? '▾' : '▸'}
            </span>
          </button>
          <span className="hidden px-1 roomy:inline">Every column is people</span>
        </h2>
        <HudButton label="Dismiss" onClick={onDismiss} hideTip className="shrink-0">
          <IconClose />
        </HudButton>
      </div>

      <div id={bodyId} className={`px-2.5 pb-2.5 roomy:block roomy:px-1 roomy:pb-1 ${expanded ? '' : 'hidden'}`}>
        <p className="text-[12px] leading-relaxed text-white/75">
          Each hexagon covers a patch of the Earth. Its height <em>and</em> its colour both
          encode people per km² on a log scale — a tall bright spike is a dense city, not
          merely a big one.
        </p>

        <ul className="mt-3 grid gap-2">
          <li className="flex items-center gap-2 text-[11px] text-white/70">
            <IconDrag className="h-4 w-4 shrink-0 text-white/60" />
            {gestureHint(touch)}
          </li>
          <li className="flex items-center gap-2 text-[11px] text-white/70">
            <IconSearch className="h-4 w-4 shrink-0 text-white/60" />
            Search a place to fly there
          </li>
          <li className="flex items-center gap-2 text-[11px] text-white/70">
            <IconZoomIn className="h-4 w-4 shrink-0 text-white/60" />
            Keep zooming for {cellWidthLabel(8)} blocks
          </li>
        </ul>

        <div className="mt-3.5 flex items-center gap-2">
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-11 rounded-lg border border-white/20 bg-white/12 px-3 text-[13px] font-medium text-white transition hover:bg-white/20 desk:min-h-0 desk:py-2"
          >
            Start exploring
          </button>
          <button
            type="button"
            onClick={onShowHelp}
            className="hidden min-h-11 rounded-lg px-3 text-[13px] text-white/70 transition hover:bg-white/10 hover:text-white desk:inline-flex desk:min-h-0 desk:items-center desk:py-2"
          >
            Keyboard shortcuts
          </button>
        </div>
      </div>
    </section>
  )
}
