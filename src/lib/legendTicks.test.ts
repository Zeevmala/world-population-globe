import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { densityDomainMax } from './density'
import { legendPanelWidth } from './hudLayout'
import { LEGEND_PANEL_INSET_PX, LEGEND_PANEL_PX, LEGEND_RAMP_PX, formatLegendMax, formatTick, legendTicks } from './legendTicks'
import type { Manifest } from '../types'

const manifest = JSON.parse(
  readFileSync(new URL('../../public/data/manifest.json', import.meta.url), 'utf8'),
) as Manifest
const DOMAIN = densityDomainMax(manifest)

/** Legend label type: 11 px. */
const FONT_PX = 11
/**
 * Upper bound on one glyph's advance for the label alphabet (digits, "k") in the HUD's
 * sans stack: tabular digits are ~0.55 em in system-ui / Segoe UI / Noto Sans; 0.62 em
 * is a conservative ceiling, so a pass here leaves room for the real font.
 */
const GLYPH_EM = 0.62
/** Labels closer than this read as one. */
const MIN_GAP_PX = 2

/** Each label's [left, right] box on a ramp `width` px wide, as the Legend lays it out. */
function boxes(domainMax: number, width: number) {
  return legendTicks(domainMax).map((t) => {
    const w = t.label.length * GLYPH_EM * FONT_PX
    const x = (t.pct / 100) * width
    const left = t.align === 'start' ? x : x - w / 2
    return { label: t.label, left, right: left + w }
  })
}

describe('legend ticks', () => {
  it('labels 0 · 1 · 10 · 100 · 1k · 10k for the committed domain, the max not among them', () => {
    expect(legendTicks(DOMAIN).map((t) => t.label)).toEqual(['0', '1', '10', '100', '1k', '10k'])
    expect(formatTick(1)).toBe('1')
    expect(formatTick(10_000)).toBe('10k')
  })

  it('places each tick at its log1p position — the encoding, not an even spacing', () => {
    for (const t of legendTicks(DOMAIN)) {
      expect(t.pct).toBeCloseTo((Math.log1p(t.value) / Math.log1p(DOMAIN)) * 100, 9)
    }
    expect(legendTicks(DOMAIN)[0].pct).toBe(0)
  })

  it('prints the true maximum in the title row at whole-person precision', () => {
    expect(DOMAIN).toBeCloseTo(46438.78, 2)
    expect(formatLegendMax(DOMAIN)).toBe('46,439')
  })

  // The ramp spans the legend panel's inner width, and the panel is one fixed width at every
  // viewport, so the 1280 px and 390 px layouts share these boxes (the headless check of the
  // same item measures ramp and panel in the page, on both).
  it('spans the panel: a 296 px panel, a 270 px ramp, on a 1280 px desktop and a 360–390 px phone alike', () => {
    expect(LEGEND_PANEL_PX).toBe(296)
    expect(LEGEND_RAMP_PX).toBe(270)
    // The HUD's gutters: 12 px each side on a phone, 16 px from `sm` up.
    for (const viewport of [360, 390]) expect(LEGEND_PANEL_PX).toBeLessThanOrEqual(viewport - 2 * 12)
    expect(LEGEND_PANEL_PX).toBeLessThanOrEqual(1280 / 2 - 16)
  })

  it('no two label boxes overlap, and none leaves the ramp, for the committed domain', () => {
    const b = boxes(DOMAIN, LEGEND_RAMP_PX)
    for (let i = 1; i < b.length; i++) expect(b[i].left - b[i - 1].right).toBeGreaterThanOrEqual(MIN_GAP_PX)
    expect(b[0].left).toBeGreaterThanOrEqual(0)
    expect(b[b.length - 1].right).toBeLessThanOrEqual(LEGEND_RAMP_PX)
  })

  it('stays clear for any domain top from 20k to 200k people/km²', () => {
    for (let max = 20_000; max <= 200_000; max *= 1.05) {
      const b = boxes(max, LEGEND_RAMP_PX)
      for (let i = 1; i < b.length; i++) expect(b[i].left - b[i - 1].right, `${b[i].label} at max ${max}`).toBeGreaterThanOrEqual(MIN_GAP_PX)
      expect(b[b.length - 1].right).toBeLessThanOrEqual(LEGEND_RAMP_PX)
    }
  })

  it('stays clear on the narrower phone ramps the rail bounds the panel to (320 and 360 px)', () => {
    for (const viewport of [320, 360]) {
      const ramp = legendPanelWidth(viewport) - 2 * LEGEND_PANEL_INSET_PX
      const b = boxes(DOMAIN, ramp)
      for (let i = 1; i < b.length; i++) expect(b[i].left - b[i - 1].right, `${b[i].label} at ${viewport} px`).toBeGreaterThanOrEqual(MIN_GAP_PX)
      expect(b[b.length - 1].right).toBeLessThanOrEqual(ramp)
    }
  })

  it('draws nothing before the manifest gives a domain', () => {
    expect(legendTicks(0)).toEqual([])
  })
})
