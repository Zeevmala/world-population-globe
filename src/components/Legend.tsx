import { cellWidthLabel } from '../lib/cellSize'
import { densityCssStops } from '../lib/colorRamp'
import { densityDomainMax } from '../lib/density'
import { legendPanelWidth } from '../lib/hudLayout'
import { formatLegendMax, legendTicks } from '../lib/legendTicks'
import { useGlobeStore } from '../store/useGlobeStore'

/**
 * The encoding's key. Tick *positions* come from the same `log1p` transform the columns use
 * (`lib/legendTicks.ts`), so a label sits exactly over the colour it names — the legend is a
 * readout of the encoding, not a redrawing of it. The domain's top is printed in the title
 * row rather than at the ramp's end, where it collided with "10k".
 */
export function Legend() {
  const manifest = useGlobeStore((s) => s.manifest)
  const activeLod = useGlobeStore((s) => s.activeLod)
  // The canvas fills the window, so its width is the viewport's (`hudLayout.ts` bounds a phone's legend by the rail).
  const width = legendPanelWidth(useGlobeStore((s) => s.canvas.width))

  const domainMax = densityDomainMax(manifest)
  const entry = manifest?.lods.find((l) => l.lod === activeLod)
  const ticks = legendTicks(domainMax)

  return (
    // A fixed width (`legendTicks.ts` `LEGEND_PANEL_PX`) the ramp spans, except on a phone too
    // narrow for it beside the control rail (`hudLayout.ts` `legendPanelWidth`: W − 80 there). The
    // title row wraps the cell-size label onto a second line when the narrower panel needs it.
    <figure className="hud-panel px-3 py-2" style={{ width }} aria-labelledby="legend-title">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3">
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
          <span className="whitespace-nowrap text-[11px] text-white/70" title="Width of a cell in the tier on screen">
            {cellWidthLabel(entry.h3Res)} cells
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
