import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { shownBasemap } from '../lib/basemap'
import { cellWidthLabel } from '../lib/cellSize'
import { useGlobeStore } from '../store/useGlobeStore'

const LINE = 'text-right text-[11px] leading-tight text-white/70'
/** 44 px hit area on phones (each link its own box), plain inline text from `sm` up. */
const HIT = 'inline-flex min-h-11 min-w-11 items-center justify-center sm:min-h-0 sm:min-w-0'
const LINK = `${HIT} underline decoration-white/40 underline-offset-2 hover:text-white`

/**
 * Credits and the data disclosure, on the HUD's one panel recipe (`.hud-panel`) so the
 * lines read over the brightest columns. The Kontur CC-BY credit renders unconditionally
 * (even before the manifest lands) — attribution that appears only after a successful fetch
 * is attribution that can go missing. While a textured basemap is on screen a second line
 * credits its source: the relief's DEMs (ETOPO1, NOAA; GMTED2010, USGS — public domain, both
 * ask to be credited — via the Mapzen-built AWS Terrain Tiles, whose attribution document asks
 * for "Mapzen"), or NASA Black Marble and GIBS (public-domain imagery; GIBS asks to be
 * acknowledged). On a phone every link is a 44 px target, so each credit keeps to one line there:
 * the release date (in the disclosure and the header) and the agencies (behind the links)
 * show from `sm` up, and the basemap's credit sits inside "About the data", so the closed panel
 * is one 44 px row. "About the data" discloses what the numbers are and what was changed from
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
    <div className="hud-panel px-3 py-0 sm:py-1.5" onKeyDown={onKeyDown}>
      {/* Always in the DOM (hidden when closed) so the button's aria-controls names a real node. */}
      <div
        id="about-data"
        hidden={!aboutOpen}
        className="mb-1 max-w-[20rem] space-y-1 border-b border-white/10 pb-1 pt-1.5 text-[11px] leading-snug text-white/85 sm:text-[12px]"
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
        <p className="hidden sm:block">
          Search results ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className={LINK}>
            OpenStreetMap contributors
          </a>
        </p>
        {/* The basemap's credit on a phone (its own line from `sm` up, below). */}
        {basemapCredit ? <p className="sm:hidden">{basemapCredit}</p> : null}
      </div>
      <p className={LINE}>
        Data:{' '}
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
      {basemapCredit ? <p className={`${LINE} hidden sm:block`}>{basemapCredit}</p> : null}
    </div>
  )
}
