/**
 * Every HUD text style is legible over the brightest data: WCAG 2 contrast of each text
 * colour the HUD declares, on the surface it sits on (its own `bg-*`, else its component's
 * `.hud-panel`, else the data — `resolvePairs` in measures/ui.mjs, whose limits docs/evals.md
 * states), composited over the Inferno ramp's top colour, `inferno(1)` (the worst case for
 * light text). AA for normal text is 4.5:1; small HUD labels get no large-text allowance.
 */
import { describe, expect, it } from 'vitest'
import { inferno } from '../../src/lib/colorRamp.ts'
import { hudPairs } from './measures/ui.mjs'

describe('HUD text contrast over the ramp\'s brightest colour', () => {
  const [r, g, b] = inferno(1)
  const pairs = hudPairs([r / 255, g / 255, b / 255, 1])

  it('reads every component, Attribution included, on a panel — none on the bare data', () => {
    expect(pairs.length).toBeGreaterThan(40)
    expect(pairs.filter((p) => p.surface.startsWith('the data'))).toEqual([])
    for (const file of ['Attribution', 'Legend', 'InfoPanel', 'Search']) {
      expect(pairs.some((p) => p.where.endsWith(`${file}.tsx`))).toBe(true)
    }
  })

  it('all pairs are ≥ 4.5:1', () => {
    const below = pairs.filter((p) => p.ratio < 4.5).map((p) => `${p.where}: ${p.text} on ${p.surface} ${p.ratio.toFixed(2)}:1`)
    expect(below).toEqual([])
  })
})
