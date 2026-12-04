import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BASEMAP_MAX_LUMINANCE,
  BASEMAP_TEXTURES,
  INFERNO_MID_LUMINANCE,
  INITIAL_BASEMAP,
  LAND_LINE_FADE,
  basemapPlan,
  basemapReducer,
  basemapTextureFor,
  landLineOpacity,
  relativeLuminance,
  shownBasemap,
} from './basemap'
import type { BasemapEvent, BasemapState, BasemapTextureKind } from './basemap'
import { RAMP_FLOOR, densityColor, inferno } from './colorRamp'

const ROOT = join(__dirname, '..', '..')
const run = (events: BasemapEvent[], from: BasemapState = INITIAL_BASEMAP) => events.reduce(basemapReducer, from)
const TOGGLE: BasemapEvent = { type: 'toggle' }
const PAINTED: BasemapEvent = { type: 'painted' }
const loaded = (texture: BasemapTextureKind): BasemapEvent => ({ type: 'loaded', texture })
const failed = (texture: BasemapTextureKind): BasemapEvent => ({ type: 'failed', texture, message: 'nope' })
/** Relief held, as after a normal start. */
const RELIEF_UP = run([PAINTED, loaded('relief')])

describe('basemapReducer — relief by default, the night toggle, the texture loads', () => {
  it('starts wanting relief, nothing fetched, the flat placeholder shown', () => {
    expect(INITIAL_BASEMAP).toEqual({ want: 'relief', relief: 'idle', night: 'idle', painted: false, error: null })
    expect(shownBasemap(INITIAL_BASEMAP)).toBe('flat')
  })

  it('the relief fetch starts only once the overview has painted, and shows once held', () => {
    const painted = run([PAINTED])
    expect(painted).toEqual({ want: 'relief', relief: 'loading', night: 'idle', painted: true, error: null })
    expect(shownBasemap(painted)).toBe('flat')
    expect(RELIEF_UP.relief).toBe('ready')
    expect(shownBasemap(RELIEF_UP)).toBe('relief')
    expect(basemapReducer(painted, PAINTED)).toBe(painted) // a second paint changes nothing
  })

  it('a relief failure leaves the flat basemap, silently; the night toggle and back retries it', () => {
    const down = run([PAINTED, failed('relief')])
    expect(down).toEqual({ want: 'relief', relief: 'failed', night: 'idle', painted: true, error: null })
    expect(shownBasemap(down)).toBe('flat')
    const night = basemapReducer(down, TOGGLE)
    expect(night).toMatchObject({ want: 'night', night: 'loading', relief: 'failed' })
    expect(shownBasemap(night)).toBe('flat')
    const back = basemapReducer(night, TOGGLE)
    expect(back).toMatchObject({ want: 'relief', relief: 'loading', night: 'loading', error: null })
    expect(shownBasemap(basemapReducer(back, loaded('relief')))).toBe('relief')
  })

  it('relief → night: the relief stays on screen while the night texture loads, then night shows', () => {
    const loading = basemapReducer(RELIEF_UP, TOGGLE)
    expect(loading).toMatchObject({ want: 'night', relief: 'ready', night: 'loading' })
    expect(shownBasemap(loading)).toBe('relief')
    const night = basemapReducer(loading, loaded('night'))
    expect(shownBasemap(night)).toBe('night')
  })

  it('night → relief → night again after both loads costs no request (both stay ready)', () => {
    const s = run([TOGGLE, loaded('night'), TOGGLE], RELIEF_UP)
    expect(s).toMatchObject({ want: 'relief', relief: 'ready', night: 'ready' })
    expect(shownBasemap(s)).toBe('relief')
    const again = basemapReducer(s, TOGGLE)
    expect(again).toMatchObject({ relief: 'ready', night: 'ready' })
    expect(shownBasemap(again)).toBe('night')
  })

  it('off while the night texture loads lets it finish without showing it; on again does not restart it', () => {
    const off = run([TOGGLE, TOGGLE], RELIEF_UP)
    expect(off).toMatchObject({ want: 'relief', night: 'loading' })
    expect(basemapReducer(off, TOGGLE).night).toBe('loading')
    const landed = basemapReducer(off, loaded('night'))
    expect(shownBasemap(landed)).toBe('relief')
    expect(landed.night).toBe('ready')
  })

  it('a night failure while wanted un-presses the toggle back to relief with a message; the next "on" retries', () => {
    const down = run([TOGGLE, failed('night')], RELIEF_UP)
    expect(down).toEqual({ want: 'relief', relief: 'ready', night: 'failed', painted: true, error: 'nope' })
    expect(shownBasemap(down)).toBe('relief')
    const retry = basemapReducer(down, TOGGLE)
    expect(retry).toMatchObject({ want: 'night', night: 'loading', error: null })
  })

  it('a night failure while relief has not loaded falls back to fetching the relief', () => {
    // Toggled before the first paint: night is fetched at the paint, relief is not.
    const early = run([TOGGLE, PAINTED])
    expect(early).toMatchObject({ want: 'night', relief: 'idle', night: 'loading' })
    const down = basemapReducer(early, failed('night'))
    expect(down).toMatchObject({ want: 'relief', relief: 'loading', night: 'failed', error: 'nope' })
    expect(shownBasemap(down)).toBe('flat')
  })

  it('a toggle before the overview has painted fetches nothing until it has', () => {
    const early = run([TOGGLE])
    expect(early).toEqual({ want: 'night', relief: 'idle', night: 'idle', painted: false, error: null })
    expect(run([TOGGLE, TOGGLE])).toEqual(INITIAL_BASEMAP)
  })

  it('a night failure after the user switched back is recorded silently', () => {
    expect(run([TOGGLE, TOGGLE, failed('night')], RELIEF_UP)).toMatchObject({ want: 'relief', night: 'failed', error: null })
  })

  it('switching dismisses a failure message', () => {
    const down = run([TOGGLE, failed('night')], RELIEF_UP)
    expect(basemapReducer(down, TOGGLE).error).toBeNull()
  })

  it('ignores stale load results (same object back, so the store does not re-render)', () => {
    expect(basemapReducer(RELIEF_UP, loaded('relief'))).toBe(RELIEF_UP)
    expect(basemapReducer(RELIEF_UP, failed('relief'))).toBe(RELIEF_UP)
    expect(basemapReducer(RELIEF_UP, loaded('night'))).toBe(RELIEF_UP)
    expect(basemapReducer(INITIAL_BASEMAP, loaded('relief'))).toBe(INITIAL_BASEMAP)
  })
})

describe('basemapPlan — which basemap layers draw', () => {
  it('flat is the pre-relief stack: sphere + land fill + outline, no bitmap', () => {
    expect(basemapPlan('flat')).toEqual({ sphere: true, landFill: true, landLine: true, bitmap: null })
  })

  it('relief replaces the sphere and the land fill; the outline stays', () => {
    expect(basemapPlan('relief')).toEqual({ sphere: false, landFill: false, landLine: true, bitmap: 'relief' })
  })

  it('night replaces all of them — the land would cover the lights', () => {
    expect(basemapPlan('night')).toEqual({ sphere: false, landFill: false, landLine: false, bitmap: 'night' })
  })

  it('only the bitmap shown is in the stack', () => {
    for (const mode of ['flat', 'relief', 'night'] as const) {
      const { bitmap } = basemapPlan(mode)
      expect(bitmap === null ? 'flat' : bitmap).toBe(mode)
    }
  })
})

describe('landLineOpacity — the outline fades out over the relief between zoom 6 and 7', () => {
  it('is 1 up to zoom 6, 0 from zoom 7, linear between', () => {
    expect(LAND_LINE_FADE).toEqual([6, 7])
    expect(landLineOpacity('relief', 1.3)).toBe(1)
    expect(landLineOpacity('relief', 6)).toBe(1)
    expect(landLineOpacity('relief', 6.5)).toBeCloseTo(0.5, 12)
    expect(landLineOpacity('relief', 7)).toBe(0)
    expect(landLineOpacity('relief', 11)).toBe(0)
  })

  it('does not fade on the flat basemap, where the outline is the coast', () => {
    expect(landLineOpacity('flat', 11)).toBe(1)
  })
})

describe('basemapTextureFor — fits MAX_TEXTURE_SIZE', () => {
  it('takes the 4096×2048 file where it fits, the 2048×1024 one at WebGL 2’s minimum', () => {
    for (const kind of ['relief', 'night'] as const) {
      expect(basemapTextureFor(kind, 16384).width).toBe(4096)
      expect(basemapTextureFor(kind, 4096).width).toBe(4096)
      expect(basemapTextureFor(kind, 4095).width).toBe(2048)
      expect(basemapTextureFor(kind, 1024).width).toBe(2048) // below WebGL 2's floor: the smallest file
    }
    expect(basemapTextureFor('night', 2048)).toEqual({ path: 'basemap/black-marble-2048.jpg', width: 2048, height: 1024 })
    expect(basemapTextureFor('relief', 2048)).toEqual({ path: 'basemap/relief-2048.jpg', width: 2048, height: 1024 })
  })

  it('every texture is committed, within its size budget, with the JPEG dimensions it claims', () => {
    const budget: Record<BasemapTextureKind, number> = { night: 2 * 1024 * 1024, relief: 1024 * 1024 }
    for (const kind of ['relief', 'night'] as const) {
      for (const t of BASEMAP_TEXTURES[kind]) {
        const file = join(ROOT, 'public', t.path)
        expect(statSync(file).size).toBeLessThanOrEqual(budget[kind])
        // Baseline or progressive JPEG start-of-frame marker: height then width, big-endian.
        const bytes = readFileSync(file)
        let i = 2
        let size: [number, number] | null = null
        while (i < bytes.length && !size) {
          const marker = bytes[i + 1]
          const len = bytes.readUInt16BE(i + 2)
          if (marker === 0xc0 || marker === 0xc2) size = [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)]
          i += 2 + len
        }
        expect(size).toEqual([t.width, t.height])
      }
    }
  })
})

describe('INFERNO_MID_LUMINANCE — the data > basemap bound', () => {
  it('is the relative luminance of inferno(0.5) = (186, 57, 83)', () => {
    expect(inferno(0.5)).toEqual([186, 57, 83])
    expect(INFERNO_MID_LUMINANCE).toBeCloseTo(0.1399, 4)
  })

  it('relativeLuminance is WCAG’s: black 0, white 1, sRGB mid-grey 0.2140', () => {
    expect(relativeLuminance([0, 0, 0])).toBe(0)
    expect(relativeLuminance([255, 255, 255])).toBeCloseTo(1, 12)
    expect(relativeLuminance([128, 128, 128])).toBeCloseTo(0.2159, 4)
  })

  it('is the bound the encode script holds the texture to', () => {
    const script = readFileSync(join(ROOT, 'scripts', 'texture', 'encode_black_marble.py'), 'utf8')
    const m = script.match(/^INFERNO_MID = \((\d+), (\d+), (\d+)\)/m)
    expect(m?.slice(1).map(Number)).toEqual(inferno(0.5))
  })

  it('the relief texture is held far under it, at the default basemap ceiling (encode_relief.py MAX_Y, P999_Y)', () => {
    const script = readFileSync(join(ROOT, 'scripts', 'texture', 'encode_relief.py'), 'utf8')
    const m = script.match(/^MAX_Y, P999_Y = ([\d.]+), ([\d.]+)$/m)
    const [max, p999] = (m?.slice(1) ?? []).map(Number)
    // One shared number: the ceiling the encoder asserts is the one the columns' floor derives from.
    expect(max).toBe(BASEMAP_MAX_LUMINANCE)
    expect(max).toBeLessThanOrEqual(0.05) // the owner's bound: louder, never past 0.050
    expect(p999).toBeLessThanOrEqual(max)
    expect(max).toBeLessThan(INFERNO_MID_LUMINANCE / 2)
  })

  it('the flat placeholder (ocean, land fill, outline) is under the same ceiling, so the floor holds on it too', () => {
    const src = readFileSync(join(ROOT, 'src', 'layers', 'useGlobeLayers.ts'), 'utf8')
    for (const name of ['OCEAN', 'LAND_FILL', 'LAND_LINE']) {
      const m = src.match(new RegExp(`const ${name}: Color = \\[(\\d+), (\\d+), (\\d+)\\]`))
      expect(m, name).not.toBeNull()
      const rgb = m!.slice(1, 4).map(Number) as [number, number, number]
      expect(relativeLuminance(rgb)).toBeLessThan(BASEMAP_MAX_LUMINANCE)
      expect(relativeLuminance(densityColor(0))).toBeGreaterThan(relativeLuminance(rgb))
    }
    expect(RAMP_FLOOR).toBeGreaterThan(0)
  })

})
