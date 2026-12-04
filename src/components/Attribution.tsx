import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { shownBasemap } from '../lib/basemap'
import { cellWidthLabel } from '../lib/cellSize'
import { useGlobeStore } from '../store/useGlobeStore'

const LINE = 'text-right text-[11px] leading-tight text-white/70'
/** 44 px hit area on a touch layout (each link its own box), plain inline text for a mouse from `sm` up (`desk`). */
const HIT = 'inline-flex min-h-11 min-w-11 items-center justify-center desk:min-h-0 desk:min-w-0'
const LINK = `${HIT} underline decoration-white/40 underline-offset-2 hover:text-white`

/**
 * Credits and the data disclosure, on the HUD's one panel recipe (`.hud-panel`) so the
 * lines read over the brightest columns. The Kontur CC-BY credit renders unconditionally
 * (even before the manifest lands) — attribution that appears only after a successful fetch
 * is attribution that can go missing. While a textured basemap is on screen a second line
 * credits its source: the relief's DEMs (ETOPO1, NOAA; GMTED2010, USGS — public domain, both
 * ask to be credited — via the Mapzen-built AWS Terrain Tiles, whose attribution document asks
 * for "Mapzen"), or NASA Black Marble and GIBS (public-domain imagery; GIBS asks to be
 * acknowledged). On a touch layout every link is a 44 px target (`desk` shrinks them for a mouse
 * from `sm` up), so each credit keeps to one line there: the release date (in the disclosure and
 * the header), the agencies (behind the links) and "Data:" show from `sm` up, and the basemap's
 * credit sits inside "About the data", so the closed panel is one 44 px row. "About the data" discloses what the numbers are and what was changed from
 * Kontur's release (CC-BY's "indicate changes").
 */
export function Attribution() {
  const manifest = useGlobeStore((s) => s.manifest)
  const shown = useGlobeStore((s) => shownBasemap(s.basemap))
  const night = shown === 'night'
  const [aboutOpen, setAboutOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)

  // Escape closes the disclosure and hands focus back to its button; it stops here so the
  // global Escape (dialog, first-run cue) is not spent on it as well.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || !aboutOpen) return
    e.stopPropagation()
    setAboutOpen(false)
    toggleRef.current?.focus()
  }

  // The basemap's credit, while one is on screen. From `sm` up it is the panel's second line; on
  // a phone it moves inside "About the data" — a second 44 px row of links made the panel 98 px
  // and the bottom stack ~200 px (24 % of a 390×844 screen) — and the Kontur CC-BY line stays.
  const basemapCredit = night ? (
    <>
      Night lights:{' '}
      <a href="https://blackmarble.gsfc.nasa.gov/" target="_blank" rel="noreferrer" className={LINK}>
        NASA Black Marble
      </a>
      <span className="hidden sm:inline"> (VIIRS 2016)</span> via{' '}
      <a href="https://earthdata.nasa.gov/gibs" target="_blank" rel="noreferrer" className={LINK}>
        NASA GIBS
      </a>
    </>
  ) : shown === 'relief' ? (
    <>
      Relief:{' '}
      <a href="https://www.ncei.noaa.gov/products/etopo-global-relief-model" target="_blank" rel="noreferrer" className={LINK}>
        ETOPO1
      </a>
      <span className="hidden sm:inline"> (NOAA)</span> ·{' '}
      <a href="https://www.usgs.gov/coastal-changes-and-impacts/gmted2010" target="_blank" rel="noreferrer" className={LINK}>
        GMTED2010
      </a>
      <span className="hidden sm:inline"> (USGS)</span> via{' '}
      <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noreferrer" className={LINK}>
        Mapzen Terrain Tiles
      </a>
    </>
  ) : null

  return (
    <div className="hud-panel flex flex-col px-3 py-0 desk:py-1.5" onKeyDown={onKeyDown}>
      <p className={LINE}>
        {/* "Data:" from `sm` up: without it the row fits one 44 px line on a 320 px phone. */}
        <span className="max-sm:hidden">Data: </span>
        <a href="https://www.kontur.io/datasets/population-dataset/" target="_blank" rel="noreferrer" className={LINK}>
          Kontur Population
        </a>
        {manifest ? <span className="hidden sm:inline">{` (${manifest.dataDate})`}</span> : null} ·{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" className={LINK}>
          {manifest?.license ?? 'CC-BY 4.0'}
        </a>{' '}
        ·{' '}
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={aboutOpen}
          aria-controls="about-data"
          onClick={() => setAboutOpen((v) => !v)}
          className={`${HIT} gap-1 text-white/85 underline decoration-white/40 decoration-dotted underline-offset-2 hover:text-white`}
        >
          About the data
          <span aria-hidden="true" className="text-[9px] no-underline">
            {aboutOpen ? '▾' : '▸'}
          </span>
        </button>
      </p>
      {/* Always in the DOM (hidden when closed) so the button's aria-controls names a real node.
          After its button in the DOM — read and tabbed after it — but drawn above the credit line
          (`order-first`), so the panel grows upward and the button stays under the finger. Its
          height is capped and it scrolls: on a phone so the legend above it stays off the hero disc
          (390×844: the disc ends at 50 % + 38 vmin; the legend, 89 px, and this panel's closed row,
          46 px, sit below that), never below 4.5 rem of text; from `sm` up so the credits never
          climb into the search field. */}
      <div
        id="about-data"
        hidden={!aboutOpen}
        className="hud-scroll order-first mb-1 max-h-[max(4.5rem,calc(50vh-38vmin-10.5rem))] max-w-[20rem] space-y-1 overflow-y-auto overscroll-contain border-b border-white/10 pb-1 pt-1.5 text-[11px] leading-snug text-white/85 sm:max-h-[calc(100vh-9.5rem)] sm:text-[12px]"
      >
        <p>
          The numbers are a modelled estimate, not a census: Kontur Population{' '}
          {manifest?.dataDate ?? '2023-11-01'}, built from GHSL, Meta, Microsoft and OSM inputs.
          Settled cells only.
        </p>
        <p>
          Re-encoded from the original: re-projected to longitude/latitude, repacked for the
          browser, the {cellWidthLabel(5)} and {cellWidthLabel(7)} levels summed
          from finer cells.
        </p>
        {/* The keyboard route to the credit the search list shows (its link is out of the tab
            order). Not on phones: there the list's own link is a 44 px tap target, and this line's
            target would push the open panel up under the control rail (headless 390×844). */}
        <p className="hidden desk:block">
          Search results ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className={LINK}>
            OpenStreetMap contributors
          </a>
        </p>
        {/* The basemap's credit on a touch layout (its own line for a mouse from `sm` up, below). */}
        {basemapCredit ? <p className="desk:hidden">{basemapCredit}</p> : null}
      </div>
      {basemapCredit ? <p className={`${LINE} hidden desk:block`}>{basemapCredit}</p> : null}
    </div>
  )
}
