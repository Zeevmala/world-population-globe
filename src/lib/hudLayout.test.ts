import { describe, expect, it } from 'vitest'
import { PHONE_GUTTER_PX, RAIL_COLUMN_PX, legendPanelWidth, phoneColumnRight } from './hudLayout'
import { LEGEND_PANEL_INSET_PX, LEGEND_PANEL_PX } from './legendTicks'

/** The rail's panel on a phone: a 44 px button, `p-1` and a 1 px border each side. */
const RAIL_PANEL_PX = 44 + 2 * 4 + 2 * 1

describe('phone legend width, bounded by the rail (W − 12 − 56)', () => {
  it('is 296 px where that fits, W − 80 on narrower phones', () => {
    expect(legendPanelWidth(390)).toBe(LEGEND_PANEL_PX)
    expect(legendPanelWidth(376)).toBe(LEGEND_PANEL_PX)
    expect(legendPanelWidth(375)).toBe(295)
    expect(legendPanelWidth(360)).toBe(280)
    expect(legendPanelWidth(320)).toBe(240)
    // From `sm` up the rail is not beside it: the fixed panel, at every width.
    for (const w of [640, 844, 1024, 1280]) expect(legendPanelWidth(w)).toBe(LEGEND_PANEL_PX)
  })

  it('never reaches the rail on any phone from 280 to 639 px wide', () => {
    for (let w = 280; w < 640; w++) {
      const right = PHONE_GUTTER_PX + legendPanelWidth(w)
      const railLeft = w - PHONE_GUTTER_PX - RAIL_PANEL_PX
      expect(right, `${w} px`).toBeLessThanOrEqual(phoneColumnRight(w))
      expect(railLeft - right, `${w} px`).toBeGreaterThanOrEqual(RAIL_COLUMN_PX - RAIL_PANEL_PX)
    }
  })

  it('leaves the ramp room for its labels at 320 px (the label-overlap floor is a 190 px ramp)', () => {
    expect(legendPanelWidth(320) - 2 * LEGEND_PANEL_INSET_PX).toBeGreaterThanOrEqual(190)
  })
})
