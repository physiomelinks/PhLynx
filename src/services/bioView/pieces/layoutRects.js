/** Rect helpers for the pieces' layout (see layoutPieces): overlaps, folds to keep clear of, and docked rects. */

import { GAP } from '../layout.js'
import { CELL_RADIUS } from '../metrics.js'
import { bottomOf, isAcross, overlaps, rightOf } from '../rects.js'
import { LIMITS } from './constants.js'

/** How far in from its container's corner a piece moved clear of a fold is kept. */
const FOLD_INSET = 8

/** How far a band out from one side of a membrane runs on past its ends. */
export const BAND_OVERRUN = GAP

export const OPPOSITE = Object.freeze({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' })

/** Where two rects overlap; an empty rect at the nearer edge where they don't. */
export function overlapOf(a, b) {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(0, Math.min(rightOf(a), rightOf(b)) - x),
    height: Math.max(0, Math.min(bottomOf(a), bottomOf(b)) - y),
  }
}

/**
 * Gives the widest stretch of a band across a cell that no fold cuts into: a process zone runs along the wider side
 * of a fold it would cross, where it is, rather than moving.
 *
 * @param {Object} band - The zone, as it would span its cell.
 * @param {Array<{box: Object}>} folds - What each fold keeps clear (see foldsIn).
 * @returns {Object} The band itself where no fold reaches it.
 */
export function widestClear(band, folds) {
  let stretches = [[band.x, rightOf(band)]]
  for (const { box } of folds) {
    if (box.y >= bottomOf(band) || bottomOf(box) <= band.y) continue
    stretches = stretches
      .flatMap(([from, to]) => [
        [from, Math.min(to, box.x)],
        [Math.max(from, rightOf(box)), to],
      ])
      .filter(([from, to]) => to > from)
  }
  if (stretches.length === 1 && stretches[0][0] === band.x && stretches[0][1] === rightOf(band)) return band
  const [from, to] = stretches.reduce(
    (best, each) => (each[1] - each[0] > best[1] - best[0] ? each : best),
    [band.x, band.x],
  )
  return { ...band, x: from, width: to - from }
}

/**
 * The part of a docked compartment's rect that is seen as it: its rect without what the layout adds for its being
 * docked. A band out along one side of its cells loses the strip that runs in under their rounded corners, and what
 * it runs on past their ends; a gap between two that face each other, the strip under each membrane it lies out from.
 * Taken off its membranes, it stands this big (see standPiece), so docking and detaching it doesn't make it grow.
 *
 * @param {Object} compartment - Validated, docked.
 * @param {{x: number, y: number, width: number, height: number}} rect - Where it is drawn (layoutPieces' rects).
 * @returns {{x: number, y: number, width: number, height: number}} The rect itself for any other compartment.
 */
export function seenRect(compartment, rect) {
  const docks = compartment.docks ?? []
  const outside = docks.filter((dock) => dock.side && dock.face === 'outside')
  const sides = new Set(docks.map((dock) => dock.side))
  const isBand = docks.length > 0 && outside.length === docks.length && sides.size === 1
  const [a, b] = docks
  const isGap =
    docks.length === 2 && !isBand && a.on !== b.on && (!a.side || !b.side || isAcross(a.side) === isAcross(b.side))
  const strip = isBand ? CELL_RADIUS : isGap ? CELL_RADIUS / 2 : 0
  if (!strip) return rect
  let { x, y, width, height } = rect
  // Out from a side, it runs in under the membrane at its edge towards it.
  for (const edge of new Set(outside.map((dock) => OPPOSITE[dock.side]))) {
    const cut = Math.min(strip, (isAcross(edge) ? height : width) - LIMITS.size.min)
    if (cut <= 0) continue
    if (edge === 'top') y += cut
    if (edge === 'left') x += cut
    if (isAcross(edge)) height -= cut
    else width -= cut
  }
  const runsOn = isBand && isAcross([...sides][0]) && docks.every((dock) => dock.from === 0 && dock.to === 1)
  if (runsOn && width - 2 * BAND_OVERRUN >= LIMITS.size.min) {
    x += BAND_OVERRUN
    width -= 2 * BAND_OVERRUN
  }
  return { x, y, width, height }
}

/**
 * Moves a rect standing in a cell clear of the cell's folds, the least way it can: along the fold's side to either
 * of its walls while it stays in the cell, or in past its end. A fold up from the bottom or in from the right has
 * its end where the cell does, so the rect may instead stay and the cell grow until the fold is past it.
 *
 * @param {Object} rect - From the cell's corner.
 * @param {Array<{edge: string, box: Object}>} folds - What each fold keeps clear (see foldsIn).
 * @param {{width: number, height: number}} size - The cell as it is laid out now.
 * @param {{x: number, y: number}} [least] - How far left and up it may go: a piece in a row stays in its place in it.
 * @returns {{rect: Object, need: {width: number, height: number}}} need: how big the cell must be for it.
 */
export function clearOfFolds(rect, folds, size, least = { x: FOLD_INSET, y: FOLD_INSET }) {
  const need = { width: 0, height: 0 }
  let placed = rect
  // Moving clear of one fold can put it on another, so go round them again.
  for (let round = 0; round <= folds.length; round++) {
    const fold = folds.find(({ box }) => overlaps(placed, box))
    if (!fold) break
    const { edge, box } = fold
    const across = edge === 'top' || edge === 'bottom'
    const [at, length, limit] = across ? ['x', 'width', size.width] : ['y', 'height', size.height]
    const [inward, depth] = across ? ['y', 'height'] : ['x', 'width']
    const start = across ? box.x : box.y
    const end = across ? rightOf(box) : bottomOf(box)
    const moves = [
      // Along the side, to before its near wall or past its far one, inside the cell.
      { [at]: start - placed[length] },
      { [at]: end },
    ].filter((move) => move[at] >= least[at] && move[at] + placed[length] <= limit - FOLD_INSET)
    if (edge === 'top' || edge === 'left') moves.push({ [inward]: across ? bottomOf(box) : rightOf(box) })
    else {
      const before = (across ? box.y : box.x) - placed[depth]
      if (before >= least[inward]) moves.push({ [inward]: before })
    }
    const cost = (move) => Math.hypot((move.x ?? placed.x) - placed.x, (move.y ?? placed.y) - placed.y)
    // Staying, the cell grows on that side by as far as the fold reaches past it.
    const grow = edge === 'bottom' ? bottomOf(placed) - box.y : edge === 'right' ? rightOf(placed) - box.x : Infinity
    const best = moves.reduce((cheapest, move) => (cost(move) < cost(cheapest) ? move : cheapest), moves[0])
    if (!best || cost(best) > grow) break
    placed = { ...placed, ...best }
  }
  // Level with a fold up from the bottom or in from the right, it needs the cell to reach past it by as far as the
  // fold reaches in: however big the cell is now, so the cell doesn't shrink back on to it once grown clear.
  for (const { edge, box } of folds) {
    if (edge === 'bottom' && placed.x < rightOf(box) && box.x < rightOf(placed)) {
      need.height = Math.max(need.height, bottomOf(placed) + size.height - box.y)
    }
    if (edge === 'right' && placed.y < bottomOf(box) && box.y < bottomOf(placed)) {
      need.width = Math.max(need.width, rightOf(placed) + size.width - box.x)
    }
  }
  return { rect: placed, need }
}
