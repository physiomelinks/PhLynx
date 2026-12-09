import { describe, expect, it } from 'vitest'

import { BUILT_IN_PIECE_TEMPLATES } from '../../../../../src/services/bioView/pieces/builtInTemplates.js'
import { layoutPieces } from '../../../../../src/services/bioView/pieces/layout.js'
import { nodeOn, valid } from '../../../helpers/pieces.js'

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
 *
 * Updated on purpose on 2026-12-01: the neck is drawn as a bridge, two rounded bodies joined by a straight channel
 * walled by the one membrane (rod only). Each neck gains `flat: true` and is longer (`half` 75); each segment's
 * `cutouts` are the flat pockets' outlines (`d`, no `radius`), reaching as far along as the pockets' rounded mouths;
 * each segment gains `body`, where its skin is drawn; the cilium's room is centred in the channel, as big as a
 * bridge's between two cells; the segments' span labels move clear of the pockets' wider mouths. `rects` unchanged.
 *
 * Updated on purpose on 2026-12-01, additions only: the proteins on a span or fold facing a gap compartment (a cleft,
 * the paracellular space) stand within the gap's stretch of their side, which the drawn shape's facets carry as
 * `window` (and a fold facing one, `facing`, the wall its proteins go down); a whole side's span facing one is named
 * beside it (`along`). In the synapse and the two-cell epithelium the gap covers the whole side and nothing moves; in
 * the cardiomyocyte the junctional SR's name and spare slot move up 14 px to the dyadic cleft's middle (the slot was
 * 5 px past the cleft's end), and the T-tubule's spare slot moves from its mouth, outside the cleft, into it.
 *
 * Updated on purpose on 2026-12-01, additions only: a cleft between a fold's wall and an organelle's side gets grips at
 * the ends of its stretch of that side (grip:from, grip:to), to set how much of the wall faces it (cardiomyocyte only:
 * grip:from:cleft and grip:to:cleft, at the SR's right side's ends, across the cleft's middle). Nothing else moves.
 *
 * Trimmed on purpose on 2026-12-06: it pins `rects` and where each place is (its `kind` and `rect`, or a grip's or
 * protein's `x` and `y`) and no more. What else a place says (labels, skins, hints, folds, necks, drag modes) is
 * asserted in layout.test.js and the tests beside it.
 */
/** Where a place is drawn, and as what. */
const whereOf = ({ kind, rect, x, y }) => ({ kind, ...(rect ? { rect } : x !== undefined && { x, y }) })

const drawn = (pieces, options) => {
  const { rects, places } = layoutPieces(pieces, options)
  return {
    rects: Object.fromEntries([...rects].sort()),
    places: Object.fromEntries([...places].sort().map(([key, place]) => [key, whereOf(place)])),
  }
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
    const nodes = [nodeOn('p1', 'pieces/pm.b2'), nodeOn('p2', 'pieces/pm.b2'), nodeOn('p3', 'pieces/pm.b1'), nodeOn('c', 'pieces/cell')]
    expect(drawn(pieces, { nodes, widthOf: () => 90 })).toMatchSnapshot()
  })
})
