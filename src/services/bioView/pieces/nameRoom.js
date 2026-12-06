/**
 * Room for a compartment's name, and the margins the process zones in it keep, as the pieces' layout sizes it (see
 * layoutOnce in layout.js).
 */

import { MEMBRANE_BAND_HALF } from '../geometry.js'
import { CELL_RADIUS } from '../metrics.js'
import { nameFits, nameInUpperCorner, proteinReach } from '../nameLayout.js'
import { bottomOf } from '../rects.js'
import { INNER_INSET, LIMITS } from './constants.js'
import { docksIn, nameDocks } from './layoutContext.js'
import { OPPOSITE } from './layoutRects.js'
import { dockShapeOf, spanPath } from './topology.js'

/**
 * How far a process zone keeps from the edge of its compartment (past a membrane's band and the proteins on it) and
 * from anything else standing in it, the same on every side.
 */
export const ZONE_MARGIN = 16

/** How rounded a process zone's corners are drawn (see BioZone). */
const ZONE_CORNER = 8

/**
 * How far in from a membrane's middle a process zone keeps on a side with no proteins: its margin past the band, and
 * far enough that its rounded corner keeps its margin from the band round the cell's rounded corner too.
 */
const MEMBRANE_ZONE_INSET = Math.ceil(
  Math.max(
    MEMBRANE_BAND_HALF + ZONE_MARGIN,
    CELL_RADIUS - ZONE_CORNER - (CELL_RADIUS - MEMBRANE_BAND_HALF - ZONE_MARGIN - ZONE_CORNER) / Math.SQRT2,
  ),
)

/** How far a compartment is grown at a time to find room for its name. */
const NAME_GROWTH = 8

/** The most a cell is widened for its name, where compartments docked inside it leave it no room. */
const NAME_WIDTH = 640

/** The most room a compartment's name takes below what stands in it: its inset, its height, and its hint's. */
const NAME_ROOM = 96

/** How far the proteins on each side of a membrane reach into its cell, from its middle; none on a side, 0. */
const proteinReachOf = ({ topology, occupants, widthOf }, membraneId) => {
  const reach = { top: 0, right: 0, bottom: 0, left: 0 }
  for (const span of topology.spansOf(membraneId)) {
    for (const id of occupants.get(spanPath(membraneId, span.id)) ?? []) {
      reach[span.side] = Math.max(reach[span.side], proteinReach(span.side, widthOf(id)))
    }
  }
  return reach
}

/**
 * How far in from each edge of a compartment drawn as the gap between two that face each other (a cleft) a process
 * zone keeps: past the band of the membrane there, which the gap runs in under where it lies out from it; null for
 * any other compartment.
 */
const gapMargins = ({ byId }, containerId) => {
  const compartment = byId.get(containerId)
  if (dockShapeOf(compartment, byId) !== 'gap') return null
  const past = MEMBRANE_BAND_HALF + ZONE_MARGIN
  const margins = { top: ZONE_MARGIN, right: ZONE_MARGIN, bottom: ZONE_MARGIN, left: ZONE_MARGIN }
  const onSide = compartment.docks.find((dock) => dock.side)
  for (const dock of compartment.docks) {
    // A fold's wall is INNER_INSET past its edge away from the membrane's side it lies out from.
    if (!dock.side) margins[onSide.side] = Math.max(ZONE_MARGIN, past - INNER_INSET)
    else if (dock.face === 'outside') margins[OPPOSITE[dock.side]] = CELL_RADIUS / 2 + past
    else margins[dock.side] = Math.max(ZONE_MARGIN, past - INNER_INSET)
  }
  return margins
}

/**
 * How far in from a compartment's edge a process zone keeps, on each side: ZONE_MARGIN past its border; in a
 * membrane, past its band and round its corners, or past the proteins on that side and their names.
 */
export const zoneMargins = (ctx, containerId) => {
  const inGap = gapMargins(ctx, containerId)
  if (inGap) return inGap
  const membraneId = ctx.bulks.get(containerId)
  const reach = membraneId && proteinReachOf(ctx, membraneId)
  const margin = (side) => (reach ? Math.max(MEMBRANE_ZONE_INSET, reach[side] + ZONE_MARGIN) : ZONE_MARGIN)
  return { top: margin('top'), right: margin('right'), bottom: margin('bottom'), left: margin('left') }
}

/**
 * How far down a compartment its name reaches where it is drawn in its upper-left corner, past the proteins along
 * its top, for rows of zones to start below; 0 where it isn't drawn there: a cell with no module has its name
 * centred, with its hint, below what stands in it.
 */
export const nameBottomOf = (ctx, containerId, width, height) => {
  const { bulks, occupants, shown } = ctx
  const membraneId = bulks.get(containerId)
  const empty = !occupants.get(containerId)?.length
  if (membraneId && empty) return 0
  const top = membraneId ? proteinReachOf(ctx, membraneId).top : 0
  const proteins = top ? [{ x: 0, y: 0, width, height: top }] : []
  const rect = { x: 0, y: 0, width, height: LIMITS.size.max }
  const name = shown(containerId) ?? ''
  // Clear of the compartments docked inside it too, which nothing of the cell's is drawn in.
  const docks = membraneId && height ? nameDocks(ctx, membraneId, { width, height }) : []
  const spot = nameInUpperCorner(membraneId ? 'cell' : 'region', rect, name, proteins, empty, docks)
  return spot ? bottomOf(spot) : 0
}

/**
 * How tall a compartment must be for its name to find a clear corner (see nameFits), at least as tall as it is: it
 * grows from its bottom until the name fits there, where what stands in it leaves no room. It grows no further than
 * puts its lower-left corner past all that stands in it: where the name still doesn't fit, what is in the way is
 * along its sides, which growing doesn't clear, and the name is drawn over it as nameInCorners falls back to.
 *
 * @returns {{height: number, fits: boolean}} fits: whether the name finds a corner at that height.
 */
const roomForName = (ctx, containerId, kind, size) => {
  const { shown, bulks, occupants, arrangements } = ctx
  const name = shown(containerId) ?? ''
  const membraneId = bulks.get(containerId)
  const reach = membraneId ? proteinReachOf(ctx, membraneId) : { top: 0, right: 0, bottom: 0, left: 0 }
  const empty = !occupants.get(containerId)?.length
  const inside = [...(arrangements.get(containerId)?.values() ?? [])]
  // Past the compartments docked inside it too: those in from its bottom move down as it grows.
  const docked = membraneId ? docksIn(ctx, membraneId, size) : []
  const lowest = Math.max(
    0,
    ...inside.map(bottomOf),
    ...docked.filter(({ edge }) => edge !== 'bottom').map(({ box }) => bottomOf(box)),
  )
  const under = Math.max(0, ...docked.filter(({ edge }) => edge === 'bottom').map(({ box }) => size.height - box.y))
  const limit = Math.min(LIMITS.size.max, Math.max(size.height, lowest + under + reach.bottom + NAME_ROOM))
  // The proteins along its top and bottom with their names, which a name in a corner keeps clear of. Those down its
  // sides stand at points along them, which the name finds its way between.
  const fits = (height) => {
    const proteins = [
      { x: 0, y: 0, width: size.width, height: reach.top },
      { x: 0, y: height - reach.bottom, width: size.width, height: reach.bottom },
    ].filter((strip) => strip.height > 0)
    const docks = membraneId ? nameDocks(ctx, membraneId, { width: size.width, height }) : []
    return nameFits(kind, { x: 0, y: 0, width: size.width, height }, name, [...inside, ...proteins], empty, docks)
  }
  let height = size.height
  while (height < limit && !fits(height)) height += NAME_GROWTH
  return fits(height) ? { height, fits: true } : { height: size.height, fits: false }
}

export const heightForName = (ctx, containerId, kind, size) => roomForName(ctx, containerId, kind, size).height

/**
 * How big a cell must be for its name to find a clear corner: taller, as heightForName finds; and where
 * compartments docked inside it leave the name no room however tall it is, as two facing each other across it may,
 * wider too, until they do. The name is never drawn in one of them.
 */
export const sizeForName = (ctx, containerId, size) => {
  const room = roomForName(ctx, containerId, 'cell', size)
  const membraneId = ctx.bulks.get(containerId)
  if (room.fits || !ctx.dockedInside.has(membraneId)) return { ...size, height: room.height }
  const limit = Math.min(LIMITS.size.max, size.width + NAME_WIDTH)
  for (let width = size.width + NAME_GROWTH; width <= limit; width += NAME_GROWTH) {
    const wider = roomForName(ctx, containerId, 'cell', { ...size, width })
    if (wider.fits) return { width, height: wider.height }
  }
  return size
}
