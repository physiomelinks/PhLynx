/**
 * Moving a piece of the physiological view by dragging it, or a grip on it: the pieces are laid out as the drag would
 * leave them (the store's draft), worked out once a frame, and letting go keeps that as one step. With Alt, a
 * compartment, cell or process zone is lifted out of where it is to stand or dock somewhere else, and a tube, or its
 * module, has one of its ends taken to another compartment. See pieces/moves.js.
 */

import { onBeforeUnmount } from 'vue'

import { notify } from '../utils/notify'
import { previewOf } from './usePiecePreview'
import { validatePieces } from '../services/bioView/pieces/model'
import { layoutPieces, pieceKey } from '../services/bioView/pieces/layout'
import { dropScene, previewDrop, resolveCarry, resolveExtraDock, resolveTubeEnd } from '../services/bioView/pieces/drop'
import {
  bendTube,
  moveFold,
  moveFrame,
  reachTo,
  slideDock,
  stretchDock,
  widenGap,
} from '../services/bioView/pieces/moves'
import { middleOf } from '../services/bioView/rects'

/**
 * Moving the pieces.
 *
 * @param {Object} options
 * @param {import('vue').Ref<Map<string, Object>>} options.layout - The view's places, by node id.
 * @param {Object} options.piecesStore - Its `pieces`, and the `draft` the view draws while a move goes on.
 * @param {(id: string) => Object|undefined} options.pieceById - Finds a piece as the pieces are now.
 * @param {Object} options.scene - How the view lays the pieces out: `sceneOptions()` (the modules on them, as
 *   layoutPieces takes them), `pieceRects()` (where each is drawn now) and `drawnSizeOf(id)(pieces)` (how big one is
 *   drawn with some pieces).
 * @param {Object} options.preview - What is drawn for where a piece would go (see usePiecePreview): `piecePreview`,
 *   `piecePointer` and `clearPiecePreview`.
 * @param {Object} options.drag - The view's own drag: `pointerAt(event)` (in flow coordinates), `startPointer()` (where
 *   the drag began), `clearDrag()` (ends what a drag onto a site shows), `putBack(nodes)` (puts dragged nodes back
 *   where they started) and `resizingNodeId()` (the node of a piece being resized, if any).
 * @param {(pieces: ReadonlyArray<Object>, type: string) => Promise} options.editPieces - Keeps pieces as one step.
 * @param {(cells: [string, string]) => Promise<string|null>} options.cellTubeFlux - What a tube between two touching
 *   cells joins them by, asking the user where the settings don't say.
 * @param {() => void} options.onStart - Called as a move starts.
 * @returns {{startPieceMove: Function, startTubeRetarget: Function, onNodeDrag: Function, endPieceMove: Function,
 *   isPieceMoving: () => boolean, takesPieceChange: Function}}
 */
export function usePieceMove({
  layout,
  piecesStore,
  pieceById,
  scene,
  preview,
  drag,
  editPieces,
  cellTubeFlux,
  onStart,
}) {
  const { sceneOptions, pieceRects, drawnSizeOf } = scene
  const { piecePreview, piecePointer, clearPiecePreview } = preview
  const { pointerAt, startPointer, clearDrag, putBack, resizingNodeId } = drag
  /** The piece being dragged: its node, the piece, how it moves, where its node started, and the pieces then. */
  let pieceMove = null
  let moveFrameRequest = 0
  let pendingPosition = null

  /** Follows a piece's drag as it goes. */
  function onNodeDrag({ event, node }) {
    // A tube, or its module, dragged with Alt takes the end nearer where the drag began to another compartment.
    if (!pieceMove && event?.altKey && !startTubeRetarget(node)) return
    if (!pieceMove) return
    pieceMove.alt = pieceMove.liftable && !!event?.altKey
    const at = pointerAt(event)
    if (at) followPiece(at)
  }

  /**
   * Begins a drag of a piece, or of a grip on one, if the node is one that moves so. The piece follows the pointer, by
   * how far it has gone: the node's own position is the draft's, which a drag would otherwise move twice.
   */
  function startPieceMove(node, event) {
    const place = layout.value.get(node.id)
    const at = pointerAt(event)
    if (!place?.piece || !at) return false
    // A compartment, cell or process zone can be lifted out of where it is with Alt, even one with no way to move
    // otherwise, which is held still until then.
    const liftable = node.type !== 'bioGrip' && LIFTED_KINDS.includes(place.kind)
    const mode = node.type === 'bioGrip' ? `grip:${place.grip}` : (place.drag ?? (liftable ? 'held' : null))
    if (!mode) return false
    // The view stays where the user is working, however the layout's extent changes.
    onStart()
    pieceMove = newPieceMove({
      nodeId: node.id,
      piece: place.piece,
      mode,
      pointer: at,
      grip: place.kind === 'grip' ? { x: place.x, y: place.y } : null,
      rects: pieceRects(),
      end: place.end,
      below: place.below ?? 0,
      // A compartment's far edge can be dropped on another membrane's side or a fold, unless it is docked along several
      // already: what it could go on, read once.
      scene:
        (mode === 'grip:reach' && place.extra !== false) || isTubeEndMove({ mode })
          ? dropScene(piecesStore.pieces, sceneOptions())
          : null,
      liftable,
      alt: liftable && !!event?.altKey,
    })
    if (liftable) {
      window.addEventListener('keydown', onLiftKey, true)
      window.addEventListener('keyup', onLiftKey, true)
    }
    return true
  }

  /**
   * A drag of a piece, from the pieces as they are now, with what it has not found yet left empty.
   *
   * @param {Object} fields - Its node, piece, mode, pointer, rects and end, and any other field it starts with.
   * @returns {Object} The drag (see startPieceMove).
   */
  const newPieceMove = (fields) => ({
    grip: null,
    base: piecesStore.pieces,
    below: 0,
    scene: null,
    dock: null,
    liftable: false,
    // Whether Alt is down, lifting it; what it could go on, read once it is lifted; and the pieces as letting go of it
    // where it is would leave them.
    alt: false,
    lifting: false,
    lift: null,
    lifted: null,
    ...fields,
  })

  /** The kinds of place whose piece Alt lifts out of where it is, to stand or dock somewhere else. */
  const LIFTED_KINDS = ['cell', 'region', 'zone']

  /** Alt pressed or let go of while a piece is dragged lifts it, or puts it back to move as it does without. */
  function onLiftKey(event) {
    if (event.key !== 'Alt' || !pieceMove?.liftable) return
    event.preventDefault()
    pieceMove.alt = event.type === 'keydown'
    if (pendingPosition) followPiece(pendingPosition)
  }

  function stopLiftKeys() {
    window.removeEventListener('keydown', onLiftKey, true)
    window.removeEventListener('keyup', onLiftKey, true)
  }
  onBeforeUnmount(stopLiftKeys)

  /**
   * The pieces as a lifted piece let go of at a point would leave them: docked to the membrane side there, or standing
   * in the compartment there or on the view, with the target outlined, where it would be drawn, and the label by the
   * pointer saying so; null where it can't go there (the label says why).
   *
   * @param {Object} move - The drag (see startPieceMove), which keeps the last target's result.
   * @param {{x: number, y: number}} point
   * @returns {ReadonlyArray<Object>|null}
   */
  function carryDraft(move, point) {
    move.lifting = true
    move.lift ??= dropScene(move.base, sceneOptions())
    const shift = { x: point.x - move.pointer.x, y: point.y - move.pointer.y }
    const drop = resolveCarry(move.lift, move.piece, point, shift)
    piecePointer.value = point
    if (drop.key === piecePreview.value?.key) return move.lifted
    if (drop.invalid) {
      piecePreview.value = previewOf(drop)
      move.lifted = null
      return null
    }
    const preview = previewDrop(move.lift, drop)
    piecePreview.value = previewOf(drop, preview)
    move.lifted = preview.pieces
    return preview.pieces
  }

  /** The key that lifts a piece, as the keyboard names it. */
  const ALT_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? 'Option' : 'Alt'

  /** Says by the pointer, while a piece that Alt can lift is dragged without it, that it can. */
  function showLiftHint(point) {
    piecePointer.value = point
    if (piecePreview.value?.key === 'lift-hint') return
    piecePreview.value = {
      key: 'lift-hint',
      label: `Hold ${ALT_KEY} to move it into another compartment, or out onto the view`,
      highlights: [],
      ghosts: [],
    }
  }

  /** Puts a piece that was lifted back to moving as it does without Alt. */
  function setDown(move) {
    if (!move.lifting) return
    move.lifting = false
    move.lifted = null
    clearPiecePreview()
  }

  /** Whether a node change is one a piece's move or resize stands in for, and so is left unapplied. */
  function takesPieceChange(change) {
    if (pieceMove && change.type === 'position') {
      // A tube's end follows the pointer, to be dropped on another compartment.
      if (change.id === pieceMove.nodeId && !pieceMove.retarget && isTubeEndMove(pieceMove)) return false
      return true
    }
    const resizing = resizingNodeId()
    return !!resizing && change.id === resizing && (change.type === 'position' || change.type === 'dimensions')
  }

  /**
   * The pieces as a move with the pointer here leaves them, validated; null where it can't go there. A grip goes as far
   * as the pointer has, but a compartment's far edge goes to the pointer itself, where what it would dock to is looked
   * for (see dockDraft).
   */
  function moveDraft(at) {
    const { mode, piece, base, rects, below } = pieceMove
    const delta = { x: at.x - pieceMove.pointer.x, y: at.y - pieceMove.pointer.y }
    const grip = pieceMove.grip && { x: pieceMove.grip.x + delta.x, y: pieceMove.grip.y + delta.y }
    // Along a side, it goes no further than keeps the cell its size, as the view lays it out: each try kept for the drag.
    pieceMove.memo ??= new Map()
    const along = { drawnOf: (raw, id) => drawnSizeOf(id)(raw), memo: pieceMove.memo }
    const raw =
      mode === 'frame'
        ? moveFrame(base, piece, delta, rects)
        : mode === 'slide'
          ? slideDock(base, piece, delta, rects, along)
          : mode === 'grip:fold'
            ? moveFold(base, piece, grip, rects)
            : mode === 'grip:bend'
              ? bendTube(base, piece, { x: grip.x, y: grip.y + below })
              : mode === 'grip:reach'
                ? reachTo(base, piece, at, rects)
                : mode === 'grip:gap'
                  ? widenGap(base, piece, delta, rects)
                  : mode === 'grip:from' || mode === 'grip:to'
                    ? stretchDock(base, piece, mode.slice('grip:'.length), grip, rects, along)
                    : null
    return raw && validatePieces(raw).pieces
  }

  /** Lays the dragged piece out for where the pointer is now, once a frame. */
  function followPiece(at) {
    pendingPosition = at
    if (moveFrameRequest) return
    moveFrameRequest = requestAnimationFrame(() => {
      moveFrameRequest = 0
      if (!pieceMove || !pendingPosition) return
      // A tube's end: what it would join is outlined, and where the tube would run.
      if (isTubeEndMove(pieceMove)) {
        tubeEndDraft(pieceMove, pendingPosition)
        return
      }
      // Lifted, it stays where it is until let go of: only where it would go is drawn.
      if (pieceMove.alt) {
        carryDraft(pieceMove, pendingPosition)
        piecesStore.draft = null
        return
      }
      setDown(pieceMove)
      if (pieceMove.liftable) showLiftHint(pendingPosition)
      // It reaches as far as it is dragged, and what it would dock to there is outlined.
      if (pieceMove.scene) dockDraft(pieceMove, pendingPosition)
      const draft = moveDraft(pendingPosition)
      if (draft) piecesStore.draft = draft
    })
  }

  /**
   * Ends a drag of a piece: keeps where it went, as one step, joins a tube's end to the compartment it is on, or docks
   * a compartment whose far edge is on another membrane's side or a fold there too.
   */
  async function endPieceMove({ event, node }) {
    const lifting = pieceMove.liftable && !!event?.altKey
    // Where the pointer was let go, which the frame still to come would have laid it out for.
    const last = !lifting && moveFrameRequest && pendingPosition
    if (last) {
      const draft = moveDraft(last)
      if (draft) piecesStore.draft = draft
    }
    const move = pieceMove
    pieceMove = null
    cancelAnimationFrame(moveFrameRequest)
    moveFrameRequest = 0
    pendingPosition = null
    stopLiftKeys()
    // Let go of with Alt down, it goes where its label said: somewhere else, as one step.
    if (lifting) {
      const point = pointerAt(event)
      const next = point && carryDraft(move, point)
      clearPiecePreview()
      piecesStore.draft = null
      if (next) await editPieces(next, 'bio-pieces-relocate')
      return
    }
    setDown(move)
    if (move.liftable) clearPiecePreview()
    if (move.mode === 'grip:reach' && move.scene) {
      const docked = dockDraft(move, pointerAt(event))
      clearPiecePreview()
      if (docked) {
        try {
          await editPieces(docked, 'bio-pieces-dock')
        } finally {
          piecesStore.draft = null
        }
        return
      }
    }
    if (isTubeEndMove(move)) {
      const point = pointerAt(event)
      const join = point && resolveTubeEnd(move.scene, move.piece, move.end, point)
      clearPiecePreview()
      if (join?.invalid) notify.info({ title: 'It can’t go there', message: join.invalid })
      // Between two touching cells, it carries what the user says, as a tube dropped between them does.
      const flux = join?.cells && !join.invalid ? await cellTubeFlux(join.cells) : undefined
      const raw = join?.apply && (!join.cells || flux) && join.apply(move.base, { flux })
      const next = raw && validatePieces(raw).pieces
      if (next) await editPieces(next, 'bio-pieces-tube-end')
      // Back where its layout puts it: on the end it is joined to now.
      putBack([node])
      return
    }
    const draft = piecesStore.draft
    try {
      if (draft && draft !== move.base) await editPieces(draft, 'bio-pieces-move')
    } finally {
      piecesStore.draft = null
    }
  }

  /** Whether a drag moves one end of a tube: by its grip, or Alt-dragging the tube or its module. */
  const isTubeEndMove = (move) => move?.mode === 'grip:start' || move?.mode === 'grip:end'

  /**
   * Begins an Alt-drag of a tube, or of the module drawn on it, as a drag of one of its ends: the end nearer where the
   * drag began. The tube and its module stay where they are; what the end would join is outlined as it goes.
   *
   * @param {Object} node - The dragged node.
   * @returns {boolean} Whether it is a tube's.
   */
  function startTubeRetarget(node) {
    const place = layout.value.get(node.id)
    const tubePlace = place?.kind === 'link' ? place : place?.kind === 'card' ? layout.value.get(place.link) : null
    const tube = tubePlace?.piece && pieceById(tubePlace.piece)
    const start = startPointer()
    if (tube?.kind !== 'tube' || !start) return false
    const rects = pieceRects()
    // The end on the side of the tube's middle the drag began on, along the way from one end to the other: so a joint
    // whose ends touch is split down its middle.
    const [a, b] = tube.ends.map((id) => centreOf(rects.get(id)))
    const middle = centreOf(tubePlace.zone ?? tubePlace.rect)
    if (!a || !b || !middle) return false
    const end = (start.x - middle.x) * (b.x - a.x) + (start.y - middle.y) * (b.y - a.y) > 0 ? 1 : 0
    // Held where it was: its module is not dropped on a site, as a plain drag of it would be.
    clearDrag()
    onStart()
    pieceMove = newPieceMove({
      nodeId: node.id,
      piece: tube.id,
      mode: end ? 'grip:end' : 'grip:start',
      retarget: true,
      pointer: start,
      rects,
      end,
      scene: dropScene(piecesStore.pieces, sceneOptions()),
    })
    return true
  }

  /** A rect's centre; null for none. */
  const centreOf = (rect) => rect && middleOf(rect)

  /**
   * Shows what letting go of a tube's end here would do: the compartment it would join outlined, the tube as it would
   * run, and the label by the pointer saying so, or why it can't.
   *
   * @param {Object} move - The drag (see startPieceMove and startTubeRetarget).
   * @param {{x: number, y: number}} point
   */
  function tubeEndDraft(move, point) {
    const join = resolveTubeEnd(move.scene, move.piece, move.end, point)
    piecePointer.value = join ? point : null
    if (!join) {
      piecePreview.value = null
      return
    }
    if (join.key === piecePreview.value?.key) return
    if (join.invalid) {
      piecePreview.value = previewOf(join)
      return
    }
    const raw = join.apply(move.base)
    const { pieces, errors } = raw ? validatePieces(raw) : { pieces: null, errors: ['It can’t go there.'] }
    piecePreview.value = previewOf(join, { pieces, errors, ghosts: pieces ? tubeGhosts(pieces, move.piece) : [] })
  }

  /** A tube's ghost, as the pieces would lay it out: its vessel, its way, or its joint's room. */
  function tubeGhosts(pieces, tubeId) {
    const place = layoutPieces(pieces, sceneOptions()).places.get(pieceKey(tubeId))
    if (!place) return []
    if (place.conduit) return [{ type: 'conduit', kind: place.kind, points: place.points }]
    if (place.joint && !place.channel && place.zone) {
      return [{ type: 'joint', kind: place.kind, joint: place.joint, rect: place.zone }]
    }
    if (place.points) return [{ type: 'path', points: place.points }]
    return place.zone ? [{ type: 'rect', kind: place.kind, rect: place.zone }] : []
  }

  /**
   * The pieces as a compartment's far edge dropped at a point would leave them, docked there too, with the target
   * outlined and the label by the pointer saying so; null where it is by nothing to dock to, or can't dock there (the
   * label says why).
   *
   * @param {Object} move - The drag of its reach grip (see startPieceMove), which keeps the last target's result.
   * @param {{x: number, y: number}|null} point
   * @returns {ReadonlyArray<Object>|null}
   */
  function dockDraft(move, point) {
    if (!point) return null
    const drop = resolveExtraDock(move.scene, move.piece, point)
    piecePointer.value = drop ? point : null
    if (!drop) {
      piecePreview.value = null
      move.dock = null
      return null
    }
    if (drop.key !== piecePreview.value?.key) {
      if (drop.invalid) {
        piecePreview.value = previewOf(drop)
        move.dock = null
      } else {
        const { pieces, errors } = previewDrop(move.scene, drop)
        piecePreview.value = previewOf(drop, { pieces, errors })
        move.dock = pieces
      }
    }
    return move.dock
  }

  /** Whether a piece is being moved, so the end of the drag is the move's. */
  const isPieceMoving = () => !!pieceMove

  return { startPieceMove, startTubeRetarget, onNodeDrag, endPieceMove, isPieceMoving, takesPieceChange }
}
