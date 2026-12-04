import { MAX_ZOOM, MIN_ZOOM } from '../lib/camera'
import { NUDGE_ZOOM } from '../lib/flight'
import { HERO_CENTER, heroZoom } from '../lib/hero'
import { effectiveBands } from '../lib/tierBands'
import { bandsFor, type LadderBand } from '../lib/zoomLadder'
import { useGlobeStore } from '../store/useGlobeStore'
import { HudButton } from './HudButton'
import {
  IconCheck,
  IconGlobe,
  IconHelp,
  IconLink,
  IconMinus,
  IconMoon,
  IconPause,
  IconPlay,
  IconPlus,
} from './icons'

/** Zoom step per +/− press (`lib/flight.ts`, where the flight simulation reads it too). */
export const ZOOM_STEP = NUDGE_ZOOM

export type ShareState = 'idle' | 'copied' | 'failed'

/**
 * Vertical zoom ladder: shows *where in the scale* the camera is (r4 → r5 → r6 → r7 → r8, each tier
 * labelled by its cell width, `zoomLadder.ts` `ladderLabel`)
 * rather than just offering two anonymous buttons. It is `h-40` (160 px): five tiers about
 * 1.4 zoom levels apart need ~14.5 px per zoom level to keep their labels two label-heights
 * apart over the −1 … 10 range (`zoomLadder.test.ts`). The painted ladder is `aria-hidden`;
 * a transparent native range input on top carries the label, value, drag and arrow-key
 * semantics, so the control is a real slider for keyboard and screen-reader users. Shown only
 * with room (`roomy`, ≥ 640 × 576 px): on a phone, or a landscape phone 390 px tall, the rail
 * without it is what fits on screen with 44 px targets (+ / − still step the zoom).
 */
function ZoomLadder({
  zoom,
  min,
  max,
  bands,
  activeLod,
  onZoom,
}: {
  zoom: number
  min: number
  max: number
  bands: LadderBand[]
  activeLod: string | null
  onZoom: (z: number) => void
}) {
  const f = Math.min(1, Math.max(0, (zoom - min) / (max - min)))
  const active = bands.find((b) => b.lod === activeLod)

  return (
    <div className="relative hidden h-40 w-full items-stretch gap-1.5 rounded px-0.5 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-white/70 roomy:flex">
      {/* Scale labels, one per tier, parked at each band's midpoint. */}
      <div className="relative w-9 shrink-0" aria-hidden="true">
        {bands.map((b) => (
          <span
            key={b.lod}
            style={{ bottom: `${((b.from + b.to) / 2) * 100}%` }}
            className={`absolute right-0 translate-y-1/2 text-[10px] leading-none tabular-nums ${
              b.lod === activeLod ? 'font-semibold text-white/90' : 'text-white/70'
            }`}
          >
            {b.label}
          </span>
        ))}
      </div>

      {/* The rail: tier bands get brighter as the cells get finer. */}
      <div className="relative w-1.5 shrink-0 self-stretch rounded-full bg-white/10" aria-hidden="true">
        {bands.map((b, i) => (
          <div
            key={b.lod}
            style={{ bottom: `${b.from * 100}%`, height: `calc(${(b.to - b.from) * 100}% - 2px)` }}
            className={`absolute inset-x-0 rounded-full ${
              ['bg-white/12', 'bg-white/18', 'bg-white/24', 'bg-white/30', 'bg-white/36'][i] ?? 'bg-white/20'
            }`}
          />
        ))}
        <div
          style={{ bottom: `calc(${f * 100}% - 1.5px)` }}
          className="absolute -left-1 -right-1 h-[3px] rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.5)]"
        />
      </div>

      <input
        type="range"
        min={min}
        max={max}
        step={0.1}
        value={zoom}
        onChange={(e) => onZoom(Number(e.target.value))}
        aria-label="Zoom level"
        aria-valuetext={`zoom ${zoom.toFixed(1)}${active ? `, ${active.label} cells` : ''}`}
        className="hud-vrange absolute inset-y-0 right-0 w-6 cursor-ns-resize opacity-0"
      />
    </div>
  )
}

interface ControlsProps {
  /** Opens the keyboard-shortcuts dialog. */
  onShowHelp: () => void
  /** Copies the deep-link for the current view (owned by `App`, shared with the `C` key). */
  onShare: () => void
  shareState: ShareState
}

/**
 * The control rail: view controls (spin / recenter / share), the zoom group with its
 * scale ladder, and the shortcuts affordance. Grouped by job, labelled, tooltipped with
 * their keyboard shortcuts, and sized for thumbs on a phone.
 */
export function Controls({ onShowHelp, onShare, shareState }: ControlsProps) {
  const autoRotate = useGlobeStore((s) => s.autoRotate)
  const toggleAutoRotate = useGlobeStore((s) => s.toggleAutoRotate)
  const zoomBy = useGlobeStore((s) => s.zoomBy)
  const setViewState = useGlobeStore((s) => s.setViewState)
  const flyTo = useGlobeStore((s) => s.flyTo)
  const manifest = useGlobeStore((s) => s.manifest)
  // The tier actually on screen, published by the layer — not re-derived from zoom here.
  // Zoom alone would light r8's label the instant the camera passes the r8 band, while the globe
  // is still drawing r6 cells because the r8 tiles have not merged yet (and it would ignore
  // the LOD hysteresis band). The ladder and the legend must name the same tier.
  const activeLod = useGlobeStore((s) => s.activeLod)
  // Primitive selectors: the rail re-renders on zoom, not on every rotation frame.
  const zoom = useGlobeStore((s) => s.viewState.zoom)
  const minZoom = useGlobeStore((s) => s.viewState.minZoom ?? MIN_ZOOM)
  const maxZoom = useGlobeStore((s) => s.viewState.maxZoom ?? MAX_ZOOM)
  const basemap = useGlobeStore((s) => s.basemap)
  const toggleBasemap = useGlobeStore((s) => s.toggleBasemap)
  const nightPressed = basemap.want === 'night'
  const nightLoading = nightPressed && basemap.night === 'loading'

  // Where the tiers switch for this view (`tierBands.ts`): this canvas (as selection reads it,
  // `selectionCanvas.ts`), this latitude — rounded to 0.5° so a drag re-renders the rail only
  // when a band can visibly move.
  const canvas = useGlobeStore((s) => s.selectionCanvas)
  const lat = useGlobeStore((s) => Math.round(s.viewState.latitude * 2) / 2)
  const bands = manifest ? bandsFor(effectiveBands(manifest.lods, lat, canvas), minZoom, maxZoom) : []

  // The store's load-time framing, for the canvas as it is now (`lib/hero.ts`).
  const home = () => flyTo(HERO_CENTER.longitude, HERO_CENTER.latitude, heroZoom(useGlobeStore.getState().canvas))

  return (
    // The rail takes pointer events; the column `App` centres it in does not.
    <div className="pointer-events-auto flex flex-col items-end gap-2">
      <div className="hud-panel flex flex-col items-center gap-1 p-1">
        <HudButton
          label={autoRotate ? 'Pause rotation' : 'Auto-rotate'}
          shortcut="R"
          pressed={autoRotate}
          onClick={toggleAutoRotate}
        >
          {autoRotate ? <IconPause /> : <IconPlay />}
        </HudButton>
        <HudButton label="Reset view" shortcut="H" onClick={home}>
          <IconGlobe />
        </HudButton>
        {/* Pressed = asked for. While the texture loads the relief (or flat) basemap stays and the
            button says so; a failed load un-presses it and the alert below explains. */}
        <HudButton
          label={nightLoading ? 'Night lights (loading…)' : 'Night lights'}
          shortcut="N"
          pressed={nightPressed}
          busy={nightLoading}
          onClick={toggleBasemap}
        >
          <IconMoon />
        </HudButton>
        <HudButton
          label={
            shareState === 'copied'
              ? 'Link copied'
              : shareState === 'failed'
                ? 'Copy failed — use the address bar'
                : 'Copy link to this view'
          }
          shortcut="C"
          onClick={onShare}
        >
          {shareState === 'copied' ? <IconCheck /> : <IconLink />}
        </HudButton>
      </div>

      <div className="hud-panel flex flex-col items-center gap-1 p-1">
        <HudButton label="Zoom in" shortcut="+" onClick={() => zoomBy(ZOOM_STEP)}>
          <IconPlus />
        </HudButton>
        <ZoomLadder
          zoom={zoom}
          min={minZoom}
          max={maxZoom}
          bands={bands}
          activeLod={activeLod}
          onZoom={(z) => setViewState({ ...useGlobeStore.getState().viewState, zoom: z })}
        />
        <HudButton label="Zoom out" shortcut="−" onClick={() => zoomBy(-ZOOM_STEP)}>
          <IconMinus />
        </HudButton>
      </div>

      <div className="hud-panel p-1">
        <HudButton label="Keyboard shortcuts" shortcut="?" onClick={onShowHelp}>
          <IconHelp />
        </HudButton>
      </div>

      {basemap.error ? (
        <p role="alert" className="hud-panel max-w-52 px-2.5 py-1.5 text-[11px] leading-snug text-white/85">
          {basemap.error}
        </p>
      ) : null}

      {/* Copy feedback is visual (icon + tooltip) and announced, since the icon swap
          alone is invisible to a screen-reader user. */}
      <p role="status" aria-live="polite" className="sr-only">
        {shareState === 'copied'
          ? 'Link to this view copied to the clipboard'
          : shareState === 'failed'
            ? 'Copying the link failed'
            : ''}
      </p>
    </div>
  )
}
