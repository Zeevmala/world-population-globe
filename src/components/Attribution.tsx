import { shownBasemap } from '../lib/basemap'
import { useGlobeStore } from '../store/useGlobeStore'

const LINE = 'text-[10px] leading-tight text-white/60 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] sm:text-[11px]'
const LINK = 'underline decoration-white/30 underline-offset-2 hover:text-white/90'

/**
 * Kontur CC-BY credit. Rendered unconditionally (even before the manifest lands) —
 * attribution that appears only after a successful fetch is attribution that can go
 * missing. No panel: it reads as a map credit line, with a shadow so it survives over
 * bright columns. While a textured basemap is on screen a second line credits its source: the
 * relief's DEMs (ETOPO1, NOAA; GMTED2010, USGS — public domain, both ask to be credited — via
 * the Mapzen-built AWS Terrain Tiles, whose attribution document asks for "Mapzen"), or NASA
 * Black Marble and GIBS (public-domain imagery; GIBS asks to be acknowledged).
 */
export function Attribution() {
  const manifest = useGlobeStore((s) => s.manifest)
  const shown = useGlobeStore((s) => shownBasemap(s.basemap))
  const night = shown === 'night'

  return (
    <>
      <p className={LINE}>
        Data:{' '}
        <a href="https://www.kontur.io/datasets/population-dataset/" target="_blank" rel="noreferrer" className={LINK}>
          Kontur Population
        </a>
        {manifest ? ` (${manifest.dataDate})` : ''} ·{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer" className={LINK}>
          {manifest?.license ?? 'CC-BY 4.0'}
        </a>
      </p>
      {night ? (
        <p className={`${LINE} mt-0.5 text-right`}>
          Night lights:{' '}
          <a href="https://blackmarble.gsfc.nasa.gov/" target="_blank" rel="noreferrer" className={LINK}>
            NASA Black Marble
          </a>{' '}
          (VIIRS 2016) via{' '}
          <a href="https://earthdata.nasa.gov/gibs" target="_blank" rel="noreferrer" className={LINK}>
            NASA GIBS
          </a>
        </p>
      ) : null}
      {shown === 'relief' ? (
        <p className={`${LINE} mt-0.5 text-right`}>
          Relief:{' '}
          <a href="https://www.ncei.noaa.gov/products/etopo-global-relief-model" target="_blank" rel="noreferrer" className={LINK}>
            ETOPO1
          </a>{' '}
          (NOAA) ·{' '}
          <a href="https://www.usgs.gov/coastal-changes-and-impacts/gmted2010" target="_blank" rel="noreferrer" className={LINK}>
            GMTED2010
          </a>{' '}
          (USGS) via{' '}
          <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noreferrer" className={LINK}>
            Mapzen Terrain Tiles
          </a>
        </p>
      ) : null}
    </>
  )
}
