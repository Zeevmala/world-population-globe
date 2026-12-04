import { describe, expect, it } from 'vitest'
import { COARSE_POINTER_QUERY, gestureHint } from './touchLayout'

describe('touch-layout copy', () => {
  it('the first-run cue says pinch on a touch layout and scroll with a mouse', () => {
    expect(gestureHint(true)).toBe('Drag to spin, pinch to zoom')
    expect(gestureHint(false)).toBe('Drag to spin, scroll to zoom')
    expect(gestureHint(true)).not.toMatch(/scroll/)
  })

  it('keys on the primary pointer, not the width', () => {
    expect(COARSE_POINTER_QUERY).toBe('(pointer: coarse)')
  })
})
