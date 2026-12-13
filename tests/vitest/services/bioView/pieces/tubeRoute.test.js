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

  it('joins one inside another across its side facing the most of the outer one, down across a top or bottom', () => {
    // Along the cell's top: across its bottom, the way from the cell into it up.
    expect(contact(cell, { x: 100, y: 0, width: 200, height: 60 }, { size })).toEqual({
      x: 200,
      y: 60,
      size: { width: 80, height: 40 },
      vertical: true,
      nested: true,
      reverse: true,
    })
    // Along its right side: across its left, the way out of it left, and into it right.
    const right = { x: 520, y: 100, width: 80, height: 200 }
    expect(contact(right, cell, { size })).toEqual({ x: 520, y: 200, size, nested: true, reverse: true })
    expect(contact(cell, right, { size })).toEqual({ x: 520, y: 200, size, nested: true })
  })

  it('reaches out no further than the room there is, and in no further than short of the inner one’s far side', () => {
    const outer = { x: 0, y: 90, width: 130, height: 220 }
    expect(contact({ x: 0, y: 100, width: 100, height: 200 }, outer, { size })).toEqual({
      x: 95,
      y: 200,
      size: { width: 70, height: 40 },
      nested: true,
    })
    // A thin one along the cell's left side: in only as far as 16 short of the membrane there.
    expect(contact({ x: 0, y: 100, width: 30, height: 200 }, cell, { size })).toEqual({
      x: 43,
      y: 200,
      size: { width: 54, height: 40 },
      nested: true,
    })
  })

  // Along the cell's bottom, near its right: more room to its left than above it.
  const bottomRight = { x: 400, y: 320, width: 160, height: 80 }

  it('joins one inside another across its open side, where it has room there, before its roomiest', () => {
    // With no open side given, across its left, the roomiest.
    expect(contact(cell, bottomRight, { size })).toEqual({ x: 400, y: 360, size, nested: true })
    // Down across its top from the cell above it, so the joint is named above.
    expect(contact(cell, bottomRight, { size, open: 'top' })).toEqual({
      x: 480,
      y: 320,
      size,
      vertical: true,
      nameAbove: true,
      nested: true,
    })
  })

  it('stops short of what the inner one keeps clear, as its name, where that lies across its way', () => {
    const name = { x: 400, y: 342, width: 120, height: 36 }
    // In 22 to the name, less 6 clear of it: 16 in, 20 out.
    expect(contact(cell, bottomRight, { size, open: 'top', keepOut: [name] })).toMatchObject({
      y: 320 - (20 - 16) / 2,
      size: { width: 80, height: 36 },
    })
    // A name off to one side doesn't shorten it.
    const aside = { ...name, x: 400, width: 30 }
    expect(contact(cell, bottomRight, { size, open: 'top', keepOut: [aside] }).size).toEqual(size)
  })
})
