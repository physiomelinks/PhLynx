import { describe, expect, it } from 'vitest'

import { getBuiltInPieceTemplate } from '../../../../../src/services/bioView/pieces/builtInTemplates.js'
import { dragModeOf } from '../../../../../src/services/bioView/pieces/docks.js'
import { layoutPieces, pieceKey } from '../../../../../src/services/bioView/pieces/layout.js'
import { validatePieces, writtenPieces } from '../../../../../src/services/bioView/pieces/model.js'
import {
  bendTube,
  fitToContents,
  moveFold,
  moveFrame,
  reattachTube,
  resizeFrame,
  reverseTube,
  LEAST_GAP,
  setDepth,
  slideDock,
  stretchDock,
  widenGap,
} from '../../../../../src/services/bioView/pieces/moves.js'
import { NECK_MOUTH_HALF } from '../../../../../src/services/bioView/geometry.js'
import { foldMouths, leastStretch } from '../../../../../src/services/bioView/pieces/stretches.js'
import { topologyOf } from '../../../../../src/services/bioView/pieces/topology.js'
import { piecePlaces } from '../../../../../src/services/bioView/pieces/placement.js'

// A move gives pieces as a template writes them, so they validate with no warnings either.
const valid = (raw) => {
  const { pieces, errors, warnings } = validatePieces(raw)
  expect(errors).toEqual([])
  expect(warnings).toEqual([])
  return pieces
}
const rectsOf = (pieces) => layoutPieces(pieces).rects
const byId = (pieces, id) => pieces.find((piece) => piece.id === id)
const right = (rect) => rect.x + rect.width

const cardiomyocyte = valid(writtenPieces(getBuiltInPieceTemplate('cardiomyocyte').pieces))

/** A cell with a microdomain docked along the middle of its top, inside. */
const withMicrodomain = valid([
  { id: 'cell', kind: 'compartment', label: 'Cell' },
  {
    id: 'pm',
    kind: 'membrane',
    label: 'PM',
    encloses: ['cell'],
    frame: { x: 0, y: 0, width: 400, height: 300 },
    sides: {
      top: [
        { id: 'top', label: 'Top', to: 0.25 },
        { id: 'md', label: 'Microdomain', to: 0.5 },
        { id: 'top-2', label: 'Top' },
      ],
    },
  },
  {
    id: 'md',
    kind: 'compartment',
    label: 'MD',
    parent: 'cell',
    docks: [{ on: 'pm', side: 'top', face: 'inside', from: 0.25, to: 0.5 }],
  },
])

describe('dragModeOf', () => {
  it('moves membranes, free compartments and zones by their frames, docked stretches along their side', () => {
    expect(dragModeOf(cardiomyocyte, 'sarcolemma')).toBe('frame')
    expect(dragModeOf(cardiomyocyte, 'sr-membrane')).toBe('frame')
    expect(dragModeOf(cardiomyocyte, 'myofilaments')).toBe('frame')
    expect(dragModeOf(withMicrodomain, 'md')).toBe('slide')
    // A bulk is its membrane's to move; a fluid along a whole side has nowhere to go; a cleft is held by its docks.
    expect(dragModeOf(cardiomyocyte, 'myocyte')).toBeNull()
    expect(dragModeOf(cardiomyocyte, 'extracellular')).toBeNull()
    expect(dragModeOf(cardiomyocyte, 'cleft')).toBeNull()
    expect(dragModeOf(cardiomyocyte, 't-tubule')).toBeNull()
  })
})

describe('moveFrame', () => {
  it('gives pieces as a template writes them, which validate without warnings', () => {
    const rects = rectsOf(withMicrodomain)
    const moved = moveFrame(withMicrodomain, 'pm', { x: 10, y: 0 }, rects)

    expect(validatePieces(moved).warnings).toEqual([])
    expect(byId(moved, 'pm').sides.top.map((span) => Object.keys(span))).toEqual([
      ['id', 'label', 'to'],
      ['id', 'label', 'to'],
      ['id', 'label'],
    ])
  })

  it('moves a cell, and everything in and against it with it', () => {
    const rects = rectsOf(cardiomyocyte)
    const moved = valid(moveFrame(cardiomyocyte, 'sarcolemma', { x: 100, y: 50 }, rects))
    const after = rectsOf(moved)
    for (const id of ['sarcolemma', 'sr-membrane', 'extracellular', 'cleft', 'myofilaments']) {
      expect(after.get(id), id).toMatchObject({ x: rects.get(id).x + 100, y: rects.get(id).y + 50 })
    }
  })

  it('keeps an organelle in its cell’s top and left, and grows the cell past its right', () => {
    const rects = rectsOf(cardiomyocyte)
    const up = valid(moveFrame(cardiomyocyte, 'sr-membrane', { x: -1000, y: -1000 }, rects))
    expect(byId(up, 'sr-membrane').frame).toMatchObject({ x: 30, y: 30 })
    const out = valid(moveFrame(cardiomyocyte, 'sr-membrane', { x: 800, y: 0 }, rects))
    const cell = rectsOf(out).get('sarcolemma')
    const sr = rectsOf(out).get('sr-membrane')
    expect(cell.x + cell.width).toBeGreaterThan(sr.x + sr.width)
  })

  it('keeps a cell the same room from every side of the compartment it stands in', () => {
    const pieces = valid([
      { id: 'c', kind: 'compartment', label: 'C', frame: { x: 100, y: 50, width: 600, height: 500 } },
      { id: 'b', kind: 'compartment', label: 'B', parent: 'c' },
      {
        id: 'bm',
        kind: 'membrane',
        label: 'BM',
        encloses: ['b'],
        parent: 'c',
        frame: { x: 100, y: 100, width: 200, height: 150 },
      },
    ])
    const rects = rectsOf(pieces)
    const margins = (delta) => {
      const after = rectsOf(valid(moveFrame(pieces, 'bm', delta, rects)))
      const [outer, inner] = [after.get('c'), after.get('bm')]
      return {
        left: inner.x - outer.x,
        top: inner.y - outer.y,
        right: outer.x + outer.width - (inner.x + inner.width),
        bottom: outer.y + outer.height - (inner.y + inner.height),
      }
    }
    // Dragged past its top-left corner it stops; past its bottom-right, the compartment grows to leave as much.
    expect(margins({ x: -1000, y: -1000 })).toMatchObject({ left: 30, top: 30 })
    expect(margins({ x: 1000, y: 1000 })).toMatchObject({ right: 30, bottom: 30 })
  })

  it('draws what a frame puts nearer a compartment’s top or left that room in from it', () => {
    const pieces = valid([
      { id: 'c', kind: 'compartment', label: 'C', frame: { x: 100, y: 50, width: 600, height: 500 } },
      { id: 'b', kind: 'compartment', label: 'B', parent: 'c' },
      {
        id: 'bm',
        kind: 'membrane',
        label: 'BM',
        encloses: ['b'],
        parent: 'c',
        frame: { x: 0, y: 8, width: 200, height: 150 },
      },
    ])
    expect(rectsOf(pieces).get('bm')).toMatchObject({ x: 130, y: 80 })
  })

  it('moves an organelle drawn clear of a fold from where it is drawn, not the frame that put it on the fold', () => {
    // Its frame puts the SR on the T-tubule; it is drawn beside it.
    const onFold = valid(
      writtenPieces(cardiomyocyte).map((piece) =>
        piece.id === 'sr-membrane' ? { ...piece, frame: { ...piece.frame, x: 420, y: 100 } } : piece,
      ),
    )
    const rects = rectsOf(onFold)
    const cell = rects.get('sarcolemma')
    const drawn = rects.get('sr-membrane')
    expect(drawn.x - cell.x).not.toBe(420)
    const moved = valid(moveFrame(onFold, 'sr-membrane', { x: 0, y: 10 }, rects))
    expect(byId(moved, 'sr-membrane').frame).toMatchObject({ x: drawn.x - cell.x, y: drawn.y - cell.y + 10 })
  })

  it('gives a zone placed in a row a frame of its own where it is dropped', () => {
    const rects = rectsOf(cardiomyocyte)
    const moved = valid(moveFrame(cardiomyocyte, 'mitochondria', { x: 0, y: 200 }, rects))
    const cell = rects.get('sarcolemma')
    expect(byId(moved, 'mitochondria').frame).toMatchObject({ y: rects.get('mitochondria').y - cell.y + 200 })
  })

  it('leaves the other zones in its compartment where they are when a zone moves onto them', () => {
    const raw = [
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame: { x: 0, y: 0, width: 600, height: 500 } },
      { id: 'a', kind: 'zone', label: 'A', compartment: 'cell' },
      { id: 'b', kind: 'zone', label: 'B', compartment: 'cell' },
      { id: 'c', kind: 'zone', label: 'C', compartment: 'cell' },
    ]
    const pieces = valid(raw)
    const rects = rectsOf(pieces)
    const delta = { x: 0, y: rects.get('b').y - rects.get('a').y }
    const after = rectsOf(valid(moveFrame(pieces, 'a', delta, rects)))
    expect(after.get('a').y).toBe(rects.get('b').y)
    for (const id of ['b', 'c']) expect(after.get(id)).toMatchObject({ x: rects.get(id).x, y: rects.get(id).y })
  })

  it('puts a zone added among placed ones in a spare row, touching none of them', () => {
    const pieces = valid([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame: { x: 0, y: 0, width: 600, height: 500 } },
      { id: 'a', kind: 'zone', label: 'A', compartment: 'cell', frame: { x: 24, y: 30, width: 300, height: 100 } },
      { id: 'b', kind: 'zone', label: 'B', compartment: 'cell' },
    ])
    const rects = rectsOf(pieces)
    const [a, b] = [rects.get('a'), rects.get('b')]
    const apart = b.y >= a.y + a.height + 8 || a.y >= b.y + b.height + 8
    expect(apart).toBe(true)
  })
})

/** A cell with a gap junction to one on its right, which has one to a cell below it, and a fourth bridged apart. */
const cellAt = (id, x, y) => [
  { id, kind: 'compartment', label: id.toUpperCase() },
  {
    id: `${id}m`,
    kind: 'membrane',
    label: `${id.toUpperCase()}M`,
    encloses: [id],
    frame: { x, y, width: 200, height: 100 },
  },
]
const junctioned = valid([
  ...cellAt('a', 100, 100),
  ...cellAt('b', 300, 100),
  ...cellAt('c', 300, 200),
  ...cellAt('d', 800, 100),
  { id: 'ab', kind: 'tube', label: 'AB', ends: ['a', 'b'], flux: 'junction' },
  { id: 'bc', kind: 'tube', label: 'BC', ends: ['b', 'c'], flux: 'junction' },
  { id: 'bd', kind: 'tube', label: 'BD', ends: ['b', 'd'], flux: 'bridge' },
])
const junctionsBroken = (pieces) => ['ab', 'bc'].map((id) => !!layoutPieces(pieces).places.get(pieceKey(id)).broken)

describe('gap junctions hold their cells together', () => {
  it('moves a cell with every cell joined to it by gap junctions, but not one joined by a bridge', () => {
    const rects = rectsOf(junctioned)
    expect(junctionsBroken(junctioned)).toEqual([false, false])
    const moved = valid(moveFrame(junctioned, 'am', { x: 150, y: 40 }, rects))
    const after = rectsOf(moved)
    for (const id of ['am', 'bm', 'cm']) {
      expect(after.get(id), id).toMatchObject({ x: rects.get(id).x + 150, y: rects.get(id).y + 40 })
    }
    expect(after.get('dm')).toMatchObject({ x: rects.get('dm').x, y: rects.get('dm').y })
    expect(junctionsBroken(moved)).toEqual([false, false])
  })

  it('stops the whole group where any of it would leave the view', () => {
    const rects = rectsOf(junctioned)
    const moved = valid(moveFrame(junctioned, 'cm', { x: -5000, y: 0 }, rects))
    const after = rectsOf(moved)
    const shift = after.get('am').x - rects.get('am').x
    for (const id of ['bm', 'cm']) expect(after.get(id).x - rects.get(id).x, id).toBe(shift)
    expect(junctionsBroken(moved)).toEqual([false, false])
  })

  it('keeps the cells against a resized cell, each as its side moves, those beyond going with them', () => {
    const rects = rectsOf(junctioned)
    const rectsOfRaw = (raw) => rectsOf(valid(raw))
    // A widened leftwards: B and C stay; widened rightwards, they move along.
    const a = rects.get('am')
    const left = valid(
      resizeFrame(junctioned, 'am', { ...a, x: a.x - 50, width: a.width + 50 }, rects, { rectsOf: rectsOfRaw }),
    )
    expect(rectsOf(left).get('bm')).toMatchObject({ x: rects.get('bm').x })
    const right = valid(resizeFrame(junctioned, 'am', { ...a, width: a.width + 80 }, rects, { rectsOf: rectsOfRaw }))
    for (const id of ['bm', 'cm']) expect(rectsOf(right).get(id).x, id).toBe(rects.get(id).x + 80)
    expect(junctionsBroken(right)).toEqual([false, false])
    // B made taller: C, below it, moves down; A, to its left, stays; D, bridged, stays.
    const b = rects.get('bm')
    const taller = valid(resizeFrame(junctioned, 'bm', { ...b, height: b.height + 60 }, rects, { rectsOf: rectsOfRaw }))
    const after = rectsOf(taller)
    expect(after.get('cm').y).toBe(rects.get('cm').y + 60)
    expect(after.get('am')).toMatchObject({ x: rects.get('am').x, y: rects.get('am').y })
    expect(after.get('dm')).toMatchObject({ x: rects.get('dm').x, y: rects.get('dm').y })
    expect(junctionsBroken(taller)).toEqual([false, false])
  })
})

describe('resizeFrame and fitToContents', () => {
  it('sizes a cell at least as big as it is resized, and back to what its contents need', () => {
    const rects = rectsOf(cardiomyocyte)
    const cell = rects.get('sarcolemma')
    const big = valid(resizeFrame(cardiomyocyte, 'sarcolemma', { ...cell, width: cell.width + 200 }, rects))
    expect(rectsOf(big).get('sarcolemma').width).toBe(cell.width + 200)
    const fitted = valid(fitToContents(big, 'sarcolemma'))
    expect(rectsOf(fitted).get('sarcolemma').width).toBeLessThan(cell.width)
  })

  it('keeps the size its contents need when fitted, so it stays that size once they go', () => {
    const nested = valid([
      { id: 'outer', kind: 'compartment', label: 'Outer', frame: { x: 0, y: 0, width: 600, height: 400 } },
      { id: 'inner', kind: 'compartment', label: 'Inner', parent: 'outer', frame: { x: 40, y: 60, width: 200, height: 120 } },
    ])
    const sizeOf = (raw) => rectsOf(valid(raw)).get('outer')
    const fitted = valid(fitToContents(nested, 'outer', { sizeOf }))
    const size = rectsOf(fitted).get('outer')
    expect(byId(fitted, 'outer').frame).toMatchObject({ width: size.width, height: size.height })
    expect(size.width).toBeLessThan(600)
    // Its child gone, it is drawn as it was fitted, not as a dot.
    const emptied = valid(fitted.filter((piece) => piece.id !== 'inner'))
    expect(rectsOf(emptied).get('outer')).toMatchObject({ width: size.width, height: size.height })
  })
})

describe('resizing a compartment beside a cell', () => {
  /** A compartment grown past its frame for the cell in it, which pushes the cell to its right out of its way. */
  const pieces = valid([
    { id: 'a', kind: 'compartment', label: 'A' },
    { id: 'am', kind: 'membrane', label: 'AM', encloses: ['a'], frame: { x: 450, y: 0, width: 320, height: 240 } },
    { id: 'c', kind: 'compartment', label: 'C', frame: { x: 100, y: 0, width: 320, height: 200 } },
    { id: 'b', kind: 'compartment', label: 'B', parent: 'c' },
    {
      id: 'bm',
      kind: 'membrane',
      label: 'BM',
      encloses: ['b'],
      parent: 'c',
      frame: { x: 60, y: 60, width: 320, height: 240 },
    },
  ])
  const rects = rectsOf(pieces)
  const [c, a] = [rects.get('c'), rects.get('am')]
  const right = (rect) => rect.x + rect.width
  const gap = a.x - right(c)
  /** Where the two are drawn through a resize of the compartment to each of these widths in turn. */
  const through = (widths) => {
    const pushed = new Map()
    return widths.map((width) => {
      const raw = resizeFrame(pieces, 'c', { ...c, width }, rects, { rectsOf: (each) => rectsOf(valid(each)), pushed })
      const after = rectsOf(valid(raw))
      return { c: after.get('c'), a: after.get('am') }
    })
  }

  it('starts with the cell pushed clear of the compartment', () => {
    expect(c.width).toBeGreaterThan(320)
    expect(gap).toBe(30)
  })

  it('leaves the cell where it was pushed as the resize starts and as the compartment shrinks', () => {
    for (const step of through([c.width, c.width - 60, 200, 60])) {
      expect(step.c.width).toBe(c.width)
      expect(step.a).toMatchObject({ x: a.x, y: a.y })
    }
  })

  it('pushes the cell as far as the compartment grows, keeping the gap it had', () => {
    for (const [index, step] of through([c.width + 1, c.width + 50, c.width + 51, c.width + 300]).entries()) {
      expect(right(step.c), index).toBe(right(c) + [1, 50, 51, 300][index])
      expect(step.a.x - right(step.c), index).toBe(gap)
      expect(step.a.y, index).toBe(a.y)
    }
  })

  it('leaves the cell where it was pushed as the compartment shrinks again', () => {
    const [grown, shrunk, regrown] = through([c.width + 200, c.width + 20, c.width + 120])
    expect(shrunk.a.x).toBe(grown.a.x)
    expect(right(shrunk.c)).toBe(right(c) + 20)
    expect(regrown.a.x).toBe(grown.a.x)
  })

  it('comes no nearer than a gap to a cell that stood further off, then pushes it', () => {
    const far = valid(
      writtenPieces(pieces).map((piece) => (piece.id === 'am' ? { ...piece, frame: { ...piece.frame, x: 800 } } : piece)),
    )
    const before = rectsOf(far)
    const start = before.get('c')
    const at = (grow) => {
      const raw = resizeFrame(far, 'c', { ...start, width: start.width + grow }, before, {
        rectsOf: (each) => rectsOf(valid(each)),
      })
      const after = rectsOf(valid(raw))
      return after.get('am').x - right(after.get('c'))
    }
    const room = 800 - right(start)
    expect(at(room - 41)).toBe(41)
    expect(at(room - 40)).toBe(40)
    expect(at(room - 39)).toBe(40)
    expect(at(room + 100)).toBe(40)
  })

  it('pushes what lies below it down, and on to what that then comes near', () => {
    const below = (id, y) => ({ id, kind: 'compartment', label: id, frame: { x: 100, y, width: 200, height: 100 } })
    const stacked = valid([...writtenPieces(pieces), below('d', 600), below('e', 720)])
    const before = rectsOf(stacked)
    const start = before.get('c')
    const grow = 600 - (start.y + start.height) + 30
    const raw = resizeFrame(stacked, 'c', { ...start, height: start.height + grow }, before, {
      rectsOf: (each) => rectsOf(valid(each)),
    })
    const after = rectsOf(valid(raw))
    const bottom = (rect) => rect.y + rect.height
    expect(after.get('d').y).toBe(bottom(after.get('c')) + 40)
    expect(after.get('e').y).toBe(bottom(after.get('d')) + 20)
    expect(after.get('am')).toMatchObject({ x: a.x, y: a.y })
  })
})

describe('slideDock', () => {
  it('slides a microdomain along its side, its span and the spans beside it going with it', () => {
    const rects = rectsOf(withMicrodomain)
    // A tenth of the side along; across it counts for nothing.
    const width = rects.get('pm').width
    const slid = valid(slideDock(withMicrodomain, 'md', { x: width / 10, y: 300 }, rects))
    expect(byId(slid, 'md').docks[0]).toMatchObject({ from: 0.35, to: 0.6 })
    const top = topologyOf(slid)
      .spansOf('pm')
      .filter((span) => span.side === 'top')
    expect(top.map(({ id, from, to }) => [id, from, to])).toEqual([
      ['top', 0, 0.35],
      ['md', 0.35, 0.6],
      ['top-2', 0.6, 1],
    ])
    expect(topologyOf(slid).insideOf('pm.md')).toBe('md')
  })

  it('takes its span along when a dock on the other face has cut it', () => {
    // X outside over 0.283-0.417; Y inside over 0.335-0.465 cut X's span to 0.283-0.335.
    const cut = valid([
      { id: 'out', kind: 'compartment', label: 'Out', frame: { x: -100, y: -400, width: 900, height: 900 } },
      { id: 'cell', kind: 'compartment', label: 'Cell', parent: 'out' },
      {
        id: 'pm',
        kind: 'membrane',
        label: 'PM',
        parent: 'out',
        encloses: ['cell'],
        frame: { x: 0, y: 0, width: 400, height: 300 },
        sides: {
          top: [
            { id: 'top', label: 'Top', to: 0.283 },
            { id: 'x', label: 'X', to: 0.335 },
            { id: 'y', label: 'Y', to: 0.465 },
            { id: 'top-2', label: 'Top' },
          ],
        },
      },
      {
        id: 'x',
        kind: 'compartment',
        label: 'X',
        parent: 'out',
        docks: [{ on: 'pm', side: 'top', face: 'outside', from: 0.283, to: 0.417 }],
      },
      {
        id: 'y',
        kind: 'compartment',
        label: 'Y',
        parent: 'cell',
        docks: [{ on: 'pm', side: 'top', face: 'inside', from: 0.335, to: 0.465 }],
      },
    ])
    const rects = rectsOf(cut)
    const slid = valid(slideDock(cut, 'x', { x: rects.get('pm').width * 0.13, y: 0 }, rects))
    expect(byId(slid, 'x').docks[0]).toMatchObject({ from: 0.413, to: 0.547 })
    const top = topologyOf(slid)
      .spansOf('pm')
      .filter((span) => span.side === 'top')
    expect(top.map(({ id, from, to }) => [id, from, to])).toEqual([
      ['top', 0, 0.335],
      ['y', 0.335, 0.413],
      ['x', 0.413, 0.465],
      ['top-2', 0.465, 1],
    ])
    // X's span is still X's: what lies outside it is X.
    expect(topologyOf(slid).outsideOf('pm.x')).toEqual(['x'])
    expect(topologyOf(slid).outsideOf('pm.y')).toEqual(['out'])
  })

  it('stops short of leaving a span beside it too short', () => {
    const rects = rectsOf(withMicrodomain)
    const slid = valid(slideDock(withMicrodomain, 'md', { x: -2000, y: 0 }, rects))
    expect(byId(slid, 'md').docks[0]).toMatchObject({ from: 0.05, to: 0.3 })
  })
})

describe('stretchDock', () => {
  /** A cell 800 wide with a microdomain along 0.2-0.6 of its top, inside, and more docked where asked. */
  const domain = (extra = []) =>
    valid([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      {
        id: 'pm',
        kind: 'membrane',
        label: 'PM',
        encloses: ['cell'],
        frame: { x: 0, y: 0, width: 800, height: 300 },
        sides: {
          top: [
            { id: 'top', label: 'PM (top)', to: 0.2 },
            { id: 'md', label: 'PM (MD)', to: 0.6 },
            { id: 'top-2', label: 'PM (top)' },
          ],
        },
      },
      {
        id: 'md',
        kind: 'compartment',
        label: 'MD',
        parent: 'cell',
        docks: [{ on: 'pm', side: 'top', face: 'inside', from: 0.2, to: 0.6 }],
      },
      ...extra,
    ])
  const along = (pieces, at) => {
    const rect = rectsOf(pieces).get('pm')
    return { x: rect.x + at * rect.width, y: 40 }
  }
  const spansOf = (pieces, side = 'top') =>
    topologyOf(pieces)
      .spansOf('pm')
      .filter((span) => span.side === side)
      .map(({ id, from, to }) => [id, from, to])
  const least = (pieces) => leastStretch(rectsOf(pieces).get('pm'), 'top')

  it('shortens it, the membrane it leaves going to the span beyond it that meets the cytoplasm', () => {
    const pieces = domain()
    const short = valid(stretchDock(pieces, 'md', 'to', along(pieces, 0.5), rectsOf(pieces)))
    expect(byId(short, 'md').docks[0]).toMatchObject({ from: 0.2, to: 0.5 })
    expect(spansOf(short)).toEqual([
      ['top', 0, 0.2],
      ['md', 0.2, 0.5],
      ['top-2', 0.5, 1],
    ])
    expect(topologyOf(short).insideOf('pm.top-2')).toBe('cell')
    expect(topologyOf(short).insideOf('pm.md')).toBe('md')
    // From its start, likewise.
    const later = valid(stretchDock(pieces, 'md', 'from', along(pieces, 0.3), rectsOf(pieces)))
    expect(byId(later, 'md').docks[0]).toMatchObject({ from: 0.3, to: 0.6 })
    expect(spansOf(later)).toEqual([
      ['top', 0, 0.3],
      ['md', 0.3, 0.6],
      ['top-2', 0.6, 1],
    ])
  })

  it('lengthens it, its own span taking what it runs over', () => {
    const pieces = domain()
    const long = valid(stretchDock(pieces, 'md', 'to', along(pieces, 0.7), rectsOf(pieces)))
    expect(byId(long, 'md').docks[0]).toMatchObject({ from: 0.2, to: 0.7 })
    expect(spansOf(long)).toEqual([
      ['top', 0, 0.2],
      ['md', 0.2, 0.7],
      ['top-2', 0.7, 1],
    ])
  })

  it('stops short of its other end by the least stretch, and moves nothing for a drag that goes nowhere', () => {
    const pieces = domain()
    const shortest = valid(stretchDock(pieces, 'md', 'to', along(pieces, 0.1), rectsOf(pieces)))
    expect(byId(shortest, 'md').docks[0].to).toBeCloseTo(0.2 + least(pieces), 3)
    const still = valid(stretchDock(pieces, 'md', 'to', along(pieces, 0.6), rectsOf(pieces)))
    expect(still).toEqual(pieces)
  })

  it('stops at the next compartment along on that face, snapping shut within the least stretch of it', () => {
    const pieces = domain([
      {
        id: 'next',
        kind: 'compartment',
        label: 'Next',
        parent: 'cell',
        docks: [{ on: 'pm', side: 'top', face: 'inside', from: 0.85 }],
      },
    ])
    const rects = rectsOf(pieces)
    expect(byId(valid(stretchDock(pieces, 'md', 'to', along(pieces, 0.95), rects)), 'md').docks[0].to).toBe(0.85)
    const near = 0.85 - least(pieces) + 0.01
    expect(byId(valid(stretchDock(pieces, 'md', 'to', along(pieces, near), rects)), 'md').docks[0].to).toBe(0.85)
    const far = 0.85 - least(pieces) - 0.02
    expect(byId(valid(stretchDock(pieces, 'md', 'to', along(pieces, far), rects)), 'md').docks[0].to).toBeCloseTo(
      far,
      3,
    )
    // To the side's start, likewise.
    expect(byId(valid(stretchDock(pieces, 'md', 'from', along(pieces, 0.03), rects)), 'md').docks[0].from).toBe(0)
  })

  it('stops at a fold’s mouth inside the cell', () => {
    const pieces = valid([
      ...writtenPieces(getBuiltInPieceTemplate('cardiomyocyte').pieces),
      {
        id: 'md',
        kind: 'compartment',
        label: 'MD',
        parent: 'myocyte',
        docks: [{ on: 'sarcolemma', side: 'top', face: 'inside', to: 0.4 }],
      },
    ])
    const rects = rectsOf(pieces)
    const rect = rects.get('sarcolemma')
    const [mouth] = foldMouths(pieces, 'sarcolemma', 'top', rect)
    const long = valid(stretchDock(pieces, 'md', 'to', { x: rect.x + 0.95 * rect.width, y: 0 }, rects))
    expect(byId(long, 'md').docks[0].to).toBe(mouth.from)
  })

  it('moves the boundary between a rod’s segments, both of them, along both sides', () => {
    const rod = valid(writtenPieces(getBuiltInPieceTemplate('rod-photoreceptor').pieces))
    const rects = rectsOf(rod)
    const cell = rects.get('plasma-membrane')
    // Only the outer segment has a grip there; neither has one at the corners it docks round.
    const { places } = layoutPieces(rod)
    expect([...places.keys()].filter((key) => /^grip:(from|to):/.test(key))).toEqual(['grip:to:outer-segment'])
    for (const at of [0.4, 0.6]) {
      const moved = valid(stretchDock(rod, 'outer-segment', 'to', { x: cell.x + at * cell.width, y: 0 }, rects))
      for (const side of ['top', 'bottom']) {
        expect(byId(moved, 'outer-segment').docks.find((dock) => dock.side === side)).toMatchObject({ from: 0, to: at })
        expect(byId(moved, 'inner-segment').docks.find((dock) => dock.side === side)).toMatchObject({ from: at, to: 1 })
      }
      // Each keeps its one span along each side, moved with the boundary.
      const spans = topologyOf(moved).spansOf('plasma-membrane')
      expect(spans.filter((span) => span.side === 'top').map(({ id, from, to }) => [id, from, to])).toEqual([
        ['os-upper', 0, at],
        ['is-upper', at, 1],
      ])
      expect(topologyOf(moved).insideOf('plasma-membrane.is-lower')).toBe('inner-segment')
    }
  })

  it('keeps room either side of a rod’s neck for its pocket’s mouth as well as the least stretch, the neck going along', () => {
    const rod = valid(writtenPieces(getBuiltInPieceTemplate('rod-photoreceptor').pieces))
    const rects = rectsOf(rod)
    const cell = rects.get('plasma-membrane')
    const least = leastStretch(cell, 'top') + NECK_MOUTH_HALF / cell.width
    const ends = [
      [cell.x, Math.round(least * 1000) / 1000],
      [right(cell), Math.round((1 - least) * 1000) / 1000],
    ]
    for (const [x, at] of ends) {
      const moved = valid(stretchDock(rod, 'outer-segment', 'to', { x, y: 0 }, rects))
      expect(byId(moved, 'outer-segment').docks[0].to).toBe(at)
      expect(topologyOf(moved).necks).toEqual([
        { tube: 'cilium', membrane: 'plasma-membrane', sides: ['top', 'bottom'], at },
      ])
    }
  })

  it('stops at the neighbour of a compartment with a bulk beside it, rather than carrying it', () => {
    const pieces = domain([
      {
        id: 'next',
        kind: 'compartment',
        label: 'Next',
        parent: 'cell',
        docks: [{ on: 'pm', side: 'top', face: 'inside', from: 0.6 }],
      },
    ])
    const rects = rectsOf(pieces)
    const shorter = valid(stretchDock(pieces, 'md', 'to', along(pieces, 0.5), rects))
    expect(byId(shorter, 'next').docks[0].from).toBe(0.6)
    expect(byId(valid(stretchDock(pieces, 'md', 'to', along(pieces, 0.8), rects)), 'md').docks[0].to).toBe(0.6)
    // Both have grips there.
    const { places } = layoutPieces(pieces)
    expect(places.has('grip:to:md') && places.has('grip:from:next')).toBe(true)
  })

  describe('keeping the cell its size', () => {
    /** Proteins on spans of the cell's membrane, by span id. */
    const proteins = (counts) =>
      Object.entries(counts).flatMap(([span, count]) =>
        Array.from({ length: count }, (_, n) => ({
          id: `${span}-${n}`,
          data: { name: `${span}-${n}`, bioView: { site: `pieces/pm.${span}` } },
        })),
      )
    /** The view's way of measuring a piece: laid out with the modules on it. */
    const drawing = (nodes) => ({
      drawnOf: (raw, id) => layoutPieces(valid(raw), { nodes }).rects.get(id),
      memo: new Map(),
    })
    /** Sweeps a drag of an end across its side, as the view does: from where it starts, each step from there. */
    const sweep = (pieces, nodes, id, end, steps) => {
      const rects = layoutPieces(pieces, { nodes }).rects
      const rect = rects.get('pm')
      const options = drawing(nodes)
      return steps.map((at) => {
        const raw = stretchDock(pieces, id, end, { x: rect.x + at * rect.width, y: 40 }, rects, options)
        const moved = valid(raw)
        const dock = byId(moved, id).docks[0]
        return {
          at,
          value: end === 'to' ? (dock.to ?? 1) : (dock.from ?? 0),
          rect: layoutPieces(moved, { nodes }).rects.get('pm'),
          was: rect,
        }
      })
    }
    const steps = Array.from({ length: 201 }, (_, n) => n / 200)

    it('leaves the cell as big as it is wherever its end is dragged, with proteins either side of it', () => {
      for (const counts of [{}, { md: 2 }, { 'top-2': 2 }, { md: 2, 'top-2': 2, top: 1 }]) {
        const nodes = proteins(counts)
        for (const end of ['to', 'from']) {
          for (const { at, rect, was } of sweep(domain(), nodes, 'md', end, steps)) {
            const where = `${JSON.stringify(counts)} ${end} at ${at}`
            expect(rect.height, where).toBe(was.height)
            // As wide: where it was grown past its frame at the start for a stretch too short then, its frame is
            // written that wide, to the pixel.
            expect(rect.width, where).toBeGreaterThanOrEqual(was.width)
            expect(rect.width, where).toBeLessThanOrEqual(Math.ceil(was.width))
          }
        }
      }
    })

    it('keeps the end under the pointer up to where it stops, and stops there, snapping shut only an empty sliver', () => {
      const nodes = proteins({ md: 1, 'top-2': 1 })
      const swept = sweep(domain(), nodes, 'md', 'to', steps)
      const values = swept.map(({ value }) => value)
      // Never back, as the pointer goes on.
      values.slice(1).forEach((value, n) => expect(value).toBeGreaterThanOrEqual(values[n]))
      const [low, high] = [Math.min(...values), Math.max(...values)]
      expect(low).toBeGreaterThan(0.2 + least(domain()))
      expect(high).toBeLessThan(1)
      for (const { at, value } of swept) {
        if (at > low && at < high) expect(value).toBeCloseTo(at, 2)
      }
      // With nothing on the stretch beyond it, it goes on to the side's end, where it snaps shut short of it.
      const bare = sweep(domain(), proteins({ md: 1 }), 'md', 'to', steps)
      const open = bare.filter(({ value }) => value < 1).map(({ value }) => value)
      expect(bare.at(-1).value).toBe(1)
      expect(1 - Math.max(...open)).toBeCloseTo(least(domain()), 2)
    })

    it('moves nothing for a drag that hasn’t moved, where the cell is already tighter than its needs', () => {
      // A span already too short for its proteins grows the cell; the drag keeps it so.
      const pieces = domain()
      const nodes = proteins({ md: 3 })
      const rects = layoutPieces(pieces, { nodes }).rects
      const rect = rects.get('pm')
      const still = stretchDock(pieces, 'md', 'to', { x: rect.x + 0.6 * rect.width, y: 40 }, rects, drawing(nodes))
      expect(valid(still)).toEqual(pieces)
    })

    it('moves a rod’s boundary only as far as keeps the cell its size', () => {
      const rod = valid(writtenPieces(getBuiltInPieceTemplate('rod-photoreceptor').pieces))
      const nodes = ['os-upper', 'is-upper'].map((span, n) => ({
        id: `p${n}`,
        data: { name: `p${n}`, bioView: { site: `pieces/plasma-membrane.${span}` } },
      }))
      const rects = layoutPieces(rod, { nodes }).rects
      const cell = rects.get('plasma-membrane')
      expect(cell.width).toBe(900)
      const options = { drawnOf: (raw, id) => layoutPieces(valid(raw), { nodes }).rects.get(id), memo: new Map() }
      for (const at of steps.filter((_, n) => n % 5 === 0)) {
        const moved = valid(
          stretchDock(rod, 'outer-segment', 'to', { x: cell.x + at * cell.width, y: 0 }, rects, options),
        )
        const drawn = layoutPieces(moved, { nodes }).rects.get('plasma-membrane')
        expect({ ...drawn, at }).toEqual({ ...cell, at })
      }
    })

    it('slides a compartment along its side only as far as keeps the cell its size', () => {
      const pieces = domain()
      const nodes = proteins({ md: 1, 'top-2': 1 })
      const rects = layoutPieces(pieces, { nodes }).rects
      const rect = rects.get('pm')
      expect(rect.width).toBe(800)
      const options = drawing(nodes)
      const froms = []
      for (const shift of steps.map((at) => at - 0.5)) {
        const slid = valid(slideDock(pieces, 'md', { x: shift * rect.width, y: 0 }, rects, options))
        expect(layoutPieces(slid, { nodes }).rects.get('pm')).toEqual(rect)
        froms.push(byId(slid, 'md').docks[0].from ?? 0)
      }
      froms.slice(1).forEach((from, n) => expect(from).toBeGreaterThanOrEqual(froms[n]))
      expect(Math.min(...froms)).toBeLessThan(0.2)
      expect(Math.max(...froms)).toBeGreaterThan(0.2)
    })
  })

  it('gives grips only to what it can stretch', () => {
    const { places } = layoutPieces(cardiomyocyte)
    // The dyadic cleft, along the SR's side; not the band over the cell.
    expect([...places.keys()].filter((key) => /^grip:(from|to):/.test(key))).toEqual([
      'grip:from:cleft',
      'grip:to:cleft',
    ])
    expect(stretchDock(cardiomyocyte, 'extracellular', 'to', { x: 0, y: 0 }, rectsOf(cardiomyocyte))).toBeNull()
    // Nor a gap between two cells.
    const synapse = valid(writtenPieces(getBuiltInPieceTemplate('chemical-synapse').pieces))
    expect([...layoutPieces(synapse).places.keys()].filter((key) => /^grip:(from|to):/.test(key))).toEqual([])
    const pieces = domain()
    const { places: grips, rects } = layoutPieces(pieces)
    const rect = rects.get('pm')
    expect(grips.get('grip:from:md')).toMatchObject({ grip: 'from', x: rect.x + 0.2 * rect.width })
    expect(grips.get('grip:to:md')).toMatchObject({ grip: 'to', x: rect.x + 0.6 * rect.width })
  })
})

describe('stretchDock on a cleft between a fold’s wall and an organelle’s side', () => {
  /** The view's way of measuring a piece, with no modules on the pieces. */
  const drawing = () => ({ drawnOf: (raw, id) => layoutPieces(valid(raw)).rects.get(id), memo: new Map() })
  /**
   * The cardiomyocyte with its SR made taller, by its resize handle, as the user must before the junction can be cut,
   * and its T-tubule as deep as given.
   */
  const enlarged = (height, depth = 450) => {
    const rects = rectsOf(cardiomyocyte)
    const sr = rects.get('sr-membrane')
    const raw = resizeFrame(cardiomyocyte, 'sr-membrane', { ...sr, height }, rects, { rectsOf })
    return valid(raw.map((piece) => (piece.id === 't-tubule' ? { ...piece, depth } : piece)))
  }
  const rightSpans = (pieces) =>
    topologyOf(pieces)
      .spansOf('sr-membrane')
      .filter((span) => span.side === 'right')
      .map(({ id, from, to }) => [id, from, to])
  /** Sweeps a drag of the cleft's end along the SR's side, as the view does: each step from where it started. */
  const sweep = (pieces, end, steps) => {
    const rects = rectsOf(pieces)
    const sr = rects.get('sr-membrane')
    const options = drawing()
    return steps.map((at) => {
      const moved = valid(stretchDock(pieces, 'cleft', end, { x: 0, y: sr.y + at * sr.height }, rects, options))
      const dock = byId(moved, 'cleft').docks.find((each) => each.side)
      const after = rectsOf(moved)
      return { at, value: dock[end] ?? (end === 'to' ? 1 : 0), sr: after.get('sr-membrane'), after, rects }
    })
  }
  const steps = Array.from({ length: 101 }, (_, n) => n / 100)
  /** The same rect, to a float's rounding. */
  const expectSame = (rect, was) => {
    for (const key of ['x', 'y', 'width', 'height']) expect(rect[key]).toBeCloseTo(was[key], 6)
  }
  const sideDock = (pieces) => byId(pieces, 'cleft').docks.find((dock) => dock.side)

  it('has grips at the ends of its stretch of the SR’s side, across the middle of the cleft', () => {
    const { places, rects } = layoutPieces(cardiomyocyte)
    const [sr, cleft] = [rects.get('sr-membrane'), rects.get('cleft')]
    expect(places.get('grip:from:cleft')).toMatchObject({ x: cleft.x + cleft.width / 2, y: sr.y })
    expect(places.get('grip:to:cleft')).toMatchObject({ x: cleft.x + cleft.width / 2, y: sr.y + sr.height })
    // The gap's other grips are untouched: a cleft by a fold has no reach grip.
    expect(places.has('grip:reach:cleft')).toBe(false)
  })

  it('moves nowhere on the SR as shipped, too short for two stretches, and changes no size', () => {
    for (const end of ['to', 'from']) {
      for (const { value, sr, after, rects } of sweep(cardiomyocyte, end, steps)) {
        expect(value).toBe(end === 'to' ? 1 : 0)
        expect(sr).toEqual(rects.get('sr-membrane'))
        expect(after.get('sarcolemma')).toEqual(rects.get('sarcolemma'))
        expect(after.get('cleft')).toEqual(rects.get('cleft'))
      }
    }
  })

  it('shortens once the SR is taller, never changing the SR’s or the cell’s size, the end never going back', () => {
    for (const [pieces, ends] of [
      // The fold's wall stops short of where a free stretch could open at the SR's top: only its bottom end moves.
      [enlarged(450), ['to']],
      [enlarged(450, 700), ['to', 'from']],
    ]) {
      for (const end of ['to', 'from']) {
        const swept = sweep(pieces, end, end === 'to' ? [...steps].reverse() : steps)
        for (const { sr, after, rects } of swept) {
          expectSame(sr, rects.get('sr-membrane'))
          expectSame(after.get('sarcolemma'), rects.get('sarcolemma'))
        }
        const values = swept.map(({ value }) => value)
        // As the pointer goes on in, the end follows, never back.
        values
          .slice(1)
          .forEach((value, n) => expect((value - values[n]) * (end === 'to' ? 1 : -1)).toBeLessThanOrEqual(0))
        const moves = values.some((value) => value !== (end === 'to' ? 1 : 0))
        expect(moves).toBe(ends.includes(end))
        // Once it has opened, it is under the pointer, until the junction is as short as it may be.
        const opened = swept.filter(({ value }) => value !== (end === 'to' ? 1 : 0))
        const last = end === 'to' ? Math.min(...values) : Math.max(...values)
        for (const { at, value } of opened) if (value !== last) expect(value).toBeCloseTo(at, 2)
      }
    }
  })

  it('splits the SR’s side into the junction and a free stretch, whose proteins meet the cytoplasm', () => {
    const pieces = enlarged(450)
    const rects = rectsOf(pieces)
    const sr = rects.get('sr-membrane')
    const short = valid(stretchDock(pieces, 'cleft', 'to', { x: 0, y: sr.y + 0.4 * sr.height }, rects, drawing()))
    expect(sideDock(short)).toMatchObject({ from: 0, to: 0.4 })
    expect(rightSpans(short)).toEqual([
      ['junctional', 0, 0.4],
      ['right', 0.4, 1],
    ])
    const topology = topologyOf(short)
    expect(topology.outsideOf('sr-membrane.junctional')).toEqual(['cleft'])
    expect(topology.outsideOf('sr-membrane.right')).toEqual(['myocyte'])
    const keys = (path) => piecePlaces(short, path).map((place) => place.key)
    expect(keys('sr-membrane.junctional')).toEqual(
      expect.arrayContaining(['site:pieces/sr', 'site:pieces/cleft', 'site:pieces/sr-membrane']),
    )
    expect(keys('sr-membrane.junctional')).not.toContain('site:pieces/myocyte')
    expect(keys('sr-membrane.right')).toEqual(expect.arrayContaining(['site:pieces/sr', 'site:pieces/myocyte']))
    expect(keys('sr-membrane.right')).not.toContain('site:pieces/cleft')
    // Each stretch is its own drop zone.
    const paths = layoutPieces(short).sites.map((site) => site.path)
    expect(paths).toEqual(expect.arrayContaining(['sr-membrane.junctional', 'sr-membrane.right']))
    // The fold's wall ends above where the junction does now: the cleft is drawn as it was.
    expect(rectsOf(short).get('cleft')).toEqual(rects.get('cleft'))
    // Lengthened again over all of it, as a microdomain is, the free stretch keeps its proteins, meeting the cleft.
    const back = valid(stretchDock(short, 'cleft', 'to', { x: 0, y: sr.y + sr.height }, rectsOf(short), drawing()))
    expect(sideDock(back)).toMatchObject({ from: 0, to: 1 })
    expect(rightSpans(back)).toEqual([
      ['junctional', 0, 0.4],
      ['right', 0.4, 1],
    ])
    expect(topologyOf(back).outsideOf('sr-membrane.right')).toEqual(['cleft'])
  })

  it('draws the cleft over its stretch only, where the fold’s wall reaches', () => {
    const pieces = enlarged(450, 700)
    const rects = rectsOf(pieces)
    const [sr, whole] = [rects.get('sr-membrane'), rects.get('cleft')]
    const foldEnd = whole.y + whole.height
    expect(foldEnd).toBeLessThan(sr.y + sr.height)
    for (const [end, at] of [
      ['to', 0.4],
      ['from', 0.35],
      ['from', 0.6],
    ]) {
      const moved = valid(stretchDock(pieces, 'cleft', end, { x: 0, y: sr.y + at * sr.height }, rects, drawing()))
      expect(sideDock(moved)[end]).toBe(at)
      const cleft = rectsOf(moved).get('cleft')
      // Its stretch's end within the side is where it ends; at the side's corner, in under its rounding as before.
      expect(cleft.y).toBeCloseTo(end === 'from' ? sr.y + at * sr.height : whole.y, 6)
      expect(cleft.y + cleft.height).toBeCloseTo(end === 'to' ? sr.y + at * sr.height : foldEnd, 6)
      expect([cleft.x, cleft.width]).toEqual([whole.x, whole.width])
      // The junction's proteins stand within it, by the window it gives their span.
      const facet = layoutPieces(moved)
        .places.get(pieceKey('sr-membrane'))
        .shape.facets.find((each) => each.id === 'junctional')
      expect(facet.window[0]).toBeGreaterThanOrEqual(cleft.y - sr.y)
      expect(facet.window[1]).toBeLessThanOrEqual(cleft.y + cleft.height - sr.y)
    }
    // It keeps facing the fold's wall: its start stops short of the wall's end.
    const far = valid(stretchDock(pieces, 'cleft', 'from', { x: 0, y: foldEnd + 100 }, rects))
    expect(sr.y + sideDock(far).from * sr.height).toBeLessThan(foldEnd)
    expect(rectsOf(far).get('cleft').height).toBeGreaterThan(0)
  })

  it('gives the grips to a cleft docked by hand, its far edge dropped on the fold', () => {
    const pieces = valid([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      { id: 'pm', kind: 'membrane', label: 'PM', encloses: ['cell'], frame: { x: 0, y: 0, width: 700, height: 700 } },
      { id: 'tt', kind: 'fold', label: 'TT', membrane: 'pm', side: 'top', at: 0.75, depth: 600 },
      { id: 'lumen', kind: 'compartment', label: 'Lumen', parent: 'cell' },
      {
        id: 'om',
        kind: 'membrane',
        label: 'OM',
        parent: 'cell',
        encloses: ['lumen'],
        frame: { x: 80, y: 100, width: 220, height: 500 },
      },
      {
        id: 'gap',
        kind: 'compartment',
        label: 'Gap',
        parent: 'cell',
        docks: [
          { on: 'om', side: 'right', face: 'outside', from: 0.1, to: 0.5 },
          { on: 'tt', face: 'inside' },
        ],
      },
    ])
    const { places, rects } = layoutPieces(pieces)
    const om = rects.get('om')
    expect(places.get('grip:from:gap')).toMatchObject({ y: om.y + 0.1 * om.height })
    expect(places.get('grip:to:gap')).toMatchObject({ y: om.y + 0.5 * om.height })
    const longer = valid(stretchDock(pieces, 'gap', 'to', { x: 0, y: om.y + 0.6 * om.height }, rects, drawing()))
    expect(byId(longer, 'gap').docks[0]).toMatchObject({ from: 0.1, to: 0.6 })
    expect(byId(longer, 'gap').docks[1]).toMatchObject({ on: 'tt', face: 'inside' })
    expect(rectsOf(longer).get('om')).toEqual(om)
    expect(rectsOf(longer).get('pm')).toEqual(rects.get('pm'))
  })
})

describe('slideDock and moveFold keep clear of a fold’s mouth', () => {
  const withDomain = valid([
    ...writtenPieces(getBuiltInPieceTemplate('cardiomyocyte').pieces),
    {
      id: 'md',
      kind: 'compartment',
      label: 'MD',
      parent: 'myocyte',
      docks: [{ on: 'sarcolemma', side: 'top', face: 'inside', from: 0.2, to: 0.45 }],
    },
  ])

  it('slides a microdomain no further than the mouth', () => {
    const rects = rectsOf(withDomain)
    const rect = rects.get('sarcolemma')
    const [mouth] = foldMouths(withDomain, 'sarcolemma', 'top', rect)
    const slid = valid(slideDock(withDomain, 'md', { x: rect.width, y: 0 }, rects))
    expect(byId(slid, 'md').docks[0].to).toBeCloseTo(mouth.from, 3)
    expect(byId(slid, 'md').docks[0].to).toBeLessThanOrEqual(mouth.from)
  })

  it('moves a fold along its side no further than the microdomain beside it', () => {
    const rects = rectsOf(withDomain)
    const rect = rects.get('sarcolemma')
    const moved = valid(moveFold(withDomain, 't-tubule', { x: rect.x + 0.1 * rect.width, y: rect.y + 300 }, rects))
    const [mouth] = foldMouths(moved, 'sarcolemma', 'top', rect)
    expect(mouth.from).toBeGreaterThanOrEqual(0.45)
    expect(byId(moved, 't-tubule').at).toBeLessThan(0.75)
    // Without the microdomain, it goes all the way.
    const free = valid(moveFold(cardiomyocyte, 't-tubule', { x: rect.x + 0.1 * rect.width, y: rect.y + 300 }, rects))
    expect(byId(free, 't-tubule').at).toBe(0.1)
  })
})

describe('widenGap', () => {
  const epithelium = valid(writtenPieces(getBuiltInPieceTemplate('two-cell-epithelium').pieces))

  it('moves the far cell across the gap, and what is docked to it with it; the near one stays', () => {
    const rects = rectsOf(epithelium)
    const wider = valid(widenGap(epithelium, 'paracellular', { x: 60, y: 25 }, rects))
    const after = rectsOf(wider)
    expect(after.get('b-membrane')).toMatchObject({ x: rects.get('b-membrane').x + 60, y: rects.get('b-membrane').y })
    expect(after.get('a-membrane')).toEqual(rects.get('a-membrane'))
    expect(after.get('paracellular').width).toBe(rects.get('paracellular').width + 60)
    expect(right(after.get('apical-fluid'))).toBe(right(rects.get('apical-fluid')) + 60)
    // A synaptic cleft: the postsynaptic cell, below, moves down.
    const synapse = valid(writtenPieces(getBuiltInPieceTemplate('chemical-synapse').pieces))
    const before = rectsOf(synapse)
    const deeper = rectsOf(valid(widenGap(synapse, 'cleft', { x: 40, y: 30 }, before)))
    expect(deeper.get('post-membrane')).toMatchObject({
      x: before.get('post-membrane').x,
      y: before.get('post-membrane').y + 30,
    })
    expect(deeper.get('pre-membrane')).toEqual(before.get('pre-membrane'))
  })

  it('brings the cells no nearer than the least gap, and leaves them be where nothing was dragged', () => {
    const rects = rectsOf(epithelium)
    const near = rectsOf(valid(widenGap(epithelium, 'paracellular', { x: -1000, y: 0 }, rects)))
    expect(near.get('b-membrane').x - right(near.get('a-membrane'))).toBe(LEAST_GAP)
    const still = valid(widenGap(epithelium, 'paracellular', { x: 0, y: 0 }, rects))
    expect(rectsOf(still)).toEqual(rects)
    // Already nearer than that, a drag in moves nothing, and a drag out moves it as far as dragged.
    const close = valid(
      writtenPieces(epithelium).map((piece) =>
        piece.id === 'b-membrane' ? { ...piece, frame: { ...piece.frame, x: 330 } } : piece,
      ),
    )
    const closeRects = rectsOf(close)
    expect(rectsOf(valid(widenGap(close, 'paracellular', { x: -20, y: 0 }, closeRects))).get('b-membrane').x).toBe(330)
    expect(rectsOf(valid(widenGap(close, 'paracellular', { x: 5, y: 0 }, closeRects))).get('b-membrane').x).toBe(335)
  })

  it('moves nothing but a gap between two cells not joined by gap junctions', () => {
    expect(widenGap(cardiomyocyte, 'cleft', { x: 20, y: 0 }, rectsOf(cardiomyocyte))).toBeNull()
    expect(widenGap(epithelium, 'apical-fluid', { x: 0, y: 20 }, rectsOf(epithelium))).toBeNull()
    const joined = valid([...writtenPieces(epithelium), { id: 'gj', kind: 'tube', label: 'GJ', ends: ['a', 'b'], flux: 'junction' }])
    expect(widenGap(joined, 'paracellular', { x: 20, y: 0 }, rectsOf(joined))).toBeNull()
    expect(layoutPieces(joined).places.has('grip:gap:paracellular')).toBe(false)
  })
})

describe('setDepth, moveFold, bendTube and reattachTube', () => {
  it('sets a docked compartment’s depth', () => {
    expect(byId(valid(setDepth(cardiomyocyte, 'extracellular', 60)), 'extracellular').depth).toBe(60)
  })

  it('moves a fold along its side to its grip, as deep as the grip is', () => {
    const rects = rectsOf(cardiomyocyte)
    const cell = rects.get('sarcolemma')
    const moved = valid(moveFold(cardiomyocyte, 't-tubule', { x: cell.x + cell.width / 2, y: cell.y + 200 }, rects))
    expect(byId(moved, 't-tubule')).toMatchObject({ at: 0.5, depth: 200 })
  })

  it('bends a tube through a point, its room there, and joins an end to another compartment', () => {
    const start = valid([
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 200, height: 100 } },
      { id: 'b', kind: 'compartment', label: 'B', frame: { x: 500, y: 0, width: 200, height: 100 } },
      { id: 'c', kind: 'compartment', label: 'C', frame: { x: 0, y: 400, width: 200, height: 100 } },
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'] },
    ])
    const bent = valid(bendTube(start, 't', { x: 350, y: 80 }))
    const place = layoutPieces(bent).places.get(pieceKey('t'))
    expect(place.points).toEqual([
      { x: 200, y: 80 },
      { x: 350, y: 80 },
      { x: 500, y: 80 },
    ])
    expect(place.zone.x + place.zone.width / 2).toBe(350)
    const moved = valid(reattachTube(bent, 't', 1, 'c'))
    expect(byId(moved, 't')).toMatchObject({ ends: ['a', 'c'] })
    expect(byId(moved, 't').bends).toBeUndefined()
    expect(reattachTube(bent, 't', 1, 'a')).toBeNull()
  })

  it('reverses a tube: its ends swap, and its bends run the other way', () => {
    const start = valid([
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 200, height: 100 } },
      { id: 'b', kind: 'compartment', label: 'B', frame: { x: 500, y: 0, width: 200, height: 100 } },
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'], flux: 'flow', bends: [{ x: 350, y: 80 }] },
    ])
    const reversed = valid(reverseTube(start, 't'))
    expect(byId(reversed, 't')).toMatchObject({ ends: ['b', 'a'], flux: 'flow', bends: [{ x: 350, y: 80 }] })
    expect(topologyOf(reversed).neighbours('t').map(({ path, relation }) => `${path} ${relation}`)).toEqual([
      'b upstream',
      'a downstream',
    ])
    expect(reverseTube(start, 'a')).toBeNull()
  })

  it('reattached, a tube carries what it joins now, renamed for it unless someone has named it', () => {
    const start = valid([
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 200, height: 100 } },
      { id: 'b', kind: 'compartment', label: 'B' },
      { id: 'bm', kind: 'membrane', label: 'BM', encloses: ['b'], frame: { x: 300, y: 0, width: 200, height: 100 } },
      { id: 'c', kind: 'compartment', label: 'C' },
      { id: 'cm', kind: 'membrane', label: 'CM', encloses: ['c'], frame: { x: 600, y: 0, width: 200, height: 100 } },
      { id: 't', kind: 'tube', label: 'Tube', ends: ['b', 'a'], flux: 'flow' },
      { id: 'named', kind: 'tube', label: 'Leak', ends: ['b', 'a'], flux: 'flow' },
      { id: 'd', kind: 'tube', label: 'D', ends: ['b', 'a'], flux: 'diffusion' },
    ])
    expect(byId(valid(reattachTube(start, 't', 1, 'c')), 't')).toMatchObject({
      flux: 'junction',
      label: 'Gap junction',
    })
    expect(byId(valid(reattachTube(start, 't', 1, 'c', 'bridge')), 't')).toMatchObject({
      flux: 'bridge',
      label: 'Bridge',
    })
    expect(byId(valid(reattachTube(start, 'named', 1, 'c')), 'named')).toMatchObject({
      flux: 'junction',
      label: 'Leak',
    })
    expect(byId(valid(reattachTube(start, 'd', 1, 'c')), 'd')).toMatchObject({ flux: 'diffusion' })
  })

  it('puts grips on a routed tube’s ends and above its room, and at a fold’s end', () => {
    const start = valid([
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 200, height: 100 } },
      { id: 'b', kind: 'compartment', label: 'B', frame: { x: 500, y: 0, width: 200, height: 100 } },
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'] },
    ])
    const { places } = layoutPieces(start)
    expect(places.get('grip:start:t')).toMatchObject({ kind: 'grip', grip: 'start', piece: 't', end: 0, x: 200, y: 50 })
    expect(places.get('grip:end:t')).toMatchObject({ end: 1, x: 500, y: 50 })
    expect(places.get('grip:bend:t')).toMatchObject({ grip: 'bend', x: 350 })
    expect(layoutPieces(cardiomyocyte).places.get('grip:fold:t-tubule')).toMatchObject({
      grip: 'fold',
      piece: 't-tubule',
    })
  })
})
