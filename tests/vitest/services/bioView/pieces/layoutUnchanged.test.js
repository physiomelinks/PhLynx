import { describe, expect, it } from 'vitest'

import { BUILT_IN_PIECE_TEMPLATES } from '../../../../../src/services/bioView/pieces/builtInTemplates.js'
import { layoutPieces } from '../../../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../../../src/services/bioView/pieces/model.js'

/**
 * Pins where everything is drawn, for layouts in which no docked compartment holds anything: a docked compartment
 * grows for what stands in it, and nothing else about the layout may change for that. A change here is a change to
 * every such workspace, so update the snapshot only on purpose.
 *
 * Updated on purpose on 2026-11-30: a compartment docked inside a cell takes over that part of it whether it holds
 * anything or not, so what stands in the cell is kept clear of an empty one too (review finding B-11).
 *
 * Updated on purpose on 2026-12-01: a cleft between a fold's wall and an organelle stops INNER_INSET short of the
 * wall, so the fold's membrane is drawn whole beside it; the cardiomyocyte's dyadic cleft is 10 px narrower.
 *
 * Updated on purpose on 2026-12-01, additions only: a band over several cells and a ring round one get a reach grip
 * (grip:reach), and a gap between two cells a grip that moves the far cell (grip:gap), so docked compartments with
 * more than one dock can be resized (rod, two-cell epithelium, chemical synapse).
 *
 * Updated on purpose on 2026-12-01, additions only: a compartment docked inside along a side, or outside along part
 * of one, and a rod's segment, get grips at the ends of their stretch (grip:from, grip:to), to shorten or lengthen it
 * (rod and the hand-built cases).
 *
 * Updated on purpose on 2026-12-01: a bridge between two compartments that split a membrane's opposite sides at one
 * point pinches it to a neck there, two notches drawn as fold pockets (rod only). The membrane's place and shape gain
 * `necks`; each segment gains `cutouts` (formerly a single `cutout`, which no template had) for the notches; the
 * cilium's room shrinks to the waist; the segments' span labels beside the neck move clear of it. `rects` unchanged.
 */
const valid = (raw) => {
  const { pieces, errors } = validatePieces(raw)
  expect(errors).toEqual([])
  return pieces
}
const drawn = (pieces, options) => {
  const { rects, places } = layoutPieces(pieces, options)
  return { rects: Object.fromEntries([...rects].sort()), places: Object.fromEntries([...places].sort()) }
}

const cell = (extra = [], membrane = {}) => [
  { id: 'cell', kind: 'compartment', label: 'Cell' },
  {
    id: 'pm',
    kind: 'membrane',
    label: 'PM',
    encloses: ['cell'],
    frame: { x: 100, y: 100, width: 420, height: 300 },
    ...membrane,
  },
  ...extra,
]

describe('layouts with nothing in a docked compartment', () => {
  for (const template of BUILT_IN_PIECE_TEMPLATES) {
    it(`draws the ${template.id} template where it did`, () => {
      expect(drawn(valid(template.pieces))).toMatchSnapshot()
    })
  }

  it('draws a compartment docked outside along part of a side, with a depth, where it did', () => {
    const pieces = valid(
      cell([
        {
          id: 'fluid',
          kind: 'compartment',
          label: 'Fluid',
          depth: 180,
          docks: [{ on: 'pm', side: 'right', face: 'outside', from: 0.2, to: 0.7 }],
        },
      ]),
    )
    expect(drawn(pieces)).toMatchSnapshot()
  })

  it('draws a compartment docked inside a cell that holds a zone and an organelle where it did', () => {
    const pieces = valid(
      cell([
        { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cell' },
        { id: 'lumen', kind: 'compartment', label: 'Lumen', parent: 'cell' },
        { id: 'om', kind: 'membrane', label: 'OM', encloses: ['lumen'], parent: 'cell' },
        {
          id: 'domain',
          kind: 'compartment',
          label: 'Microdomain',
          parent: 'cell',
          docks: [{ on: 'pm', side: 'bottom', face: 'inside', from: 0.1, to: 0.6 }],
        },
        {
          id: 'top',
          kind: 'compartment',
          label: 'Subspace',
          parent: 'cell',
          docks: [{ on: 'pm', side: 'top', face: 'inside', from: 0.5, to: 1 }],
        },
      ]),
    )
    expect(drawn(pieces)).toMatchSnapshot()
  })

  it('draws a cell with proteins on a stretch a dock cut, and a band over it, where it did', () => {
    const pieces = valid(
      cell(
        [
          {
            id: 'band',
            kind: 'compartment',
            label: 'Band',
            docks: [{ on: 'pm', side: 'top', face: 'outside', from: 0, to: 1 }],
          },
          {
            id: 'pool',
            kind: 'compartment',
            label: 'Pool',
            docks: [{ on: 'pm', side: 'bottom', face: 'outside', from: 0.25, to: 0.75 }],
          },
        ],
        {
          sides: {
            bottom: [
              { id: 'b1', label: 'PM (bottom)', to: 0.25 },
              { id: 'b2', label: 'PM (Pool)', to: 0.75 },
              { id: 'b3', label: 'PM (bottom)' },
            ],
          },
        },
      ),
    )
    const node = (id, site) => ({ id, data: { name: id, bioView: { site } } })
    const nodes = [node('p1', 'pieces/pm.b2'), node('p2', 'pieces/pm.b2'), node('p3', 'pieces/pm.b1'), node('c', 'pieces/cell')]
    expect(drawn(pieces, { nodes, widthOf: () => 90 })).toMatchSnapshot()
  })
})
