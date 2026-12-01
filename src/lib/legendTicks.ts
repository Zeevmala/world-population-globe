/**
 * The legend's tick plan — pure, so Node can check where the labels land.
 *
 * Ticks sit on the decades 0 · 1 · 10 · 100 · 1k · 10k, at their true position on the
 * `log1p` ramp the encoding uses (`density.ts` `makeDensityNorm`), so a label names the
 * colour under it. The domain's top (the densest cell, `densityDomainMax`) is not a tick:
 * it sat 14 % of the ramp from "10k" and the two labels collided, so the legend prints it
 * in its title row instead ({@link formatLegendMax}).
 */

/** The ramp's width, CSS px — `Legend.tsx` draws it `w-56` at every viewport. */
export const LEGEND_RAMP_PX = 224

/** Decades that get a tick and a label. */
export const LEGEND_DECADES = [0, 1, 10, 100, 1_000, 10_000] as const

export interface LegendTick {
  value: number
  label: string
  /** Position along the ramp, 0–100 (% of its width). */
  pct: number
  /** How the label hangs off its tick: `start` at the ramp's left edge, else centred. */
  align: 'start' | 'center'
}

/** A decade as the legend prints it: "0", "1", "10", "100", "1k", "10k" — never "1.0". */
export function formatTick(d: number): string {
  return d >= 1000 ? `${d / 1000}k` : String(d)
}

/** The ticks for a density domain topping out at `domainMax` (people/km²). */
export function legendTicks(domainMax: number): LegendTick[] {
  const denom = Math.log1p(Math.max(0, domainMax))
  if (!(denom > 0)) return []
  return LEGEND_DECADES.filter((d) => d < domainMax).map((d) => ({
    value: d,
    label: formatTick(d),
    pct: (Math.log1p(d) / denom) * 100,
    align: d === 0 ? 'start' : 'center',
  }))
}

/**
 * The domain's top for the title row, rounded to a whole person per km² — "46,439" for the
 * manifest's 46,438.78. No "≈": it is the true maximum shown at display precision, as the
 * InfoPanel shows a cell's density.
 */
export function formatLegendMax(domainMax: number): string {
  return Math.round(domainMax).toLocaleString('en-US')
}
