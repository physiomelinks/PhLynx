import { describe, expect, it } from 'vitest'

import { EMPTY_SPAN, FOLD } from '../../../../../src/services/bioView/geometry.js'
import { getBuiltInPieceTemplate } from '../../../../../src/services/bioView/pieces/builtInTemplates.js'
import { validatePieces } from '../../../../../src/services/bioView/pieces/model.js'
import { foldMouths, leastStretch, overlapsAny } from '../../../../../src/services/bioView/pieces/stretches.js'

const cardiomyocyte = validatePieces(getBuiltInPieceTemplate('cardiomyocyte').pieces).pieces
const rect = { x: 0, y: 0, width: 680, height: 580 }
const half = FOLD.width / 2 + FOLD.clearance

describe('foldMouths', () => {
  it('gives the stretch round a fold’s mouth, rounded outwards', () => {
    const [mouth] = foldMouths(cardiomyocyte, 'sarcolemma', 'top', rect)
    expect(mouth.from).toBe(Math.floor(((0.75 * 680 - half) / 680) * 1000) / 1000)
    expect(mouth.to).toBe(Math.ceil(((0.75 * 680 + half) / 680) * 1000) / 1000)
    expect(mouth.from).toBeLessThan(0.75)
    expect(mouth.to).toBeGreaterThan(0.75)
  })

  it('gives none for a side with no fold, and one for a fold as dropped where it is said to be', () => {
    expect(foldMouths(cardiomyocyte, 'sarcolemma', 'bottom', rect)).toEqual([])
    const [mouth] = foldMouths(cardiomyocyte, 'sarcolemma', 'bottom', rect, { at: 0.5 })
    expect((mouth.from + mouth.to) / 2).toBeCloseTo(0.5, 2)
  })

  it('keeps clear of the corners as the fold does', () => {
    const [mouth] = foldMouths(cardiomyocyte, 'sarcolemma', 'top', rect, { at: 0.99 })
    expect(mouth.to).toBeLessThan(1)
  })
})

describe('leastStretch', () => {
  it('is an empty span’s room, as a share of the side', () => {
    expect(leastStretch(rect, 'top')).toBeCloseTo(EMPTY_SPAN / 680)
    expect(leastStretch(rect, 'left')).toBeCloseTo(EMPTY_SPAN / 580)
    expect(leastStretch({ width: 10, height: 10 }, 'top')).toBe(1)
  })
})

describe('overlapsAny', () => {
  it('counts an overlap, not stretches that touch', () => {
    expect(overlapsAny({ from: 0.2, to: 0.4 }, [{ from: 0.4, to: 0.6 }])).toBe(false)
    expect(overlapsAny({ from: 0.2, to: 0.41 }, [{ from: 0.4, to: 0.6 }])).toBe(true)
  })
})
