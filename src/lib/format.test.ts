import { describe, expect, it } from 'vitest'
import { formatArea } from './format'

describe('formatArea', () => {
  it('shows a cell area with precision that suits its size', () => {
    expect(formatArea(1350.4287)).toBe('1,350 km²')
    expect(formatArea(27.525)).toBe('27.5 km²')
    expect(formatArea(0.69326)).toBe('0.69 km²')
    expect(formatArea(0)).toBe('0 km²')
    expect(formatArea(NaN)).toBe('0 km²')
  })
})
