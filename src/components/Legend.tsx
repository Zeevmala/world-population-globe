import { densityCssStops } from '../lib/colorRamp'
import { densityDomainMax } from '../lib/density'
import { LEGEND_PANEL_PX, formatLegendMax, legendTicks } from '../lib/legendTicks'
import { useGlobeStore } from '../store/useGlobeStore'

/** Human cell size for a tier, e.g. "22 km" / "400 m". */
function cellSize(approxKm: number): string {
  return approxKm >= 1 ? `${Math.round(approxKm)} km` : `${Math.round(approxKm * 1000)} m`
}

/**
 * The encoding's key. Tick *positions* come from the same `log1p` transform the columns use
 * (`lib/legendTicks.ts`), so a label sits exactly over the colour it names — the legend is a
 * readout of the encoding, not a redrawing of it. The domain's top is printed in the title
 * row rather than at the ramp's end, where it collided with "10k".
 */
export function Legend() {
  const manifest = useGlobeStore((s) => s.manifest)
  const activeLod = useGlobeStore((s) => s.activeLod)

  const domainMax = densityDomainMax(manifest)
  const entry = manifest?.lods.find((l) => l.lod === activeLod)
  const ticks = legendTicks(domainMax)

  return (
    // A fixed width (`legendTicks.ts` `LEGEND_PANEL_PX`) the ramp spans, at every viewport.
    <figure className="hud-panel px-3 py-2" style={{ width: LEGEND_PANEL_PX }} aria-labelledby="legend-title">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <figcaption id="legend-title" className="text-[11px] font-medium text-white/85">
          People per km²
          {domainMax > 0 && (
            <span className="font-normal text-white/70">
              {' · max '}
              <span className="tabular-nums">{formatLegendMax(domainMax)}</span>
            </span>
          )}
        </figcaption>
        {entry && (
          <span className="text-[11px] text-white/70" title="Cell size of the tier on screen">
            {cellSize(entry.approxKm)} cells
          </span>
        )}
      </div>

      <div
        className="h-2.5 w-full rounded-sm"
        style={{ background: `linear-gradient(90deg, ${densityCssStops()})` }}
        aria-hidden="true"
      />

      {/* Ticks hang below the ramp, on the panel, so they read on its dark end as on its
          bright one; labels sit at the same true positions. */}
      <div className="relative h-1 w-full" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t.value} className="absolute top-0 h-1 w-px bg-white/70" style={{ left: `${t.pct}%` }} />
        ))}
      </div>
      <ul className="relative mt-0.5 h-3.5 w-full text-[11px] leading-none text-white/70" aria-label="Scale ticks, people per km²">
        {ticks.map((t) => (
          <li
            key={t.value}
            data-legend-tick
            className={`absolute tabular-nums ${t.align === 'center' ? '-translate-x-1/2' : ''}`}
            style={{ left: `${t.pct}%` }}
          >
            {t.label}
          </li>
        ))}
      </ul>

      <p className="mt-0.5 text-[11px] text-white/70">log scale · height and colour · heights exaggerated</p>
    </figure>
  )
}
