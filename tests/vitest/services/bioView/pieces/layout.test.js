import { describe, expect, it } from 'vitest'

import {
  BUILT_IN_PIECE_TEMPLATES,
  getBuiltInPieceTemplate,
} from '../../../../../src/services/bioView/pieces/builtInTemplates.js'
import { layoutPieces, pieceKey } from '../../../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../../../src/services/bioView/pieces/model.js'
import { MEMBRANE_BAND_HALF, NECK, neckPocket, notchPath } from '../../../../../src/services/bioView/geometry.js'
import {
  CELL_RADIUS,
  SLOT_PITCH,
  SYMBOL_WIDTH,
  MIN_CELL,
  LABEL_GAP,
} from '../../../../../src/services/bioView/metrics.js'
import { encloseCompartment } from '../../../../../src/services/bioView/pieces/edits.js'
import { fitToContents, moveFrame, resizeFrame } from '../../../../../src/services/bioView/pieces/moves.js'
import { CARD } from '../../../../../src/services/bioView/layout.js'
import { INNER_INSET } from '../../../../../src/services/bioView/pieces/constants.js'
import { cellNameBox } from '../../../../../src/services/bioView/nameLayout.js'
import { right, valid } from '../../../helpers/pieces.js'

const laidOut = (raw, options) => layoutPieces(valid(raw), options)
const rectOf = (layout, id) => layout.places.get(pieceKey(id)).rect
const bottom = (rect) => rect.y + rect.height
const contains = (outer, inner) =>
  inner.x >= outer.x && inner.y >= outer.y && right(inner) <= right(outer) && bottom(inner) <= bottom(outer)

describe('the built-in templates written as pieces', () => {
  it('all validate', () => {
    expect(BUILT_IN_PIECE_TEMPLATES.map((template) => template.id)).toEqual([
      'cell',
      'epithelial-cell',
      'two-cell-epithelium',
      'chemical-synapse',
      'cardiomyocyte',
      'rod-photoreceptor',
      'neuron',
    ])
  })

  it('give every piece a place', () => {
    for (const template of BUILT_IN_PIECE_TEMPLATES) {
      const { places } = layoutPieces(template.pieces)
      // A membrane's bulk is drawn as its cell, and a fold in its membrane's.
      const placed = template.pieces.filter((piece) => places.has(pieceKey(piece.id)))
      const bulks = template.pieces.filter((piece) => [...places.values()].some((place) => place.bulk === piece.id))
      const folds = template.pieces.filter((piece) =>
        [...places.values()].some((place) => place.folds?.some((fold) => fold.facetId === piece.id)),
      )
      expect(placed.length + bulks.length + folds.length, template.id).toBe(template.pieces.length)
    }
  })
})

describe('what a piece’s place says besides where it is', () => {
  const FRAME_RESIZE = { mode: 'frame', position: 'bottom-right' }

  it('names a cell’s piece, path, label and zones, and how it is dragged and resized', () => {
    const layout = laidOut(getBuiltInPieceTemplate('epithelial-cell').pieces)
    const cell = layout.places.get(pieceKey('plasma-membrane'))
    expect(cell).toMatchObject({
      kind: 'cell',
      instance: 'pieces',
      piece: 'plasma-membrane',
      path: 'plasma-membrane',
      label: 'Epithelial cell',
      tone: null,
      drag: 'frame',
      resize: FRAME_RESIZE,
    })
    expect(cell.zones).toEqual([{ rect: rectOf(layout, 'metabolism') }])
    // Its grips are the pieces' too.
    expect(layout.places.get('grip:reach:apical-fluid')).toMatchObject({ instance: 'pieces', piece: 'apical-fluid' })
  })

  it('puts an empty cell’s hint mid-way across, below its zones, and an organelle’s just below its middle', () => {
    const layout = laidOut(getBuiltInPieceTemplate('epithelial-cell').pieces)
    const cell = layout.places.get(pieceKey('plasma-membrane'))
    const zone = rectOf(layout, 'metabolism')
    expect(cell.hintAt.x).toBe(cell.rect.width / 2)
    expect(cell.hintAt.y).toBeGreaterThan(bottom(zone) - cell.rect.y)
    expect(cell.hintAt.y).toBeLessThan(cell.rect.height)
    const sr = laidOut(getBuiltInPieceTemplate('cardiomyocyte').pieces).places.get(pieceKey('sr-membrane'))
    expect(sr.hintAt).toEqual({ x: sr.rect.width / 2, y: sr.rect.height / 2 + 10 })
  })

  it('names a zone’s piece, path and label, says whether someone named it, and how it is dragged and resized', () => {
    const zone = laidOut(getBuiltInPieceTemplate('epithelial-cell').pieces).places.get(pieceKey('metabolism'))
    expect(zone).toMatchObject({
      kind: 'zone',
      instance: 'pieces',
      piece: 'metabolism',
      path: 'metabolism',
      label: 'Metabolism',
      named: true,
      drag: 'frame',
      resize: FRAME_RESIZE,
    })
  })

  it('drags a free compartment by its frame, and one docked along part of a side along it, unresized', () => {
    const layout = laidOut([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      {
        id: 'pm',
        kind: 'membrane',
        label: 'PM',
        encloses: ['cell'],
        frame: { x: 100, y: 100, width: 420, height: 300 },
      },
      { id: 'pool', kind: 'compartment', label: 'Pool', frame: { x: 600, y: 100, width: 200, height: 100 } },
      {
        id: 'fluid',
        kind: 'compartment',
        label: 'Fluid',
        docks: [{ on: 'pm', side: 'right', face: 'outside', from: 0.2, to: 0.7 }],
      },
    ])
    const [pool, fluid] = ['pool', 'fluid'].map((id) => layout.places.get(pieceKey(id)))
    expect(pool).toMatchObject({
      kind: 'region',
      instance: 'pieces',
      piece: 'pool',
      path: 'pool',
      site: 'pieces/pool',
      label: 'Pool',
      form: 'free',
      side: null,
      adjacent: null,
      drag: 'frame',
      resize: FRAME_RESIZE,
    })
    expect(fluid).toMatchObject({ piece: 'fluid', path: 'fluid', label: 'Fluid', drag: 'slide' })
    expect(fluid.resize).toBeUndefined()
    // Docked along a whole side, it isn't dragged at all.
    const apical = laidOut(getBuiltInPieceTemplate('epithelial-cell').pieces).places.get(pieceKey('apical-fluid'))
    expect(apical.drag).toBeUndefined()
    expect(apical.resize).toBeUndefined()
  })

  it('names a tube’s piece, path, site, label and flow, and tones it as its first end', () => {
    const link = laidOut(getBuiltInPieceTemplate('rod-photoreceptor').pieces).places.get(pieceKey('cilium'))
    expect(link).toMatchObject({
      kind: 'link',
      instance: 'pieces',
      piece: 'cilium',
      path: 'cilium',
      site: 'pieces/cilium',
      label: 'Connecting cilium',
      flow: 'bridge',
      empty: true,
      tone: 'violet',
    })
    // Its module's room, which is all of it at a neck.
    expect(link.zone).toEqual(link.rect)
  })
})

describe('layoutPieces', () => {
  it('draws a membrane with no frame at the least size of a cell', () => {
    const layout = laidOut([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      { id: 'pm', kind: 'membrane', label: 'Plasma membrane', encloses: ['cell'] },
    ])
    const { rect } = layout.places.get(pieceKey('pm'))
    expect(rect.width).toBeGreaterThanOrEqual(MIN_CELL.width)
    expect(rect.height).toBeGreaterThanOrEqual(MIN_CELL.height)
  })

  it('takes the size of the compartment a membrane is dropped on', () => {
    const compartment = { x: 100, y: 100, width: 320, height: 160 }
    const enclosed = encloseCompartment(
      [{ id: 'c', kind: 'compartment', label: 'C', frame: compartment }],
      'c',
      new Map([['c', compartment]]),
    )
    const layout = laidOut(enclosed.pieces)
    expect(layout.places.get(pieceKey(enclosed.id)).rect).toEqual(compartment)
  })

  it('draws a membrane as a cell, its bulk filling it, at its frame, grown only for its sides’ spare places', () => {
    const layout = laidOut([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      {
        id: 'pm',
        kind: 'membrane',
        label: 'Plasma membrane',
        encloses: ['cell'],
        frame: { x: 40, y: 60, width: 100, height: 100 },
      },
    ])
    const place = layout.places.get(pieceKey('pm'))
    expect(place).toMatchObject({
      kind: 'cell',
      piece: 'pm',
      bulk: 'cell',
      site: 'pieces/cell',
      membraneSite: 'pieces/pm',
      label: 'Cell',
    })
    // A cartoon's room between the rounded corners of each empty side, not the size a cell with no frame is drawn at.
    expect(place.rect).toEqual({
      x: 40,
      y: 60,
      width: SYMBOL_WIDTH + 2 * CELL_RADIUS,
      height: SYMBOL_WIDTH + 2 * CELL_RADIUS,
    })
    expect(layout.rects.get('cell')).toEqual(place.rect)
    expect(layout.places.has(pieceKey('cell'))).toBe(false)
  })

  it('draws a membrane’s band as its module, and none while it has no module', () => {
    const pieces = [
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      { id: 'pm', kind: 'membrane', label: 'Plasma membrane', encloses: ['cell'] },
    ]
    const on = (site) => ({ id: site, data: { bioView: { site: `pieces/${site}` } } })
    const bands = (layout) => [...layout.places.values()].filter((place) => place.kind === 'membrane')
    expect(bands(laidOut(pieces, { nodes: [on('cell')] }))).toEqual([])
    const { places } = laidOut(pieces, { nodes: [on('cell'), on('pm')] })
    expect(places.get('pm')).toMatchObject({ kind: 'membrane', cell: 'cell' })
  })

  it('grows a membrane for its process zones, which go in rows inside it', () => {
    const layout = laidOut(getBuiltInPieceTemplate('cardiomyocyte').pieces)
    const cell = rectOf(layout, 'sarcolemma')
    const [first, second] = ['myofilaments', 'mitochondria'].map((id) => rectOf(layout, id))
    expect(contains(cell, first)).toBe(true)
    expect(second.y).toBeGreaterThan(first.y)
    expect(layout.places.get(pieceKey('myofilaments'))).toMatchObject({
      kind: 'zone',
      compartment: 'myocyte',
      site: 'pieces/myofilaments',
    })
  })

  it('puts an organelle inside the compartment it stands in, by its frame', () => {
    const layout = laidOut(getBuiltInPieceTemplate('cardiomyocyte').pieces)
    const cell = rectOf(layout, 'sarcolemma')
    const sr = rectOf(layout, 'sr-membrane')
    expect(sr).toMatchObject({ x: cell.x + 80, y: cell.y + 310 })
    expect(layout.places.get(pieceKey('sr-membrane'))).toMatchObject({ kind: 'cell', parent: pieceKey('sarcolemma') })
  })

  it('lays a fluid docked to one side out along it as a band, past its ends', () => {
    const layout = laidOut(getBuiltInPieceTemplate('epithelial-cell').pieces)
    const cell = rectOf(layout, 'plasma-membrane')
    const apical = rectOf(layout, 'apical-fluid')
    expect(apical.x).toBeLessThan(cell.x)
    expect(right(apical)).toBeGreaterThan(right(cell))
    expect(apical.y).toBeLessThan(cell.y)
    expect(bottom(apical)).toBeGreaterThan(cell.y)
    expect(layout.places.get(pieceKey('apical-fluid'))).toMatchObject({
      kind: 'region',
      form: 'band',
      edge: 'top',
      tone: 'sky',
    })
  })

  it('fills the gap between two facing sides', () => {
    const layout = laidOut(getBuiltInPieceTemplate('two-cell-epithelium').pieces)
    const [a, b] = ['a-membrane', 'b-membrane'].map((id) => rectOf(layout, id))
    const gap = rectOf(layout, 'paracellular')
    expect(gap.x).toBeLessThan(right(a))
    expect(right(gap)).toBeGreaterThan(b.x)
    // Shared fluids span both cells.
    const apical = rectOf(layout, 'apical-fluid')
    expect(apical.x).toBeLessThan(a.x)
    expect(right(apical)).toBeGreaterThan(right(b))
  })

  it('draws a compartment docked inside from the stretches it is docked to', () => {
    const layout = laidOut([
      {
        id: 'a',
        kind: 'compartment',
        label: 'A',
        docks: [
          { on: 'm', side: 'top', face: 'inside', to: 0.5 },
          { on: 'm', side: 'bottom', face: 'inside', to: 0.5 },
          { on: 'm', side: 'left', face: 'inside' },
        ],
      },
      {
        id: 'b',
        kind: 'compartment',
        label: 'B',
        docks: [
          { on: 'm', side: 'top', face: 'inside', from: 0.5 },
          { on: 'm', side: 'bottom', face: 'inside', from: 0.5 },
          { on: 'm', side: 'right', face: 'inside' },
        ],
      },
      { id: 'm', kind: 'membrane', label: 'M', encloses: ['a', 'b'], frame: { x: 0, y: 0, width: 600, height: 300 } },
      { id: 'cilium', kind: 'tube', label: 'Cilium', ends: ['a', 'b'], flux: 'junction' },
    ])
    const cell = rectOf(layout, 'm')
    const [a, b] = ['a', 'b'].map((id) => rectOf(layout, id))
    expect(contains(cell, a) && contains(cell, b)).toBe(true)
    expect(right(a)).toBeCloseTo(cell.x + cell.width / 2)
    expect(b.x).toBeCloseTo(cell.x + cell.width / 2)
    expect(layout.places.get(pieceKey('a'))).toMatchObject({ form: 'inner', parent: pieceKey('m') })
    // The two touch, so the tube between them is the joint where they meet.
    const tube = layout.places.get(pieceKey('cilium'))
    expect(tube).toMatchObject({ kind: 'link', joint: 'junction', flow: 'junction' })
    expect(tube.zone.x + tube.zone.width / 2).toBeCloseTo(right(a))
    // Its way runs across the joint, from the one into the other.
    expect(tube.way.map((point) => point.x)).toEqual([tube.zone.x, tube.zone.x + tube.zone.width])
    // With no bulk, the cell takes no module of its own.
    expect(layout.places.get(pieceKey('m')).site).toBeNull()
  })

  it('draws a bridge between two cells apart as a channel across the gap between their membranes', () => {
    const cells = getBuiltInPieceTemplate('two-cell-epithelium').pieces
    const tube = (flux) => ({ id: 'link', kind: 'tube', label: 'Link', ends: ['a', 'b'], flux })
    const layout = laidOut([...cells, tube('bridge')])
    const [a, b] = ['a-membrane', 'b-membrane'].map((id) => layout.rects.get(id))
    const place = layout.places.get(pieceKey('link'))
    expect(place).toMatchObject({ kind: 'link', joint: 'bridge', channel: { vertical: false } })
    expect(place.channel.from.x).toBeCloseTo(right(a))
    expect(place.channel.to.x).toBeCloseTo(b.x)
    // Its module goes in the middle of the gap.
    expect(place.zone.x + place.zone.width / 2).toBeCloseTo((right(a) + b.x) / 2)
    expect(place.way.map((point) => point.x)).toEqual([place.zone.x, place.zone.x + place.zone.width])
    // A gap junction between the same two is no channel: a line, there being no touching.
    expect(laidOut([...cells, tube('junction')]).places.get(pieceKey('link')).channel).toBeUndefined()
  })

  it('marks a gap junction between two cells apart as broken, its module drawn as the joint, not a card', () => {
    const cells = getBuiltInPieceTemplate('two-cell-epithelium').pieces
    const tube = (flux) => ({ id: 'link', kind: 'tube', label: 'Link', ends: ['a', 'b'], flux })
    const nodes = [{ id: 'gj', data: { name: 'gj', bioView: { site: 'pieces/link' } } }]
    const layout = laidOut([...cells, tube('junction')], { nodes })
    const link = layout.places.get(pieceKey('link'))
    expect(link).toMatchObject({ kind: 'link', broken: true })
    expect(link.joint).toBeUndefined()
    expect(link.points.length).toBeGreaterThan(1)
    expect(layout.places.get('gj')).toMatchObject({ kind: 'card', joint: 'junction', broken: true })
    // Any other tube between them is whole: a diffusion's module a card, a flow's the stretch of vessel it runs along.
    const diffusion = laidOut([...cells, tube('diffusion')], { nodes })
    expect(diffusion.places.get(pieceKey('link')).broken).toBeUndefined()
    expect(diffusion.places.get('gj').joint).toBeUndefined()
    const flow = laidOut([...cells, tube('flow')], { nodes })
    expect(flow.places.get(pieceKey('link')).broken).toBeUndefined()
    expect(flow.places.get('gj')).toMatchObject({ kind: 'card', joint: 'conduit' })
  })

  it('draws a flow between compartments apart as a conduit, its room turned to run the way its way does', () => {
    const box = (id, x, y) => ({ id, kind: 'compartment', label: id, frame: { x, y, width: 200, height: 120 } })
    const tube = { id: 'vessel', kind: 'tube', label: 'Vessel', ends: ['a', 'b'], flux: 'flow' }
    const nodes = [{ id: 'r', data: { name: 'r', bioView: { site: 'pieces/vessel' } } }]
    // Side by side: across, its room wider than tall.
    const across = laidOut([box('a', 0, 0), box('b', 600, 0), tube], { nodes })
    const link = across.places.get(pieceKey('vessel'))
    expect(link.conduit).toEqual({ vertical: false, reverse: false })
    expect(link.zone.width).toBeGreaterThan(link.zone.height)
    expect(across.places.get('r')).toMatchObject({ joint: 'conduit', conduit: { vertical: false, reverse: false } })
    // One above the other, flowing up: down its way, backwards, its room taller than wide.
    const up = laidOut([box('a', 0, 600), box('b', 0, 0), tube], { nodes }).places.get(pieceKey('vessel'))
    expect(up.conduit).toEqual({ vertical: true, reverse: true })
    expect(up.zone.height).toBeGreaterThan(up.zone.width)
  })

  it('puts a compartment docked to a fold round the fold, and the fold in the colour of its lumen', () => {
    const layout = laidOut(getBuiltInPieceTemplate('cardiomyocyte').pieces)
    const cell = layout.places.get(pieceKey('sarcolemma'))
    expect(cell.folds).toHaveLength(1)
    expect(cell.folds[0]).toMatchObject({ facetId: 't-tubule', edge: 'top', tone: 'sky' })
    const cleft = rectOf(layout, 'cleft')
    const sr = rectOf(layout, 'sr-membrane')
    // Just the gap between the SR's junctional side and the T-tubule's nearer wall, over the stretch both reach: kept
    // INNER_INSET short of the wall, so the fold's membrane is drawn whole beside it, with no hole cut for the fold.
    const { at, half, depth } = cell.folds[0]
    expect(cleft.x).toBeLessThan(right(sr))
    expect(right(cleft)).toBeCloseTo(cell.rect.x + at - half - INNER_INSET)
    expect(layout.places.get(pieceKey('cleft')).cutouts).toBeUndefined()
    expect(cleft.y).toBeGreaterThanOrEqual(sr.y)
    expect(bottom(cleft)).toBeLessThanOrEqual(Math.min(bottom(sr), cell.rect.y + depth))
    expect(cleft.height).toBeGreaterThan(60)
  })

  it('routes a tube between two compartments apart from each other with right angles', () => {
    const layout = laidOut([
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 200, height: 100 } },
      { id: 'b', kind: 'compartment', label: 'B', frame: { x: 500, y: 300, width: 200, height: 100 } },
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'] },
    ])
    const tube = layout.places.get(pieceKey('t'))
    expect(tube).toMatchObject({ kind: 'link', flow: 'flow', site: 'pieces/t' })
    expect(tube.points).toEqual([
      { x: 200, y: 50 },
      { x: 600, y: 50 },
      { x: 600, y: 300 },
    ])
  })
})

describe('a tube too short for its module', () => {
  it('has its module’s room beside its way, clear of both ends', () => {
    const layout = laidOut([
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 300, height: 200 } },
      { id: 'b', kind: 'compartment', label: 'B', frame: { x: 360, y: 0, width: 300, height: 200 } },
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'] },
    ])
    const { zone, points } = layout.places.get(pieceKey('t'))
    expect(points).toEqual([
      { x: 300, y: 100 },
      { x: 360, y: 100 },
    ])
    const clear = (rect) => zone.y >= rect.y + rect.height || zone.y + zone.height <= rect.y
    expect(clear({ x: 0, y: 0, width: 300, height: 200 })).toBe(true)
  })
})

describe('a flow too short for its room', () => {
  it('keeps its module’s room on its way, where its vessel is drawn', () => {
    const pieces = [
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 300, height: 200 } },
      { id: 'b', kind: 'compartment', label: 'B', frame: { x: 200, y: 260, width: 300, height: 200 } },
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'], flux: 'flow' },
    ]
    const nodes = [{ id: 'r', data: { name: 'r', bioView: { site: 'pieces/t' } } }]
    const { places } = layoutPieces(pieces, { nodes })
    const { zone, points } = places.get(pieceKey('t'))
    expect(places.get('r')).toMatchObject({ joint: 'conduit' })
    expect(points).toHaveLength(2)
    expect(zone.x + zone.width / 2).toBe(points[0].x)
    expect(zone.y + zone.height / 2).toBe((points[0].y + points[1].y) / 2)
    // Its bend grip with it.
    expect(places.get('grip:bend:t').x).toBe(points[0].x)
  })
})

describe('a tube between a compartment and one inside it', () => {
  it('is an arrow across the inner one’s side, the way the exchange goes', () => {
    const layout = laidOut([
      { id: 'outer', kind: 'compartment', label: 'Outer', frame: { x: 0, y: 0, width: 600, height: 400 } },
      {
        id: 'inner',
        kind: 'compartment',
        label: 'Inner',
        parent: 'outer',
        frame: { x: 100, y: 100, width: 200, height: 100 },
      },
      { id: 't', kind: 'tube', label: 'T', ends: ['outer', 'inner'], flux: 'diffusion' },
    ])
    const tube = layout.places.get(pieceKey('t'))
    // Across its right side, the side with the most room, and from the outer one into it: left.
    expect(tube).toMatchObject({ joint: 'arrow', reverse: true })
    expect(tube.zone.x).toBeLessThan(300)
    expect(tube.zone.x + tube.zone.width).toBeGreaterThan(300)
    expect(tube.zone.y + tube.zone.height / 2).toBe(150)
  })

  const nestedPieces = (ends, frame = { x: 100, y: 100, width: 200, height: 100 }) => [
    { id: 'outer', kind: 'compartment', label: 'Outer', frame: { x: 0, y: 0, width: 600, height: 400 } },
    { id: 'inner', kind: 'compartment', label: 'Inner', parent: 'outer', frame },
    { id: 't', kind: 'tube', label: 'T', ends, flux: 'diffusion' },
  ]

  it('runs its way through the joint, upstream end first, the way its arrows go', () => {
    const pieces = (ends) => nestedPieces(ends)
    const tube = laidOut(pieces(['outer', 'inner'])).places.get(pieceKey('t'))
    const { zone } = tube
    expect(tube.ends).toEqual(['outer', 'inner'])
    // From the outer one, at the joint's right end, left into the inner one.
    expect(tube.way).toEqual([
      { x: zone.x + zone.width, y: 150 },
      { x: zone.x, y: 150 },
    ])
    // Out of the inner one, the other way.
    const back = laidOut(pieces(['inner', 'outer'])).places.get(pieceKey('t'))
    expect(back.ends).toEqual(['inner', 'outer'])
    expect(back.way).toEqual([...tube.way].reverse())
  })

  it('runs its way down through a joint across the inner one’s top', () => {
    const tube = laidOut(nestedPieces(['outer', 'inner'], { x: 100, y: 250, width: 400, height: 140 })).places.get(
      pieceKey('t'),
    )
    const { zone } = tube
    expect(tube).toMatchObject({ joint: 'arrow', vertical: true })
    expect(tube.way).toEqual([
      { x: 300, y: zone.y },
      { x: 300, y: zone.y + zone.height },
    ])
  })
})

describe('a process zone spanning its cell', () => {
  it('stays within the cell, which grows only for the zone’s cards', () => {
    const layout = laidOut([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame: { x: 0, y: 0, width: 320, height: 240 } },
      { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cell' },
    ])
    const cell = rectOf(layout, 'pm')
    const zone = rectOf(layout, 'zone')
    expect(cell.width).toBe(320)
    expect(contains(cell, zone)).toBe(true)
  })
})

describe('process zones with frames', () => {
  const cell = [
    { id: 'cell', kind: 'compartment', label: 'Cell' },
    { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'] },
  ]
  const zone = (id) => ({ id, kind: 'zone', label: id, compartment: 'cell' })
  const cards = (id, count) =>
    Array.from({ length: count }, (_, n) => ({ id: `${id}-${n}`, data: { bioView: { site: `pieces/${id}` } } }))
  const overlap = (a, b) => a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a)
  /** The pieces as resizing one to a rect leaves them, as the view does. */
  const resized = (pieces, id, rect, options) => {
    const { pieces: valid } = validatePieces(pieces)
    const raw = resizeFrame(valid, id, rect, layoutPieces(valid, options).rects)
    expect(validatePieces(raw).errors).toEqual([])
    return raw
  }

  it('keeps a zone at least as big as its processes need, however small it is made', () => {
    const pieces = [...cell, zone('z')]
    const nodes = cards('z', 3)
    const before = rectOf(laidOut(pieces, { nodes }), 'z')
    const tiny = resized(pieces, 'z', { x: before.x, y: before.y, width: 20, height: 20 }, { nodes })
    const after = rectOf(laidOut(tiny, { nodes }), 'z')
    expect(after.width).toBeGreaterThanOrEqual(3 * (SYMBOL_WIDTH + LABEL_GAP))
    expect(after.height).toBe(before.height)
    expect(contains(rectOf(laidOut(tiny, { nodes }), 'pm'), after)).toBe(true)
  })

  it('gives a zone fitted to its contents the least size they need', () => {
    const pieces = [...cell, zone('z')]
    const nodes = cards('z', 2)
    const before = rectOf(laidOut(pieces, { nodes }), 'z')
    const big = resized(pieces, 'z', { ...before, width: before.width + 300, height: before.height + 200 }, { nodes })
    const fitted = rectOf(laidOut(fitToContents(big, 'z'), { nodes }), 'z')
    expect(fitted.height).toBe(before.height)
    expect(fitted.width).toBeLessThan(before.width)
  })

  it('leaves its container as it was when a zone is first moved, and grows it with a band’s margin past one', () => {
    for (const host of [{ id: 'cell', kind: 'compartment', label: 'Cell' }, ...cell.slice(1)]) {
      const pieces = host.kind === 'membrane' ? [...cell, zone('z')] : [host, zone('z')]
      const outer = host.kind === 'membrane' ? 'pm' : 'cell'
      const { pieces: valid } = validatePieces(pieces)
      const before = layoutPieces(valid)
      const nudged = laidOut(moveFrame(valid, 'z', { x: 0, y: 1 }, before.rects))
      expect(rectOf(nudged, outer).width, outer).toBe(rectOf(before, outer).width)
      const z = rectOf(before, 'z')
      const pushed = laidOut(moveFrame(valid, 'z', { x: 100, y: 0 }, before.rects))
      expect(right(rectOf(pushed, outer)) - right(rectOf(pushed, 'z')), outer).toBe(z.x - rectOf(before, outer).x)
    }
  })

  it('moves a zone with no frame past the row a resized one stands in', () => {
    const pieces = [...cell, zone('a'), zone('b')]
    const a = rectOf(laidOut(pieces), 'a')
    const after = laidOut(resized(pieces, 'a', { ...a, width: a.width - 40 }))
    expect(overlap(rectOf(after, 'a'), rectOf(after, 'b'))).toBe(false)
    expect(contains(rectOf(after, 'pm'), rectOf(after, 'b'))).toBe(true)
  })

  it('pushes a resized zone out of the way of another grown for its processes', () => {
    const pieces = [...cell, zone('a'), zone('b')]
    const first = laidOut(pieces)
    const a = rectOf(first, 'a')
    const b = rectOf(first, 'b')
    const both = resized(resized(pieces, 'a', { ...a, width: 120 }), 'b', { ...b, x: a.x + 140, y: a.y, width: 120 })
    const apart = laidOut(both)
    expect(overlap(rectOf(apart, 'a'), rectOf(apart, 'b'))).toBe(false)
    // Its processes grow a past where b stood, so b moves on to keep the gap it had.
    const nodes = cards('a', 4)
    const pushed = laidOut(both, { nodes })
    expect(rectOf(pushed, 'a').width).toBeGreaterThan(140)
    expect(overlap(rectOf(pushed, 'a'), rectOf(pushed, 'b'))).toBe(false)
    expect(rectOf(pushed, 'b').x - right(rectOf(pushed, 'a'))).toBe(20)
  })
})

describe('what stands in a cell with a fold', () => {
  /** A cell with a fold in from one side, and what stands in it. */
  const folded = (side, at, ...inside) => [
    { id: 'cell', kind: 'compartment', label: 'Cell' },
    { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'] },
    { id: 'f', kind: 'fold', label: 'Fold', membrane: 'pm', side, at },
    ...inside,
  ]
  const apart = (a, b) => right(a) <= b.x || right(b) <= a.x || bottom(a) <= b.y || bottom(b) <= a.y
  const zone = (id) => ({ id, kind: 'zone', label: id, compartment: 'cell' })
  /** Nodes bound to a zone, as its processes. */
  const cards = (id, count) =>
    Array.from({ length: count }, (_, n) => ({ id: `${id}-${n}`, data: { bioView: { site: `pieces/${id}` } } }))

  it('runs a process zone along the wider side of a fold it would cross, in the row it is in', () => {
    const plain = laidOut(folded('bottom', 0.75, zone('z')))
    const layout = laidOut(folded('top', 0.75, zone('z')))
    const cell = rectOf(layout, 'pm')
    const pocket = pocketOf(layout)
    const z = rectOf(layout, 'z')
    expect(z.y).toBe(rectOf(plain, 'z').y)
    expect(apart(z, pocket)).toBe(true)
    // The side before the fold, the wider one, and none of the other.
    expect(z.x).toBeLessThan(pocket.x)
    expect(z.width).toBeGreaterThan(right(cell) - right(pocket))
    expect(contains(cell, z)).toBe(true)
  })

  it('takes the side past a fold when that is the wider', () => {
    const layout = laidOut(folded('top', 0.2, zone('z')))
    expect(rectOf(layout, 'z').x).toBeGreaterThan(right(pocketOf(layout)))
  })

  it('stops a zone short of a fold in from the cell’s side across its row', () => {
    for (const side of ['left', 'right']) {
      const layout = laidOut(folded(side, 0.15, zone('z')))
      const pocket = pocketOf(layout)
      expect(apart(rectOf(layout, 'z'), pocket), side).toBe(true)
      expect(contains(rectOf(layout, 'pm'), rectOf(layout, 'z')), side).toBe(true)
    }
  })

  it('grows the cell until a zone’s processes fit beside the fold', () => {
    for (const side of ['top', 'left', 'right']) {
      for (const at of [0.15, 0.5, 0.75]) {
        const layout = laidOut(folded(side, at, zone('z')), { nodes: cards('z', 3) })
        const z = rectOf(layout, 'z')
        expect(apart(z, pocketOf(layout)), `${side} ${at}`).toBe(true)
        // Room for each cartoon and its name, and a spare place past them.
        expect(z.width, `${side} ${at}`).toBeGreaterThanOrEqual(4 * (SYMBOL_WIDTH + LABEL_GAP))
      }
    }
  })

  it('moves what stands in the cell clear of a fold, whether placed in a row or by its frame', () => {
    const organelle = (frame) => [
      { id: 'org', kind: 'compartment', label: 'Org', parent: 'cell' },
      { id: 'om', kind: 'membrane', label: 'OM', parent: 'cell', encloses: ['org'], ...(frame && { frame }) },
    ]
    for (const side of ['top', 'bottom', 'left', 'right']) {
      for (const at of [0.2, 0.5]) {
        for (const frame of [
          null,
          { x: 0, y: 0, width: 220, height: 150 },
          { x: 300, y: 200, width: 220, height: 150 },
        ]) {
          const layout = laidOut(folded(side, at, zone('z'), ...organelle(frame)))
          const om = rectOf(layout, 'om')
          const where = `${side} ${at} ${JSON.stringify(frame)}`
          expect(apart(om, pocketOf(layout)), where).toBe(true)
          expect(contains(rectOf(layout, 'pm'), om), where).toBe(true)
        }
      }
    }
  })

  it('leaves an organelle beside a fold where it is, with the cleft between them', () => {
    const layout = laidOut(getBuiltInPieceTemplate('cardiomyocyte').pieces)
    const cell = rectOf(layout, 'sarcolemma')
    expect(rectOf(layout, 'sr-membrane')).toMatchObject({ x: cell.x + 80, y: cell.y + 310 })
    for (const id of ['myofilaments', 'mitochondria'])
      expect(apart(rectOf(layout, id), pocketOf(layout, 'sarcolemma'))).toBe(true)
  })
})

/** The pocket of a membrane's fold, its lumen between its walls, in the view's coordinates. */
function pocketOf(layout, membrane = 'pm') {
  const cell = layout.places.get(pieceKey(membrane))
  const { edge, at, half, depth } = cell.folds[0]
  const { x, y, width, height } = cell.rect
  if (edge === 'top') return { x: x + at - half, y, width: 2 * half, height: depth }
  if (edge === 'bottom') return { x: x + at - half, y: y + height - depth, width: 2 * half, height: depth }
  if (edge === 'left') return { x, y: y + at - half, width: depth, height: 2 * half }
  return { x: x + width - depth, y: y + at - half, width: depth, height: 2 * half }
}

describe('making room for what grows', () => {
  /** A cell grown past its frame by proteins on its top side, and compartments standing by it. */
  const proteins = (count) =>
    Array.from({ length: count }, (_, n) => ({
      id: `p${n}`,
      data: { name: `p${n}`, bioView: { site: 'pieces/pm.top' } },
    }))
  const cell = { id: 'cell', kind: 'compartment', label: 'Cell' }
  const pm = {
    id: 'pm',
    kind: 'membrane',
    label: 'PM',
    encloses: ['cell'],
    frame: { x: 0, y: 0, width: 320, height: 240 },
    sides: { top: [{ id: 'top', label: 'Top' }] },
  }
  const beside = (id, x, y) => ({ id, kind: 'compartment', label: id, frame: { x, y, width: 200, height: 120 } })

  it('pushes what it now covers right, keeping the gap it had', () => {
    const raw = [cell, pm, beside('r', 360, 0)]
    const grown = laidOut(raw, { nodes: proteins(6) })
    const cellRect = rectOf(grown, 'pm')
    expect(cellRect.width).toBeGreaterThan(360)
    expect(rectOf(grown, 'r')).toMatchObject({ x: right(cellRect) + 40, y: 0 })
    // With nothing on it, it is where its frame puts it.
    expect(rectOf(laidOut(raw), 'r')).toMatchObject({ x: 360, y: 0 })
  })

  it('pushes what lies below it down, and on to what that then covers', () => {
    const tall = { ...pm, sides: { left: [{ id: 'left', label: 'Left' }] } }
    const nodes = Array.from({ length: 5 }, (_, n) => ({
      id: `p${n}`,
      data: { name: `p${n}`, bioView: { site: 'pieces/pm.left' } },
    }))
    const layout = laidOut([cell, tall, beside('b', 0, 280), beside('bb', 0, 420)], { nodes })
    const cellRect = rectOf(layout, 'pm')
    expect(cellRect.height).toBeGreaterThan(280)
    expect(rectOf(layout, 'b').y).toBe(bottom(cellRect) + 40)
    expect(rectOf(layout, 'bb').y).toBe(bottom(rectOf(layout, 'b')) + 20)
  })

  it('leaves alone what overlapped it at their frames, as it was put so', () => {
    const layout = laidOut([cell, pm, beside('o', 200, 100)], { nodes: proteins(6) })
    expect(rectOf(layout, 'o')).toMatchObject({ x: 200, y: 100 })
  })
})

describe('process zone margins', () => {
  const compartment = { id: 'c', kind: 'compartment', label: 'C' }
  const membrane = { id: 'm', kind: 'membrane', label: 'M', encloses: ['c'] }
  const zone = (id, frame) => ({ id, kind: 'zone', label: id, compartment: 'c', ...(frame && { frame }) })
  const marginsOf = (layout, host, id) => {
    const [outer, inner] = [layout.rects.get(host), layout.rects.get(id)]
    return {
      left: inner.x - outer.x,
      top: inner.y - outer.y,
      right: right(outer) - right(inner),
      bottom: bottom(outer) - bottom(inner),
    }
  }

  it('keeps a zone the same margin from each side of a compartment, starting rows below its name', () => {
    const { left, top, right: past, bottom: below } = marginsOf(laidOut([compartment, zone('z')]), 'c', 'z')
    expect(past).toBe(left)
    expect(below).toBeGreaterThanOrEqual(left)
    // Its name and hint in its upper-left corner (20 and 16 high, with 8 padding each way), then the margin.
    expect(top).toBe(20 + 16 + 2 * 8 + left)
  })

  it('leaves a cell’s name in its upper-left corner once it has a module, the first zone dropped below it', () => {
    const nodes = [{ id: 'n', data: { name: 'n', bioView: { site: 'pieces/c' } } }]
    const empty = marginsOf(laidOut([compartment, membrane, zone('z')]), 'm', 'z')
    const filled = marginsOf(laidOut([compartment, membrane, zone('z')], { nodes }), 'm', 'z')
    // The name 20 high, 32 in from the membrane's middle, then the margin past it.
    expect(filled.top).toBe(32 + 20 + 16)
    // With no module, its name is centred with its hint below the zones.
    expect(empty.top).toBe(empty.left)
  })

  it('keeps a zone further in from a membrane, past its band and clear of its rounded corners', () => {
    const plain = marginsOf(laidOut([compartment, zone('z')]), 'c', 'z')
    const tight = { ...membrane, frame: { x: 0, y: 0, width: 120, height: 120 } }
    const inCell = marginsOf(laidOut([compartment, tight, zone('z')]), 'm', 'z')
    expect([inCell.top, inCell.right]).toEqual([inCell.left, inCell.left])
    expect(inCell.left).toBeGreaterThan(plain.left)
    // Its rounded corner keeps its margin from the inside of the band round the cell's corner.
    const fromCorner = Math.hypot(CELL_RADIUS - (inCell.left + 8), CELL_RADIUS - (inCell.top + 8)) + 8
    expect(CELL_RADIUS - 12 - fromCorner).toBeGreaterThanOrEqual(plain.left)
  })

  it('keeps a zone dragged into a corner its margin in, as one laid out in a row is', () => {
    const row = marginsOf(laidOut([compartment, membrane, zone('z')]), 'm', 'z')
    const dragged = laidOut([compartment, membrane, zone('z', { x: 0, y: 0, width: 200, height: 88 })])
    expect(marginsOf(dragged, 'm', 'z')).toMatchObject({ left: row.left, top: row.top })
  })

  it('keeps a zone clear of the proteins on a side of a membrane, with their names', () => {
    const bare = marginsOf(laidOut([compartment, membrane, zone('z')]), 'm', 'z')
    const nodes = [{ id: 'p', data: { name: 'p', bioView: { site: 'pieces/m.top' } } }]
    const withProtein = marginsOf(laidOut([compartment, membrane, zone('z')], { nodes }), 'm', 'z')
    expect(withProtein.top).toBeGreaterThan(bare.top)
    expect(withProtein.left).toBe(bare.left)
  })
})

describe('a joint between cells that touch', () => {
  const cellAt = (id, x, y) => [
    { id, kind: 'compartment', label: id },
    { id: `m${id}`, kind: 'membrane', label: `M${id}`, encloses: [id], frame: { x, y, width: 320, height: 240 } },
  ]
  const joined = (dy) =>
    laidOut([
      ...cellAt('a', 0, 0),
      ...cellAt('b', 320, dy),
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'], flux: 'bridge' },
    ]).places.get(pieceKey('t')).zone

  it('sits in the middle of the side they share, as big as a joint is', () => {
    const zone = joined(0)
    expect(zone.y + zone.height / 2).toBe(120)
    expect(zone.height).toBe(joined(60).height)
  })

  it('is no longer than where both membranes run straight, past their rounded corners, where they share little', () => {
    // They share 100 to 240 down; both run straight from 100 + CELL_RADIUS to 240 - CELL_RADIUS.
    const zone = joined(100)
    expect(zone.y).toBe(100 + CELL_RADIUS)
    expect(bottom(zone)).toBe(240 - CELL_RADIUS)
  })
})

describe('compartments docked inside a membrane on several sides', () => {
  const layout = laidOut(getBuiltInPieceTemplate('rod-photoreceptor').pieces)
  const cell = rectOf(layout, 'plasma-membrane')
  const inside = {
    x: cell.x + INNER_INSET,
    y: cell.y + INNER_INSET,
    width: cell.width - 2 * INNER_INSET,
    height: cell.height - 2 * INNER_INSET,
  }

  it('keeps each clear of the membrane on every side, not only the side each dock pushes it in from', () => {
    for (const id of ['outer-segment', 'inner-segment']) expect(contains(inside, rectOf(layout, id))).toBe(true)
    expect(rectOf(layout, 'outer-segment')).toMatchObject({ x: inside.x, y: inside.y, height: inside.height })
    expect(right(rectOf(layout, 'inner-segment'))).toBe(right(inside))
  })

  it('still meets the other where their docks split the sides', () => {
    expect(right(rectOf(layout, 'outer-segment'))).toBe(rectOf(layout, 'inner-segment').x)
  })

  it('clips each to the membrane’s rounded inside, in its own coordinates', () => {
    for (const id of ['outer-segment', 'inner-segment']) {
      const rect = rectOf(layout, id)
      expect(layout.places.get(pieceKey(id)).clip).toEqual({
        x: inside.x - rect.x,
        y: inside.y - rect.y,
        width: inside.width,
        height: inside.height,
        radius: CELL_RADIUS - INNER_INSET,
      })
    }
  })

  it('leaves compartments docked outside unclipped', () => {
    expect(layout.places.get(pieceKey('extracellular')).clip).toBeUndefined()
  })
})

describe('a bridge that pinches its membrane to a neck', () => {
  const rod = getBuiltInPieceTemplate('rod-photoreceptor').pieces
  const layout = laidOut(rod)
  const cell = rectOf(layout, 'plasma-membrane')
  const membrane = layout.places.get(pieceKey('plasma-membrane'))

  it('pinches the rod’s top and bottom half way along with flat pockets, each in to the channel’s wall', () => {
    const pocket = { at: cell.width / 2, half: NECK.half, depth: 130 - NECK.open, flat: true, tone: 'sky' }
    expect(membrane.necks).toEqual([
      { edge: 'top', ...pocket },
      { edge: 'bottom', ...pocket },
    ])
    // Not as folds: they have no names, grips or proteins of their own.
    expect(membrane.folds).toBeUndefined()
    expect(membrane.shape.necks).toEqual([
      { edge: 'top', at: 0.5 },
      { edge: 'bottom', at: 0.5 },
    ])
  })

  it('cuts both pockets, grown by INNER_INSET, out of each segment, which meet in the channel', () => {
    const middle = cell.x + cell.width / 2
    for (const id of ['outer-segment', 'inner-segment']) {
      const rect = rectOf(layout, id)
      const { cutouts } = layout.places.get(pieceKey(id))
      expect(cutouts).toHaveLength(2)
      for (const hole of cutouts) {
        // As far along as the pocket's mouth's rounded corners reach, and its outline drawn as the pocket's is.
        expect(hole).toMatchObject({
          x: middle - NECK.half - CELL_RADIUS - rect.x,
          width: 2 * (NECK.half + CELL_RADIUS),
        })
        expect(hole.radius).toBeUndefined()
        const shifted = { ...cell, x: cell.x - rect.x, y: cell.y - rect.y }
        expect(hole.d).toBe(
          notchPath(shifted, neckPocket(cell, membrane.shape.necks[cutouts.indexOf(hole)]), INNER_INSET),
        )
      }
      const [top, under] = cutouts
      expect(top.y + top.height + rect.y).toBe(cell.y + 130 - NECK.open + INNER_INSET)
      expect(under.y + rect.y).toBe(bottom(cell) - (130 - NECK.open + INNER_INSET))
    }
    // Each covers its half of the channel: they meet half way along it.
    expect(rectOf(layout, 'outer-segment').x + rectOf(layout, 'outer-segment').width).toBe(middle)
    expect(rectOf(layout, 'inner-segment').x).toBe(middle)
  })

  it('draws each segment’s skin in its body, clear of the channel', () => {
    const middle = cell.x + cell.width / 2
    const outer = rectOf(layout, 'outer-segment')
    const inner = rectOf(layout, 'inner-segment')
    expect(layout.places.get(pieceKey('outer-segment')).body).toEqual({
      x: 0,
      y: 0,
      width: middle - NECK.half - INNER_INSET - outer.x,
      height: outer.height,
    })
    const body = middle + NECK.half + INNER_INSET - inner.x
    expect(layout.places.get(pieceKey('inner-segment')).body).toEqual({
      x: body,
      y: 0,
      width: inner.width - body,
      height: inner.height,
    })
  })

  it('puts the cilium’s room in the channel, across it, as big as a bridge’s between two cells', () => {
    const cilium = layout.places.get(pieceKey('cilium'))
    expect(cilium).toMatchObject({
      joint: 'bridge',
      zone: { width: 2 * (NECK.half + MEMBRANE_BAND_HALF), height: CARD.height + 16 },
    })
    expect(cilium.zone.x + cilium.zone.width / 2).toBe(cell.x + cell.width / 2)
    expect(cilium.zone.y + cilium.zone.height / 2).toBe(cell.y + cell.height / 2)
    // Its name, below its room, is in the gap below the channel's wall.
    expect(cilium.zone.y + cilium.zone.height).toBeGreaterThan(
      cell.y + cell.height / 2 + NECK.open + MEMBRANE_BAND_HALF,
    )
    expect(cilium.vertical).toBeUndefined()
  })

  it('draws everything where it would be without the neck', () => {
    const unpinched = rod.map((piece) => (piece.id === 'cilium' ? { ...piece, flux: 'diffusion' } : piece))
    expect(layout.rects).toEqual(laidOut(unpinched).rects)
  })

  /** Two compartments filling a membrane, split at `at` along a pair of its opposite sides, joined by a bridge. */
  const pinched = (sides, ends, at = 0.5) => [
    {
      id: 'a',
      kind: 'compartment',
      label: 'A',
      docks: [
        ...sides.map((side) => ({ on: 'm', side, face: 'inside', to: at })),
        { on: 'm', side: ends[0], face: 'inside' },
      ],
    },
    {
      id: 'b',
      kind: 'compartment',
      label: 'B',
      docks: [
        ...sides.map((side) => ({ on: 'm', side, face: 'inside', from: at })),
        { on: 'm', side: ends[1], face: 'inside' },
      ],
    },
    {
      id: 'm',
      kind: 'membrane',
      label: 'M',
      encloses: ['a', 'b'],
      frame: { x: 0, y: 0, width: 600, height: 400 },
    },
    { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'], flux: 'bridge' },
  ]

  it('pinches a hand-built pair side by side the same way', () => {
    const built = laidOut(pinched(['top', 'bottom'], ['left', 'right'], 0.4))
    const m = rectOf(built, 'm')
    expect(built.places.get(pieceKey('m')).necks.map(({ edge, at, depth }) => [edge, at, depth])).toEqual([
      ['top', 0.4 * m.width, m.height / 2 - NECK.open],
      ['bottom', 0.4 * m.width, m.height / 2 - NECK.open],
    ])
    expect(built.places.get(pieceKey('a')).cutouts).toHaveLength(2)
  })

  it('pinches a row of three to two necks, the middle body cut back at both, each bridge in its own channel', () => {
    const dock = (side, from, to) => ({ on: 'm', side, face: 'inside', from, to })
    const row = [
      { id: 'a', kind: 'compartment', label: 'A', docks: [dock('top', 0, 0.3), dock('bottom', 0, 0.3), dock('left')] },
      { id: 'b', kind: 'compartment', label: 'B', docks: [dock('top', 0.3, 0.7), dock('bottom', 0.3, 0.7)] },
      { id: 'c', kind: 'compartment', label: 'C', docks: [dock('top', 0.7, 1), dock('bottom', 0.7, 1), dock('right')] },
      {
        id: 'm',
        kind: 'membrane',
        label: 'M',
        encloses: ['a', 'b', 'c'],
        frame: { x: 0, y: 0, width: 1200, height: 400 },
      },
      { id: 'ab', kind: 'tube', label: 'AB', ends: ['a', 'b'], flux: 'bridge' },
      { id: 'bc', kind: 'tube', label: 'BC', ends: ['b', 'c'], flux: 'bridge' },
    ]
    const built = laidOut(row)
    const m = rectOf(built, 'm')
    expect(built.places.get(pieceKey('m')).necks.map(({ edge, at }) => [edge, at])).toEqual([
      ['top', 0.3 * m.width],
      ['bottom', 0.3 * m.width],
      ['top', 0.7 * m.width],
      ['bottom', 0.7 * m.width],
    ])
    // The middle body stops short of both channels.
    const b = rectOf(built, 'b')
    const body = built.places.get(pieceKey('b')).body
    expect(body.x + b.x).toBe(m.x + 0.3 * m.width + NECK.half + INNER_INSET)
    expect(body.x + body.width + b.x).toBe(m.x + 0.7 * m.width - NECK.half - INNER_INSET)
    // Each bridge's room is centred in its own channel.
    for (const [id, at] of [
      ['ab', 0.3],
      ['bc', 0.7],
    ]) {
      const zone = built.places.get(pieceKey(id)).zone
      expect(zone.x + zone.width / 2).toBe(m.x + at * m.width)
    }
  })

  it('runs the bridge down through the waist of a pair one above the other', () => {
    const built = laidOut(pinched(['left', 'right'], ['top', 'bottom']))
    const m = rectOf(built, 'm')
    expect(built.places.get(pieceKey('m')).necks.map(({ edge }) => edge)).toEqual(['left', 'right'])
    const tube = built.places.get(pieceKey('t'))
    expect(tube.vertical).toBe(true)
    expect(tube.zone).toMatchObject({ width: CARD.height + 16, height: 2 * (NECK.half + MEMBRANE_BAND_HALF) })
    expect(tube.zone.x + tube.zone.width / 2).toBe(m.x + m.width / 2)
    expect(tube.zone.y + tube.zone.height / 2).toBe(m.y + m.height / 2)
  })
})

describe('the area skins the pieces are drawn with', () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'
  const area = (id, appliesTo, terms) => ({ id, name: id, appliesTo, ...(terms && { terms }), svg: SVG })

  it('gives a cell its inside’s skin, never its membrane’s, and a compartment its own', async () => {
    const { setLoadedSkins } = await import('../../../../../src/services/bioView/skinRegistry.js')
    setLoadedSkins([area('local:cyto', ['cytosol']), area('local:sea', ['extracellular'])])
    try {
      const cell = (skins) => [
        { id: 'c', kind: 'compartment', label: 'C', ...(skins.bulk && { skin: skins.bulk }) },
        { id: 'm', kind: 'membrane', label: 'M', encloses: ['c'], ...(skins.membrane && { skin: skins.membrane }) },
        {
          id: 'out',
          kind: 'compartment',
          label: 'Out',
          docks: [{ on: 'm', side: 'top', face: 'outside' }],
          skin: { ref: 'local:sea' },
        },
      ]
      const skinOf = (layout, id) => layout.places.get(pieceKey(id))?.skin
      const onBulk = laidOut(cell({ bulk: { ref: 'local:cyto', mode: 'cover' } }))
      expect(skinOf(onBulk, 'm')).toMatchObject({ ref: 'local:cyto', mode: 'cover' })
      expect(skinOf(onBulk, 'out')).toMatchObject({ ref: 'local:sea' })
      // A skin on the membrane is no area skin of its cell's.
      expect(skinOf(laidOut(cell({ membrane: { ref: 'local:cyto' } })), 'm')).toBeUndefined()
      // One chosen for another kind of area is drawn still, as for a fluid moved into a cell.
      expect(skinOf(laidOut(cell({ bulk: { ref: 'local:sea' } })), 'm')).toMatchObject({ ref: 'local:sea' })
    } finally {
      setLoadedSkins([])
    }
  })

  it('draws an area its term matches unless none is chosen, and a cell with no inside of its own with none', async () => {
    const { setLoadedSkins } = await import('../../../../../src/services/bioView/skinRegistry.js')
    setLoadedSkins([area('local:outer', ['subcompartment'], ['GO:0099998'])])
    try {
      const raw = [
        {
          id: 'os',
          kind: 'compartment',
          label: 'OS',
          term: 'GO:0099998',
          docks: ['top', 'bottom', 'left'].map((side) => ({
            on: 'm',
            side,
            face: 'inside',
            ...(side !== 'left' && { to: 0.5 }),
          })),
        },
        {
          id: 'is',
          kind: 'compartment',
          label: 'IS',
          docks: ['top', 'bottom', 'right'].map((side) => ({
            on: 'm',
            side,
            face: 'inside',
            ...(side !== 'right' && { from: 0.5 }),
          })),
        },
        { id: 'm', kind: 'membrane', label: 'M', encloses: ['os', 'is'] },
      ]
      const layout = laidOut(raw)
      expect(layout.places.get(pieceKey('os')).skin).toEqual({ ref: 'local:outer' })
      expect(layout.places.get(pieceKey('is')).skin).toBeUndefined()
      expect(layout.places.get(pieceKey('m')).skin).toBeUndefined()
      const plain = laidOut(raw.map((piece) => (piece.id === 'os' ? { ...piece, skin: { ref: 'none' } } : piece)))
      expect(plain.places.get(pieceKey('os')).skin).toBeUndefined()
    } finally {
      setLoadedSkins([])
    }
  })
})

describe('the line skins membranes are drawn with', () => {
  it('draws a membrane as a bilayer unless one that applies is chosen', () => {
    const raw = (skin) => [
      { id: 'c', kind: 'compartment', label: 'C' },
      { id: 'm', kind: 'membrane', label: 'M', encloses: ['c'], ...(skin && { skin: { ref: skin } }) },
      { id: 'o', kind: 'compartment', label: 'O', parent: 'c' },
      { id: 'om', kind: 'membrane', label: 'OM', parent: 'c', encloses: ['o'], ...(skin && { skin: { ref: skin } }) },
    ]
    const skinOf = (layout, id) => layout.places.get(pieceKey(id)).membraneSkin
    expect(skinOf(laidOut(raw()), 'm')).toBe('bilayer')
    expect(skinOf(laidOut(raw('wall')), 'm')).toBe('wall')
    // A double membrane is offered for an organelle, but one chosen is drawn on a cell too, as for an organelle
    // moved out of its cell.
    const doubled = laidOut(raw('double-membrane'))
    expect(skinOf(doubled, 'om')).toBe('double-membrane')
    expect(skinOf(doubled, 'm')).toBe('double-membrane')
  })
})

describe('the skins tubes’ joints are drawn with', () => {
  it('draws a joint by its flux unless one that suits it is chosen', () => {
    const raw = (flux, skin) => [
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 200, height: 100 } },
      { id: 'b', kind: 'compartment', label: 'B', frame: { x: 200, y: 0, width: 200, height: 100 } },
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'], flux, ...(skin && { skin: { ref: skin } }) },
    ]
    const skinOf = (layout) => layout.places.get(pieceKey('t')).jointSkin
    expect(skinOf(laidOut(raw('bridge')))).toBe('open-way')
    expect(skinOf(laidOut(raw('bridge', 'dashed-way')))).toBe('dashed-way')
    expect(skinOf(laidOut(raw('junction', 'dashed-way')))).toBe('connexon-pair')
  })
})

describe('a compartment docked to a membrane side and a fold', () => {
  it('is drawn the same whichever dock was made first', () => {
    const template = getBuiltInPieceTemplate('cardiomyocyte').pieces
    const reversed = template.map((piece) =>
      piece.id === 'cleft' ? { ...piece, docks: [...piece.docks].reverse() } : piece,
    )
    const placeOf = (raw) => laidOut(raw).places.get(pieceKey('cleft'))
    expect(placeOf(reversed)).toMatchObject({ form: placeOf(template).form, rect: placeOf(template).rect })
    expect(placeOf(template).form).toBe('inner')
  })

  const folded = (side, at, depth, extra) => [
    { id: 'cell', kind: 'compartment', label: 'Cell' },
    { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame: { x: 0, y: 0, width: 600, height: 600 } },
    { id: 'tt', kind: 'fold', label: 'TT', membrane: 'pm', side, at, depth },
    { id: 'lum', kind: 'compartment', label: 'Lum', parent: 'cell' },
    ...extra,
  ]

  it('stops short of a fold in from the left by INNER_INSET, below an organelle, so its membrane is whole', () => {
    const layout = laidOut(
      folded('left', 0.7, 400, [
        {
          id: 'om',
          kind: 'membrane',
          label: 'OM',
          parent: 'cell',
          encloses: ['lum'],
          frame: { x: 200, y: 100, width: 200, height: 200 },
        },
        {
          id: 'cleft',
          kind: 'compartment',
          label: 'Cleft',
          parent: 'cell',
          docks: [
            { on: 'tt', face: 'inside' },
            { on: 'om', side: 'bottom', face: 'outside' },
          ],
        },
      ]),
    )
    const { at, half } = layout.places.get(pieceKey('pm')).folds[0]
    const cleft = rectOf(layout, 'cleft')
    expect(cleft.y).toBe(bottom(rectOf(layout, 'om')) - CELL_RADIUS / 2)
    expect(bottom(cleft)).toBe(at - half - INNER_INSET)
    expect(layout.places.get(pieceKey('cleft')).cutouts).toBeUndefined()
  })

  it('docked inside a fold and a side of the same membrane, leaves the fold clear', () => {
    const layout = laidOut(
      folded('top', 0.5, 200, [
        {
          id: 'micro',
          kind: 'compartment',
          label: 'Micro',
          parent: 'cell',
          docks: [
            { on: 'tt', face: 'inside' },
            { on: 'pm', side: 'top', face: 'inside', from: 0.3, to: 0.7 },
          ],
        },
      ]),
    )
    const { at, half, depth } = layout.places.get(pieceKey('pm')).folds[0]
    const micro = rectOf(layout, 'micro')
    const { cutouts } = layout.places.get(pieceKey('micro'))
    expect(cutouts).toHaveLength(1)
    const [cutout] = cutouts
    // The hole is the fold and INNER_INSET round it, in the compartment's own coordinates.
    expect(cutout).toMatchObject({
      x: at - half - INNER_INSET - micro.x,
      width: 2 * (half + INNER_INSET),
      radius: half + INNER_INSET,
    })
    expect(cutout.y + cutout.height + micro.y).toBe(depth + INNER_INSET)
  })
})

describe('a compartment in a fold’s lumen', () => {
  const filled = [
    ...getBuiltInPieceTemplate('cardiomyocyte').pieces,
    {
      id: 'lumen',
      kind: 'compartment',
      label: 'Lumen',
      parent: 'extracellular',
      tone: 'rose',
      docks: [{ on: 't-tubule', face: 'outside' }],
    },
  ]

  it('is drawn between the fold’s walls, INNER_INSET in from them and its end, over the cell', () => {
    const layout = laidOut(filled)
    const cell = layout.places.get(pieceKey('sarcolemma'))
    const { at, half, depth } = cell.folds[0]
    expect(rectOf(layout, 'lumen')).toEqual({
      x: cell.rect.x + at - half + INNER_INSET,
      y: cell.rect.y,
      width: 2 * (half - INNER_INSET),
      height: depth - INNER_INSET,
    })
    expect(layout.places.get(pieceKey('lumen'))).toMatchObject({
      kind: 'region',
      form: 'lumen',
      parent: pieceKey('sarcolemma'),
      lumen: { edge: 'top', radius: half - INNER_INSET },
      tone: 'rose',
    })
    expect(layout.places.get(pieceKey('lumen')).edge).toBeUndefined()
    // The cell fills its fold in the lumen's colour.
    expect(cell.folds[0].tone).toBe('rose')
    // A drop in it is told from its cell's by its being a lumen.
    expect(layout.sites.find((site) => site.path === 'lumen')).toMatchObject({ lumen: true })
  })

  it('moves nothing else', () => {
    const without = laidOut(getBuiltInPieceTemplate('cardiomyocyte').pieces)
    const layout = laidOut(filled)
    for (const [id, rect] of without.rects) expect(layout.rects.get(id), id).toEqual(rect)
  })
})

describe('a gap between two cells', () => {
  it('has a grip on the far cell’s facing side, in from the gap’s lower or right end', () => {
    const two = laidOut(getBuiltInPieceTemplate('two-cell-epithelium').pieces)
    const [b, gap] = [two.rects.get('b-membrane'), two.rects.get('paracellular')]
    expect(two.places.get('grip:gap:paracellular')).toMatchObject({
      kind: 'grip',
      grip: 'gap',
      piece: 'paracellular',
      x: b.x,
      y: bottom(gap) - 8,
    })
    const synapse = laidOut(getBuiltInPieceTemplate('chemical-synapse').pieces)
    const [post, cleft] = [synapse.rects.get('post-membrane'), synapse.rects.get('cleft')]
    expect(synapse.places.get('grip:gap:cleft')).toMatchObject({ x: right(cleft) - 8, y: post.y })
    // A cleft between an organelle and a fold is no gap between two cells.
    expect(laidOut(getBuiltInPieceTemplate('cardiomyocyte').pieces).places.has('grip:gap:cleft')).toBe(false)
  })
})

describe('a docked compartment with something standing in it', () => {
  const frame = { x: 100, y: 100, width: 420, height: 300 }
  const cell = (extra) => [
    { id: 'cell', kind: 'compartment', label: 'Cell' },
    { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame },
    ...extra,
  ]
  const holding = (dock, more = {}) =>
    cell([
      { id: 'fluid', kind: 'compartment', label: 'Fluid', docks: [{ on: 'pm', from: 0, to: 1, ...dock }], ...more },
      {
        id: 'pool',
        kind: 'compartment',
        label: 'Pool',
        parent: 'fluid',
        frame: { x: 60, y: 50, width: 320, height: 240 },
      },
      { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'fluid' },
    ])

  for (const side of ['top', 'bottom', 'left', 'right']) {
    it(`reaches further out from a ${side} side until it holds it, its cell where it was`, () => {
      const layout = laidOut(holding({ side, face: 'outside' }))
      const fluid = layout.rects.get('fluid')
      expect(contains(fluid, layout.rects.get('pool'))).toBe(true)
      expect(contains(fluid, layout.rects.get('zone'))).toBe(true)
      // What stands in it is clear of the cell it is against.
      const host = layout.rects.get('pm')
      const pool = layout.rects.get('pool')
      const apart = right(pool) <= host.x || pool.x >= right(host) || bottom(pool) <= host.y || pool.y >= bottom(host)
      expect(apart).toBe(true)
      expect(host).toMatchObject({ x: frame.x, y: frame.y })
    })
  }

  it('keeps a depth it was given that is more than it needs', () => {
    const layout = laidOut(holding({ side: 'bottom', face: 'outside' }, { depth: 600 }))
    expect(layout.rects.get('fluid').height).toBe(600 + CELL_RADIUS)
    expect(layout.rects.get('pm')).toEqual(frame)
  })

  it('has its cell grow until its stretch of a side is long enough', () => {
    const layout = laidOut(holding({ side: 'top', face: 'outside', from: 0.5, to: 1 }))
    const fluid = layout.rects.get('fluid')
    expect(contains(fluid, layout.rects.get('pool'))).toBe(true)
    // Half the side holds what needs more than 380 across.
    expect(layout.rects.get('pm').width).toBeGreaterThan(760)
    expect(layout.rects.get('pm')).toMatchObject({ x: frame.x, y: frame.y, height: frame.height })
  })

  it('docked inside a side, reaches further in, its cell growing to hold it', () => {
    const layout = laidOut(holding({ side: 'bottom', face: 'inside', from: 0, to: 1 }, { parent: 'cell' }))
    const fluid = layout.rects.get('fluid')
    expect(contains(fluid, layout.rects.get('pool'))).toBe(true)
    expect(contains(layout.rects.get('pm'), fluid)).toBe(true)
    expect(layout.rects.get('pm').height).toBeGreaterThan(frame.height)
  })

  it('as a segment of a cell with no single inside, has the cell grow on both axes', () => {
    const rod = getBuiltInPieceTemplate('rod-photoreceptor').pieces
    const before = laidOut(rod).rects
    const layout = laidOut([
      ...rod,
      {
        id: 'pool',
        kind: 'compartment',
        label: 'Pool',
        parent: 'inner-segment',
        frame: { x: 40, y: 40, width: before.get('inner-segment').width + 100, height: 400 },
      },
    ])
    expect(contains(layout.rects.get('inner-segment'), layout.rects.get('pool'))).toBe(true)
    expect(contains(layout.rects.get('plasma-membrane'), layout.rects.get('inner-segment'))).toBe(true)
    expect(layout.rects.get('plasma-membrane').width).toBeGreaterThan(before.get('plasma-membrane').width)
    expect(layout.rects.get('plasma-membrane').height).toBeGreaterThan(before.get('plasma-membrane').height)
  })

  it('grows a cleft beside a fold for the process zones in it, the fold dipping deeper and the organelle longer', () => {
    const cardiomyocyte = getBuiltInPieceTemplate('cardiomyocyte').pieces
    const before = laidOut(cardiomyocyte).rects
    const zones = [
      { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cleft' },
      { id: 'zone-2', kind: 'zone', label: 'Zone 2', compartment: 'cleft' },
    ]
    const layout = laidOut([...cardiomyocyte, ...zones])
    const cleft = layout.rects.get('cleft')
    for (const { id } of zones) expect(contains(cleft, layout.rects.get(id))).toBe(true)
    expect(cleft.height).toBeGreaterThan(before.get('cleft').height)
    // It still starts where it did: only what it is against makes room for it.
    expect(cleft).toMatchObject({ x: before.get('cleft').x, y: before.get('cleft').y })
    expect(layout.rects.get('sr-membrane').height).toBeGreaterThan(before.get('sr-membrane').height)
    expect(contains(layout.rects.get('sarcolemma'), layout.rects.get('sr-membrane'))).toBe(true)
    // The zones keep clear of the organelle's membrane, which the cleft runs in under, and of the fold's wall, which
    // the cleft stops INNER_INSET short of.
    expect(layout.rects.get('zone').x).toBeGreaterThan(right(layout.rects.get('sr-membrane')))
    const { at, half } = layout.places.get(pieceKey('sarcolemma')).folds[0]
    const wall = layout.rects.get('sarcolemma').x + at - half
    expect(right(cleft)).toBe(wall - INNER_INSET)
    for (const { id } of zones) expect(right(layout.rects.get(id))).toBeLessThan(wall - INNER_INSET)
  })

  describe('proteins facing a cleft', () => {
    /** The cardiomyocyte with its SR's frame moved down by `dy`, and `count` proteins on its junctional side. */
    const moved = (dy, count = 1, extra = {}) => {
      const pieces = getBuiltInPieceTemplate('cardiomyocyte').pieces.map((piece) =>
        piece.id === 'sr-membrane' ? { ...piece, frame: { ...piece.frame, y: piece.frame.y + dy, ...extra } } : piece,
      )
      const nodes = Array.from({ length: count }, (_, n) => ({
        id: `p${n}`,
        data: { name: `p${n}`, bioView: { site: 'pieces/sr-membrane.junctional' } },
      }))
      return laidOut(pieces, { nodes })
    }
    /** Whether a protein lies on the SR's right side and, along it, within the cleft, its symbol and all. */
    const besideCleft = (layout, id) => {
      const [sr, cleft] = [layout.rects.get('sr-membrane'), layout.rects.get('cleft')]
      const { x, y } = layout.places.get(id)
      return x === right(sr) && y - SYMBOL_WIDTH / 2 >= cleft.y - 0.5 && y + SYMBOL_WIDTH / 2 <= bottom(cleft) + 0.5
    }

    it('stands within the cleft as the SR is laid out, and beside its middle', () => {
      const layout = moved(0)
      const cleft = layout.rects.get('cleft')
      expect(besideCleft(layout, 'p0')).toBe(true)
      expect(layout.places.get('p0').y).toBeCloseTo(cleft.y + cleft.height / 2)
    })

    it('stays within the cleft as the SR moves up beside the fold, or down past its end', () => {
      for (const dy of [-200, -100, 40, 70]) {
        const layout = moved(dy)
        expect(layout.rects.get('cleft').height).toBeLessThan(layout.rects.get('sr-membrane').height)
        expect(besideCleft(layout, 'p0'), `moved ${dy}`).toBe(true)
      }
      // Down past the fold's end, the protein, all along the SR's side before, is centred on the cleft.
      const layout = moved(40)
      const cleft = layout.rects.get('cleft')
      expect(layout.places.get('p0').y).toBeCloseTo(cleft.y + cleft.height / 2)
    })

    it('has the fold dip in deeper where the cleft is too short for them', () => {
      const depthOf = (layout) => layout.places.get(pieceKey('sarcolemma')).folds[0].depth
      const [none, one, three] = [0, 1, 3].map((count) => moved(70, count))
      expect(depthOf(none)).toBe(450)
      expect(depthOf(one)).toBeGreaterThan(450)
      expect(depthOf(three)).toBeGreaterThan(depthOf(one))
      expect(besideCleft(one, 'p0')).toBe(true)
      for (const id of ['p0', 'p1', 'p2']) expect(besideCleft(three, id), id).toBe(true)
      // Spaced as along any side.
      const ys = ['p0', 'p1', 'p2'].map((id) => three.places.get(id).y)
      expect(ys[1] - ys[0]).toBeCloseTo(SLOT_PITCH)
      // The SR itself is where it was put: only the fold makes room.
      expect(three.rects.get('sr-membrane')).toMatchObject({ x: 80, y: 380 })
    })

    it('stands along the whole side as any do where the SR is clear of the fold', () => {
      // Below the fold's end, the cleft is drawn whole.
      const layout = moved(85, 1)
      expect(layout.rects.get('cleft').height).toBeGreaterThan(layout.rects.get('sr-membrane').height)
      expect(layout.places.get(pieceKey('cleft')).rect).toBeDefined()
      const sr = layout.rects.get('sr-membrane')
      expect(layout.places.get('p0')).toMatchObject({ x: right(sr), y: sr.y + sr.height / 2 })
    })

    it('puts the proteins on the fold down the wall facing the cleft, within it', () => {
      const pieces = getBuiltInPieceTemplate('cardiomyocyte').pieces
      const nodes = ['a', 'b'].map((id) => ({ id, data: { name: id, bioView: { site: 'pieces/t-tubule' } } }))
      const layout = laidOut(pieces, { nodes })
      const cleft = layout.rects.get('cleft')
      const { at, half } = layout.places.get(pieceKey('sarcolemma')).folds[0]
      for (const id of ['a', 'b']) {
        const { x, y } = layout.places.get(id)
        expect(x).toBe(layout.rects.get('sarcolemma').x + at - half)
        expect(y).toBeGreaterThanOrEqual(cleft.y)
        expect(y).toBeLessThanOrEqual(bottom(cleft))
      }
      // The drop slots are where they are drawn, with the next past them.
      const site = layout.sites.find((each) => each.path === 't-tubule')
      expect(site.slots.slice(0, 2).map(({ x, y }) => ({ x, y }))).toEqual(
        ['a', 'b'].map((id) => ({ x: layout.places.get(id).x, y: layout.places.get(id).y })),
      )
    })

    it('offers its empty side’s drop slot, and names it, beside the cleft', () => {
      const layout = moved(70, 0)
      const cleft = layout.rects.get('cleft')
      const site = layout.sites.find((each) => each.path === 'sr-membrane.junctional')
      expect(site.slots[0].y).toBeCloseTo(cleft.y + cleft.height / 2)
      const label = layout.places.get(pieceKey('sr-membrane')).facetLabels.find((each) => each.facetId === 'junctional')
      expect(label.along + layout.rects.get('sr-membrane').y).toBeCloseTo(cleft.y + cleft.height / 2)
    })
  })

  it('moves a fold on for the process zones in a cleft too narrow for them, its wall clear of them', () => {
    const cardiomyocyte = getBuiltInPieceTemplate('cardiomyocyte').pieces.map((piece) =>
      piece.id === 'sr-membrane' ? { ...piece, frame: { ...piece.frame, width: 330 } } : piece,
    )
    const before = laidOut(cardiomyocyte)
    const layout = laidOut([...cardiomyocyte, { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cleft' }])
    const wallOf = ({ places, rects }) => {
      const { at, half } = places.get(pieceKey('sarcolemma')).folds[0]
      return rects.get('sarcolemma').x + at - half
    }
    expect(wallOf(layout)).toBeGreaterThan(wallOf(before))
    const [cleft, zone] = ['cleft', 'zone'].map((id) => layout.rects.get(id))
    expect(right(cleft)).toBe(wallOf(layout) - INNER_INSET)
    expect(contains(cleft, zone)).toBe(true)
    expect(zone.x).toBeGreaterThan(right(layout.rects.get('sr-membrane')))
  })

  it('pushes two cells apart for the process zones in the cleft between them', () => {
    const synapse = getBuiltInPieceTemplate('chemical-synapse').pieces
    const before = laidOut(synapse).rects
    const layout = laidOut([...synapse, { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cleft' }])
    const [pre, post, zone] = ['pre-membrane', 'post-membrane', 'zone'].map((id) => layout.rects.get(id))
    expect(pre).toEqual(before.get('pre-membrane'))
    expect(post.y).toBeGreaterThan(before.get('post-membrane').y)
    expect(post).toMatchObject({ x: before.get('post-membrane').x, width: before.get('post-membrane').width })
    expect(contains(layout.rects.get('cleft'), zone)).toBe(true)
    expect(zone.y).toBeGreaterThan(bottom(pre))
    expect(bottom(zone)).toBeLessThan(post.y)
  })

  it('pushes an organelle in from its cell’s membrane for the zones in the cleft between them', () => {
    const pieces = [
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame: { x: 0, y: 0, width: 600, height: 400 } },
      { id: 'lumen', kind: 'compartment', label: 'Lumen', parent: 'cell' },
      {
        id: 'om',
        kind: 'membrane',
        label: 'OM',
        parent: 'cell',
        encloses: ['lumen'],
        frame: { x: 60, y: 120, width: 240, height: 200 },
      },
      {
        id: 'cleft',
        kind: 'compartment',
        label: 'Cleft',
        parent: 'cell',
        docks: [
          { on: 'om', side: 'left', face: 'outside' },
          { on: 'pm', side: 'left', face: 'inside' },
        ],
      },
    ]
    const before = laidOut(pieces).rects
    const layout = laidOut([...pieces, { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cleft' }])
    expect(layout.rects.get('om').x).toBeGreaterThan(before.get('om').x)
    expect(layout.rects.get('om').y).toBe(before.get('om').y)
    expect(contains(layout.rects.get('cleft'), layout.rects.get('zone'))).toBe(true)
    expect(right(layout.rects.get('zone'))).toBeLessThan(layout.rects.get('om').x)
    expect(contains(layout.rects.get('pm'), layout.rects.get('om'))).toBe(true)
  })

  it('has a ring round a cell reach further for the process zones in it, which stay above the cell', () => {
    const rod = getBuiltInPieceTemplate('rod-photoreceptor').pieces
    const before = laidOut(rod).rects
    const zones = [
      { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'extracellular' },
      { id: 'zone-2', kind: 'zone', label: 'Zone 2', compartment: 'extracellular' },
    ]
    const layout = laidOut([...rod, ...zones])
    const cell = layout.rects.get('plasma-membrane')
    expect(cell).toEqual(before.get('plasma-membrane'))
    expect(layout.rects.get('extracellular').width).toBeGreaterThan(before.get('extracellular').width)
    for (const { id } of zones) {
      expect(contains(layout.rects.get('extracellular'), layout.rects.get(id))).toBe(true)
      expect(bottom(layout.rects.get(id))).toBeLessThan(cell.y)
    }
  })
})

describe('what stands in a cell beside a compartment docked inside it that holds something', () => {
  const overlaps = (a, b) => a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a)
  const cell = (side, extra = []) => [
    { id: 'cell', kind: 'compartment', label: 'Cell' },
    { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame: { x: 0, y: 0, width: 520, height: 360 } },
    {
      id: 'domain',
      kind: 'compartment',
      label: 'Microdomain',
      parent: 'cell',
      docks: [{ on: 'pm', side, face: 'inside', from: 0, to: 1 }],
    },
    {
      id: 'pool',
      kind: 'compartment',
      label: 'Pool',
      parent: 'domain',
      frame: { x: 40, y: 40, width: 200, height: 160 },
    },
    { id: 'lumen', kind: 'compartment', label: 'Lumen', parent: 'cell' },
    {
      id: 'om',
      kind: 'membrane',
      label: 'OM',
      encloses: ['lumen'],
      parent: 'cell',
      frame: { x: 60, y: 60, width: 200, height: 140 },
    },
    { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cell' },
    ...extra,
  ]

  for (const side of ['top', 'bottom', 'left', 'right']) {
    it(`is kept clear of one along the ${side}, the cell growing to hold them all`, () => {
      const layout = laidOut(cell(side))
      const { rects } = layout
      const domain = rects.get('domain')
      expect(contains(domain, rects.get('pool'))).toBe(true)
      expect(contains(rects.get('pm'), domain)).toBe(true)
      expect(overlaps(domain, rects.get('om'))).toBe(false)
      expect(overlaps(domain, rects.get('zone'))).toBe(false)
      expect(contains(rects.get('pm'), rects.get('om'))).toBe(true)
      // The same laid out again: nothing goes back and forth.
      expect(laidOut(cell(side)).rects).toEqual(rects)
    })
  }
})

describe('a compartment docked inside a cell, holding something or not', () => {
  const overlaps = (a, b) => a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a)
  const SIDES = ['top', 'bottom', 'left', 'right']
  const domain = (side, more = {}) => ({
    id: 'domain',
    kind: 'compartment',
    label: 'Microdomain',
    parent: 'cell',
    docks: [{ on: 'pm', side, face: 'inside', from: 0.2, to: 0.7 }],
    ...more,
  })
  const cell = (extra) => [
    { id: 'cell', kind: 'compartment', label: 'Cell' },
    { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame: { x: 0, y: 0, width: 520, height: 360 } },
    ...extra,
  ]
  const framed = [
    { id: 'lumen', kind: 'compartment', label: 'Lumen', parent: 'cell' },
    {
      id: 'om',
      kind: 'membrane',
      label: 'OM',
      encloses: ['lumen'],
      parent: 'cell',
      frame: { x: 60, y: 60, width: 200, height: 140 },
    },
    { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cell', frame: { x: 280, y: 80, width: 180, height: 90 } },
  ]
  const loose = [
    { id: 'lumen', kind: 'compartment', label: 'Lumen', parent: 'cell' },
    { id: 'om', kind: 'membrane', label: 'OM', encloses: ['lumen'], parent: 'cell' },
    { id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cell' },
  ]
  const named = { nodes: [{ id: 'n', data: { name: 'Cytosol', bioView: { site: 'pieces/cell' } } }] }

  it('keeps a zone already in the cell clear of an empty one docked along its bottom', () => {
    const { rects } = laidOut(
      cell([{ id: 'zone', kind: 'zone', label: 'Zone', compartment: 'cell' }, domain('bottom')]),
    )
    expect(overlaps(rects.get('domain'), rects.get('zone'))).toBe(false)
    expect(contains(rects.get('pm'), rects.get('domain'))).toBe(true)
  })

  for (const [what, inside] of [
    ['by their frames', framed],
    ['in rows', loose],
  ]) {
    for (const side of SIDES) {
      it(`moves what stands ${what} no further than one along the ${side} is made deeper, and never back`, () => {
        const step = 10
        let before = null
        for (let depth = 20; depth <= 400; depth += step) {
          const { rects } = laidOut(cell([...inside, domain(side, { depth })]), named)
          const taken = rects.get('domain')
          expect(contains(rects.get('pm'), taken)).toBe(true)
          for (const id of ['om', 'zone']) {
            const rect = rects.get(id)
            expect(overlaps(taken, rect)).toBe(false)
            expect(contains(rects.get('pm'), rect)).toBe(true)
            if (!before) continue
            // No jump: each goes down or right by the step at most, and its cell grows by no more.
            for (const axis of ['x', 'y']) {
              expect(rect[axis] - before.get(id)[axis]).toBeGreaterThanOrEqual(0)
              expect(rect[axis] - before.get(id)[axis]).toBeLessThanOrEqual(step)
            }
          }
          if (before) {
            for (const axis of ['width', 'height']) {
              expect(rects.get('pm')[axis] - before.get('pm')[axis]).toBeGreaterThanOrEqual(0)
              expect(rects.get('pm')[axis] - before.get('pm')[axis]).toBeLessThanOrEqual(step)
            }
          }
          before = rects
        }
      })
    }
  }

  it('leaves what stands beside one, not level with it, where its frame says', () => {
    const beside = {
      id: 'zone',
      kind: 'zone',
      label: 'Zone',
      compartment: 'cell',
      frame: { x: 400, y: 40, width: 100, height: 90 },
    }
    const { rects } = laidOut(cell([beside, domain('top', { depth: 200 })]))
    expect(rects.get('zone')).toMatchObject({ x: 400, y: 40 })
    expect(rects.get('pm')).toMatchObject({ width: 520 + 10, height: 360 })
  })

  it('pushes on what a piece it pushes comes to cover', () => {
    const under = {
      id: 'under',
      kind: 'zone',
      label: 'Under',
      compartment: 'cell',
      frame: { x: 380, y: 240, width: 120, height: 90 },
    }
    const { rects } = laidOut(cell([...framed, under, domain('left', { depth: 200 })]))
    for (const [a, b] of [
      ['om', 'zone'],
      ['zone', 'under'],
      ['om', 'under'],
    ]) {
      expect(overlaps(rects.get(a), rects.get(b))).toBe(false)
    }
  })

  it('grows its cell to hold one deeper than the cell is, and two that face each other', () => {
    const deep = laidOut(cell([domain('bottom', { depth: 500 })])).rects
    expect(deep.get('domain').height).toBe(500)
    expect(deep.get('pm').height).toBe(500 + 2 * INNER_INSET)
    const facing = laidOut(
      cell([domain('bottom', { depth: 250 }), { ...domain('top', { depth: 250 }), id: 'other', label: 'Other' }]),
    ).rects
    expect(overlaps(facing.get('domain'), facing.get('other'))).toBe(false)
  })

  for (const docks of [
    [{ side: 'left', from: 0, to: 1 }],
    [{ side: 'top', from: 0, to: 1 }],
    [{ side: 'top', from: 0, to: 0.6 }],
    [
      { side: 'left', from: 0, to: 1 },
      { side: 'top', from: 0, to: 1 },
    ],
    [
      { side: 'left', from: 0, to: 1 },
      { side: 'top', from: 0, to: 1 },
      { side: 'bottom', from: 0, to: 1 },
      { side: 'right', from: 0, to: 1 },
    ],
  ]) {
    it(`draws the cell's name in none docked along its ${docks.map((dock) => dock.side).join(', ')}`, () => {
      for (const depth of [40, 160, 320]) {
        const docked = docks.map((dock, index) => ({
          ...domain(dock.side, { depth }),
          id: `domain-${index}`,
          label: `Domain ${index}`,
          docks: [{ on: 'pm', face: 'inside', ...dock }],
        }))
        for (const inside of [[], loose]) {
          const { places, rects } = laidOut(cell([...inside, ...docked]), named)
          const name = cellNameBox('n', places, () => ({ name: 'Cytosol' }))
          expect(contains(rects.get('pm'), name)).toBe(true)
          for (const { id } of docked) expect(overlaps(name, rects.get(id))).toBe(false)
          for (const id of inside.length ? ['om', 'zone'] : []) expect(overlaps(name, rects.get(id))).toBe(false)
        }
      }
    })
  }
})
