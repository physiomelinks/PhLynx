/**
 * Docked compartments of the pieces' layout (see layoutOnce in layout.js): each drawn from its docks, and what the
 * layout would need to be for it to fit what stands in it.
 */

import { MEMBRANE_BAND_HALF, foldPocket, foldPoint, neckPocket, notchPath } from '../geometry.js'
import { REGION_HEIGHT, SIDE_REGION_WIDTH, SURROUND_DEPTH } from '../layout.js'
import { CELL_RADIUS } from '../metrics.js'
import { between, bottomOf, boxOf, grownBy, inwardFrom, isAcross, overlaps, rightOf, sideLine } from '../rects.js'
import { arrange, placeIn } from './arrange.js'
import { INNER_INSET, LEAST_SHARE, LIMITS, ROOM_INSIDE } from './constants.js'
import { NO_OUTSET, insideDepthOf, insideDockBox, isDocked, ofKind, widest } from './layoutContext.js'
import { BAND_OVERRUN, OPPOSITE, overlapOf } from './layoutRects.js'
import { ZONE_MARGIN, heightForName } from './nameRoom.js'
import { dockFormOf, dockShapeOf } from './topology.js'

/** How far round a fold a compartment docked to its walls reaches. */
const FOLD_REACH = 46

/** Where a fold is in its membrane, and the rect of its lumen. */
export const pocketOf = ({ rects, shapeOf }, fold) => {
  const rect = rects.get(fold.membrane)
  const facet = shapeOf.get(fold.membrane).facets.find((each) => each.id === fold.id)
  return rect && facet ? { rect, pocket: foldPocket(rect, facet) } : null
}

/** Turns two corners in a fold's own terms (along its side, in from it) into a rect. */
const foldBox = (rect, edge, [alongA, inA], [alongB, inB]) =>
  between(foldPoint(rect, edge, alongA, inA), foldPoint(rect, edge, alongB, inB))

/**
 * The hole a compartment drawn over a fold's pocket leaves in itself, so the membrane drawn under it is whole: the
 * pocket and INNER_INSET round it, rounded at its end as the pocket is. A neck's flat pocket's is its outline grown
 * by INNER_INSET (see notchPath), drawn once it is in the compartment's own terms (see holeIn), so the compartment
 * stops at its body's rounded end and along the channel's wall.
 */
const pocketHole = (rect, pocket) => {
  const { edge, at, half, depth } = pocket
  if (pocket.flat) {
    const reach = half + CELL_RADIUS
    return {
      ...foldBox(rect, edge, [at - reach, -INNER_INSET], [at + reach, depth + INNER_INSET]),
      notch: { cell: rect, pocket },
    }
  }
  return {
    ...foldBox(rect, edge, [at - half - INNER_INSET, -half], [at + half + INNER_INSET, depth + INNER_INSET]),
    radius: half + INNER_INSET,
  }
}

/** A hole (see pocketHole) in the terms of the compartment whose rect is given: from its corner. */
const holeIn = ({ notch, ...hole }, rect) => {
  const moved = { ...hole, x: hole.x - rect.x, y: hole.y - rect.y }
  if (!notch) return moved
  const cell = { ...notch.cell, x: notch.cell.x - rect.x, y: notch.cell.y - rect.y }
  return { ...moved, d: notchPath(cell, notch.pocket, INNER_INSET) }
}

/**
 * The part of a compartment's rect that is its body, an end of the bridges that pinch its membrane to necks: up to
 * INNER_INSET short of each channel, whose half on its side it fills with its colour alone; in its own terms. Its skin
 * is drawn there, so a body's artwork stays in the body. A body between two necks, in a row of three or more, is cut
 * back at both.
 *
 * @param {Array<Object>} pockets - From neckPocket, all in from one pair of sides.
 * @returns {Object|null} Null where it doesn't reach a channel.
 */
function bodyOf(rect, cell, pockets) {
  if (!pockets.length) return null
  const across = isAcross(pockets[0].edge)
  const [start, length] = across ? ['x', 'width'] : ['y', 'height']
  const [from, to] = [rect[start], rect[start] + rect[length]]
  let [a, b] = [from, to]
  let reaches = false
  for (const pocket of pockets) {
    const [low, high] = [
      cell[start] + pocket.at - pocket.half - INNER_INSET,
      cell[start] + pocket.at + pocket.half + INNER_INSET,
    ]
    if (to <= low || from >= high) continue
    reaches = true
    if (from + to < low + high) b = Math.min(b, low)
    else a = Math.max(a, high)
  }
  if (!reaches || b <= a) return null
  const box = { x: 0, y: 0, width: rect.width, height: rect.height }
  return { ...box, [start]: a - from, [length]: b - a }
}

/**
 * The membrane a compartment is docked inside of on every dock, as a dock on each of several of its sides is.
 *
 * @returns {Object|null} Its rect; null for one docked outside, to a fold, or to more than one membrane.
 */
function membraneWithin({ byId, rects }, compartment) {
  const { within } = dockFormOf(compartment, byId)
  return within ? (rects.get(within) ?? null) : null
}

/**
 * The gap between the wall of a fold a compartment is docked into and the side of a membrane it is docked out from,
 * where the two face each other across it: from the side to INNER_INSET short of the wall, as a compartment docked
 * inside a side is kept in from it, so the fold's membrane is drawn whole beside it; over the stretch both reach.
 *
 * @returns {Object|null} Null for any other compartment, or where the two don't face each other.
 */
export function foldGap(ctx, compartment) {
  const { byId, rects } = ctx
  if (compartment.docks.length !== 2) return null
  const onFold = compartment.docks.find((dock) => byId.get(dock.on)?.kind === 'fold' && dock.face === 'inside')
  const onSide = compartment.docks.find((dock) => dock.side && dock.face === 'outside')
  const found = onFold && pocketOf(ctx, byId.get(onFold.on))
  const other = onSide && rects.get(onSide.on)
  if (!found || !other) return null
  const { rect, pocket } = found
  // The fold's walls, from its mouth to its end, in the view's coordinates.
  const mouth = foldPoint(rect, pocket.edge, pocket.at, 0)
  const end = foldPoint(rect, pocket.edge, pocket.at, pocket.depth - pocket.half)
  const [p, q] = sideLine(other, onSide.side, onSide.from, onSide.to)
  // In under the membrane's rounded corners, where its stretch runs to one; else to the end of its stretch.
  const [low, high] = [(onSide.from ?? 0) > 0 ? 0 : CELL_RADIUS / 2, (onSide.to ?? 1) < 1 ? 0 : CELL_RADIUS / 2]
  if (isAcross(pocket.edge) && !isAcross(onSide.side)) {
    // A fold down from the top or up from the bottom, beside an organelle's left or right side.
    const wall = mouth.x + (onSide.side === 'right' ? -1 : 1) * (pocket.half + INNER_INSET)
    const top = Math.max(Math.min(mouth.y, end.y), Math.min(p.y, q.y) + low)
    const bottom = Math.min(Math.max(mouth.y, end.y), Math.max(p.y, q.y) - high)
    const isFacing = onSide.side === 'right' ? wall > p.x : wall < p.x
    return isFacing && bottom > top
      ? between(
          { x: p.x - (onSide.side === 'right' ? CELL_RADIUS / 2 : -CELL_RADIUS / 2), y: top },
          { x: wall, y: bottom },
        )
      : null
  }
  if (!isAcross(pocket.edge) && isAcross(onSide.side)) {
    const wall = mouth.y + (onSide.side === 'bottom' ? -1 : 1) * (pocket.half + INNER_INSET)
    const left = Math.max(Math.min(mouth.x, end.x), Math.min(p.x, q.x) + low)
    const right = Math.min(Math.max(mouth.x, end.x), Math.max(p.x, q.x) - high)
    const isFacing = onSide.side === 'bottom' ? wall > p.y : wall < p.y
    return isFacing && right > left
      ? between(
          { x: left, y: p.y - (onSide.side === 'bottom' ? CELL_RADIUS / 2 : -CELL_RADIUS / 2) },
          { x: right, y: wall },
        )
      : null
  }
  return null
}

/**
 * The gap between two membrane sides a compartment is docked to that face each other across it, as a cleft between
 * two organelles, or between an organelle and its cell's membrane, is: from one side to the other, over the stretch
 * both reach.
 *
 * @returns {Object|null} Null for any other compartment, or where the two don't face each other.
 */
export function sideGap({ byId, rects }, compartment) {
  if (compartment.docks.length !== 2) return null
  const [a, b] = compartment.docks
  if (!a.side || !b.side || isAcross(a.side) !== isAcross(b.side)) return null
  const across = isAcross(a.side)
  const ends = []
  for (const dock of [a, b]) {
    const rect = byId.get(dock.on)?.kind === 'membrane' && rects.get(dock.on)
    if (!rect) return null
    const outside = dock.face === 'outside'
    // Outside, in under the rounded corners; inside, in from the membrane as one docked there alone is.
    const [p, q] = sideLine(rect, dock.side, dock.from, dock.to, outside ? -CELL_RADIUS / 2 : -INNER_INSET)
    const trim = outside ? CELL_RADIUS / 2 : 0
    const outward = dock.side === 'bottom' || dock.side === 'right' ? 1 : -1
    ends.push({
      at: across ? p.y : p.x,
      low: Math.min(across ? p.x : p.y, across ? q.x : q.y) + trim,
      high: Math.max(across ? p.x : p.y, across ? q.x : q.y) - trim,
      // Which way the compartment lies from it.
      toward: outside ? outward : -outward,
    })
  }
  const [one, two] = ends
  const low = Math.max(one.low, two.low)
  const high = Math.min(one.high, two.high)
  const isFacing = one.toward === -two.toward && (two.at - one.at) * one.toward > 0
  if (!isFacing || high <= low) return null
  return across
    ? between({ x: low, y: one.at }, { x: high, y: two.at })
    : between({ x: one.at, y: low }, { x: two.at, y: high })
}

/** Places a docked compartment, once what it is docked to has a place; false while it hasn't. */
export function placeDocked(ctx, compartment) {
  const { byId, grown, rects, cutouts, lumens, clips, bodies, topology, shapeOf, standing, ringCells } = ctx
  const parts = []
  cutouts.delete(compartment.id)
  // How far it reaches from the sides it is docked to, as it is drawn.
  let reach = 0
  const face = compartment.docks.every((dock) => dock.face === 'outside') ? 'outside' : 'inside'
  const sides = new Set(compartment.docks.map((dock) => dock.side).filter(Boolean))
  for (const dock of compartment.docks) {
    const target = byId.get(dock.on)
    if (target.kind === 'fold') {
      const found = pocketOf(ctx, target)
      if (!found) continue
      const { rect, pocket } = found
      const { edge, at, half, depth } = pocket
      if (dock.face === 'outside') {
        // Its lumen: the fold from its mouth, INNER_INSET in from its walls and its rounded end, so they are drawn
        // whole round it.
        parts.push(foldBox(rect, edge, [at - half + INNER_INSET, 0], [at + half - INNER_INSET, depth - INNER_INSET]))
        if (compartment.docks.length === 1) lumens.set(compartment.id, { edge, radius: half - INNER_INSET })
      } else {
        const reach = compartment.depth ?? FOLD_REACH
        const box = foldBox(
          rect,
          edge,
          [at - half - INNER_INSET - reach, INNER_INSET],
          [at + half + INNER_INSET + reach, depth + reach],
        )
        parts.push(box)
        // It leaves the fold itself clear, where it is drawn over it: the membrane is drawn under it.
        cutouts.set(compartment.id, [...(cutouts.get(compartment.id) ?? []), pocketHole(rect, pocket)])
      }
      continue
    }
    const rect = rects.get(target.id)
    if (!rect) continue
    if (dock.face === 'inside') {
      const depth = insideDepthOf(ctx, compartment)
      reach = Math.max(reach, depth)
      parts.push(insideDockBox(rect, dock, depth))
      continue
    }
    // Outside: out by its depth, and in under the membrane's rounded corners, which are drawn over it.
    const depth = Math.max(
      compartment.depth ?? (sides.size > 2 ? SURROUND_DEPTH : isAcross(dock.side) ? REGION_HEIGHT : SIDE_REGION_WIDTH),
      grown.depths.get(compartment.id) ?? 0,
    )
    reach = Math.max(reach, depth)
    const [p, q] = sideLine(rect, dock.side, dock.from, dock.to, -CELL_RADIUS)
    const [r] = sideLine(rect, dock.side, dock.from, dock.from, depth)
    parts.push(between(p, { x: isAcross(dock.side) ? q.x : r.x, y: isAcross(dock.side) ? r.y : q.y }))
  }
  if (parts.length < compartment.docks.length) return false
  // Between a fold's wall and the side of an organelle facing it, as a dyadic cleft is, or two membrane sides that
  // face each other: just the gap between them.
  let rect = foldGap(ctx, compartment) ?? sideGap(ctx, compartment) ?? boxOf(parts)
  // A band out along whole top or bottom sides runs on past their ends, as a fluid over cells does.
  const form = dockFormOf(compartment, byId)
  const isBand = form.band && isAcross([...form.sides][0]) && form.whole
  if (isBand) rect = { ...rect, x: rect.x - BAND_OVERRUN, width: rect.width + 2 * BAND_OVERRUN }
  // Within a membrane: kept INNER_INSET in from all of it, as each dock's stretch runs on to the membrane at its
  // ends, and rounded where it reaches the membrane's corners as the membrane is.
  const membrane = membraneWithin(ctx, compartment)
  if (membrane) {
    const inside = grownBy(membrane, -INNER_INSET)
    rect = overlapOf(rect, inside)
    clips.set(compartment.id, {
      x: inside.x - rect.x,
      y: inside.y - rect.y,
      width: inside.width,
      height: inside.height,
      radius: CELL_RADIUS - INNER_INSET,
    })
  }
  rects.set(compartment.id, rect)
  // An end of a bridge that pinches its membrane to a neck leaves the neck's pockets clear too.
  const neck = topology.necks.find((each) => topology.endsOf(each.tube).includes(compartment.id))
  const necked = neck && rects.get(neck.membrane)
  const holes = [
    ...(cutouts.get(compartment.id) ?? []),
    ...(necked ? shapeOf.get(neck.membrane).necks.map((each) => pocketHole(necked, neckPocket(necked, each))) : []),
  ]
  // Only where it is drawn over the fold or pocket: a cleft beside a fold's wall stops short of it.
  const over = holes
    .filter((hole) => {
      const { width, height } = overlapOf(hole, rect)
      return width > 0 && height > 0
    })
    .map((hole) => holeIn(hole, rect))
  if (over.length) cutouts.set(compartment.id, over)
  else cutouts.delete(compartment.id)
  const pockets = topology.necks
    .filter((each) => each.membrane === neck?.membrane && topology.endsOf(each.tube).includes(compartment.id))
    .map((each) => neckPocket(necked, { edge: each.sides[0], at: each.at }))
  const body = necked && bodyOf(rect, necked, pockets)
  if (body) bodies.set(compartment.id, body)
  // What stands in it, from its corner.
  if (standing.has(compartment.id)) {
    const isGap = !!(foldGap(ctx, compartment) ?? sideGap(ctx, compartment))
    const cell = !isGap && dockShapeOf(compartment, byId) === 'ring' && rects.get(compartment.docks[0].on)
    if (cell) {
      ringCells.set(compartment.id, {
        cell: { ...cell, x: cell.x - rect.x, y: cell.y - rect.y },
        hasTop: sides.has('top'),
        hasLeft: sides.has('left'),
      })
    }
    const inside = arrange(ctx, compartment.id, rect.width)
    // Too small for it, it is laid out again reaching further, or with its membrane bigger (see wantRoom); a cleft
    // with what it lies between further apart (see wantGap), and a ring reaching further from its cell.
    if (isGap) wantGap(ctx, compartment, rect, inside)
    else if (cell) wantRing(ctx, compartment, rect, reach)
    else {
      // Out from a top or left side, its far end from its corner runs in under the membrane's rounded corners,
      // which what stands in it keeps clear of.
      const [side] = sides
      const under = face === 'outside' && sides.size === 1 && (side === 'top' || side === 'left') ? CELL_RADIUS : 0
      const width = Math.max(inside.width ? inside.width + ROOM_INSIDE : 0, inside.zonesNeed)
      const height = Math.max(inside.height ? inside.height + ROOM_INSIDE : 0, inside.zonesHeight)
      const named = heightForName(ctx, compartment.id, 'region', {
        width: rect.width,
        height: Math.max(height, rect.height),
      })
      wantRoom(ctx, compartment, rect, reach, {
        width: width + (side === 'left' ? under : 0),
        height: Math.max(height + (side === 'top' ? under : 0), named),
      })
    }
    placeIn(ctx, compartment.id, rect)
  }
  return true
}

/**
 * Notes what a cleft drawn too small for the process zones in it needs: across it, the two it lies between to be
 * further apart; along it, each membrane whose side it lies along to be long enough, or the fold whose wall it lies
 * along to dip in deeper, where it is the fold's end that it stops at.
 *
 * @param {Object} compartment
 * @param {Object} rect - Where it is drawn.
 * @param {Object} inside - What stands in it, as arrange laid it out.
 */
function wantGap(ctx, compartment, rect, inside) {
  const { byId, rects, wants } = ctx
  const need = {
    width: Math.max(inside.width ? inside.width + ROOM_INSIDE : 0, inside.zonesNeed),
    height: Math.max(inside.height ? inside.height + ROOM_INSIDE : 0, inside.zonesHeight),
  }
  need.height = Math.max(
    need.height,
    heightForName(ctx, compartment.id, 'region', { width: rect.width, height: Math.max(need.height, rect.height) }),
  )
  const sided = compartment.docks.filter((dock) => dock.side && byId.get(dock.on)?.kind === 'membrane')
  const [across, along] = isAcross(sided[0].side) ? ['height', 'width'] : ['width', 'height']
  if (need[across] - rect[across] >= 0.5) wants.gaps.set(compartment.id, Math.ceil(need[across]))
  const short = need[along] - rect[along]
  if (short < 0.5 || deepenFold(ctx, compartment, rect, short)) return
  for (const dock of sided) {
    const hostRect = rects.get(dock.on)
    if (!hostRect) continue
    const least = hostRect[along] + short / Math.max(LEAST_SHARE, (dock.to ?? 1) - (dock.from ?? 0))
    const had = wants.floors.get(dock.on) ?? { width: 0, height: 0 }
    wants.floors.set(dock.on, { ...had, [along]: Math.max(had[along], Math.ceil(least)) })
  }
}

/**
 * Notes that the fold a cleft lies along must dip in `short` deeper, where the cleft stops at the fold's end, as it
 * then grows that much longer.
 *
 * @param {Object} compartment - The cleft.
 * @param {Object} rect - Where it is drawn.
 * @param {number} short - How much longer it must be.
 * @returns {boolean} Whether it does stop there, and the fold may dip in that much deeper.
 */
export function deepenFold(ctx, compartment, rect, short) {
  const { byId, wants } = ctx
  const onFold = compartment.docks.find((dock) => byId.get(dock.on)?.kind === 'fold')
  const found = onFold && pocketOf(ctx, byId.get(onFold.on))
  if (!found) return false
  const { rect: cellRect, pocket } = found
  const end = foldPoint(cellRect, pocket.edge, pocket.at, pocket.depth - pocket.half)
  const stops = inwardFrom(rect, OPPOSITE[pocket.edge], end)
  if (Math.abs(stops) >= 1 || pocket.depth + short > LIMITS.fold.max) return false
  wants.folds.set(onFold.on, Math.max(wants.folds.get(onFold.on) ?? 0, Math.ceil(pocket.depth + short)))
  return true
}

/**
 * Notes how much further a ring round a cell must reach from it for the process zones in it: those above the cell,
 * or to its left, to end clear of its membrane, and the rest to end inside the ring.
 *
 * @param {Object} compartment
 * @param {Object} rect - Where it is drawn.
 * @param {number} reach - How far it reaches from its cell, as drawn.
 */
function wantRing({ ringCells, standing, arrangements, wants }, compartment, rect, reach) {
  const { cell, hasTop, hasLeft } = ringCells.get(compartment.id)
  const keep = MEMBRANE_BAND_HALF + ZONE_MARGIN
  const kept = grownBy(cell, keep)
  let short = 0
  for (const piece of standing.get(compartment.id) ?? []) {
    const zone = arrangements.get(compartment.id)?.get(piece.id)
    if (!zone) continue
    short = Math.max(short, bottomOf(zone) + ZONE_MARGIN - rect.height, rightOf(zone) + ZONE_MARGIN - rect.width)
    if (!overlaps(zone, kept)) continue
    // A zone in a row goes above the cell, as its row spans the ring.
    if (hasTop && (zone.y < cell.y || !piece.frame)) short = Math.max(short, bottomOf(zone) + keep - cell.y)
    else if (hasLeft && zone.x < cell.x) short = Math.max(short, rightOf(zone) + keep - cell.x)
  }
  if (short >= 0.5) wants.depths.set(compartment.id, Math.ceil(reach + short))
}

/**
 * Notes what a docked compartment drawn too small for what stands in it needs: across the side it is docked to, to
 * reach further from it, and inside a membrane, the membrane to be that much bigger; along the side, the membrane
 * to be long enough for its stretch of it to be. Only one docked to the sides of one membrane, on one face, has
 * its membrane grown; a band along several cells only reaches further.
 *
 * @param {Object} compartment
 * @param {Object} rect - Where it is drawn.
 * @param {number} reach - How far it reaches from its sides, as drawn.
 * @param {{width: number, height: number}} need - How big what stands in it needs it.
 */
function wantRoom({ byId, rects, wants }, compartment, rect, reach, need) {
  const { docks } = compartment
  if (docks.some((dock) => !dock.side || byId.get(dock.on)?.kind !== 'membrane')) return
  const isInside = docks.every((dock) => dock.face === 'inside')
  if (!isInside && docks.some((dock) => dock.face === 'inside')) return
  const hosts = new Set(docks.map((dock) => dock.on))
  const host = hosts.size === 1 ? docks[0].on : null
  const hostRect = host && rects.get(host)
  const floorOf = (axis, least) => {
    const had = wants.floors.get(host) ?? { width: 0, height: 0 }
    wants.floors.set(host, { ...had, [axis]: Math.max(had[axis], Math.ceil(least)) })
  }
  for (const axis of ['width', 'height']) {
    const short = need[axis] - rect[axis]
    if (short < 0.5) continue
    const along = docks.filter((dock) => isAcross(dock.side) === (axis === 'width'))
    if (along.length) {
      if (!hostRect) continue
      const from = Math.min(...along.map((dock) => dock.from ?? 0))
      const to = Math.max(...along.map((dock) => dock.to ?? 1))
      floorOf(axis, hostRect[axis] + short / Math.max(LEAST_SHARE, to - from))
      continue
    }
    // Docked to both of the sides it lies between, it is as big as its membrane is.
    if (isInside && hostRect && new Set(docks.map((dock) => dock.side)).size > 1) {
      floorOf(axis, hostRect[axis] + short)
      continue
    }
    const depth = Math.ceil(reach + short)
    wants.depths.set(compartment.id, depth)
    // What stands in its cell moves clear of it, or the cell grows for that (see holdingDocksIn).
    if (isInside && hostRect) floorOf(axis, depth + 2 * INNER_INSET)
  }
}

/**
 * Notes how far what is docked out from membranes standing in a compartment reaches past them, where the
 * compartment must be big enough to hold it: each such membrane is laid out again that much further in, and counted
 * that much bigger.
 */
export function wantOutsets({ pieces, byId, rects, grown, wants }) {
  for (const compartment of ofKind(pieces, 'compartment').filter(isDocked)) {
    const rect = rects.get(compartment.id)
    const hosts = compartment.docks.map((dock) => byId.get(dock.on))
    const isOut = compartment.docks.every((dock, index) => dock.face === 'outside' && hosts[index].kind === 'membrane')
    if (!rect || !isOut || !hosts[0].parent || hosts.some((host) => host.parent !== hosts[0].parent)) continue
    for (const host of new Set(hosts)) {
      const from = rects.get(host.id)
      if (!from) continue
      const had = widest(grown.outsets.get(host.id), wants.outsets.get(host.id))
      const outset = widest(had, {
        top: Math.ceil(from.y - rect.y),
        right: Math.ceil(rightOf(rect) - rightOf(from)),
        bottom: Math.ceil(bottomOf(rect) - bottomOf(from)),
        left: Math.ceil(from.x - rect.x),
      })
      const settled = grown.outsets.get(host.id) ?? NO_OUTSET
      if (Object.keys(outset).some((side) => outset[side] > settled[side])) wants.outsets.set(host.id, outset)
    }
  }
}
