import { describe, expect, it } from 'vitest'

import { NO_POPULATION, cellAnnouncement, cellReadout } from './cellReadout'
import type { HoverInfo } from '../types'

const DELHI_R6: HoverInfo = {
  h3: '863da10a7ffffff',
  population: 1_234_567,
  lng: 77.21,
  lat: 28.61,
  approxKm: 3,
  areaKm2: 36.4321,
  density: 1_234_567 / 36.4321,
}

describe('cellReadout — the hover panel’s words', () => {
  it('formats people, density, exact area, place and the index', () => {
    expect(cellReadout(DELHI_R6)).toEqual({
      people: '1.2M people',
      density: '34k people per km²',
      area: '36.4 km² cell',
      place: '28.61° N, 77.21° E',
      h3: '863da10a7ffffff',
    })
  })
})

describe('cellAnnouncement — the keyboard read-out', () => {
  it('reads the panel’s strings as sentences, density first, no index', () => {
    expect(cellAnnouncement(DELHI_R6)).toBe('34k people per km². 1.2M people. 36.4 km² cell. 28.61° N, 77.21° E.')
  })
  it('has a sentence for nowhere', () => {
    expect(NO_POPULATION).toBe('No population here')
  })
})
