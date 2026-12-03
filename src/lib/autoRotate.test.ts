import { describe, expect, it } from 'vitest'
import { stopsAutoRotate, zoomNudge } from './autoRotate'
import { NUDGE_MS, NUDGE_ZOOM } from './flight'
import { planMoveKey } from './tierPlan'
import { MAX_ZOOM } from './camera'

const VIEW = { longitude: 10, latitude: 20, zoom: 3 }

describe('(c) what stops auto-rotate', () => {
  it('a drag and a wheel zoom alike — the interaction states deck.gl reports for them', () => {
    expect(stopsAutoRotate({ isDragging: true })).toBe(true) // drag (pan / rotate)
    expect(stopsAutoRotate({ isZooming: true, isPanning: true })).toBe(true) // wheel (smooth scroll-zoom), double-click
    expect(stopsAutoRotate({ isDragging: true, isPanning: true, isZooming: true })).toBe(true) // pinch
    // Nothing happening, or a gesture ending: no change.
    expect(stopsAutoRotate({})).toBe(false)
    expect(stopsAutoRotate({ isDragging: false, isZooming: false, isPanning: false })).toBe(false)
  })

  it('a zoom button / key nudge turns auto-rotate off with its flight', () => {
    const u = zoomNudge(VIEW, NUDGE_ZOOM, 7)
    expect(u).toEqual({
      autoRotate: false,
      flyTarget: { longitude: 10, latitude: 20, zoom: 3 + NUDGE_ZOOM, zoomOnly: true, id: 7, durationMs: NUDGE_MS },
    })
    expect(zoomNudge(VIEW, -NUDGE_ZOOM, 8)?.autoRotate).toBe(false)
    // Clamped to no change: nothing to do, rotation untouched.
    expect(zoomNudge({ ...VIEW, zoom: MAX_ZOOM }, NUDGE_ZOOM, 9)).toBeNull()
  })

  it('so the move key is non-null after a wheel zoom or a button zoom, as after a drag', () => {
    let autoRotate = true
    expect(planMoveKey(VIEW, null, autoRotate)).toBeNull()
    if (stopsAutoRotate({ isZooming: true, isPanning: true })) autoRotate = false
    expect(planMoveKey(VIEW, null, autoRotate)).not.toBeNull()

    const u = zoomNudge(VIEW, NUDGE_ZOOM, 1)!
    expect(planMoveKey(VIEW, u.flyTarget, u.autoRotate)).not.toBeNull()
  })
})
