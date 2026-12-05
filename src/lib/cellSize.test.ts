import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { cellWidthLabel, formatWidthKm } from './cellSize'
import { hexWidthKm } from './screenScale'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = resolve(SRC, '..')

describe('cell-size labels (true width across flats)', () => {
  it('names r4–r8 by their width: ≈ 45 km / 17 km / 6.5 km / 2.4 km / 0.9 km', () => {
    expect([4, 5, 6, 7, 8].map((r) => cellWidthLabel(r))).toEqual([
      '≈ 45 km',
      '≈ 17 km',
      '≈ 6.5 km',
      '≈ 2.4 km',
      '≈ 0.9 km',
    ])
    // …which is `hexWidthKm`, formatted — not a retyped table.
    for (const r of [4, 5, 6, 7, 8]) expect(cellWidthLabel(r)).toBe(formatWidthKm(hexWidthKm(r)))
  })

  it('two significant figures, at most one decimal, metres below 0.5 km, "≈" unless asked not to', () => {
    expect(formatWidthKm(119.6)).toBe('≈ 120 km')
    expect(formatWidthKm(9.96)).toBe('≈ 10 km')
    expect(formatWidthKm(0.5)).toBe('≈ 0.5 km')
    expect(formatWidthKm(0.3488)).toBe('≈ 350 m')
    expect(cellWidthLabel(6, { approx: false })).toBe('6.5 km')
    expect(cellWidthLabel(8, { approx: false })).toBe('0.9 km')
  })
})

/** Every non-test source file the app ships (`src/**` .ts / .tsx) plus `index.html`. */
function shippedSources(): string[] {
  const out: string[] = [join(ROOT, 'index.html')]
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name !== 'test') walk(p)
      } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p)
    }
  }
  walk(SRC)
  return out
}

/** The nominal sizes the UI used to print (Kontur's edge-length product names), and their use as labels. */
const STALE = [
  // The old tier names as literals, in copy or in comments.
  /\b(?:22 km|8\.5 km|400 m)\b/,
  // Any typed-in size naming cells, levels, blocks or tiers ("9 km cells", "the 1 km levels").
  /\b\d+(?:\.\d+)? ?(?:km|m) (?:and \d+(?:\.\d+)? ?(?:km|m) )?(?:cells?|levels?|blocks?|city blocks|tiers?|detail|tiles|hexagons?)\b/,
  // The manifest's `approxKm` handed to a formatter or interpolated into text.
  /\(\s*[\w?.]*approxKm\s*\)|\$\{[^}]*approxKm/,
  // …or rendered in JSX with a unit after it: `{entry.approxKm} km cells`.
  /\{[^}]*approxKm[^}]*\}(?:\s|&nbsp;|\u00a0|\{['"` ]*\})*(?:km|m)\b/,
]

/**
 * A size typed in as a bare literal — `'9 km'`, `"≈ 3 km"`, `<span>1 km</span>`, or a JSX text
 * line that is only a size — anywhere in CODE: a label that does not come from `cellWidthLabel`.
 * Applied to code only (see {@link codeOf}): a comment that quotes the formatter's own output
 * ("≈ 45 km" … "≈ 0.9 km" in `cellSize.ts`, "45 km" in `zoomLadder.ts`) documents the true
 * widths, it does not print them.
 */
const BARE = [
  /(['"`])\s*≈?\s*\d+(?:\.\d+)?\s?(?:km|m)\s*\1/,
  />\s*≈?\s*\d+(?:\.\d+)?\s?(?:km|m)\s*</,
  /^\s*≈?\s*\d+(?:\.\d+)?\s?(?:km|m)\s*$/,
]

/** A source line without its comments: '' for a comment line, else the line up to a `//` comment. */
function codeOf(line: string): string {
  const t = line.trim()
  if (/^(?:\*|\/\*|\/\/|\{\/\*)/.test(t)) return ''
  return line.replace(/\{?\/\*.*?\*\/\}?/g, '').replace(/(^|\s)\/\/.*$/, '')
}

/** The line names a cell size the scan forbids. */
const stale = (line: string): boolean => STALE.some((re) => re.test(line)) || BARE.some((re) => re.test(codeOf(line)))

describe('no nominal cell size left in the app', () => {
  it('the patterns catch the labels this replaced', () => {
    for (const old of [
      '22 km cells at globe scale down to 400 m city blocks',
      'the 9 km and 1 km levels summed from finer cells',
      'Keep zooming for 400 m blocks',
      '{cellSize(entry.approxKm)} cells',
      '`Streaming ${cellLabel(pendingTiles.approxKm)} tiles`',
      'label: cellLabel(b.approxKm),',
      '<span className="whitespace-nowrap">{entry.approxKm} km cells</span>',
      '{lod.approxKm}&nbsp;km',
      "const LABELS = ['22 km', '9 km', '3 km', '1 km', '400 m']",
      "label: '9 km',",
      'title="≈ 3 km"',
      '<span>9 km</span>',
      '          9 km',
      '{tier === 8 ? `1 km` : null}',
    ])
      expect(stale(old), old).toBe(true)
    for (const fine of [
      'a 0.92 km-wide hexagon, 12 px across',
      ' * metres below — 45.2 → "≈ 45 km", 6.46 → "≈ 6.5 km", 0.923 → "≈ 0.9 km", 0.349 → "≈ 350 m".',
      "  if (!isFinite(km2) || km2 <= 0) return '0 km²'",
      '{cellWidthLabel(entry.h3Res)} cells',
      'const x = 9 // km per degree, roughly',
      "const approxKm = lod.approxKm",
    ])
      expect(stale(fine), fine).toBe(false)
  })

  it('finds none in src/ (tests and fixtures aside) or index.html', () => {
    const hits: string[] = []
    for (const file of shippedSources()) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (stale(line)) hits.push(`${relative(ROOT, file)}:${i + 1}: ${line.trim()}`)
        })
    }
    expect(hits).toEqual([])
  })
})
