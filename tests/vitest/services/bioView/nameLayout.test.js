import { Position } from '@vue-flow/core'
import { describe, expect, it } from 'vitest'

import {
  CELL_INSET,
  FACET_LABEL_OFFSET,
  cellHintAt,
  cellNameBox,
  facetLabelBoxes,
  proteinBoxes,
  regionNameAt,
} from '../../../../src/services/bioView/nameLayout.js'
import { obstaclesOf } from '../../../../src/services/bioView/speciesLayout.js'
import { layoutPieces, pieceKey } from '../../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../../src/services/bioView/pieces/model.js'
import { epithelialCell, epithelialPieces, hits, labelOf, layout, protein } from './speciesFixtures.js'

describe('placing a cell’s name', () => {
  it('puts it in the upper-left corner, inside the membrane and clear of the proteins', () => {
    const cell = epithelialCell(600)
    const name = cellNameBox('cell', cell, labelOf)
    expect(name.x).toBeLessThan(600 * 0.3)
    expect(name.y).toBeLessThan(240 * 0.3)
    expect(name.x).toBeGreaterThanOrEqual(CELL_INSET)
    expect(name.y).toBeGreaterThanOrEqual(CELL_INSET)
    const proteins = obstaclesOf('cell', cell, labelOf).filter((o) => o !== name && !hits(o, name))
    expect(obstaclesOf('cell', cell, labelOf).length - proteins.length).toBe(1)
  })

  it('falls back to the lower-left when an apical protein’s name takes the upper-left', () => {
    const cell = epithelialCell(600)
    cell.set('corner', protein(70, 0, Position.Top))
    const name = cellNameBox('cell', cell, labelOf)
    expect(name.y + name.height).toBeGreaterThan(240 * 0.7)
    expect(name.x).toBeLessThan(600 * 0.3)
  })
})

describe('placing a name clear of what is nested in its cell or compartment', () => {
  const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  /** Pieces laid out, an inner compartment moved up into its parent's corner. */
  const laidOut = (raw) => {
    const { pieces, errors } = validatePieces(raw)
    expect(errors).toEqual([])
    return layoutPieces(pieces).places
  }
  const labelOf = (id) => ({ name: id === pieceKey('outer') ? 'Outer compartment' : 'Inner' })
  const inCorner = { x: 12, y: 12, width: 200, height: 120 }

  it('moves a compartment’s name out of the way of one in its corner', () => {
    const places = laidOut([
      { id: 'outer', kind: 'compartment', label: 'Outer', frame: { x: 0, y: 0, width: 320, height: 200 } },
      { id: 'inner', kind: 'compartment', label: 'Inner', parent: 'outer', frame: inCorner },
    ])
    const name = regionNameAt(pieceKey('outer'), places, labelOf)
    expect(name).not.toBeNull()
    expect(overlaps(name, places.get(pieceKey('inner')).rect)).toBe(false)
  })

  it('leaves a compartment with nothing in it to put its name as it always does', () => {
    const places = laidOut([{ id: 'outer', kind: 'compartment', label: 'Outer' }])
    expect(regionNameAt(pieceKey('outer'), places, labelOf)).toBeNull()
  })

  it('moves a cell’s name out of the way of a compartment in its corner', () => {
    const places = laidOut([
      { id: 'outer', kind: 'compartment', label: 'Outer' },
      { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['outer'], frame: { x: 0, y: 0, width: 400, height: 260 } },
      { id: 'inner', kind: 'compartment', label: 'Inner', parent: 'outer', frame: { ...inCorner, x: 20, y: 20 } },
    ])
    const name = cellNameBox(pieceKey('pm'), places, () => ({ name: 'Outer compartment' }))
    expect(overlaps(name, places.get(pieceKey('inner')).rect)).toBe(false)
  })
})

describe('placing an empty cell’s hint', () => {
  const emptyCell = (extra = []) =>
    new Map([
      [
        'tpl:t/cell',
        { kind: 'cell', rect: { x: 100, y: 50, width: 320, height: 240 }, hintAt: { x: 160, y: 140 }, zones: [] },
      ],
      ...extra,
    ])
  const named = (id) => ({
    name: id === 'tpl:t/cell' ? 'Cell' : 'Sodium_glucose_cotransporter',
    detail: 'D-glucose · Na⁺',
  })
  const hintBox = (at) => ({ x: 100 + at.x - 49, y: 50 + at.y - 18, width: 98, height: 36 })

  it('keeps it where the layout put it while nothing is in the way', () => {
    expect(cellHintAt('tpl:t/cell', emptyCell(), named)).toEqual({ x: 160, y: 140 })
    expect(cellHintAt('nope', emptyCell(), named)).toBeNull()
  })

  it('moves it clear of a protein’s name, staying inside, past the facets’ bands', () => {
    const side = { kind: 'protein', cell: 'tpl:t/cell', x: 100, y: 190, outward: Position.Left }
    const layout = emptyCell([['p', side]])
    const label = proteinBoxes(side, named('p'))[1]
    expect(hits(hintBox({ x: 160, y: 140 }), label)).toBe(true)
    const at = cellHintAt('tpl:t/cell', layout, named)
    expect(hits(hintBox(at), label)).toBe(false)
    expect(at.x - 49).toBeGreaterThanOrEqual(40)
    expect(at.x + 49).toBeLessThanOrEqual(320 - 40)
    expect(at.y + 18).toBeLessThanOrEqual(240 - 40)
  })

  it('finds room below the process area of an epithelial cell with a two-line name on each membrane', () => {
    const porter = (id, site) => ({ id, data: { name: id, bioView: { role: 'membraneProtein', site } } })
    const nodes = [
      porter('porter', 'pieces/plasma-membrane.apical'),
      porter('porter_1', 'pieces/plasma-membrane.basolateral'),
    ]
    const { places } = epithelialPieces(nodes, new Map(nodes.map((n) => [n.id, { role: 'membraneProtein' }])))
    const labelOf = (id) =>
      places.get(id)?.kind === 'protein' ? { name: id, detail: 'Na⁺' } : { name: 'Epithelial cell' }
    const id = 'pc:plasma-membrane'
    const { rect, zones } = places.get(id)
    const at = cellHintAt(id, places, labelOf)
    const hint = { x: rect.x + at.x - 71, y: rect.y + at.y - 18, width: 142, height: 36 }
    const names = nodes.map((n) => proteinBoxes(places.get(n.id), labelOf(n.id))[1])
    expect(names.some((name) => hits(hint, name))).toBe(false)
    expect(hint.y).toBeGreaterThanOrEqual(zones[0].rect.y + zones[0].rect.height - 4)
  })
})

describe('placing the names of a membrane’s stretches', () => {
  const porter = (id, site) => ({ id, data: { name: id, bioView: { role: 'membraneProtein', site } } })
  const draw = (nodes) => epithelialPieces(nodes, new Map(nodes.map((n) => [n.id, { role: 'membraneProtein' }]))).places
  const named = (places) => (id) =>
    places.get(id)?.kind === 'protein' ? { name: id, detail: 'Na⁺' } : { name: places.get(id)?.label ?? id }
  const id = 'pc:plasma-membrane'
  const onCanvas = (rect, label) => ({ ...label, x: rect.x + label.x, y: rect.y + label.y })

  it('puts each name just outside its edge, clear of the proteins’ cartoons and names', () => {
    const nodes = [
      porter('porter', 'pieces/plasma-membrane.apical'),
      porter('porter_1', 'pieces/plasma-membrane.basolateral'),
    ]
    const places = draw(nodes)
    const labelOf = named(places)
    const { rect } = places.get(id)
    const labels = facetLabelBoxes(id, places, labelOf).map((label) => onCanvas(rect, label))
    // Clockwise from the top, as the membrane's sides go.
    expect(labels.map((label) => label.edge)).toEqual(['top', 'right', 'bottom', 'left'])
    const proteins = nodes.flatMap((n) => proteinBoxes(places.get(n.id), labelOf(n.id)))
    for (const label of labels)
      expect(
        proteins.some((p) => hits(label, p)),
        label.label,
      ).toBe(false)
    const [top, right, bottom, left] = labels
    expect(rect.y - (top.y + top.height)).toBe(FACET_LABEL_OFFSET)
    expect(bottom.y - (rect.y + rect.height)).toBe(FACET_LABEL_OFFSET)
    expect(rect.x - (left.x + left.width)).toBe(FACET_LABEL_OFFSET)
    expect(right.x - (rect.x + rect.width)).toBe(FACET_LABEL_OFFSET)
    // Moved along its edge beside the protein, past a corner at most.
    for (const label of [top, bottom]) {
      expect(label.x).toBeGreaterThanOrEqual(rect.x - 40)
      expect(label.x + label.width).toBeLessThanOrEqual(rect.x + rect.width + 40)
    }
    // Nothing drawn inside the cell is in the way: its name, and the inside's cards and tokens.
    const name = cellNameBox(id, places, labelOf)
    for (const label of labels) expect(hits(label, name)).toBe(false)
  })

  it('stays in the middle of its edge while nothing is there, and keeps clear of each other', () => {
    const places = draw([])
    const { rect } = places.get(id)
    const labels = facetLabelBoxes(id, places, named(places))
    expect(labels[0].x + labels[0].width / 2).toBeCloseTo(rect.width / 2, 0)
    expect(labels[3].y + labels[3].height / 2).toBeCloseTo(rect.height / 2, 0)
    labels.forEach((a, i) => labels.slice(i + 1).forEach((b) => expect(hits(a, b)).toBe(false)))
  })

  it('is kept clear of by the tokens of the regions it lies in', () => {
    const places = draw([])
    const { rect } = places.get(id)
    const [top] = facetLabelBoxes(id, places, named(places))
    const obstacles = obstaclesOf('pc:apical-fluid', places, named(places))
    expect(obstacles).toContainEqual({ x: rect.x + top.x, y: rect.y + top.y, width: top.width, height: top.height })
  })

  it('has nothing to place on a cell with no facet names', () => {
    expect(facetLabelBoxes('cell', layout)).toEqual([])
    expect(facetLabelBoxes('nope', layout)).toEqual([])
  })
})
