import { describe, expect, it } from 'vitest'

import { contact, routeTube, runAt } from '../../../../../src/services/bioView/pieces/tubeRoute.js'

describe('runAt', () => {
  const way = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: -300 },
  ]

  it('gives the way the stretch nearest a point runs', () => {
    expect(runAt(way, { x: 50, y: 2 })).toEqual({ vertical: false, reverse: false })
    expect(runAt(way, { x: 98, y: -150 })).toEqual({ vertical: true, reverse: true })
  })

  it('takes the longer stretch at a bend', () => {
    expect(runAt(way, { x: 100, y: 0 })).toEqual({ vertical: true, reverse: true })
  })
})

describe('routeTube', () => {
  const a = { x: 0, y: 0, width: 100, height: 100 }

  it('runs straight across where the two face each other', () => {
    expect(routeTube(a, { x: 300, y: 50, width: 100, height: 100 })).toEqual([
      { x: 100, y: 75 },
      { x: 300, y: 75 },
    ])
    expect(routeTube(a, { x: 20, y: 300, width: 100, height: 100 })).toEqual([
      { x: 60, y: 100 },
      { x: 60, y: 300 },
    ])
    expect(routeTube({ x: 300, y: 0, width: 100, height: 100 }, a)).toEqual([
      { x: 300, y: 50 },
      { x: 100, y: 50 },
    ])
  })

  it('bends once where they don’t, the bend inside neither', () => {
    const b = { x: 300, y: 300, width: 100, height: 100 }
    expect(routeTube(a, b)).toEqual([
      { x: 100, y: 50 },
      { x: 350, y: 50 },
      { x: 350, y: 300 },
    ])
    expect(routeTube(b, a)).toEqual([
      { x: 300, y: 350 },
      { x: 50, y: 350 },
      { x: 50, y: 100 },
    ])
  })

  it('goes through the bends it is given, square at each', () => {
    const b = { x: 300, y: 300, width: 100, height: 100 }
    const points = routeTube(a, b, [
      { x: 200, y: 50 },
      { x: 200, y: 350 },
    ])
    expect(points).toEqual([
      { x: 100, y: 50 },
      { x: 200, y: 50 },
      { x: 200, y: 350 },
      { x: 300, y: 350 },
    ])
    for (let i = 1; i < points.length; i++) {
      expect(points[i].x === points[i - 1].x || points[i].y === points[i - 1].y).toBe(true)
    }
  })
})

describe('contact', () => {
  const cell = { x: 0, y: 0, width: 600, height: 400 }
  const size = { width: 80, height: 40 }

  it('joins one inside another on its side facing the most of the outer one, running down across a top or bottom', () => {
    // Along the cell's top: open below.
    expect(contact(cell, { x: 100, y: 0, width: 200, height: 60 }, { size })).toEqual({
      x: 200,
      y: 60,
      size: { width: 40, height: 80 },
      vertical: true,
    })
    // Along its right side, either way round: open to its left.
    const right = { x: 520, y: 100, width: 80, height: 200 }
    expect(contact(right, cell, { size })).toEqual({ x: 520, y: 200, size })
    expect(contact(cell, right, { size })).toEqual({ x: 520, y: 200, size })
  })

  it('reaches no further into a thin inner one than across it', () => {
    expect(contact(cell, { x: 0, y: 100, width: 10, height: 200 }, { size })).toEqual({
      x: 10,
      y: 200,
      size: { width: 20, height: 40 },
    })
  })
})
