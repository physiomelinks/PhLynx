import { describe, expect, it } from 'vitest'

import { getBuiltInPieceTemplate } from '../../../../../src/services/bioView/pieces/builtInTemplates.js'
import {
  addCompartment,
  addDock,
  dockInLumen,
  freeStretch,
  mergeFreeSpans,
  rehomeLumens,
  removeDock,
  relabelPiece,
  removePieces,
  removedWith,
  setTone,
  skinPiece,
} from '../../../../../src/services/bioView/pieces/edits.js'
import { validatePieces, writtenPieces } from '../../../../../src/services/bioView/pieces/model.js'
import { foldMouths } from '../../../../../src/services/bioView/pieces/stretches.js'
import { topologyOf } from '../../../../../src/services/bioView/pieces/topology.js'

const valid = (raw) => {
  const { pieces, errors } = validatePieces(raw)
  expect(errors).toEqual([])
  return pieces
}
const byId = (pieces, id) => pieces.find((piece) => piece.id === id)
const ids = (pieces) => pieces.map((piece) => piece.id)

const cardiomyocyte = valid(getBuiltInPieceTemplate('cardiomyocyte').pieces)
const rod = valid(getBuiltInPieceTemplate('rod-photoreceptor').pieces)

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
