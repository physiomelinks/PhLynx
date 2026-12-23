import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'

vi.mock('../../../src/utils/notify', () => ({
  notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

import { usePieceMove } from '../../../src/composables/usePieceMove.js'
import { layoutPieces, pieceKey } from '../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../src/services/bioView/pieces/model.js'

/** A cell (membrane m round compartment c), a compartment e right of it, and a tube t from c to e. */
const pieces = validatePieces([
  { id: 'm', kind: 'membrane', label: 'M', encloses: ['c'], frame: { x: 0, y: 0, width: 300, height: 200 } },
  { id: 'c', kind: 'compartment', label: 'C' },
  { id: 'e', kind: 'compartment', label: 'E', frame: { x: 400, y: 0, width: 200, height: 200 } },
  { id: 't', kind: 'tube', label: 'T', ends: ['c', 'e'] },
]).pieces

/** Animation frames asked for, run by flush. */
let frames = []
const flush = () => {
  const due = frames
  frames = []
  due.forEach((frame) => frame())
}

beforeEach(() => {
  frames = []
  vi.stubGlobal('requestAnimationFrame', (frame) => frames.push(frame))
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterEach(() => vi.unstubAllGlobals())

/** The composable over those pieces, as BioFlow sets it up; an event's `at` is where its pointer is. */
function setUp({ resizing = null, startPointer = null } = {}) {
  const piecesStore = { pieces, draft: null }
  const { places, rects } = layoutPieces(pieces)
  const preview = { piecePreview: shallowRef(null), piecePointer: ref(null), clearPiecePreview: vi.fn() }
  preview.clearPiecePreview.mockImplementation(() => (preview.piecePreview.value = preview.piecePointer.value = null))
  const drag = {
    pointerAt: (event) => event?.at ?? null,
    startPointer: () => startPointer,
    clearDrag: vi.fn(),
    putBack: vi.fn(),
    resizingNodeId: () => resizing,
  }
  const editPieces = vi.fn(async () => true)
  const onStart = vi.fn()
  const move = usePieceMove({
    layout: ref(places),
    piecesStore,
    pieceById: (id) => pieces.find((piece) => piece.id === id),
    scene: {
      sceneOptions: () => ({}),
      pieceRects: () => rects,
      drawnSizeOf: (id) => (raw) => layoutPieces(validatePieces(raw).pieces).rects.get(id) ?? null,
    },
    preview,
    drag,
    editPieces,
    cellTubeFlux: vi.fn(async () => 'bridge'),
    onStart,
  })
  return { ...move, piecesStore, preview, drag, editPieces, onStart }
}

const region = { id: pieceKey('e'), type: 'bioRegion' }
const frameOf = (list, id) => list.find((piece) => piece.id === id).frame

describe('usePieceMove', () => {
  it('lays a dragged compartment out where the pointer takes it, once a frame, and keeps that as one step', async () => {
    const { startPieceMove, onNodeDrag, endPieceMove, isPieceMoving, piecesStore, editPieces, onStart } = setUp()
    expect(startPieceMove(region, { at: { x: 500, y: 100 } })).toBe(true)
    expect(onStart).toHaveBeenCalledOnce()
    expect(isPieceMoving()).toBe(true)
    onNodeDrag({ event: { at: { x: 520, y: 110 } }, node: region })
    onNodeDrag({ event: { at: { x: 550, y: 130 } }, node: region })
    expect(frames).toHaveLength(1)
    flush()
    const draft = piecesStore.draft
    expect(frameOf(draft, 'e')).toMatchObject({ x: 450, y: 30 })
    await endPieceMove({ event: { at: { x: 550, y: 130 } }, node: region })
    expect(editPieces).toHaveBeenCalledWith(draft, 'bio-pieces-move')
    expect(piecesStore.draft).toBeNull()
    expect(isPieceMoving()).toBe(false)
  })

  it('lays the pieces out for where the pointer was let go, though its frame has not come', async () => {
    const { startPieceMove, onNodeDrag, endPieceMove, editPieces } = setUp()
    startPieceMove(region, { at: { x: 500, y: 100 } })
    onNodeDrag({ event: { at: { x: 510, y: 120 } }, node: region })
    await endPieceMove({ event: { at: { x: 510, y: 120 } }, node: region })
    expect(frameOf(editPieces.mock.lastCall[0], 'e')).toMatchObject({ x: 410, y: 20 })
  })

  it('leaves a node that is no piece, or has no way to move, to move alone', () => {
    const { startPieceMove, isPieceMoving, onStart } = setUp()
    expect(startPieceMove({ id: 'module', type: 'bioCard' }, { at: { x: 0, y: 0 } })).toBe(false)
    expect(startPieceMove({ id: pieceKey('t'), type: 'bioLink' }, { at: { x: 0, y: 0 } })).toBe(false)
    expect(startPieceMove(region, {})).toBe(false)
    expect(isPieceMoving()).toBe(false)
    expect(onStart).not.toHaveBeenCalled()
  })

  it('stands in for the node changes of the piece moved or resized', () => {
    const moving = setUp()
    expect(moving.takesPieceChange({ id: region.id, type: 'position' })).toBe(false)
    moving.startPieceMove(region, { at: { x: 500, y: 100 } })
    expect(moving.takesPieceChange({ id: 'anything', type: 'position' })).toBe(true)
    expect(moving.takesPieceChange({ id: region.id, type: 'select' })).toBe(false)

    const resizing = setUp({ resizing: region.id })
    expect(resizing.takesPieceChange({ id: region.id, type: 'dimensions' })).toBe(true)
    expect(resizing.takesPieceChange({ id: 'other', type: 'dimensions' })).toBe(false)
  })

  it('says by the pointer that Alt lifts a compartment, and with Alt shows where it would go instead of moving it', () => {
    const { startPieceMove, onNodeDrag, piecesStore, preview } = setUp()
    startPieceMove(region, { at: { x: 500, y: 100 } })
    onNodeDrag({ event: { at: { x: 520, y: 100 } }, node: region })
    flush()
    expect(preview.piecePreview.value.key).toBe('lift-hint')
    expect(preview.piecePointer.value).toEqual({ x: 520, y: 100 })
    onNodeDrag({ event: { at: { x: 900, y: 100 }, altKey: true }, node: region })
    flush()
    expect(piecesStore.draft).toBeNull()
    expect(preview.piecePreview.value.key).not.toBe('lift-hint')
  })

  it('bends a tube by its grip', async () => {
    const { startPieceMove, onNodeDrag, endPieceMove, editPieces } = setUp()
    const grip = { id: 'grip:bend:t', type: 'bioGrip' }
    startPieceMove(grip, { at: { x: 350, y: -98 } })
    onNodeDrag({ event: { at: { x: 350, y: -150 } }, node: grip })
    flush()
    await endPieceMove({ event: { at: { x: 350, y: -150 } }, node: grip })
    const [kept, type] = editPieces.mock.lastCall
    expect(type).toBe('bio-pieces-move')
    expect(kept.find((piece) => piece.id === 't').bends).toHaveLength(1)
  })

  it('lets a tube’s end grip follow the pointer, and puts it back where it was let go on nothing', async () => {
    const { startPieceMove, takesPieceChange, endPieceMove, editPieces, drag } = setUp()
    const grip = { id: 'grip:end:t', type: 'bioGrip' }
    startPieceMove(grip, { at: { x: 400, y: 100 } })
    expect(takesPieceChange({ id: grip.id, type: 'position' })).toBe(false)
    expect(takesPieceChange({ id: 'other', type: 'position' })).toBe(true)
    await endPieceMove({ event: { at: { x: 2000, y: 2000 } }, node: grip })
    expect(editPieces).not.toHaveBeenCalled()
    expect(drag.putBack).toHaveBeenCalledWith([grip])
  })

  it('takes the end of a tube nearer where an Alt-drag of it began', () => {
    const { startTubeRetarget, takesPieceChange, drag, onStart } = setUp({ startPointer: { x: 390, y: 100 } })
    const tube = { id: pieceKey('t'), type: 'bioLink' }
    expect(startTubeRetarget(region)).toBe(false)
    expect(startTubeRetarget(tube)).toBe(true)
    expect(drag.clearDrag).toHaveBeenCalledOnce()
    expect(onStart).toHaveBeenCalledOnce()
    // The tube itself is held where it is, unlike the end grip a plain drag of its end moves.
    expect(takesPieceChange({ id: tube.id, type: 'position' })).toBe(true)
  })
})
