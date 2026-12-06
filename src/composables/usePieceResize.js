/**
 * Resizing a piece of the physiological view from its handle (see BioPieceResize): the pieces are laid out as the
 * resize would leave them (the store's draft) while it goes on, and letting go keeps that as one step.
 */

import { validatePieces } from '../services/bioView/pieces/model'
import { layoutPieces } from '../services/bioView/pieces/layout'
import { resizeFrame } from '../services/bioView/pieces/moves'

/**
 * Resizing the pieces.
 *
 * @param {Object} options
 * @param {import('vue').Ref<Map<string, Object>>} options.layout - The view's places, by node id.
 * @param {Object} options.piecesStore - Its `pieces`, and the `draft` the view draws while a resize goes on.
 * @param {() => Object} options.sceneOptions - The modules on the pieces, as layoutPieces takes them.
 * @param {() => Map<string, Object>} options.pieceRects - Where each piece is drawn now.
 * @param {(pieces: ReadonlyArray<Object>, type: string) => Promise} options.editPieces - Keeps pieces as one step.
 * @param {() => void} options.onStart - Called as a resize starts.
 * @returns {{onPieceResize: Function, resizingNodeId: () => string|null}}
 */
export function usePieceResize({ layout, piecesStore, sceneOptions, pieceRects, editPieces, onStart }) {
  /** The piece being resized: its node, the piece, how it resizes, the pieces then and where each was drawn. */
  let pieceResize = null

  /** Resizes a piece from its handle (see BioPieceResize): its frame. */
  function onPieceResize(nodeId, phase, params) {
    if (phase === 'start') {
      const place = layout.value.get(nodeId)
      if (!place?.piece || !place.resize) return
      const base = piecesStore.pieces
      onStart()
      pieceResize = {
        nodeId,
        piece: place.piece,
        resize: place.resize,
        base,
        rects: pieceRects(),
        // How far what stands beside it has been pushed out of its way, which shrinking it again doesn't undo.
        pushed: new Map(),
      }
      return
    }
    if (pieceResize?.nodeId !== nodeId) return
    if (phase === 'resize') {
      const draft = resizeDraft(params)
      if (draft) piecesStore.draft = draft
      return
    }
    endPieceResize()
  }

  /** Ends a resize of a piece: keeps where it went, as one step. */
  async function endPieceResize() {
    const draft = piecesStore.draft
    const base = pieceResize.base
    pieceResize = null
    try {
      if (draft && draft !== base) await editPieces(draft, 'bio-pieces-resize')
    } finally {
      piecesStore.draft = null
    }
  }

  /** The pieces as a resize to these bounds leaves them, validated. */
  function resizeDraft(params) {
    const { piece, base, rects, pushed } = pieceResize
    // A cell's junction partners stay against it, and what stands beside it out of its way, as far as it is drawn
    // resized.
    const rectsOf = (resized) => {
      const valid = validatePieces(resized).pieces
      return valid && layoutPieces(valid, sceneOptions()).rects
    }
    const raw = resizeFrame(base, piece, params, rects, { rectsOf, pushed })
    return raw && validatePieces(raw).pieces
  }

  /** The node of the piece being resized, if any. */
  const resizingNodeId = () => pieceResize?.nodeId ?? null

  return { onPieceResize, resizingNodeId }
}
