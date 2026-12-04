import { useGlobeStore } from '../store/useGlobeStore'
import { cellReadout } from '../lib/cellReadout'

export function InfoPanel() {
  const hover = useGlobeStore((s) => s.hover)
  if (!hover) return null
  // The same words the keyboard announcement reads out (`lib/cellReadout.ts`).
  const r = cellReadout(hover)

  return (
    <div className="hud-panel w-56 px-3 py-2">
      <div className="text-lg font-semibold text-white">{r.people}</div>
      {/* Density is the encoded quantity — the number that maps to this cell's colour and
          height — so it leads. Population over this cell's exact area (h3-js cellArea,
          lib/cellDensity.ts), and that area is shown — so no "≈": both numbers are the
          cell's own, not a resolution average. */}
      <div className="text-xs text-white/85">
        {r.density}
        <span className="text-white/70"> · {r.area}</span>
      </div>
      <div className="mt-1 text-[11px] text-white/70">{r.place}</div>
      <div className="mt-0.5 font-mono text-[11px] text-white/70">{r.h3}</div>
    </div>
  )
}
