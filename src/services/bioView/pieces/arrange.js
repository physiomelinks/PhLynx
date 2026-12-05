/**
 * What stands in each container of the pieces' layout (see layoutOnce in layout.js), membranes, free compartments and
 * process zones: sized from the inside out, then placed from the outside in.
 */

import { FOLD, MEMBRANE_BAND_HALF, fitCellRect, foldPocket } from '../geometry.js'
import { CARD, GAP, TUBE } from '../layout.js'
import { CELL_RADIUS, MIN_CELL, SYMBOL_HEIGHT } from '../metrics.js'
import { bottomOf, boxOf, grownBy, isAcross, overlaps, rightOf } from '../rects.js'
import { INNER_INSET, LIMITS, ROOM_INSIDE, SIZES } from './constants.js'
import { NO_OUTSET, countsOf, docksIn, foldsIn, widthsOf } from './layoutContext.js'
import { OPPOSITE, clearOfFolds, widestClear } from './layoutRects.js'
import { ZONE_MARGIN, heightForName, nameBottomOf, sizeForName, zoneMargins } from './nameRoom.js'
import { pushedClear } from './push.js'
import { dockShapeOf } from './topology.js'
import { zoneLength } from './zoneRow.js'

/** The smallest an organelle's membrane is drawn. */
const ORGANELLE_MIN = Object.freeze({ width: 200, height: 140 })

/**
 * The smallest a membrane with a frame is drawn: room for its rounded corners and its band, no more. A membrane
 * dropped on a compartment is framed as the compartment was, so it takes that size, and grows only for what it
 * holds, not to the size a cell with no frame is drawn at.
 */
const FRAMED_MIN = Object.freeze({ width: 3 * CELL_RADIUS, height: 3 * CELL_RADIUS })

/** Room by what stands in a row inside a compartment with no frame of its own, and between two in the row. */
const ROOM = SYMBOL_HEIGHT / 2 + 36

/** How many times a cell is laid out again to fit what stands in it round its folds, which move as it grows. */
const FIT_PASSES = 8

/** The least height a process zone is drawn: a row of symbols with their names, as one spanning its cell is. */
const ZONE_HEIGHT = CARD.height + 16

/** How far what stands in a cell keeps from a compartment docked inside it. */
const DOCK_CLEARANCE = ZONE_MARGIN

/** How many times what stands in a cell is pushed clear of its docks and of each other, until nothing moves. */
const DOCK_ROUNDS = 4

/**
 * Pushes what stands by its frame in a container out of the way of a piece drawn bigger than its frame, as a cell
 * grows for what is on it, or pushed itself: right or down, whichever way it lay from the other's frame, the lesser
 * where both, keeping the gap it had from it. On, from what is pushed, to what it then covers. Pieces that overlap
 * at their frames are left as they are, as they were put so.
 *
 * @param {Array<Object>} framed - The pieces standing by their frames in one container.
 * @param {Map<string, Object>} rel - Where each is, from the container's corner, as big as it is drawn: updated.
 * @param {Map<string, Object>} [stood] - Where each stood before a compartment docked in the container pushed it,
 *   where one did. One pushed so pushes what it comes within DOCK_CLEARANCE of, or as near as the two stood if that
 *   was nearer, and that the next: each starts to move as the gap closes to that and keeps it, so none jumps.
 */
function makeRoom(framed, rel, stood = rel) {
  const frameOf = (piece) => ({ ...stood.get(piece.id), width: piece.frame.width, height: piece.frame.height })
  const frames = new Map(framed.map((piece) => [piece.id, frameOf(piece)]))
  const isGrown = (piece) => {
    const rect = rel.get(piece.id)
    return rect.width > piece.frame.width || rect.height > piece.frame.height
  }
  const isPushed = ({ id }) => rel.get(id).x !== stood.get(id).x || rel.get(id).y !== stood.get(id).y
  const moved = new Set(framed.filter(isPushed).map((piece) => piece.id))
  /** Those pushed by a docked compartment, and by one of those. */
  const pushed = new Set(moved)
  for (let pass = 0; pass < framed.length; pass++) {
    let changed = false
    for (const a of framed) {
      if (!isGrown(a) && !moved.has(a.id)) continue
      const [ra, fa] = [rel.get(a.id), frames.get(a.id)]
      for (const b of framed) {
        const [rb, fb] = [rel.get(b.id), frames.get(b.id)]
        if (b === a || overlaps(fa, fb)) continue
        if (pushed.has(a.id)) {
          const clear = pushedClear(fa, ra, fb, rb, DOCK_CLEARANCE)
          if (!clear) continue
          rel.set(b.id, clear)
          pushed.add(b.id)
        } else {
          if (!overlaps(ra, rb)) continue
          const right = fb.x >= rightOf(fa) ? rightOf(ra) + (fb.x - rightOf(fa)) - rb.x : Infinity
          const down = fb.y >= bottomOf(fa) ? bottomOf(ra) + (fb.y - bottomOf(fa)) - rb.y : Infinity
          if (right === Infinity && down === Infinity) continue
          rel.set(b.id, right <= down ? { ...rb, x: rb.x + right } : { ...rb, y: rb.y + down })
        }
        moved.add(b.id)
        changed = true
      }
    }
    if (!changed) break
  }
}

/**
 * What keeps each cleft that must be wider than it is drawn (see `grown.gaps`) that wide, in the container the two
 * it lies between stand in: the further of the two is pushed on, right or down, or the container grows, so its own
 * membrane, or a fold of it, comes to lie further from what stands in it. Never the other way, so nothing jumps.
 *
 * @param {string|null} containerId
 * @param {string} [membraneId] - The membrane the container fills.
 * @param {Array<Object>} list - What stands in the container.
 * @param {{width: number, height: number}} size - The container, as it is laid out now.
 * @returns {Array<{push?: string, axis?: 'x'|'y', need?: 'width'|'height', least: (rel: Map) => number}>} push: the
 *   piece kept at least `least` from the container's corner along `axis`; need: the container kept at least `least`
 *   wide or high. `least` is -Infinity while what it is measured from has no place.
 */
function gapRules(ctx, containerId, membraneId, list, size) {
  const { grown, byId, shapeOf } = ctx
  const rules = []
  const here = new Set(list.map((piece) => piece.id))
  const half = CELL_RADIUS / 2
  const endOf = (rect, axis) => (rect ? (axis === 'x' ? rightOf(rect) : bottomOf(rect)) : -Infinity)
  for (const [id, wide] of grown.gaps) {
    const gap = byId.get(id)
    if (dockShapeOf(gap, byId) !== 'gap') continue
    const sided = gap.docks.filter((dock) => dock.side)
    // Standing here, with the cleft out from one of their sides.
    const stood = sided.filter((dock) => dock.face === 'outside' && here.has(dock.on))
    const axis = isAcross(sided[0].side) ? 'y' : 'x'
    const [long, isAfter] = [
      axis === 'x' ? 'width' : 'height',
      (dock) => dock.side === 'bottom' || dock.side === 'right',
    ]
    if (stood.length === 2) {
      // Two side by side or one above the other: the second moves on.
      const first = stood.find(isAfter)
      const second = stood.find((dock) => !isAfter(dock))
      if (!first || !second) continue
      rules.push({ push: second.on, axis, least: (rel) => endOf(rel.get(first.on), axis) + wide - 2 * half })
      continue
    }
    const [piece] = stood
    if (!piece || !membraneId) continue
    const own = sided.find((dock) => dock.face === 'inside' && dock.on === membraneId)
    if (own) {
      // Against the inside of the container's own membrane: it grows away, or what stands in it moves in from it.
      if (isAfter(piece)) {
        rules.push({ need: long, least: (rel) => endOf(rel.get(piece.on), axis) + wide - half + INNER_INSET })
      } else rules.push({ push: piece.on, axis, least: () => INNER_INSET + wide - half })
      continue
    }
    const onFold = gap.docks.find((dock) => !dock.side && byId.get(dock.on)?.membrane === membraneId)
    const facet = onFold && shapeOf.get(membraneId).facets.find((each) => each.id === onFold.on)
    if (!facet || isAcross(facet.fold) === isAcross(piece.side)) continue
    const pocket = foldPocket({ x: 0, y: 0, ...size }, facet)
    // Where along its side a fold's middle may be at most: clear of the corner at its far end.
    const ends = CELL_RADIUS + FOLD.margin + pocket.half
    // How far the cleft's edge is from the fold's middle: it keeps INNER_INSET clear of the fold's wall.
    const wall = pocket.half + INNER_INSET
    if (isAfter(piece)) {
      // The fold lies past it: the container grows until the fold's near wall is far enough along.
      rules.push({
        need: long,
        least: (rel) => {
          const middle = endOf(rel.get(piece.on), axis) - half + wide + wall
          return Math.max(middle + ends, Number.isFinite(facet.at) && facet.at > 0 ? middle / facet.at : 0)
        },
      })
    } else {
      // It lies past the fold: it moves on from the fold's far wall, and the container grows to hold it there, as
      // the fold moves on too while it does.
      rules.push({ push: piece.on, axis, least: () => pocket.at + wall + wide - half })
      if (Number.isFinite(facet.at) && facet.at < 0.9) {
        rules.push({
          need: long,
          least: (rel) =>
            rel.get(piece.on)
              ? (wall + wide - half + rel.get(piece.on)[long] + ROOM_INSIDE) / (1 - facet.at)
              : -Infinity,
        })
      }
    }
  }
  return rules
}

/**
 * Lays out what stands in a container whose inside is `width` wide (and `height` high, as it is laid out now),
 * from its corner. In a cell, all of it is kept clear of the cell's folds.
 */
export function arrange(ctx, containerId, width, height = 0) {
  const { standing, bulks, ringCells, occupants, widthOf, grown, sizes, arrangements } = ctx
  const rel = new Map()
  const list = standing.get(containerId ?? '') ?? []
  const zones = list.filter((piece) => piece.kind === 'zone')
  const others = list.filter((piece) => piece.kind !== 'zone')
  others.forEach((piece) => measure(ctx, piece))
  const membraneId = containerId && bulks.get(containerId)
  const folds = membraneId ? foldsIn(ctx, membraneId, { width, height }) : []
  // The compartments docked inside it, each with the room it keeps round it. Nothing of the cell's stands in one,
  // and each is kept clear of by one rule, the same however deep it is, so that nothing jumps as one is resized:
  // what lies level with one in from the top or left is pushed on past its far edge, down or right, and the cell
  // grows past that as it does for anything; what lies level with one in from the bottom or right stays where it
  // is, and the cell grows until that one is past it.
  const docks = (membraneId ? docksIn(ctx, membraneId, { width, height }) : []).map(({ edge, box }) => ({
    edge,
    box,
    kept: grownBy(box, DOCK_CLEARANCE),
    // How far it and its room reach in from its side, however big the cell is.
    reach: DOCK_CLEARANCE + (edge === 'bottom' ? height - box.y : edge === 'right' ? width - box.x : 0),
  }))
  const docksFrom = (edge) => docks.filter((dock) => dock.edge === edge)
  const ring = ringCells.get(containerId)
  const apart = gapRules(ctx, containerId, membraneId, list, { width, height })
  /** Moves what a cleft that needs to be wider is against away from the other it is against; whether any moved. */
  const pushApart = () => {
    let moved = false
    for (const rule of apart) {
      const rect = rule.push && rel.get(rule.push)
      const least = rect && Math.ceil(rule.least(rel))
      if (!rect || !(rect[rule.axis] < least)) continue
      rel.set(rule.push, { ...rect, [rule.axis]: least })
      moved = true
    }
    return moved
  }
  const levelWith = (rect, { edge, kept }) =>
    isAcross(edge)
      ? rect.x < rightOf(kept) && kept.x < rightOf(rect)
      : rect.y < bottomOf(kept) && kept.y < bottomOf(rect)
  /** A rect pushed down and right, clear of the compartments docked in from the top and left. */
  const pastDocks = (rect) => {
    let placed = rect
    // Pushed past one, it may come level with another.
    for (let round = 0; round <= docks.length; round++) {
      const dock = docks.find(({ edge, kept }) => (edge === 'top' || edge === 'left') && overlaps(placed, kept))
      if (!dock) break
      placed = dock.edge === 'top' ? { ...placed, y: bottomOf(dock.kept) } : { ...placed, x: rightOf(dock.kept) }
    }
    return placed
  }
  const margins = containerId ? zoneMargins(ctx, containerId) : { top: 0, right: 0, bottom: 0, left: 0 }
  // Rows of zones start below its name, where that is in its upper-left corner, so a zone dropped in leaves the
  // name where it was; a zone moved there by the user moves the name instead. They start below what is docked in
  // from its top too, as a row spans the cell.
  const rowsTop = Math.max(
    margins.top,
    containerId ? nameBottomOf(ctx, containerId, width, height) + ZONE_MARGIN : 0,
    ...docksFrom('top').map(({ kept }) => bottomOf(kept)),
    // In a ring round a cell that doesn't run along the cell's top, they go below the cell.
    ring && !ring.hasTop ? bottomOf(ring.cell) + MEMBRANE_BAND_HALF + ZONE_MARGIN : 0,
  )
  /**
   * The band a zone without a frame is laid out in, in its row from the top, as wide as the container allows:
   * between what is docked in from its left and right level with the row.
   */
  const zoneRow = (wide, index) => {
    const y = rowsTop + index * (ZONE_HEIGHT + ZONE_MARGIN)
    const level = (edge) => docksFrom(edge).filter((dock) => levelWith({ y, height: ZONE_HEIGHT }, dock))
    const left = Math.max(margins.left, ...level('left').map(({ kept }) => rightOf(kept)))
    const right = Math.max(margins.right, ...level('right').map(({ reach }) => reach))
    return { x: left, y, width: Math.max(0, wide - left - right), height: ZONE_HEIGHT, right }
  }
  // How big the container must be for what is moved clear of its folds, past what they reach, and for what is
  // docked inside it.
  const need = { width: 0, height: 0 }
  const clear = (rect, least) => {
    if (!folds.length) return pastDocks(rect)
    const cleared = clearOfFolds(rect, folds, { width, height }, least)
    need.width = Math.max(need.width, cleared.need.width)
    need.height = Math.max(need.height, cleared.need.height)
    return pastDocks(cleared.rect)
  }
  /** How long a zone's row of cards is, with a spare place past them. */
  const cardsOf = (zone) => CELL_RADIUS / 2 + zoneLength((occupants.get(zone.id) ?? []).map(widthOf))
  // What stands by its frame first: a zone as big as its frame says, at least as big as its cards need, as a
  // compartment is for what stands in it; then the rest, each sized for what it holds. Any grown bigger than its
  // frame pushes the others out of its way.
  const framed = list.filter((piece) => piece.frame)
  // A zone is kept its margin in from the container's top and left; past its right and bottom, the container grows.
  // Where each would stand were nothing docked in the container (see makeRoom).
  const stood = new Map()
  const standAt = (piece, rect, least) => {
    const dockless = folds.length ? clearOfFolds(rect, folds, { width, height }, least).rect : rect
    stood.set(piece.id, dockless)
    rel.set(piece.id, clear(rect, least))
  }
  for (const zone of framed.filter((piece) => piece.kind === 'zone')) {
    const { width: wide, height: high } = zone.frame
    const [x, y] = [Math.max(zone.frame.x, margins.left), Math.max(zone.frame.y, margins.top)]
    standAt(zone, { x, y, width: Math.max(wide, cardsOf(zone)), height: Math.max(high, ZONE_HEIGHT) })
  }
  // The rest keep the same room from each side of what they stand in: in from its top and left, as it grows to
  // leave past its right and bottom.
  // What is docked out from one of them is kept inside too: the piece stands that much further in.
  const low = containerId ? ROOM_INSIDE : -Infinity
  const outsetOf = (piece) => (containerId && grown.outsets.get(piece.id)) || NO_OUTSET
  for (const piece of framed.filter((piece) => piece.kind !== 'zone')) {
    const out = outsetOf(piece)
    const least = { x: low + out.left, y: low + out.top }
    const [x, y] = [Math.max(piece.frame.x, least.x), Math.max(piece.frame.y, least.y)]
    standAt(piece, { x, y, ...sizes.get(piece.id) }, least)
  }
  pushApart()
  makeRoom(framed, rel, stood)
  // What is pushed out of another's way may come level with a docked compartment, and what that pushes on with
  // another piece: round again until nothing moves.
  for (let round = 0; docks.length && round < DOCK_ROUNDS; round++) {
    let pushed = false
    for (const piece of framed) {
      const rect = rel.get(piece.id)
      const past = pastDocks(rect)
      if (past.x === rect.x && past.y === rect.y) continue
      rel.set(piece.id, past)
      pushed = true
    }
    if (!pushed) break
    makeRoom(framed, rel, stood)
  }
  const framedZones = framed.filter((piece) => piece.kind === 'zone').map((zone) => rel.get(zone.id))
  // Process zones without a frame in rows from the top, their margin in from its sides, as wide as it is, passing
  // over a row anything with a frame stands in or comes within a margin of, so a zone dropped in is drawn in a
  // spare place touching nothing, for the user to move where they want it.
  let row = 0
  const placed = framed.map((piece) => rel.get(piece.id))
  const isTaken = (band) => placed.some((rect) => overlaps(grownBy(rect, ZONE_MARGIN), band))
  // What the zones need of its width: those that span it, room for their cards and a spare place past them, not
  // the width they take from it, which would grow it again and again; those with frames, their reach. Either keeps
  // the same margin past it, so a zone given a frame where it was drawn leaves the container as it was.
  let zonesNeed = Math.max(0, ...framedZones.map((rect) => rightOf(rect) + margins.right))
  for (const zone of zones) {
    if (!zone.frame) {
      // Rows go down, so one is past every zone with a frame in the end.
      let area = zoneRow(width, row++)
      while (isTaken(area)) area = zoneRow(width, row++)
      const cards = cardsOf(zone)
      zonesNeed = Math.max(zonesNeed, area.x + cards + area.right)
      // A fold it would cross leaves it the wider side, and the cell grows until its cards fit there. The folds
      // move as it does, so step out from the width it needs with none by what is still short, to find the least
      // width they fit at whatever width it is laid out at now.
      if (folds.length) {
        let wide = zonesNeed
        for (let short = 1; short > 0 && wide < LIMITS.size.max; wide += Math.max(1, Math.ceil(short))) {
          const band = zoneRow(wide, row - 1)
          short = cards - widestClear(band, foldsIn(ctx, membraneId, { width: wide, height })).width
          if (short <= 0) break
        }
        zonesNeed = Math.max(zonesNeed, wide)
      }
      const { right: _right, ...band } = area
      const along = widestClear(band, folds)
      rel.set(zone.id, along !== band ? along : { ...band, width: Math.max(band.width, cards) })
    }
  }
  const zoneBottoms = zones.map((zone) => bottomOf(rel.get(zone.id)))
  const below = containerId ? Math.max(SYMBOL_HEIGHT + 40, ...zoneBottoms) + ROOM : 0
  // The rest without a frame in a row below the zones; on the canvas, side by side from its corner.
  let x = containerId ? CELL_RADIUS + ROOM : 0
  for (const piece of others.filter((piece) => !piece.frame)) {
    const size = sizes.get(piece.id)
    const out = outsetOf(piece)
    const least = { x: x + out.left, y: below + out.top }
    const placed = clear({ ...least, ...size }, least)
    rel.set(piece.id, placed)
    x =
      Math.max(least.x + size.width, placed.y === least.y ? rightOf(placed) : 0) +
      out.right +
      (containerId ? 2 * ROOM : 2 * GAP)
  }
  // Those without a frame that a cleft is against too, and what they push in turn.
  if (pushApart()) makeRoom(framed, rel, stood)
  // The container is big enough for each cleft against its own membrane, or a fold of it, to be as wide as it needs.
  for (const rule of apart) {
    if (rule.need) need[rule.need] = Math.max(need[rule.need], Math.ceil(rule.least(rel)))
  }
  // What else stands in it keeps more room past it, for the names of the proteins on it; what is docked out from
  // any of it counts as part of it.
  const fixed = others.map((piece) => {
    const [rect, out] = [rel.get(piece.id), outsetOf(piece)]
    return {
      x: rect.x - out.left,
      y: rect.y - out.top,
      width: rect.width + out.left + out.right,
      height: rect.height + out.top + out.bottom,
    }
  })
  const reach = boxOf([...fixed, { x: 0, y: 0, width: 0, height: 0 }])
  // The cell is big enough to hold each compartment docked inside it whole, and for those in from its bottom and
  // right to lie past all that is level with them: what stands in it, and what is docked in from the other side.
  for (const dock of docks) {
    const across = isAcross(dock.edge) ? 'height' : 'width'
    need[across] = Math.max(need[across], dock.box[across] + 2 * INNER_INSET)
    if (dock.edge === 'top' || dock.edge === 'left') continue
    const facing = docksFrom(OPPOSITE[dock.edge]).map(({ box }) => box)
    for (const rect of [...rel.values(), ...fixed, ...facing]) {
      if (!levelWith(rect, dock)) continue
      const far = dock.edge === 'bottom' ? bottomOf(rect) : rightOf(rect)
      need[across] = Math.max(need[across], Math.ceil(far + dock.reach))
    }
  }
  arrangements.set(containerId ?? '', rel)
  return {
    width: fixed.length ? reach.x + reach.width : 0,
    zonesNeed,
    height: fixed.length ? reach.y + reach.height : 0,
    // The zones keep their margin past them at the bottom too.
    zonesHeight: zones.length ? Math.max(...zoneBottoms) + margins.bottom : 0,
    need,
  }
}

function measure(ctx, piece) {
  const { sizes, shapeOf, grown, topology, standing, dockedInside } = ctx
  if (sizes.has(piece.id)) return sizes.get(piece.id)
  if (piece.kind === 'membrane') {
    const least = piece.frame ? FRAMED_MIN : piece.parent ? ORGANELLE_MIN : MIN_CELL
    const base = piece.frame ? { width: piece.frame.width, height: piece.frame.height } : { ...least }
    let size = fitCellRect(
      { x: 0, y: 0, ...base },
      countsOf(ctx, piece.id),
      shapeOf.get(piece.id),
      widthsOf(ctx, piece.id),
      least,
    )
    // At least as big as the compartments docked to it need it, for what stands in them.
    const floor = grown.floors.get(piece.id)
    if (floor) size = { width: Math.max(size.width, floor.width), height: Math.max(size.height, floor.height) }
    const bulk = topology.bulkOf(piece.id)
    if (bulk) {
      // Grown for what stands in it; and again while that moves round its folds, which move as it grows. Its size is
      // found afresh each time, as a fold that reached what stands in a cell not yet as big as it will be may not.
      // Where it comes back to a size it was, what stands in it goes one way round a fold at one size and the
      // other at the next: it takes the biggest of those.
      const before = size
      const tried = [size]
      for (let pass = 0; pass < FIT_PASSES; pass++) {
        const inside = arrange(ctx, bulk, size.width, size.height)
        const fitted = {
          width: Math.max(
            before.width,
            inside.width ? inside.width + ROOM_INSIDE : 0,
            inside.zonesNeed,
            inside.need.width,
          ),
          height: Math.max(
            before.height,
            inside.height ? inside.height + ROOM_INSIDE : 0,
            inside.zonesHeight,
            inside.need.height,
          ),
        }
        if (fitted.width === size.width && fitted.height === size.height) break
        const back = tried.findIndex((each) => each.width === fitted.width && each.height === fitted.height)
        if (back >= 0) {
          const cycle = tried.slice(back)
          size = {
            width: Math.max(...cycle.map((each) => each.width)),
            height: Math.max(...cycle.map((each) => each.height)),
          }
          break
        }
        tried.push(fitted)
        size = fitted
      }
      // Taller where its name finds no clear corner, then the zones span the cell as it finally is.
      if (standing.has(bulk) || dockedInside.has(piece.id)) size = sizeForName(ctx, bulk, size)
      arrange(ctx, bulk, size.width, size.height)
    }
    sizes.set(piece.id, { width: size.width, height: size.height })
    return sizes.get(piece.id)
  }
  // A compartment standing freely.
  const base = piece.frame
    ? { width: piece.frame.width, height: piece.frame.height }
    : piece.style === 'vessel'
      ? { ...TUBE }
      : { ...SIZES.compartment }
  const inside = standing.has(piece.id)
    ? arrange(ctx, piece.id, base.width)
    : { width: 0, zonesNeed: 0, height: 0, zonesHeight: 0 }
  const size = {
    width: Math.max(base.width, inside.width ? inside.width + ROOM_INSIDE : 0, inside.zonesNeed),
    height: Math.max(base.height, inside.height ? inside.height + ROOM_INSIDE : 0, inside.zonesHeight),
  }
  if (standing.has(piece.id)) {
    arrange(ctx, piece.id, size.width)
    // Taller where its name finds no clear corner.
    size.height = heightForName(ctx, piece.id, 'region', size)
  }
  sizes.set(piece.id, size)
  return size
}

/** Places what stands in a container, from its corner. */
export function placeIn(ctx, containerId, corner) {
  const { arrangements, rects, byId, topology } = ctx
  for (const [id, rel] of arrangements.get(containerId ?? '') ?? []) {
    const rect = { ...rel, x: corner.x + rel.x, y: corner.y + rel.y }
    rects.set(id, rect)
    const piece = byId.get(id)
    if (piece.kind === 'membrane') {
      const bulk = topology.bulkOf(id)
      if (bulk) {
        rects.set(bulk, rect)
        placeIn(ctx, bulk, rect)
      }
    } else if (piece.kind === 'compartment') placeIn(ctx, id, rect)
  }
}
