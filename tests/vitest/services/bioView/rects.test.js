import { describe, expect, it } from 'vitest'
import {
  OUTWARD,
  between,
  bottomOf,
  boxOf,
  contains,
  grownBy,
  inwardFrom,
  isAcross,
  middleOf,
  nearestOnSegment,
  overlapArea,
  overlaps,
  rightOf,
  sideCoord,
  sideLine,
} from '../../../../src/services/bioView/rects.js'

const rect = { x: 10, y: 20, width: 100, height: 50 }

describe('rects', () => {
  it('gives the edges and middle of a rect', () => {
    expect(rightOf(rect)).toBe(110)
    expect(bottomOf(rect)).toBe(70)
    expect(middleOf(rect)).toEqual({ x: 60, y: 45 })
  })

  it('says top and bottom run across', () => {
    expect(isAcross('top')).toBe(true)
    expect(isAcross('bottom')).toBe(true)
    expect(isAcross('left')).toBe(false)
    expect(isAcross('right')).toBe(false)
  })

  it('holds a point on its edge', () => {
    expect(contains(rect, { x: 10, y: 20 })).toBe(true)
    expect(contains(rect, { x: 110, y: 70 })).toBe(true)
    expect(contains(rect, { x: 111, y: 70 })).toBe(false)
  })

  it('counts rects that only touch as not overlapping', () => {
    expect(overlaps(rect, { x: 110, y: 20, width: 10, height: 10 })).toBe(false)
    expect(overlaps(rect, { x: 109, y: 20, width: 10, height: 10 })).toBe(true)
  })

  it('counts rects within a gap of each other as overlapping', () => {
    const near = { x: 115, y: 20, width: 10, height: 10 }
    expect(overlaps(rect, near)).toBe(false)
    expect(overlaps(rect, near, 5)).toBe(false)
    expect(overlaps(rect, near, 6)).toBe(true)
  })

  it('gives the area two rects share', () => {
    expect(overlapArea(rect, { x: 100, y: 60, width: 20, height: 20 })).toBe(100)
    expect(overlapArea(rect, { x: 200, y: 0, width: 5, height: 5 })).toBe(0)
  })

  it('boxes some rects', () => {
    expect(boxOf([rect, { x: 0, y: 30, width: 5, height: 100 }])).toEqual({ x: 0, y: 20, width: 110, height: 110 })
  })

  it('grows a rect and shrinks it to nothing at most', () => {
    expect(grownBy(rect, 5)).toEqual({ x: 5, y: 15, width: 110, height: 60 })
    expect(grownBy(rect, -30)).toEqual({ x: 40, y: 50, width: 40, height: 0 })
  })

  it('boxes two corners in either order', () => {
    expect(between({ x: 5, y: 9 }, { x: 1, y: 2 })).toEqual({ x: 1, y: 2, width: 4, height: 7 })
  })

  it('gives where each side is and how far in a point is from it', () => {
    expect(['top', 'bottom', 'left', 'right'].map((side) => sideCoord(rect, side))).toEqual([20, 70, 10, 110])
    const point = { x: 30, y: 25 }
    expect(['top', 'bottom', 'left', 'right'].map((side) => inwardFrom(rect, side, point))).toEqual([5, 45, 20, 80])
    expect(inwardFrom(rect, 'top', { x: 30, y: 0 })).toBe(-20)
  })

  it('gives a stretch of a side as a line, pushed out or in', () => {
    expect(sideLine(rect, 'top', 0.5, 1)).toEqual([
      { x: 60, y: 20 },
      { x: 110, y: 20 },
    ])
    expect(sideLine(rect, 'right', 0, 1, -4)).toEqual([
      { x: 106, y: 20 },
      { x: 106, y: 70 },
    ])
    expect(sideLine(rect, 'bottom', 0, 0, 3)[0]).toEqual({ x: 10, y: 73 })
  })

  it('points out of each side', () => {
    expect(OUTWARD.top).toEqual({ x: 0, y: -1 })
    expect(OUTWARD.right).toEqual({ x: 1, y: 0 })
  })

  it('finds the nearest point on a segment, kept within its ends', () => {
    expect(nearestOnSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({
      t: 0.5,
      x: 5,
      y: 0,
      distance: 3,
    })
    expect(nearestOnSegment({ x: -4, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }).distance).toBe(5)
    expect(nearestOnSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 }).distance).toBe(5)
  })
})
