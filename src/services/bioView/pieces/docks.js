/**
 * How a docked compartment is docked, as dragging it reads it: how it can be dragged, which of its docks its end grips
 * stretch, and which two docks a gap between two cells has.
 */

import { isAcross } from '../rects.js'
import { topologyOf } from './topology.js'

/**
 * How a piece can be dragged: by its frame (a membrane, a compartment standing freely, a process zone, an image), along its
 * side (a compartment docked along one stretch of a membrane's side), or not at all.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @returns {'frame'|'slide'|null}
 */
export function dragModeOf(pieces, id) {
  const piece = pieces.find((each) => each.id === id)
  if (!piece) return null
  if (piece.kind === 'membrane' || piece.kind === 'zone' || piece.kind === 'image') return 'frame'
  if (piece.kind !== 'compartment') return null
  const topology = topologyOf(pieces)
  if (!piece.docks?.length) return topology.enclosureOf(id) ? null : 'frame'
  const [dock] = piece.docks
  const onFold = pieces.find((each) => each.id === dock.on)?.kind === 'fold'
  // Along one stretch of one side, with room to go: a full side has none.
  return piece.docks.length === 1 && !onFold && (dock.from > 0 || dock.to < 1) ? 'slide' : null
}

/** The side of a cell that faces the side of another across a gap, for the near cell's right or bottom side. */
const FACING = Object.freeze({ right: 'left', bottom: 'top' })

/**
 * The two docks of a gap between two cells, out from sides of theirs that face each other across it: the near cell's
 * (its right or bottom side) and the far cell's (its left or top side), which a drag of the gap's grip moves.
 *
 * @param {Object} compartment
 * @param {Map<string, Object>} byId - Every piece, by id.
 * @returns {{near: Object, far: Object, axis: 'x'|'y'}|null} Null for any other compartment.
 */
export function gapEndsOf(compartment, byId) {
  const docks = compartment?.docks ?? []
  if (docks.length !== 2) return null
  const isOut = (dock) => dock.side && dock.face === 'outside' && byId.get(dock.on)?.kind === 'membrane'
  if (!docks.every(isOut) || docks[0].on === docks[1].on) return null
  const near = docks.find((dock) => FACING[dock.side])
  const far = near && docks.find((dock) => dock.side === FACING[near.side])
  return far ? { near, far, axis: isAcross(near.side) ? 'y' : 'x' } : null
}

/** The pairs of opposite sides, each with the sides at its start and its end. */
const PAIRS = Object.freeze([
  { sides: ['top', 'bottom'], from: 'left', to: 'right' },
  { sides: ['left', 'right'], from: 'top', to: 'bottom' },
])

/**
 * Which of a docked compartment's docks its end grips lengthen or shorten, and which ends: a compartment docked
 * inside along one side, or outside along part of one; or one docked inside along a pair of opposite sides over the
 * same stretch of each, as a rod's segment is, which goes as one, but not at an end where it also docks round the
 * corner. A cleft between a fold's wall and a membrane's side (see dockShapeOf), as a dyadic cleft is, stretches along
 * that side, whole or not: the stretch the user sets, which its proteins face, however much of it the fold's wall
 * reaches. Not a band along a whole side, a gap between two cells or two membranes, or a ring.
 *
 * @param {Object} compartment
 * @param {Map<string, Object>} byId - Every piece, by id.
 * @returns {{docks: Array<Object>, ends: Array<'from'|'to'>}|null}
 */
export function stretchingOf(compartment, byId) {
  const docks = compartment?.docks ?? []
  if (docks.length === 2) {
    const onFold = docks.find((dock) => byId.get(dock.on)?.kind === 'fold' && dock.face === 'inside')
    const onSide = docks.find((dock) => dock.side && dock.face === 'outside' && byId.get(dock.on)?.kind === 'membrane')
    if (onFold && onSide) return { docks: [onSide], ends: ['from', 'to'] }
  }
  if (!docks.length || docks.some((dock) => !dock.side || byId.get(dock.on)?.kind !== 'membrane')) return null
  if (docks.length === 1) {
    const [dock] = docks
    const isWhole = (dock.from ?? 0) === 0 && (dock.to ?? 1) === 1
    return dock.face === 'outside' && isWhole ? null : { docks, ends: ['from', 'to'] }
  }
  if (docks.some((dock) => dock.face !== 'inside' || dock.on !== docks[0].on)) return null
  for (const pair of PAIRS) {
    const paired = docks.filter((dock) => pair.sides.includes(dock.side))
    const [a, b] = paired
    if (paired.length !== 2 || a.side === b.side) continue
    if ((a.from ?? 0) !== (b.from ?? 0) || (a.to ?? 1) !== (b.to ?? 1)) continue
    const rest = docks.filter((dock) => !paired.includes(dock)).map((dock) => dock.side)
    if (rest.some((side) => side !== pair.from && side !== pair.to)) continue
    const ends = ['from', 'to'].filter((end) => !rest.includes(pair[end]))
    return ends.length ? { docks: paired, ends } : null
  }
  return null
}

/**
 * The docks of other compartments that abut an end of a compartment's docks on a membrane with no bulk, which that end
 * carries with it (see stretchDock): the compartment there would otherwise leave the membrane with nothing inside it.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id - The compartment.
 * @param {Array<Object>} docks - Its docks that move.
 * @param {'from'|'to'} end
 * @returns {Array<Object>} The docks, of the pieces given.
 */
export function abuttingDocks(pieces, id, docks, end) {
  const [first] = docks
  if (topologyOf(pieces).bulkOf(first.on)) return []
  const at = end === 'from' ? (first.from ?? 0) : (first.to ?? 1)
  return pieces
    .filter((piece) => piece.id !== id)
    .flatMap((piece) => piece.docks ?? [])
    .filter(
      (dock) =>
        docks.some((own) => own.on === dock.on && own.side === dock.side && own.face === dock.face) &&
        (end === 'from' ? (dock.to ?? 1) : (dock.from ?? 0)) === at,
    )
}
