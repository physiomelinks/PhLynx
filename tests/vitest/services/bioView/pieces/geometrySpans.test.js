import { describe, expect, it } from 'vitest'

import { FACET_INSET } from '../../../../../src/services/bioView/metrics.js'
import {
  CELL_RADIUS,
  FOLD,
  fitCellRect,
  foldPocket,
  slotPositions,
} from '../../../../../src/services/bioView/geometry.js'

const rect = { x: 0, y: 0, width: 600, height: 300 }
const shape = {
  facets: [
    { id: 'left-half', label: 'Left half', edge: 'top', from: 0, to: 0.5 },
    { id: 'right-half', label: 'Right half', edge: 'top', from: 0.5, to: 1 },
  ],
}

describe('a span along part of its side', () => {
  it('has its slots in its own stretch', () => {
    const [left] = slotPositions(rect, 'left-half', 1, shape)
    const [right] = slotPositions(rect, 'right-half', 1, shape)
    expect(left.x).toBeLessThan(300)
    expect(right.x).toBeGreaterThan(300)
    expect(left.y).toBe(0)
  })

  it('needs its whole side long enough for its row to fit its stretch', () => {
    const narrow = { facets: [{ id: 'tip', label: 'Tip', edge: 'top', from: 0, to: 0.25 }] }
    const whole = { facets: [{ id: 'tip', label: 'Tip', edge: 'top' }] }
    const counts = { tip: 4 }
    expect(fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, counts, narrow).width).toBeGreaterThan(
      fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, counts, whole).width,
    )
  })
})

describe('a span along part of a side with a fold', () => {
  const cell = { x: 0, y: 0, width: 680, height: 580 }
  const fold = { id: 't', label: 'T', fold: 'top', at: 0.75 }
  const folded = (spans) => ({ facets: [...spans, fold] })
  const mouth = 0.75 * 680 - FOLD.width / 2 - FOLD.clearance

  it('has its slots where its microdomain is, as the dock’s stretch runs along the side', () => {
    const shape = folded([
      { id: 'md', label: 'MD', edge: 'top', from: 0, to: 0.3 },
      { id: 'rest', label: 'Rest', edge: 'top', from: 0.3, to: 1 },
    ])
    const slots = slotPositions(cell, 'md', 2, shape)
    for (const slot of slots) {
      expect(slot.x).toBeGreaterThan(0)
      expect(slot.x).toBeLessThan(0.3 * 680)
    }
    // The rest runs across the fold's mouth: its slots go in the longer part of it beside the mouth.
    for (const slot of slotPositions(cell, 'rest', 2, shape)) {
      expect(slot.x).toBeGreaterThan(0.3 * 680)
      expect(slot.x).toBeLessThan(mouth)
    }
  })

  it('leaves a whole folded side, and a side with no fold, as they were', () => {
    // One slot, in the middle of the side less the corners and what the fold takes from its far end.
    const reserve = CELL_RADIUS + FOLD.margin + FOLD.width + FOLD.clearance - FACET_INSET
    const [whole] = slotPositions(cell, 'top', 1, folded([{ id: 'top', label: 'Top', edge: 'top', from: 0, to: 1 }]))
    expect(whole.x).toBe((FACET_INSET + 680 - FACET_INSET - reserve) / 2)
    const [half] = slotPositions(rect, 'left-half', 1, shape)
    expect(half.x).toBe(FACET_INSET + (600 - 2 * FACET_INSET) / 4)
  })

  it('needs its side long enough for its row in its own stretch, and the mouth where it runs across it', () => {
    const counts = { md: 3 }
    const narrow = fitCellRect(cell, counts, folded([{ id: 'md', label: 'MD', edge: 'top', from: 0, to: 0.2 }]))
    const wider = fitCellRect(cell, counts, folded([{ id: 'md', label: 'MD', edge: 'top', from: 0, to: 0.4 }]))
    expect(narrow.width).toBeGreaterThan(wider.width)
    const across = fitCellRect(cell, counts, folded([{ id: 'md', label: 'MD', edge: 'top', from: 0.6, to: 1 }]))
    expect(across.width).toBeGreaterThan(wider.width)
  })
})

describe('a fold at a point along its side', () => {
  it('dips in there, kept clear of the corners', () => {
    expect(foldPocket(rect, { fold: 'top', at: 0.5 }).at).toBe(300)
    expect(foldPocket(rect, { fold: 'top', at: 0 }).at).toBe(CELL_RADIUS + FOLD.margin + FOLD.width / 2)
    expect(foldPocket(rect, { fold: 'top', at: 1 }).at).toBe(600 - CELL_RADIUS - FOLD.margin - FOLD.width / 2)
  })

  it('dips in near the far end without one, as a template’s fold does', () => {
    expect(foldPocket(rect, { fold: 'top' }).at).toBe(600 - CELL_RADIUS - FOLD.margin - FOLD.width / 2)
  })
})
