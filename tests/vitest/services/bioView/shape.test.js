import { Position } from '@vue-flow/core'
import { describe, expect, it } from 'vitest'

import { fitCellRect, proteinPlacement, slotPositions } from '../../../../src/services/bioView/geometry.js'
import { FACET_INSET, SYMBOL_WIDTH, MIN_CELL, SLOT_PITCH } from '../../../../src/services/bioView/metrics.js'
import { EPITHELIAL_SHAPE, shapeOf } from '../../../../src/services/bioView/shape.js'

/** A cell with membrane only along its top and bottom. */
const SLAB = shapeOf({
  id: 'slab',
  label: 'Slab',
  facets: [
    { id: 'outer', label: 'Outer', edge: 'top' },
    { id: 'inner', label: 'Inner', edge: 'bottom', site: false },
  ],
})

const rect = { x: 0, y: 0, width: 400, height: 300 }

describe('cell shapes', () => {
  it('gives the epithelial shape the cells modules own are drawn with', () => {
    expect(EPITHELIAL_SHAPE.facets.map(({ id, edge, group }) => ({ id, edge, group }))).toEqual([
      { id: 'apical', edge: 'top', group: undefined },
      { id: 'basolateral', edge: 'bottom', group: undefined },
      { id: 'lateral-left', edge: 'left', group: 'lateral' },
      { id: 'lateral-right', edge: 'right', group: 'lateral' },
    ])
    expect(EPITHELIAL_SHAPE.processes).toEqual([{ id: 'metabolism', label: 'Metabolism' }])
    expect(Object.isFrozen(EPITHELIAL_SHAPE.facets[0])).toBe(true)
  })

  it('keeps only the facet fields a shape needs', () => {
    expect(SLAB.facets[1]).toEqual({ id: 'inner', label: 'Inner', edge: 'bottom' })
    expect(SLAB.processes).toEqual([])
  })
})

describe('geometry of another shape', () => {
  it('puts slots and proteins on the edges its facets lie along', () => {
    expect(slotPositions(rect, 'outer', 2, SLAB)).toEqual([
      { x: 200 - SLOT_PITCH / 2, y: 0 },
      { x: 200 + SLOT_PITCH / 2, y: 0 },
    ])
    expect(slotPositions(rect, 'inner', 1, SLAB)).toEqual([{ x: 200, y: 300 }])
    expect(proteinPlacement(rect, 'inner', 0, 1, SLAB)).toEqual({
      x: 200,
      y: 300,
      rotation: 180,
      outward: Position.Bottom,
    })
    expect(() => slotPositions(rect, 'lateral-left', 1, SLAB)).toThrow()
  })

  it('grows only across for facets along its top and bottom', () => {
    expect(fitCellRect({ x: 1, y: 2, width: 0, height: 0 }, {}, SLAB)).toEqual({ x: 1, y: 2, ...MIN_CELL })
    const wide = fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, { outer: 2, inner: 6 }, SLAB)
    expect(wide.width).toBe(6.5 * SLOT_PITCH + SYMBOL_WIDTH + 2 * FACET_INSET)
    expect(wide.height).toBe(MIN_CELL.height)
    // Counts for facets it doesn't have are ignored.
    expect(fitCellRect({ x: 0, y: 0, width: 0, height: 0 }, { 'lateral-left': 9 }, SLAB)).toMatchObject(MIN_CELL)
  })
})
