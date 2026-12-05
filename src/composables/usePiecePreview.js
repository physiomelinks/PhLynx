/**
 * What a piece carried in the physiological view would do where the pointer is: the preview BioPiecePreview draws,
 * and the label that follows the pointer, saying what the drop would do or why it can't go there.
 */

import { computed, ref, shallowRef } from 'vue'

import { previewDrop } from '../services/bioView/pieces/drop'
import { problemLabel } from '../services/bioView/templateFiles'
import { joinWithAnd } from '../utils/text'

/**
 * What a drop shows by the pointer: why it can't go there, where the drop itself says or the pieces it would leave are
 * none; else what it would do, its target outlined and where it would be drawn.
 *
 * @param {Object} drop - Its key, and its label and highlights or why it is invalid (see resolveDrop).
 * @param {{pieces?: ReadonlyArray<Object>|null, errors?: string[], ghosts?: Array<Object>}} [result] - The pieces it
 *   would leave, or the errors why there are none, and the ghosts to draw (see previewDrop).
 * @returns {{key: string, label?: string, invalid?: string, highlights: Array<Object>, ghosts: Array<Object>}}
 */
export function previewOf(drop, { pieces = null, errors = [], ghosts = [] } = {}) {
  if (drop.invalid) return { key: drop.key, invalid: drop.invalid, highlights: [], ghosts: [] }
  if (!pieces) return { key: drop.key, invalid: problemLabel(errors), highlights: drop.highlights, ghosts: [] }
  return { key: drop.key, label: drop.label, highlights: drop.highlights, ghosts }
}

/**
 * What a drop does to what is there, under its label: a membrane round it makes it a cell, its corners rounded and
 * grown where a cell needs more room; anything else may grow a compartment or cell to fit it.
 */
export function growthNote(ghosts) {
  const cell = ghosts.find((ghost) => ghost.was && ghost.type === 'rect')
  if (cell) return cell.grows ? 'Rounds its corners, and grows to fit a cell' : 'Rounds its corners as a cell'
  const said = (type, one, many) => {
    const names = ghosts.filter((ghost) => ghost.type === type).map((ghost) => ghost.label)
    if (!names.length) return null
    const listed = joinWithAnd(names)
    return `${listed} ${names.length > 1 ? many : one}`
  }
  const notes = [
    said('grows', 'grows to fit it', 'grow to fit it'),
    said('moves', 'moves out of the way', 'move out of the way'),
  ]
  return notes.filter(Boolean).join('; ') || null
}

/** How wide a vessel's ghost is either side of its way, as BioConduit draws it, and room for the label's line. */
const VESSEL_HALF = 34
const LABEL_LINE = 28

/**
 * Where the label by the pointer goes below a tube's ghost, when it would otherwise sit on it: the ghost's bottom,
 * where the label's line, just right of and below the pointer, overlaps it; else null.
 *
 * @param {Array<Object>} ghosts
 * @param {{x: number, y: number}} point
 * @returns {number|null} In flow coordinates.
 */
export function tubeGhostBottom(ghosts, point) {
  const boxes = ghosts.flatMap((ghost) => {
    if (ghost.type === 'joint') return [ghost.rect]
    if (ghost.type !== 'conduit' && ghost.type !== 'path') return []
    if (!ghost.points?.length) return []
    const xs = ghost.points.map((p) => p.x)
    const ys = ghost.points.map((p) => p.y)
    const half = ghost.type === 'conduit' ? VESSEL_HALF : 4
    const [left, top] = [Math.min(...xs) - half, Math.min(...ys) - half]
    return [{ x: left, y: top, width: Math.max(...xs) + half - left, height: Math.max(...ys) + half - top }]
  })
  const line = { left: point.x, top: point.y, bottom: point.y + LABEL_LINE }
  const hit = boxes.filter(
    (box) => box.x + box.width > line.left && box.y < line.bottom + 18 && box.y + box.height > line.top,
  )
  return hit.length ? Math.max(...hit.map((box) => box.y + box.height)) : null
}

/**
 * The preview of a carried piece, and its label.
 *
 * @param {import('vue').Ref<{x: number, y: number, zoom: number}>} viewport - The view's, to put the label by the
 *   pointer.
 * @returns {{piecePreview: import('vue').ShallowRef<Object|null>, piecePointer: import('vue').Ref<Object|null>,
 *   pieceLabel: import('vue').ComputedRef<Object|null>, showPieceDrop: Function, clearPiecePreview: Function}}
 */
export function usePiecePreview(viewport) {
  /** What the carried piece would do where the pointer is: { key, label | invalid, highlights, ghosts }. */
  const piecePreview = shallowRef(null)
  const piecePointer = ref(null)

  /**
   * Shows what a piece's drop at a point would do, worked out again only where its target is a new one, with its label
   * by the pointer.
   *
   * @param {{scene: Object, drop: Object}} carried - The scene it was found in, and the drop (see resolveDrop).
   * @param {{x: number, y: number}} point
   */
  function showPieceDrop({ scene, drop }, point) {
    if (point.x !== piecePointer.value?.x || point.y !== piecePointer.value?.y) piecePointer.value = point
    if (drop.key === piecePreview.value?.key) return
    piecePreview.value = drop.invalid ? previewOf(drop) : previewOf(drop, previewDrop(scene, drop))
  }

  function clearPiecePreview() {
    piecePreview.value = null
    piecePointer.value = null
  }

  /** The label that follows a carried piece: what it would do there, or why it can't go there. */
  const pieceLabel = computed(() => {
    if (!piecePreview.value || !piecePointer.value) return null
    const { x, y, zoom } = viewport.value
    const { invalid, label, ghosts = [] } = piecePreview.value
    // Clear of a tube's ghost it would sit on, below it.
    const below = tubeGhostBottom(ghosts, piecePointer.value)
    return {
      left: piecePointer.value.x * zoom + x + 18,
      top: (below ?? piecePointer.value.y) * zoom + y + 18,
      text: invalid ?? label,
      ...(!invalid && { note: growthNote(ghosts) }),
      invalid: !!invalid,
    }
  })

  return { piecePreview, piecePointer, pieceLabel, showPieceDrop, clearPiecePreview }
}
