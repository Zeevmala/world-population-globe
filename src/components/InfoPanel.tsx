import { useGlobeStore } from '../store/useGlobeStore'
import { formatArea, formatLat, formatLng, formatPop } from '../lib/format'
import { formatDensity } from '../lib/density'

export function InfoPanel() {
  const hover = useGlobeStore((s) => s.hover)
  if (!hover) return null

  return (
    <div className="hud-panel w-56 px-3 py-2">
      <div className="text-lg font-semibold text-white">{formatPop(hover.population)} people</div>
      {/* Density is the encoded quantity — the number that maps to this cell's colour and
          height — so it leads. Population over this cell's exact area (h3-js cellArea,
          lib/cellDensity.ts), and that area is shown — so no "≈": both numbers are the
          cell's own, not a resolution average. */}
      <div className="text-xs text-white/85">
        {formatDensity(hover.density)} people per km²
        <span className="text-white/70"> · {formatArea(hover.areaKm2)} cell</span>
      </div>
      <div className="mt-1 text-[11px] text-white/70">
        {formatLat(hover.lat)}, {formatLng(hover.lng)}
      </div>
      <div className="mt-0.5 font-mono text-[11px] text-white/70">{hover.h3}</div>
    </div>
  )
}
