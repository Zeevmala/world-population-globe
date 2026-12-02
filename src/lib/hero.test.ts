import { describe, expect, it } from 'vitest'
import { _GlobeViewport as GlobeViewport } from '@deck.gl/core'
import { MANIFEST } from '../test/fixtures'
import { limbRadiusPx } from './footprint'
import { HERO_CENTER, HERO_LIMB_SHARE, HERO_MAX_ZOOM, heroLimbRadius, heroZoom } from './hero'
import { wantedIndex } from './tierBands'

const lods = MANIFEST.lods
const ACCEPT = [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1300 },
]

/**
 * The disc the hero draws on this canvas: deck.gl's centre for the view, and the limb radius
 * (`footprint.test.ts` holds `limbRadiusPx` to the limb GlobeViewport projects, within 2 px).
 */
function deckDisc(canvas: { width: number; height: number }) {
  const zoom = heroZoom(canvas)
  const vp = new GlobeViewport({ ...canvas, ...HERO_CENTER, zoom })
  const r = limbRadiusPx(zoom, HERO_CENTER.latitude, canvas)
  const centre = vp.project([HERO_CENTER.longitude, HERO_CENTER.latitude])
  return { zoom, r, centre }
}

describe('the hero view', () => {
  it('fits the disc inside the canvas with at least 8 % margin, centred, on every accepted canvas', () => {
    for (const canvas of ACCEPT) {
      const { r, centre } = deckDisc(canvas)
      expect(centre[0]).toBeCloseTo(canvas.width / 2, 6)
      expect(centre[1]).toBeCloseTo(canvas.height / 2, 6)
      // Margin on each side of the disc, as a share of that canvas side.
      expect((canvas.width / 2 - r) / canvas.width).toBeGreaterThanOrEqual(0.08)
      expect((canvas.height / 2 - r) / canvas.height).toBeGreaterThanOrEqual(0.08)
      // …and the size the rule asks for (no zoom clamp on these canvases).
      expect(r).toBeCloseTo(heroLimbRadius(canvas), 6)
    }
  })

  // The owner's "Larger" phone hero (2026-12-02): no rail clearance, the disc's right edge
  // runs under the control rail — ≈ 296 px across on 390×844, where the rail rule gave 238.
  it('is 0.38 of the shorter side on every canvas, phones included — no rail clearance', () => {
    for (const canvas of ACCEPT.concat([{ width: 360, height: 740 }, { width: 844, height: 390 }, { width: 640, height: 800 }, { width: 768, height: 1024 }])) {
      expect(heroLimbRadius(canvas)).toBeCloseTo(HERO_LIMB_SHARE * Math.min(canvas.width, canvas.height), 9)
      expect(deckDisc(canvas).r).toBeCloseTo(heroLimbRadius(canvas), 6)
    }
    expect(2 * deckDisc({ width: 390, height: 844 }).r).toBeCloseTo(296.4, 1)
  })

  it('keeps the overview as the on-load tier on every accepted canvas, and at the clamp on any canvas', () => {
    for (const canvas of ACCEPT) {
      expect(lods[wantedIndex({ latitude: HERO_CENTER.latitude, zoom: heroZoom(canvas) }, canvas, lods)].lod).toBe('overview')
    }
    for (const canvas of [{ width: 3840, height: 2160 }, { width: 5120, height: 2880 }, { width: 7680, height: 4320 }, { width: 2160, height: 3840 }]) {
      const zoom = heroZoom(canvas)
      expect(zoom).toBeLessThanOrEqual(HERO_MAX_ZOOM)
      expect(lods[wantedIndex({ latitude: HERO_CENTER.latitude, zoom }, canvas, lods)].lod).toBe('overview')
    }
    // The clamp stays ≥ 0.2 zoom clear of the earliest the first finer tier can start.
    expect(HERO_MAX_ZOOM).toBeLessThanOrEqual(lods[1].minZoom + Math.log2(Math.cos((HERO_CENTER.latitude * Math.PI) / 180)) - 0.2)
  })

  it('solves the rule in closed form: ≈ 2.17 on 1280×800, ≈ 0.94 on 390×844', () => {
    expect(heroZoom({ width: 1280, height: 800 })).toBeCloseTo(2.17, 2)
    expect(heroZoom({ width: 390, height: 844 })).toBeCloseTo(0.94, 2)
    expect(heroZoom({ width: 1920, height: 1080 })).toBeCloseTo(2.6, 1)
    expect(heroZoom({ width: 2560, height: 1300 })).toBeCloseTo(2.87, 1)
  })

  it('is finite and at least MIN_ZOOM for a degenerate (0 × 0, mid-layout) canvas', () => {
    const z = heroZoom({ width: 0, height: 0 })
    expect(Number.isFinite(z)).toBe(true)
    expect(z).toBeGreaterThanOrEqual(-1)
  })
})
