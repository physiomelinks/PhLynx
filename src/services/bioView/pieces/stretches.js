/**
 * Stretches of a membrane's side, as fractions of it (0 to 1), that depend on where the membrane is drawn: the mouth of
 * a fold, which no compartment docked inside the membrane may run across, and the least stretch a compartment docked
 * along a side needs.
 */

import { EMPTY_SPAN, FOLD, foldPocket } from '../geometry.js'

const isAcross = (side) => side === 'top' || side === 'bottom'

/**
 * The stretch of a side round the mouth of each fold in from it, closed to compartments docked inside the membrane:
 * the fold's width and the room its proteins keep clear either side of it. Rounded outwards to a thousandth, as docks
 * are written.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} membraneId
 * @param {string} side
 * @param {{width: number, height: number}} rect - Where the membrane is drawn.
 * @param {Object} [only] - A fold to take as the side's only one, where it is (`at`), as one dropped there would be.
 * @returns {Array<{from: number, to: number}>} In order along the side.
 */
export function foldMouths(pieces, membraneId, side, rect, only) {
  const length = isAcross(side) ? rect.width : rect.height
  if (!length) return []
  const folds = only
    ? [only]
    : pieces.filter((piece) => piece.kind === 'fold' && piece.membrane === membraneId && piece.side === side)
  const half = FOLD.width / 2 + FOLD.clearance
  return folds
    .map((fold) => {
      const { at } = foldPocket(rect, { fold: side, at: fold.at, depth: fold.depth })
      return {
        from: Math.max(0, Math.floor(((at - half) / length) * 1000) / 1000),
        to: Math.min(1, Math.ceil(((at + half) / length) * 1000) / 1000),
      }
    })
    .sort((a, b) => a.from - b.from)
}

/**
 * The least stretch of a side a compartment docked along it needs, as a share of the side: an empty span that short
 * has room for its spare slot clear of the rounded corners, so the cell need not grow for it (see fitCellRect).
 *
 * @param {{width: number, height: number}} rect - Where the membrane is drawn.
 * @param {string} side
 * @returns {number}
 */
export function leastStretch(rect, side) {
  const length = isAcross(side) ? rect.width : rect.height
  return length ? Math.min(1, EMPTY_SPAN / length) : 1
}

/** Whether a stretch overlaps any of some others, by more than touching. */
export const overlapsAny = (stretch, others) =>
  others.some((other) => stretch.from < other.to && other.from < stretch.to)
