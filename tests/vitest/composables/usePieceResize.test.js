import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { usePieceResize } from '../../../src/composables/usePieceResize.js'
import { layoutPieces, pieceKey } from '../../../src/services/bioView/pieces/layout.js'
import { validatePieces } from '../../../src/services/bioView/pieces/model.js'

const pieces = validatePieces([
  { id: 'a', kind: 'compartment', label: 'A', frame: { x: 0, y: 0, width: 300, height: 200 } },
]).pieces

/** The composable over a view of one compartment, as BioFlow sets it up. */
function setUp() {
  const piecesStore = { pieces, draft: null }
  const { places, rects } = layoutPieces(pieces)
  const editPieces = vi.fn(async () => {})
  const onStart = vi.fn()
  const resize = usePieceResize({
    layout: ref(places),
    piecesStore,
    sceneOptions: () => ({}),
    pieceRects: () => rects,
    editPieces,
    onStart,
  })
  return { ...resize, piecesStore, editPieces, onStart, id: pieceKey('a'), rect: rects.get('a') }
}

describe('usePieceResize', () => {
  it('draws the pieces as the resize leaves them while it goes on, and keeps that as one step', async () => {
    const { onPieceResize, resizingNodeId, piecesStore, editPieces, onStart, id, rect } = setUp()
    onPieceResize(id, 'start')
    expect(onStart).toHaveBeenCalledOnce()
    expect(resizingNodeId()).toBe(id)
    onPieceResize(id, 'resize', { ...rect, width: rect.width + 100 })
    const draft = piecesStore.draft
    expect(draft.find((piece) => piece.id === 'a').frame.width).toBe(400)
    await onPieceResize(id, 'end')
    expect(editPieces).toHaveBeenCalledWith(draft, 'bio-pieces-resize')
    expect(piecesStore.draft).toBeNull()
    expect(resizingNodeId()).toBeNull()
  })

  it('keeps nothing where the resize left the pieces as they were', async () => {
    const { onPieceResize, editPieces, piecesStore, id } = setUp()
    onPieceResize(id, 'start')
    await onPieceResize(id, 'end')
    expect(editPieces).not.toHaveBeenCalled()
    expect(piecesStore.draft).toBeNull()
  })

  it('leaves a node that is no piece, and another node’s steps, alone', () => {
    const { onPieceResize, resizingNodeId, piecesStore, onStart, id, rect } = setUp()
    onPieceResize('nope', 'start')
    expect(onStart).not.toHaveBeenCalled()
    expect(resizingNodeId()).toBeNull()
    onPieceResize(id, 'start')
    onPieceResize('nope', 'resize', { ...rect, width: rect.width + 100 })
    expect(piecesStore.draft).toBeNull()
  })
})
