import { describe, expect, it } from 'vitest'

import {
  addCompartment,
  addDock,
  addFold,
  dockCompartment,
  dockInLumen,
  encloseCompartment,
  freeStretch,
  mergeFreeSpans,
  rehomeLumens,
  removeDock,
  relabelPiece,
  removePieces,
  removedWith,
  setSpanSite,
  setTone,
  skinPiece,
  splitSpans,
} from '../../../../../src/services/bioView/pieces/edits.js'
import { layoutPieces } from '../../../../../src/services/bioView/pieces/layout.js'
import { slideDock, stretchDock } from '../../../../../src/services/bioView/pieces/moves.js'
import { validatePieces, writtenPieces } from '../../../../../src/services/bioView/pieces/model.js'
import { foldMouths } from '../../../../../src/services/bioView/pieces/stretches.js'
import { topologyOf } from '../../../../../src/services/bioView/pieces/topology.js'
import { byId, template, valid } from '../../../helpers/pieces.js'

const ids = (pieces) => pieces.map((piece) => piece.id)

const cardiomyocyte = valid(template('cardiomyocyte'))
const rod = valid(template('rod-photoreceptor'))

describe('writtenPieces', () => {
  it('writes each side’s spans as a file has them, which validate to the same pieces, warning of nothing', () => {
    for (const pieces of [cardiomyocyte, rod]) {
      const written = writtenPieces(pieces)
      for (const membrane of written.filter((piece) => piece.kind === 'membrane')) {
        for (const spans of Object.values(membrane.sides)) {
          expect(spans.every((span) => !('from' in span))).toBe(true)
          expect('to' in spans.at(-1)).toBe(false)
        }
      }
      expect(validatePieces(written)).toEqual({ pieces, errors: [], warnings: [] })
    }
  })
})

describe('relabelPiece and skinPiece', () => {
  it('renames a piece, or a stretch of a membrane, and refuses a blank name or one that isn’t there', () => {
    expect(byId(valid(relabelPiece(cardiomyocyte, 'sr', 'SR lumen')), 'sr').label).toBe('SR lumen')
    const span = topologyOf(cardiomyocyte).spansOf('sr-membrane')[0]
    const renamed = valid(relabelPiece(cardiomyocyte, `sr-membrane.${span.id}`, ' Network SR '))
    expect(topologyOf(renamed).spansOf('sr-membrane')[0]).toMatchObject({ id: span.id, label: 'Network SR' })
    expect(relabelPiece(cardiomyocyte, 'sr', '  ')).toBeNull()
    expect(relabelPiece(cardiomyocyte, 'nowhere', 'X')).toBeNull()
    expect(relabelPiece(cardiomyocyte, 'sr-membrane.nowhere', 'X')).toBeNull()
  })

  it('draws a membrane or compartment with a skin, or plain, but nothing else', () => {
    const skinned = valid(skinPiece(cardiomyocyte, 'sarcolemma', { ref: 'myocyte', mode: 'cover' }))
    expect(byId(skinned, 'sarcolemma').skin).toMatchObject({ ref: 'myocyte', mode: 'cover' })
    expect(byId(valid(skinPiece(skinned, 'sarcolemma', null)), 'sarcolemma').skin).toBeUndefined()
    expect(skinPiece(cardiomyocyte, 't-tubule', { ref: 'x' })).toBeNull()
  })
})

describe('setTone', () => {
  it('colours a compartment with one of the tones', () => {
    const toned = valid(setTone(cardiomyocyte, 'sr', 'violet'))
    expect(byId(toned, 'sr').tone).toBe('violet')
    expect(byId(cardiomyocyte, 'sr').tone).not.toBe('violet')
  })

  it('refuses a membrane, a piece that isn’t there, and a tone that isn’t one of the tones', () => {
    expect(setTone(cardiomyocyte, 'sarcolemma', 'violet')).toBeNull()
    expect(setTone(cardiomyocyte, 'nowhere', 'violet')).toBeNull()
    expect(setTone(cardiomyocyte, 'sr', 'magenta')).toBeNull()
    expect(setTone(cardiomyocyte, 'sr', undefined)).toBeNull()
  })
})

describe('dockCompartment', () => {
  it('stands one docked inside a membrane with no bulk where the membrane stands, as one moved there does', () => {
    const pieces = valid([
      { id: 'tissue', kind: 'compartment', label: 'Tissue', frame: { x: 0, y: 0, width: 600, height: 400 } },
      {
        id: 'm',
        kind: 'membrane',
        label: 'M',
        parent: 'tissue',
        encloses: ['a'],
        frame: { x: 40, y: 40, width: 320, height: 200 },
      },
      {
        id: 'a',
        kind: 'compartment',
        label: 'A',
        parent: 'tissue',
        docks: [
          { on: 'm', side: 'left', face: 'inside' },
          { on: 'm', side: 'top', face: 'inside' },
          { on: 'm', side: 'bottom', face: 'inside' },
          { on: 'm', side: 'right', face: 'inside', to: 0.6 },
        ],
      },
    ])
    expect(topologyOf(pieces).bulkOf('m')).toBeNull()
    const { pieces: docked, id } = dockCompartment(pieces, {
      membrane: 'm',
      side: 'right',
      face: 'inside',
      from: 0.6,
      to: 1,
    })
    const added = byId(valid(docked), id)
    expect(added.parent).toBe('tissue')
    expect(byId(docked, 'm').encloses).toEqual(['a', id])
    // It is laid out against the membrane's right side, inside it.
    const { rects } = layoutPieces(valid(docked))
    const [room, cell] = [rects.get(id), rects.get('m')]
    expect(room.x).toBeGreaterThan(cell.x + cell.width / 2)
    expect(room.x + room.width).toBeLessThanOrEqual(cell.x + cell.width)
    expect(room.y).toBeGreaterThanOrEqual(cell.y)
    expect(room.y + room.height).toBeLessThanOrEqual(cell.y + cell.height)
  })

  it('stands one docked inside a membrane in its bulk, and one docked outside where the membrane stands', () => {
    const inside = dockCompartment(cardiomyocyte, {
      membrane: 'sarcolemma',
      side: 'top',
      face: 'inside',
      from: 0.2,
      to: 0.4,
    })
    expect(byId(valid(inside.pieces), inside.id).parent).toBe(topologyOf(cardiomyocyte).bulkOf('sarcolemma'))
    const outside = dockCompartment(cardiomyocyte, {
      membrane: 'sr-membrane',
      side: 'left',
      face: 'outside',
      from: 0,
      to: 1,
    })
    expect(byId(valid(outside.pieces), outside.id).parent).toBe(byId(cardiomyocyte, 'sr-membrane').parent)
  })
})

describe('dockInLumen', () => {
  it('fills a fold’s lumen, standing in the fluid out from its side, in its colour, and meets the fold’s walls', () => {
    const amber = valid(
      writtenPieces(cardiomyocyte).map((piece) => (piece.id === 'extracellular' ? { ...piece, tone: 'amber' } : piece)),
    )
    const { pieces: raw, id } = dockInLumen(amber, { fold: 't-tubule' })
    const pieces = valid(raw)
    expect(byId(pieces, id)).toMatchObject({
      label: 'Lumen',
      parent: 'extracellular',
      tone: 'amber',
      docks: [{ on: 't-tubule', face: 'outside' }],
    })
    expect(topologyOf(pieces).outsideOf('t-tubule')).toEqual([id])
    expect(topologyOf(pieces).insideOf('t-tubule')).toBe('cleft')
  })

  it('stands where the fold’s membrane does, in no colour of its own, with nothing out from its side', () => {
    const bare = valid(writtenPieces(cardiomyocyte).filter((piece) => piece.id !== 'extracellular'))
    const { pieces: raw, id } = dockInLumen(bare, { fold: 't-tubule' })
    expect(byId(raw, id).parent).toBeUndefined()
    expect(byId(raw, id).tone).toBeUndefined()
    expect(valid(raw)).toBeTruthy()
  })

  it('refuses a fold whose lumen is filled, and what is no fold', () => {
    const filled = valid(dockInLumen(cardiomyocyte, { fold: 't-tubule' }).pieces)
    expect(dockInLumen(filled, { fold: 't-tubule' })).toMatchObject({
      pieces: null,
      error: 'T-tubule’s lumen is filled already.',
    })
    expect(dockInLumen(cardiomyocyte, { fold: 'sarcolemma' }).pieces).toBeNull()
  })
})

describe('rehomeLumens', () => {
  const lumen = { id: 'lumen', kind: 'compartment', label: 'Lumen', docks: [{ on: 't-tubule', face: 'outside' }] }

  it('moves a lumen out of a fluid no longer out from its fold’s side, to where the membrane stands', () => {
    // The fluid is out from the cell's top and right; it loses its top, which the fold dips in from.
    const dock = { on: 'sarcolemma', side: 'right', face: 'outside' }
    const two = valid(addDock(cardiomyocyte, 'extracellular', dock).pieces)
    const filled = valid([...writtenPieces(two), { ...lumen, parent: 'extracellular' }])
    const left = removeDock(filled, 'extracellular', 0)
    expect(byId(left, 'lumen').parent).toBeUndefined()
    expect(valid(left)).toBeTruthy()
  })

  it('leaves a lumen that may stand where it does', () => {
    const raw = [...writtenPieces(cardiomyocyte), { ...lumen, parent: 'extracellular' }]
    expect(byId(rehomeLumens(raw), 'lumen').parent).toBe('extracellular')
    const free = [...writtenPieces(cardiomyocyte), { ...lumen }]
    expect(byId(rehomeLumens(free), 'lumen').parent).toBeUndefined()
  })

  it('keeps a lumen when the fluid it stands in is removed, standing where the membrane does', () => {
    const filled = valid([...writtenPieces(cardiomyocyte), { ...lumen, parent: 'extracellular' }])
    const { pieces: raw, removed } = removePieces(filled, ['extracellular'])
    expect([...removed]).toEqual(['extracellular'])
    expect(byId(valid(raw), 'lumen').parent).toBeUndefined()
  })
})

describe('removePieces', () => {
  it('takes a cell whole: its membrane, inside, fluids, folds, organelles and zones', () => {
    const going = removedWith(cardiomyocyte, ['sarcolemma', 'myocyte'])
    expect(going.size).toBe(cardiomyocyte.length)
    expect(valid(removePieces(cardiomyocyte, ['sarcolemma', 'myocyte']).pieces)).toEqual([])
  })

  it('takes a membrane alone, leaving its inside where it was, with what stands in it', () => {
    const { pieces: raw, removed } = removePieces(cardiomyocyte, ['sarcolemma'])
    const left = valid(raw)
    // The fluid outside, the fold and the cleft docked to the fold go with it; the inside and the SR stay.
    expect([...removed].sort()).toEqual(['cleft', 'extracellular', 'sarcolemma', 't-tubule'])
    expect(ids(left)).toContain('myocyte')
    expect(ids(left)).toContain('sr-membrane')
    expect(byId(left, 'myocyte').frame).toEqual(byId(cardiomyocyte, 'sarcolemma').frame)
  })

  it('takes an organelle’s lumen with its membrane, and a compartment with the tubes to it', () => {
    expect([...removedWith(cardiomyocyte, ['sr'])].sort()).toEqual(['cleft', 'sr', 'sr-membrane'].sort())
    const joined = valid([
      { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 200, height: 100 } },
      { id: 'b', kind: 'compartment', label: 'B', frame: { x: 400, y: 0, width: 200, height: 100 } },
      { id: 't', kind: 'tube', label: 'T', ends: ['a', 'b'] },
    ])
    expect(ids(valid(removePieces(joined, ['b']).pieces))).toEqual(['a'])
  })

  it('makes a gap junction a flow when one of its cells loses its membrane', () => {
    const cells = valid([
      { id: 'a', kind: 'compartment', label: 'A' },
      { id: 'am', kind: 'membrane', label: 'AM', encloses: ['a'], frame: { x: 0, y: 0, width: 200, height: 120 } },
      { id: 'b', kind: 'compartment', label: 'B' },
      { id: 'bm', kind: 'membrane', label: 'BM', encloses: ['b'], frame: { x: 200, y: 0, width: 200, height: 120 } },
      { id: 'gj', kind: 'tube', label: 'Gap junction', ends: ['a', 'b'], flux: 'junction' },
    ])
    const left = valid(removePieces(cells, ['bm']).pieces)
    expect(byId(left, 'gj')).toMatchObject({ flux: 'flow', label: 'Tube' })
  })

  it('makes the last segment of a cell with no single inside its inside, when the others go', () => {
    // The rod's segments are docked along its membrane with no inside of its own: the one left fills it.
    const segment = rod.find((piece) => piece.kind === 'compartment' && piece.docks?.length)
    const left = valid(removePieces(rod, [segment.id]).pieces)
    const membrane = left.find((piece) => piece.kind === 'membrane')
    expect(membrane.encloses).toHaveLength(1)
    expect(topologyOf(left).bulkOf(membrane.id)).toBe(membrane.encloses[0])
  })
})

describe('mergeFreeSpans', () => {
  /** A cell whose top an undocked compartment left in three, a template's named stretch on its bottom. */
  const cut = (extra = []) =>
    valid([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      {
        id: 'pm',
        kind: 'membrane',
        label: 'PM',
        encloses: ['cell'],
        frame: { x: 0, y: 0, width: 400, height: 300 },
        sides: {
          top: [
            { id: 'top', label: 'Membrane (top)', to: 0.3 },
            { id: 'x', label: 'PM (X)', to: 0.6 },
            { id: 'top-2', label: 'Membrane (top)' },
          ],
          bottom: [
            { id: 'bottom', label: 'PM (bottom)', to: 0.5 },
            { id: 'basal', label: 'Basal membrane' },
          ],
        },
      },
      ...extra,
    ])
  const tops = (pieces) =>
    topologyOf(valid(pieces))
      .spansOf('pm')
      .filter((span) => span.side === 'top')
      .map(({ id, from, to }) => [id, from, to])

  it('joins the stretches a dock that left cut, but not a template’s named one', () => {
    expect(tops(mergeFreeSpans(cut(), new Set()))).toEqual([['top', 0, 1]])
    // The bottom's named stretch stays.
    const bottom = topologyOf(valid(mergeFreeSpans(cut(), new Set()))).spansOf('pm').filter((s) => s.side === 'bottom')
    expect(bottom.map((span) => span.id)).toEqual(['bottom', 'basal'])
  })

  it('keeps apart a stretch with a module on it, and those a dock still starts or ends at', () => {
    expect(mergeFreeSpans(cut(), new Set(['pm.x']))).toBeNull()
    const docked = cut([
      { id: 'x', kind: 'compartment', label: 'X', docks: [{ on: 'pm', side: 'top', face: 'outside', from: 0.3, to: 0.6 }] },
    ])
    expect(mergeFreeSpans(docked, new Set())).toBeNull()
  })

  describe('a microdomain removed', () => {
    const docked = dockCompartment(cardiomyocyte, {
      membrane: 'sarcolemma',
      side: 'top',
      face: 'inside',
      from: 0.2,
      to: 0.45,
    })
    const left = valid(removePieces(valid(docked.pieces), [docked.id]).pieces)
    const top = (pieces) => byId(pieces, 'sarcolemma').sides.top.map(({ id, from, to }) => [id, from, to])

    it('gives its stretch back, joining the template’s stretch it parted', () => {
      expect(top(left)).toEqual([
        ['surface', 0, 0.2],
        ['microdomain', 0.2, 0.45],
        ['surface-2', 0.45, 1],
      ])
      expect(top(valid(mergeFreeSpans(left, new Set())))).toEqual([['surface', 0, 1]])
    })

    it('keeps the id of the part with proteins on it, and keeps its stretch while proteins are on it', () => {
      expect(top(valid(mergeFreeSpans(left, new Set(['sarcolemma.surface-2']))))).toEqual([['surface-2', 0, 1]])
      expect(mergeFreeSpans(left, new Set(['sarcolemma.microdomain']))).toBeNull()
    })

    it('gives its stretch to its one neighbour at a side’s end, even one taking no proteins', () => {
      const atEnd = dockCompartment(cardiomyocyte, { membrane: 'sarcolemma', side: 'top', face: 'inside', from: 0, to: 0.3 })
      const off = setSpanSite(valid(atEnd.pieces), `sarcolemma.${atEnd.id}`, false, new Set()).pieces
      const gone = valid(removePieces(valid(off), [atEnd.id]).pieces)
      expect(top(valid(mergeFreeSpans(gone, new Set())))).toEqual([['surface', 0, 1]])
    })
  })
})

describe('stretches named for them, flagged as made', () => {
  const tops = (pieces, membrane = 'm') =>
    topologyOf(valid(pieces))
      .spansOf(membrane)
      .filter((span) => span.side === 'top')
      .map(({ id, from, to }) => [id, from, to])

  it('are kept by validation and written back', () => {
    const pieces = valid([
      { id: 'a', kind: 'compartment', label: 'A' },
      {
        id: 'm',
        kind: 'membrane',
        label: 'Membrane',
        encloses: ['a'],
        frame: { x: 0, y: 0, width: 400, height: 300 },
        sides: { top: [{ id: 'x', label: 'Mine', to: 0.5 }, { id: 'top', label: 'Membrane (top)', made: true }] },
      },
    ])
    const top = byId(pieces, 'm').sides.top
    expect(top.map((span) => span.made)).toEqual([undefined, true])
    expect(byId(writtenPieces(pieces), 'm').sides.top[1]).toEqual({ id: 'top', label: 'Membrane (top)', made: true })
    expect(validatePieces([{ ...byId(writtenPieces(pieces), 'm'), sides: { top: [{ id: 't', label: 'T', made: 'yes' }] } }]).errors)
      .toContain('Piece "m", top span 1: "made" must be true or false.')
  })

  it('are made by a membrane drawn round compartments, on every side', () => {
    const frames = { a: { x: 0, y: 0, width: 200, height: 100 }, b: { x: 200, y: 0, width: 200, height: 100 } }
    const { pieces, id } = encloseCompartment(
      [
        { id: 'a', kind: 'compartment', label: 'A', frame: frames.a },
        { id: 'b', kind: 'compartment', label: 'B', frame: frames.b },
        { id: 'ab', kind: 'tube', label: 'AB', ends: ['a', 'b'] },
      ],
      'a',
      new Map(Object.entries(frames)),
    )
    const spans = Object.values(byId(valid(pieces), id).sides).flat()
    expect(spans.length).toBeGreaterThan(4)
    expect(spans.every((span) => span.made === true)).toBe(true)
  })

  it('join back up once what kept them apart has gone, whatever they are called', () => {
    // B has gone, and the membrane was renamed: neither stretch is named as a made one would be any more.
    const joined = mergeFreeSpans(
      valid([
        { id: 'cell', kind: 'compartment', label: 'Cell' },
        { id: 'a', kind: 'compartment', label: 'A', docks: [{ on: 'm', side: 'top', face: 'outside', to: 0.5 }] },
        {
          id: 'm',
          kind: 'membrane',
          label: 'Epithelium',
          encloses: ['cell'],
          frame: { x: 0, y: 0, width: 400, height: 300 },
          sides: {
            top: [
              { id: 'a-top', label: 'A membrane', to: 0.5, made: true },
              { id: 'b-top', label: 'B membrane', to: 0.8, made: true },
              { id: 'top', label: 'PM (top)', made: true },
            ],
          },
        },
      ]),
      new Set(),
    )
    expect(tops(joined)).toEqual([
      ['a-top', 0, 0.5],
      ['b-top', 0.5, 1],
    ])
  })

  it('lose the flag when the user names them', () => {
    const pieces = valid([
      { id: 'a', kind: 'compartment', label: 'A' },
      {
        id: 'm',
        kind: 'membrane',
        label: 'Membrane',
        encloses: ['a'],
        frame: { x: 0, y: 0, width: 400, height: 300 },
        sides: { top: [{ id: 'top', label: 'Membrane (top)', made: true }] },
      },
    ])
    const renamed = relabelPiece(pieces, 'm.top', 'Apical')
    expect(byId(renamed, 'm').sides.top).toEqual([{ id: 'top', label: 'Apical' }])
  })
})

describe('setSpanSite', () => {
  /** A plain cell, its membrane's spans as validation fills them in, and more where asked. */
  const plain = (extra = [], sides = undefined) =>
    valid([
      { id: 'cell', kind: 'compartment', label: 'Cell' },
      {
        id: 'pm',
        kind: 'membrane',
        label: 'PM',
        encloses: ['cell'],
        frame: { x: 0, y: 0, width: 800, height: 300 },
        ...(sides && { sides }),
      },
      ...extra,
    ])
  const span = (pieces, id) => topologyOf(pieces).span(`pm.${id}`)
  const paths = (pieces) => topologyOf(pieces).sites.map((site) => site.path)
  /** A side's spans: id, where they run, and whether each takes proteins. */
  const sideOf = (pieces, side) =>
    topologyOf(pieces)
      .spansOf('pm')
      .filter((each) => each.side === side)
      .map(({ id, from, to, site }) => [id, from, to, site !== false])

  it('switches a stretch off and on again, which round-trips through a file', () => {
    const pieces = plain()
    const off = valid(setSpanSite(pieces, 'pm.top', false).pieces)
    expect(span(off, 'top').site).toBe(false)
    expect(paths(off)).not.toContain('pm.top')
    expect(paths(off)).toContain('pm.bottom')
    // Written and read back, as a save or a template file does, it is the same.
    expect(valid(writtenPieces(off))).toEqual(off)
    const on = valid(setSpanSite(off, 'pm.top', true).pieces)
    expect(span(on, 'top').site).toBeUndefined()
    expect(on).toEqual(pieces)
    // Nothing to do: as it is already, or no such stretch.
    expect(setSpanSite(pieces, 'pm.top', true).pieces).toBeNull()
    expect(setSpanSite(off, 'pm.top', false).pieces).toBeNull()
    expect(setSpanSite(pieces, 'pm.nowhere', false).pieces).toBeNull()
    expect(setSpanSite(pieces, 'cell', false).pieces).toBeNull()
  })

  it('switches a template’s stretch, and a fold’s walls, as the model lets them be', () => {
    const on = valid(setSpanSite(cardiomyocyte, 'sarcolemma.right', true).pieces)
    expect(topologyOf(on).sites.map((site) => site.path)).toContain('sarcolemma.right')
    const fold = valid(setSpanSite(cardiomyocyte, 't-tubule', false).pieces)
    expect(byId(fold, 't-tubule').site).toBe(false)
    expect(topologyOf(fold).sites.map((site) => site.path)).not.toContain('t-tubule')
    expect(valid(setSpanSite(fold, 't-tubule', true).pieces)).toEqual(cardiomyocyte)
  })

  it('refuses to switch off a stretch with proteins on it, saying why', () => {
    const result = setSpanSite(plain(), 'pm.top', false, new Set(['pm.top']))
    expect(result.pieces).toBeNull()
    expect(result.error).toMatch(/PM \(top\) has proteins on it/)
    // Switching one on is never refused.
    const off = valid(setSpanSite(plain(), 'pm.top', false).pieces)
    expect(setSpanSite(off, 'pm.top', true, new Set(['pm.top'])).pieces).not.toBeNull()
  })

  it('offers no drop site or slot on a stretch switched off, and does once it is on again', () => {
    const pieces = plain()
    const offered = (each) => layoutPieces(each).sites.map((site) => site.path)
    const labelled = (each) =>
      layoutPieces(each)
        .places.get('pc:pm')
        ?.facetLabels.map((label) => label.facetId)
    expect(offered(pieces)).toContain('pm.top')
    const off = valid(setSpanSite(pieces, 'pm.top', false).pieces)
    expect(offered(off)).not.toContain('pm.top')
    expect(offered(off)).toContain('pm.left')
    if (labelled(pieces)) expect(labelled(off)).not.toContain('top')
    expect(offered(valid(setSpanSite(off, 'pm.top', true).pieces))).toContain('pm.top')
    // Nothing else is drawn differently.
    expect(layoutPieces(off).rects).toEqual(layoutPieces(pieces).rects)
  })

  it('keeps the flag through cutting a side round a stretch', () => {
    const spans = [
      { id: 'a', label: 'A', from: 0, to: 0.5, site: false },
      { id: 'b', label: 'B', from: 0.5, to: 1 },
    ]
    const cut = splitSpans(spans, 0.2, 0.7, { id: 'x', label: 'X' }, new Set(['a', 'b']))
    expect(cut.map(({ id, from, to, site }) => [id, from, to, site !== false])).toEqual([
      ['a', 0, 0.2, false],
      ['x', 0.2, 0.7, true],
      ['b', 0.7, 1, true],
    ])
    // A stretch the cut is exactly stays as it is, switched off still.
    expect(splitSpans(spans, 0, 0.5, { id: 'x', label: 'X' }, new Set(['a', 'b']))).toBe(spans)
  })

  it('never joins a stretch switched off with one switched on, but joins two switched off', () => {
    const sides = {
      top: [
        { id: 'top', label: 'Membrane (top)', to: 0.3 },
        { id: 'x', label: 'PM (X)', to: 0.6, site: false },
        { id: 'top-2', label: 'Membrane (top)', site: false },
      ],
    }
    const joined = valid(mergeFreeSpans(plain([], sides), new Set()))
    expect(sideOf(joined, 'top')).toEqual([
      ['top', 0, 0.3, true],
      ['top-2', 0.3, 1, false],
    ])
    const apart = plain([], {
      top: [
        { id: 'top', label: 'Membrane (top)', to: 0.5, site: false },
        { id: 'top-2', label: 'Membrane (top)' },
      ],
    })
    expect(mergeFreeSpans(apart, new Set())).toBeNull()
  })

  describe('next to a microdomain resized or slid', () => {
    /** A cell 800 wide with a microdomain along 0.3-0.6 of its top, inside; the top's stretches either side off. */
    const domain = () =>
      plain(
        [
          {
            id: 'md',
            kind: 'compartment',
            label: 'MD',
            parent: 'cell',
            docks: [{ on: 'pm', side: 'top', face: 'inside', from: 0.3, to: 0.6 }],
          },
        ],
        {
          top: [
            { id: 'top', label: 'PM (top)', to: 0.3, site: false },
            { id: 'md', label: 'PM (MD)', to: 0.6 },
            { id: 'top-2', label: 'PM (top)', site: false },
          ],
        },
      )
    const at = (pieces, value) => {
      const rect = layoutPieces(pieces).rects.get('pm')
      return { x: rect.x + value * rect.width, y: 40 }
    }
    const rects = (pieces) => layoutPieces(pieces).rects

    it('keeps each stretch’s flag as the microdomain shortens, lengthens or slides', () => {
      const pieces = domain()
      const shorter = valid(stretchDock(pieces, 'md', 'to', at(pieces, 0.5), rects(pieces)))
      expect(sideOf(shorter, 'top')).toEqual([
        ['top', 0, 0.3, false],
        ['md', 0.3, 0.5, true],
        ['top-2', 0.5, 1, false],
      ])
      const longer = valid(stretchDock(pieces, 'md', 'from', at(pieces, 0.2), rects(pieces)))
      expect(sideOf(longer, 'top')).toEqual([
        ['top', 0, 0.2, false],
        ['md', 0.2, 0.6, true],
        ['top-2', 0.6, 1, false],
      ])
      const slid = valid(slideDock(pieces, 'md', { x: 80, y: 0 }, rects(pieces)))
      expect(sideOf(slid, 'top')).toEqual([
        ['top', 0, 0.4, false],
        ['md', 0.4, 0.7, true],
        ['top-2', 0.7, 1, false],
      ])
      // Joined up after, as every edit is, the stretches switched off stay apart from the microdomain's.
      for (const each of [shorter, longer, slid]) expect(mergeFreeSpans(each, new Set())).toBeNull()
    })

    it('keeps its own stretch switched off as it shortens and lengthens', () => {
      const pieces = valid(setSpanSite(domain(), 'pm.md', false).pieces)
      const shorter = valid(stretchDock(pieces, 'md', 'to', at(pieces, 0.5), rects(pieces)))
      expect(sideOf(shorter, 'top').map(([, , , site]) => site)).toEqual([false, false, false])
      const both = valid(setSpanSite(pieces, 'pm.top', true).pieces)
      const longer = valid(stretchDock(both, 'md', 'from', at(both, 0.2), rects(both)))
      expect(sideOf(longer, 'top')).toEqual([
        ['top', 0, 0.2, true],
        ['md', 0.2, 0.6, false],
        ['top-2', 0.6, 1, false],
      ])
    })
  })
})

describe('freeStretch', () => {
  const rect = { x: 0, y: 0, width: 680, height: 580 }
  const [mouth] = foldMouths(cardiomyocyte, 'sarcolemma', 'top', rect)

  it('stops at a fold’s mouth inside, given where the membrane is, but not outside', () => {
    expect(freeStretch(cardiomyocyte, 'sarcolemma', 'top', 'inside', 0.3, rect)).toEqual({ from: 0, to: mouth.from })
    expect(freeStretch(cardiomyocyte, 'sarcolemma', 'top', 'inside', 0.95, rect)).toEqual({ from: mouth.to, to: 1 })
    expect(freeStretch(cardiomyocyte, 'sarcolemma', 'top', 'inside', 0.75, rect)).toBeNull()
    // Without where it is drawn, or on the outside, the fold doesn't count.
    expect(freeStretch(cardiomyocyte, 'sarcolemma', 'top', 'inside', 0.3)).toEqual({ from: 0, to: 1 })
    const bare = cardiomyocyte.filter((piece) => piece.id !== 'extracellular')
    expect(freeStretch(bare, 'sarcolemma', 'top', 'outside', 0.75, rect)).toEqual({ from: 0, to: 1 })
  })
})

describe('a new piece’s label', () => {
  const frame = { x: 0, y: 0, width: 200, height: 100 }
  const box = (id, label) => ({ id, kind: 'compartment', label, frame })

  it('is one past the highest of its kind in use, never one in use already', () => {
    const label = (pieces) => {
      const { pieces: next, id } = addCompartment(valid(pieces), { frame })
      return byId(next, id).label
    }
    // The first deleted: 2 and 3 are left, and the next is 4, not 3 again.
    expect(label([box('compartment-2', 'Compartment 2'), box('compartment-3', 'Compartment 3')])).toBe(
      'Compartment 4',
    )
    expect(label([])).toBe('Compartment')
    // A renamed one that only starts like it does not count.
    expect(label([box('a', 'Compartments of the gut')])).toBe('Compartment')
  })
})

describe('addFold', () => {
  it('refuses a membrane that is not there, as addDock does', () => {
    expect(addFold(cardiomyocyte, { membrane: 'no-such-membrane', side: 'top', at: 0.5 })).toEqual({
      pieces: null,
      id: null,
      error: expect.any(String),
    })
  })
})
