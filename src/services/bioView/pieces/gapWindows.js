/**
 * Where the proteins on the membranes facing a gap compartment stand, and the shapes the membranes are drawn with
 * for it (see layoutOnce in layout.js).
 */

import { pitchBetween } from '../geometry.js'
import { CELL_RADIUS, FACET_INSET, SLOT_PITCH } from '../metrics.js'
import { bottomOf, inwardFrom, isAcross, rightOf } from '../rects.js'
import { LIMITS } from './constants.js'
import { deepenFold, foldGap, pocketOf, sideGap } from './docked.js'
import { facetPath } from './layoutContext.js'
import { dockShapeOf, spanPath } from './topology.js'

/**
 * How far in from either end of a gap compartment's stretch of a side (see foldGap, sideGap) the proteins facing it
 * keep their centres: as far as those along a whole side keep from its corners, the gap running in under the rounded
 * corners CELL_RADIUS / 2.
 */
const GAP_SLOT_INSET = FACET_INSET - CELL_RADIUS / 2

/**
 * Notes where the proteins on each membrane span, and fold, that face a compartment drawn as the gap between two
 * (see foldGap, sideGap) stand: within the stretch of their side, or of the fold's wall, that the gap covers, clear
 * of its ends by GAP_SLOT_INSET, as those along a whole side are of its corners. The proteins on a fold go down the
 * wall it lies along alone. Where that stretch is too short for them and the gap stops at the fold's end, the fold
 * dips in deeper, as far as a fold may; else they are centred on it and run past its ends evenly. A compartment drawn
 * whole, where the two don't face each other, has none: its proteins stand along their side as any do.
 *
 * @param {Object} compartment
 */
export function gapWindows(ctx, compartment) {
  const { byId, rects, windows, occupants, widthOf, shapeOf, topology } = ctx
  if (dockShapeOf(compartment, byId) !== 'gap') return
  const gap = foldGap(ctx, compartment) ?? sideGap(ctx, compartment)
  if (!gap) return
  const sided = compartment.docks.find((dock) => dock.side)
  const across = isAcross(sided.side)
  const [low, high] = across ? [gap.x, rightOf(gap)] : [gap.y, bottomOf(gap)]
  let short = 0
  const note = (membraneId, facet, window) => {
    windows.set(membraneId, new Map(windows.get(membraneId)).set(facet.id, window))
    // How long the row of its proteins is, centre to centre, past the stretch it has.
    const members = occupants.get(facetPath(membraneId, facet)) ?? []
    const widths = across && !facet.fold ? members.map(widthOf) : null
    const row = members
      .slice(1)
      .reduce((total, id, i) => total + (widths ? pitchBetween(widths[i], widths[i + 1]) : SLOT_PITCH), 0)
    if (members.length) short = Math.max(short, row - (window.window[1] - window.window[0]))
  }
  for (const dock of compartment.docks) {
    const target = byId.get(dock.on)
    if (target?.kind === 'fold') {
      const found = pocketOf(ctx, target)
      if (!found) continue
      const { rect, pocket } = found
      // How far in from the fold's mouth a point along its wall is.
      const inward = (value) => inwardFrom(rect, pocket.edge, { x: value, y: value })
      const [a, b] = [inward(low), inward(high)].sort((p, q) => p - q)
      // The wall the gap lies along: the one nearer the side's start where the side it is docked out from faces on.
      const facing = sided.side === 'right' || sided.side === 'bottom' ? 'low' : 'high'
      const facet = shapeOf.get(target.membrane).facets.find((each) => each.id === target.id)
      note(target.membrane, facet, { window: [a + GAP_SLOT_INSET, b - GAP_SLOT_INSET], facing })
      continue
    }
    const rect = target?.kind === 'membrane' && rects.get(dock.on)
    if (!rect) continue
    const start = across ? rect.x : rect.y
    for (const facet of shapeOf.get(dock.on).facets.filter((each) => each.edge === dock.side)) {
      const path = spanPath(dock.on, facet.id)
      const faces =
        dock.face === 'outside'
          ? topology.outsideOf(path).includes(compartment.id)
          : topology.insideOf(path) === compartment.id
      if (faces) note(dock.on, facet, { window: [low - start + GAP_SLOT_INSET, high - start - GAP_SLOT_INSET] })
    }
  }
  // No deeper than a fold may be.
  const onFold = compartment.docks.find((dock) => byId.get(dock.on)?.kind === 'fold')
  const depth = onFold && pocketOf(ctx, byId.get(onFold.on))?.pocket.depth
  if (depth) short = Math.min(short, LIMITS.fold.max - depth)
  if (short >= 0.5) deepenFold(ctx, compartment, gap, short)
}

/** A membrane's shape as it is drawn: its spans and folds facing a gap with where their proteins stand. */
export const windowedShape = ({ shapeOf, windows }, membraneId) => {
  const shape = shapeOf.get(membraneId)
  const own = windows.get(membraneId)
  if (!own) return shape
  const facets = shape.facets.map((facet) =>
    own.has(facet.id) ? Object.freeze({ ...facet, ...own.get(facet.id) }) : facet,
  )
  return Object.freeze({ ...shape, facets: Object.freeze(facets) })
}
