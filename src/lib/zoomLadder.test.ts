import { describe, expect, it } from 'vitest'
import { MANIFEST } from '../test/fixtures'
import { MAX_ZOOM, MIN_ZOOM } from './camera'
import { bandsFor, ladderLabel, nominalBands } from './zoomLadder'

/** The ladder is `h-40` (160 CSS px) tall and its tier labels are 10 px text. */
const LADDER_PX = 160
const LABEL_PX = 10
/** The label column is `w-9` (36 CSS px); labels are right-aligned in it and never wrap. */
const LABEL_COLUMN_PX = 36
/**
 * Upper bounds on each glyph's advance (em) in the HUD's sans stack, semibold (the active
 * tier's label): tabular digits are ~0.55 em in system-ui / Segoe UI / Noto Sans, "." and
 * the space ~0.27, "k" ~0.5, "m" ~0.85. Ceilings, so a pass leaves room for the real font.
 */
const GLYPH_EM: Record<string, number> = { '.': 0.32, ' ': 0.32, k: 0.6, m: 0.95 }
const DIGIT_EM = 0.62
const labelPx = (s: string) => [...s].reduce((w, c) => w + (GLYPH_EM[c] ?? DIGIT_EM) * LABEL_PX, 0)

describe('bandsFor (the zoom ladder)', () => {
  const bands = bandsFor(nominalBands(MANIFEST.lods), MIN_ZOOM, MAX_ZOOM)

  it('shows all five tiers over the full −1 … 10 range, end to end', () => {
    expect(bands.map((b) => b.label)).toEqual(['45 km', '17 km', '6.5 km', '2.4 km', '0.9 km'])
    expect(bands[0].from).toBe(0)
    expect(bands[bands.length - 1].to).toBe(1)
    for (let i = 1; i < bands.length; i++) expect(bands[i].from).toBeCloseTo(bands[i - 1].to, 12)
  })

  it('places each band at its manifest zoom', () => {
    const span = MAX_ZOOM - MIN_ZOOM
    for (const b of bands.slice(1)) {
      const l = MANIFEST.lods.find((x) => x.lod === b.lod)!
      expect(b.from * span + MIN_ZOOM).toBeCloseTo(l.minZoom, 12)
    }
  })

  it('keeps the labels apart and every band a grabbable height', () => {
    const mids = bands.map((b) => ((b.from + b.to) / 2) * LADDER_PX)
    for (let i = 1; i < mids.length; i++) expect(mids[i] - mids[i - 1]).toBeGreaterThan(2 * LABEL_PX)
    // The narrowest band (r5 / mid / r7, 1.4 zoom levels each) is still > 14 px of rail.
    for (const b of bands) expect((b.to - b.from) * LADDER_PX).toBeGreaterThan(14)
  })

  it('drops bands outside the range and clips the rest', () => {
    const clipped = bandsFor(nominalBands(MANIFEST.lods), 4, 6)
    expect(clipped.map((b) => b.lod)).toEqual(['r5', 'mid'])
    expect(clipped[0].from).toBe(0)
    expect(clipped[1].to).toBe(1)
    expect(bandsFor(nominalBands(MANIFEST.lods), 3, 3)).toEqual([])
  })

  it('draws the bands it is given for the current view, the overview still from the bottom', () => {
    const span = MAX_ZOOM - MIN_ZOOM
    // Three synthetic shifts — a later-starting desktop canvas, a high-latitude view, a very large canvas.
    for (const shift of [0.5076, -1, 2.0166]) {
      const moved = bandsFor(
        nominalBands(MANIFEST.lods).map((b) => ({ ...b, from: b.from + shift, to: b.to + shift })),
        MIN_ZOOM,
        MAX_ZOOM,
      )
      expect(moved[0].lod).toBe('overview')
      expect(moved[0].from).toBe(0)
      for (const b of moved.slice(1)) {
        const l = MANIFEST.lods.find((x) => x.lod === b.lod)!
        expect(b.from * span + MIN_ZOOM).toBeCloseTo(l.minZoom + shift, 12)
      }
      for (let i = 1; i < moved.length; i++) expect(moved[i].from).toBeCloseTo(moved[i - 1].to, 12)
    }
    // On 3840×2160 at the equator r8 would start past zoom 10: the ladder does not offer it.
    expect(
      bandsFor(
        nominalBands(MANIFEST.lods).map((b) => ({ ...b, from: b.from + 2.0166, to: b.to + 2.0166 })),
        MIN_ZOOM,
        MAX_ZOOM,
      ).map((b) => b.lod),
    ).toEqual(['overview', 'r5', 'mid', 'r7'])
  })

  it('labels each tier by its true cell width, without the "≈"', () => {
    expect([4, 5, 6, 7, 8].map(ladderLabel)).toEqual(['45 km', '17 km', '6.5 km', '2.4 km', '0.9 km'])
  })

  it('fits every label in the 36 px label column', () => {
    for (const b of bands) expect(labelPx(b.label), b.label).toBeLessThanOrEqual(LABEL_COLUMN_PX)
  })
})
