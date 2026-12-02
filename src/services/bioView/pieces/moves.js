/**
 * Moving and resizing the pieces, as dragging them does: each takes the validated pieces and where each is drawn
 * (layoutPieces' rects) and gives a new raw list, which validatePieces then checks. Positions are in the view's
 * coordinates; frames are written from the corner of what a piece stands in.
 */

import { INNER_INSET, LIMITS, ROOM_INSIDE, containerIdOf, isWithinPiece } from './constants.js'
import { CELL_RADIUS, FOLD, NECK_MOUTH_HALF, foldPocket, foldPoint } from '../geometry.js'
import { fluxBetween, isDefaultTubeName, splitSpans, tubeName } from './edits.js'
import { foldMouths, leastStretch, overlapsAny } from './stretches.js'
import { topologyOf } from './topology.js'
import { freeId } from './stamp.js'
import { writtenPieces } from './model.js'

/** How short a span another's slide may leave it, as a share of its side. */
const LEAST_SPAN = 0.05
/** How far in from its compartment's corner a process zone is kept, at least: its layout keeps it its margin in. */
const INSET = 8
/** How near a resized piece comes to what stood further from it before it pushes that out of its way. */
const PUSH_GAP = 40

// Written as a template writes them, so they validate without warnings about the spans' filled-in starts.
const copy = writtenPieces
const round = (value) => Math.round(value)
const fraction = (value) => Math.round(value * 1000) / 1000
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const isAcross = (side) => side === 'top' || side === 'bottom'
/** Copies of a validated side's spans, which have their starts and ends filled in, to change. */
const copySpans = (spans) => spans.map((span) => ({ ...span }))

/**
 * How a drag along a membrane's side keeps the cell its size (see stretchDock, slideDock): whether the pieces a move
 * would leave are laid out with the membrane no bigger than it is drawn now, each answer kept in `memo`, by the move's
 * value, for the rest of the drag. Without `drawnOf`, every move keeps it.
 *
 * @param {Object} options
 * @param {(raw: Array<Object>, id: string) => Object|null} [options.drawnOf] - Where a piece is drawn, laid out as the
 *   view lays the pieces out (validated, with their modules).
 * @param {Map<number, boolean>} [options.memo]
 * @param {string} membraneId
 * @param {{width: number, height: number}} rect - Where it is drawn now.
 * @param {(value: number) => Array<Object>|null} build - The pieces a move to a value leaves.
 * @returns {(value: number) => boolean}
 */
function sizeKeeper({ drawnOf, memo }, membraneId, rect, build) {
  return (value) => {
    if (!drawnOf) return true
    if (memo?.has(value)) return memo.get(value)
    const raw = build(value)
    const drawn = raw && drawnOf(raw, membraneId)
    const keeps =
      !!drawn && drawn.width <= Math.ceil(rect.width) + 0.01 && drawn.height <= Math.ceil(rect.height) + 0.01
    memo?.set(value, keeps)
    return keeps
  }
}

/**
 * The furthest value from `from` toward `to` that keeps the cell its size (see sizeKeeper), to a thousandth: found
 * between the two by halving, the same values tried whatever the pointer's, so a drag lays out each only once. What
 * keeps it is taken to run on unbroken from `from`, as it does where a stretch's need only grows as it shortens.
 *
 * @param {number} from - A value that keeps it: where the drag starts.
 * @param {number} to - As far as the move could go.
 * @param {(value: number) => boolean} keeps
 * @returns {number}
 */
function furthestKept(from, to, keeps) {
  if (keeps(to)) return to
  let [kept, not] = [from, to]
  for (;;) {
    const middle = fraction((kept + not) / 2)
    if (middle === kept || middle === not) return kept
    if (keeps(middle)) kept = middle
    else not = middle
  }
}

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

/** The rect a piece's frame is measured from: what it stands in, or the view's corner. */
function cornerOf(piece, rects) {
  const parent = containerIdOf(piece)
  return (parent && rects.get(parent)) || { x: 0, y: 0 }
}

/**
 * A piece's frame, or where it is drawn now as one, from the corner of what it stands in. A frame is taken from where
 * the piece is drawn, which is elsewhere where it was moved clear of a fold, so a drag starts from what is seen.
 */
function frameOf(piece, rects) {
  const rect = rects.get(piece.id)
  const corner = cornerOf(piece, rects)
  const drawn = rect && { x: rect.x - corner.x, y: rect.y - corner.y }
  if (piece.frame) return { ...piece.frame, ...drawn }
  return rect ? { ...drawn, width: rect.width, height: rect.height } : null
}

/**
 * Gives the other zones in a zone's compartment that are laid out in rows a frame where they are drawn, so moving or
 * resizing the one leaves them where they are, for the user to place, rather than making way for it. A fold moving
 * still moves them clear of it, as it does any piece standing by its frame.
 */
function pinSiblingZones(raw, piece, rects) {
  if (piece.kind !== 'zone') return
  for (const other of raw) {
    if (other === piece || other.kind !== 'zone' || other.compartment !== piece.compartment || other.frame) continue
    const drawn = frameOf(other, rects)
    if (!drawn) continue
    other.frame = { x: round(drawn.x), y: round(drawn.y), width: round(drawn.width), height: round(drawn.height) }
  }
}

/** How near a piece standing in what `parent` names may come to its corner. */
const lowOf = (parent, kind) => (!parent ? LIMITS.at.min : isWithinPiece({ kind }) ? INSET : ROOM_INSIDE)

/**
 * Moves a piece with a frame by how far it was dragged. One standing in a compartment is kept from going out of its
 * top or left; past its right or bottom, the compartment grows to hold it. A cell takes the cells joined to it by gap
 * junctions with it, all as far, so their membranes stay together: a junction is never pulled apart by a drag.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {{x: number, y: number}} delta - How far, in the view's coordinates.
 * @param {Map<string, Object>} rects - From layoutPieces.
 * @returns {Array<Object>|null} Null where it can't move so.
 */
export function moveFrame(pieces, id, delta, rects) {
  const raw = copy(pieces)
  const piece = raw.find((each) => each.id === id)
  if (!piece || !frameOf(piece, rects)) return null
  const group = piece.kind === 'membrane' ? topologyOf(pieces).junctionGroupOf(id) : [id]
  const moving = group.map((each) => raw.find((other) => other.id === each))
  const starts = moving.map((each) => frameOf(each, rects))
  if (starts.some((start) => !start)) return null
  // The size drawn now: a membrane's frame is only its least. All go as far, as far as each may.
  const low = lowOf(containerIdOf(piece), piece.kind)
  const along = (axis) =>
    clamp(
      delta[axis],
      Math.max(...starts.map((start) => low - start[axis])),
      Math.min(...starts.map((start) => LIMITS.at.max - start[axis])),
    )
  const shift = { x: along('x'), y: along('y') }
  moving.forEach((each, index) => {
    const start = starts[index]
    each.frame = { ...start, x: round(start.x + shift.x), y: round(start.y + shift.y) }
  })
  pinSiblingZones(raw, piece, rects)
  return raw
}

/** Which side of a rect another lies on: the axis they overlap least along, the way its middle is. */
function sideOf(rect, other) {
  const apartX = Math.max(other.x - (rect.x + rect.width), rect.x - (other.x + other.width))
  const apartY = Math.max(other.y - (rect.y + rect.height), rect.y - (other.y + other.height))
  if (apartX >= apartY) return other.x + other.width / 2 >= rect.x + rect.width / 2 ? 'right' : 'left'
  return other.y + other.height / 2 >= rect.y + rect.height / 2 ? 'bottom' : 'top'
}

/**
 * Keeps the cells joined to a resized cell by gap junctions against it: each goes as far as the side of the cell it
 * lies against has, taking the cells joined on beyond it with it.
 *
 * @param {Array<Object>} raw - The pieces resized, changed in place.
 * @param {ReadonlyArray<Object>} pieces - Before the resize.
 * @param {string} id - The membrane resized.
 * @param {Map<string, Object>} before - Where each was drawn before the resize.
 * @param {Map<string, Object>|null} after - Where each is drawn after it.
 */
function keepJunctionsTouching(raw, pieces, id, before, after) {
  const topology = topologyOf(pieces)
  const was = before.get(id)
  const now = after?.get(id)
  if (!was || !now) return
  const edges = {
    left: { x: now.x - was.x, y: 0 },
    right: { x: now.x + now.width - (was.x + was.width), y: 0 },
    top: { x: 0, y: now.y - was.y },
    bottom: { x: 0, y: now.y + now.height - (was.y + was.height) },
  }
  // Each cell against it goes as its side does; those joined on beyond go as the one they are reached through.
  const shifts = new Map([[id, null]])
  const queue = []
  for (const other of topology.junctionNeighbours(id)) {
    const rect = before.get(other)
    if (!rect) continue
    shifts.set(other, edges[sideOf(was, rect)])
    queue.push(other)
  }
  while (queue.length) {
    const at = queue.shift()
    for (const other of topology.junctionNeighbours(at)) {
      if (shifts.has(other)) continue
      shifts.set(other, shifts.get(at))
      queue.push(other)
    }
  }
  for (const [other, shift] of shifts) {
    if (!shift || (!shift.x && !shift.y)) continue
    const piece = raw.find((each) => each.id === other)
    const start = frameOf(piece, before)
    if (!start) continue
    const low = lowOf(piece.parent, piece.kind)
    piece.frame = {
      ...start,
      x: round(clamp(start.x + shift.x, low, LIMITS.at.max)),
      y: round(clamp(start.y + shift.y, low, LIMITS.at.max)),
    }
  }
}

/** What a piece stands in: a zone's or image's compartment, another's parent; '' for the view. */
const containerOf = (piece) => containerIdOf(piece) ?? ''

/**
 * Gives what stands by its frame beside a piece the frame it is drawn at, so a piece pushed out of the way of one
 * grown past its frame (see layoutPieces) stays where it was pushed while that one's frame changes.
 *
 * @returns {Array<Object>} Those beside it, pinned.
 */
function pinBeside(raw, piece, rects) {
  // An image is drawn under what overlaps it, so nothing pushes it.
  const beside = raw.filter(
    (other) => other !== piece && other.kind !== 'image' && other.frame && containerOf(other) === containerOf(piece),
  )
  for (const other of beside) {
    const drawn = frameOf(other, rects)
    if (drawn) other.frame = { ...other.frame, x: round(drawn.x), y: round(drawn.y) }
  }
  return beside
}

/**
 * Pushes what stands beside a resized piece out of its way as it grows over it: right or down, whichever way it lay
 * from the piece before the resize, the lesser where both, keeping the gap it had from it, PUSH_GAP at most, so it
 * starts to move as the piece comes that near and moves as far as the piece's edge does from then on. On, from what
 * is pushed, to what that then comes as near. Nothing is pulled back as the piece shrinks again: each stays where
 * `pushed` says an earlier step of the same resize left it. What overlapped before the resize is left as it was.
 *
 * @param {Array<Object>} beside - What stands by its frame beside the piece (see pinBeside), changed in place.
 * @param {Object} piece - The piece resized.
 * @param {Map<string, Object>} before - Where each was drawn before the resize.
 * @param {Object} now - Where the piece is drawn resized.
 * @param {Map<string, {x: number, y: number}>} [pushed] - How far each has been pushed in this resize: updated.
 */
function pushBeside(beside, piece, before, now, pushed = new Map()) {
  const all = [piece, ...beside].filter((each) => before.get(each.id))
  const was = new Map(all.map((each) => [each.id, before.get(each.id)]))
  const at = new Map(
    all.map((each) => {
      const [rect, shift] = [was.get(each.id), pushed.get(each.id) ?? { x: 0, y: 0 }]
      return [each.id, { ...rect, x: rect.x + shift.x, y: rect.y + shift.y }]
    }),
  )
  at.set(piece.id, now)
  const [rightOf, bottomOf] = [(rect) => rect.x + rect.width, (rect) => rect.y + rect.height]
  const apart = (a, b) => a.x >= rightOf(b) || b.x >= rightOf(a) || a.y >= bottomOf(b) || b.y >= bottomOf(a)
  const moved = new Set([piece.id])
  for (let pass = 0; pass < all.length; pass++) {
    let changed = false
    for (const a of all) {
      if (!moved.has(a.id)) continue
      const [wa, ra] = [was.get(a.id), at.get(a.id)]
      for (const b of all) {
        if (b === a || b === piece) continue
        const [wb, rb] = [was.get(b.id), at.get(b.id)]
        if (!apart(wa, wb)) continue
        const gap = { x: Math.min(PUSH_GAP, wb.x - rightOf(wa)), y: Math.min(PUSH_GAP, wb.y - bottomOf(wa)) }
        // As near as it may come either way; it is in the way where it is nearer both ways.
        const reach = { x: ra.x, y: ra.y, width: ra.width + Math.max(0, gap.x), height: ra.height + Math.max(0, gap.y) }
        if (apart(reach, rb)) continue
        const right = gap.x >= 0 ? rightOf(reach) - rb.x : Infinity
        const down = gap.y >= 0 ? bottomOf(reach) - rb.y : Infinity
        if (right === Infinity && down === Infinity) continue
        at.set(b.id, right <= down ? { ...rb, x: rb.x + right } : { ...rb, y: rb.y + down })
        moved.add(b.id)
        changed = true
      }
    }
    if (!changed) break
  }
  for (const other of beside) {
    const [start, end] = [was.get(other.id), at.get(other.id)]
    if (!start) continue
    const shift = { x: round(end.x - start.x), y: round(end.y - start.y) }
    if (!shift.x && !shift.y) continue
    pushed.set(other.id, shift)
    other.frame = {
      ...other.frame,
      x: clamp(other.frame.x + shift.x, LIMITS.at.min, LIMITS.at.max),
      y: clamp(other.frame.y + shift.y, LIMITS.at.min, LIMITS.at.max),
    }
  }
}

/**
 * Sets the rect a piece with a frame is drawn at, as a resize leaves it. A membrane's is its least size: it still
 * grows for what is on and in it. Given `rectsOf`, a cell resized moves the cells joined to it by gap junctions so
 * they stay against it, as far as the side each is against moves where it is then drawn, and a cell or compartment
 * resized pushes what stands beside it out of its way (see pushBeside).
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {{x: number, y: number, width: number, height: number}} rect - In the view's coordinates.
 * @param {Map<string, Object>} rects
 * @param {Object} [options]
 * @param {(raw: Array<Object>) => Map<string, Object>|null} [options.rectsOf] - Where pieces are drawn, as
 *   layoutPieces' rects; null where they don't validate.
 * @param {Map<string, {x: number, y: number}>} [options.pushed] - How far earlier steps of the same resize pushed
 *   what stands beside it, which this step adds to: kept by the caller from the resize's start to its end.
 * @returns {Array<Object>|null}
 */
export function resizeFrame(pieces, id, rect, rects, { rectsOf, pushed } = {}) {
  const raw = copy(pieces)
  const piece = raw.find((each) => each.id === id)
  if (!piece) return null
  const corner = cornerOf(piece, rects)
  const size = (value) => round(clamp(value, LIMITS.size.min, LIMITS.size.max))
  piece.frame = {
    x: round(rect.x - corner.x),
    y: round(rect.y - corner.y),
    width: size(rect.width),
    height: size(rect.height),
  }
  pinSiblingZones(raw, piece, rects)
  // Neither pushes what is beside it: a zone keeps to its row, and an image is drawn under what it overlaps.
  if (piece.kind === 'zone' || piece.kind === 'image') return raw
  // The cells joined to it go as it does, not out of its way.
  const joined = piece.kind === 'membrane' ? topologyOf(pieces).junctionGroupOf(id) : [id]
  const beside = pinBeside(raw, piece, rects).filter((other) => !joined.includes(other.id))
  const after = rectsOf?.(raw)
  if (after && joined.length > 1) keepJunctionsTouching(raw, pieces, id, rects, after)
  if (after?.get(id)) pushBeside(beside, piece, rects, after.get(id), pushed)
  return raw
}

/**
 * Gives a membrane, compartment or zone back the size its contents need, dropping the larger size it was given.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {{sizeOf?: (raw: Array<Object>) => {width: number, height: number}|null}} [options] - How big the piece is
 *   drawn with the pieces so, to keep that as its size; without it, its size is left to its contents.
 * @returns {Array<Object>|null} Null for a piece with no frame.
 */
export function fitToContents(pieces, id, { sizeOf } = {}) {
  const raw = copy(pieces)
  const piece = raw.find((each) => each.id === id)
  if (!piece?.frame) return null
  piece.frame = { ...piece.frame, width: LIMITS.size.min, height: LIMITS.size.min }
  // Kept at the size its contents need now, so it doesn't shrink further on its own once they go.
  const fitted = sizeOf?.(raw)
  if (fitted) {
    piece.frame.width = round(clamp(fitted.width, LIMITS.size.min, LIMITS.size.max))
    piece.frame.height = round(clamp(fitted.height, LIMITS.size.min, LIMITS.size.max))
  }
  return raw
}

/**
 * Slides a compartment docked along one stretch of a membrane's side along it, by how far it was dragged that way,
 * up to the docks either side of it on the same face. Its span goes with it, the spans next to it giving way, no
 * further than leaves each the room it needs at the cell's size, so the cell keeps its size (see sizeKeeper).
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {{x: number, y: number}} delta
 * @param {Map<string, Object>} rects
 * @param {{drawnOf?: Function, memo?: Map}} [options] - How the view measures the cell (see sizeKeeper).
 * @returns {Array<Object>|null}
 */
export function slideDock(pieces, id, delta, rects, options = {}) {
  if (dragModeOf(pieces, id) !== 'slide') return null
  const piece = pieces.find((each) => each.id === id)
  const rect = rects.get(piece.docks[0].on)
  if (!rect) return null
  const length = isAcross(piece.docks[0].side) ? rect.width : rect.height
  const wanted = fraction((isAcross(piece.docks[0].side) ? delta.x : delta.y) / length)
  if (!wanted) return copy(pieces)
  // Never so far as to change the cell's size: the spans it squeezes stop it at the room they need.
  const keeps = sizeKeeper(options, piece.docks[0].on, rect, (shift) => slidBy(pieces, id, shift, rect))
  const most = fraction(wanted > 0 ? 1 : -1)
  const limit = furthestKept(0, most, keeps)
  const shift = wanted > 0 ? Math.min(wanted, limit) : Math.max(wanted, limit)
  return shift ? slidBy(pieces, id, shift, rect) : copy(pieces)
}

/**
 * The pieces with a compartment docked along one stretch of its side slid along it by a share of the side, as far as
 * it may go that way (see slideDock).
 */
function slidBy(pieces, id, wanted, rect) {
  const raw = copy(pieces)
  const piece = raw.find((each) => each.id === id)
  const [dock] = piece.docks
  const from = dock.from ?? 0
  const to = dock.to ?? 1
  const membrane = raw.find((each) => each.id === dock.on)
  let shift = wanted
  // Not past the docks either side of it, on the same face of the same side, nor inside, a fold's mouth.
  const others = raw
    .filter((each) => each.id !== id)
    .flatMap((each) => each.docks ?? [])
    .filter((each) => each.on === dock.on && each.side === dock.side && each.face === dock.face)
    .concat(dock.face === 'inside' ? foldMouths(pieces, dock.on, dock.side, rect) : [])
  const before = Math.max(0, ...others.filter((each) => (each.to ?? 1) <= from).map((each) => each.to ?? 1))
  const after = Math.min(1, ...others.filter((each) => (each.from ?? 0) >= to).map((each) => each.from ?? 0))
  // Nor so far that a span next to its own is left too short. The validated spans have their starts filled in.
  const spans = copySpans(pieces.find((each) => each.id === dock.on).sides[dock.side])
  const own = spans.findIndex((span) => span.from === from && span.to === to)
  const room = (span) => (span ? span.to - span.from - LEAST_SPAN : Infinity)
  const back = Math.min(from - before, own >= 0 ? room(spans[own - 1]) : Infinity)
  const ahead = Math.min(after - to, own >= 0 ? room(spans[own + 1]) : Infinity)
  shift = clamp(shift, -Math.max(0, back), Math.max(0, ahead))
  const next = { from: fraction(from + shift), to: fraction(to + shift) }
  dock.from = next.from
  dock.to = next.to
  if (!dock.from) delete dock.from
  if (dock.to === 1) delete dock.to
  // Its span moves with it: the one before ends where it starts, and the one after starts where it ends.
  let moved = spans
  if (own >= 0) {
    if (spans[own - 1]) spans[own - 1].to = next.from
    spans[own].from = next.from
    spans[own].to = next.to
    if (spans[own + 1]) spans[own + 1].from = next.to
  } else {
    // A dock on the other face cut its stretch: the spans it alone covers move with it, cut into what they pass.
    const docksHere = raw
      .flatMap((each) => each.docks ?? [])
      .filter((each) => each !== dock && each.on === dock.on && each.side === dock.side)
    moved = slideSpans(spans, from, to, fraction(next.from - from), docksHere, raw)
    if (!moved) return null
  }
  // Written as a template writes spans: each with its end, the last running to the end of the side.
  membrane.sides[dock.side] = moved.map(({ from: _, to: end, ...span }, index) =>
    index === moved.length - 1 ? span : { ...span, to: end },
  )
  holdSize(membrane, rect)
  return raw
}

/** How narrow a stretch a slide may leave before it stops short. */
const LEAST_CUT = 0.01

/**
 * The spans of a side once those lying within a dock's stretch, and within no other dock's on that side, are moved
 * along it by `shift`: the stretch they leave goes to the span they leave it beside, and the spans they move over are
 * cut round them, the part before each keeping its id.
 *
 * @param {Array<{id: string, from: number, to: number}>} spans - The side's, in order.
 * @param {number} from - The dock's stretch, before the slide.
 * @param {number} to
 * @param {number} shift
 * @param {Array<Object>} others - The other docks on the side, either face.
 * @param {Array<Object>} raw - Every piece, for the span ids in use.
 * @returns {Array<Object>|null} Null where a span would be lost or left too narrow.
 */
function slideSpans(spans, from, to, shift, others, raw) {
  const within = (span, a, b) => span.from >= a - 1e-9 && span.to <= b + 1e-9
  const isOwn = (span) =>
    within(span, from, to) && !others.some((each) => within(span, each.from ?? 0, each.to ?? 1))
  const block = spans.filter(isOwn)
  if (!block.length || !shift) return spans
  const [start, end] = [block[0].from, block.at(-1).to]
  // The rest, the stretch the block leaves given to the span it leaves behind.
  const rest = spans.filter((span) => !isOwn(span)).map((span) => ({ ...span }))
  const behind = shift > 0 ? rest.findLast((span) => span.to <= start) : rest.find((span) => span.from >= end)
  if (behind && shift > 0) behind.to = Math.max(behind.to, end)
  else if (behind) behind.from = Math.min(behind.from, start)
  const [a, b] = [start + shift, end + shift]
  if (a < -1e-9 || b > 1 + 1e-9) return null
  const ids = new Set(raw.flatMap((piece) => Object.values(piece.sides ?? {}).flat().map((span) => span.id)))
  const out = block.map((span) => ({ ...span, from: fraction(span.from + shift), to: fraction(span.to + shift) }))
  for (const span of rest) {
    if (span.to <= a || span.from >= b) {
      out.push(span)
      continue
    }
    if (within(span, a, b)) return null
    if (span.from < a) out.push({ ...span, to: fraction(a) })
    if (span.to > b) {
      const id = span.from < a ? freeId(span.id, ids) : span.id
      ids.add(id)
      out.push({ ...span, id, from: fraction(b) })
    }
  }
  out.sort((x, y) => x.from - y.from)
  return out.every((span) => span.to - span.from >= LEAST_CUT) ? out : null
}

/**
 * Sets how far a docked compartment reaches from its docks, as resizing it across its side does.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {number} depth
 * @returns {Array<Object>|null}
 */
export function setDepth(pieces, id, depth) {
  const raw = copy(pieces)
  const piece = raw.find((each) => each.id === id)
  if (!piece?.docks?.length) return null
  piece.depth = round(clamp(depth, LIMITS.depth.min, LIMITS.depth.max))
  return raw
}

/**
 * Sets how far a docked compartment reaches, as its far edge's grip, dragged to a point, leaves it: out from the side
 * for one docked outside, in from it for one docked inside. One docked out from several membrane sides, as a band over
 * cells or a ring round one is, reaches as far as the grip is from the furthest out of those along its first dock's
 * side, as its far edge is drawn from that one.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {{x: number, y: number}} point - Where the grip is.
 * @param {Map<string, Object>} rects
 * @returns {Array<Object>|null}
 */
export function reachTo(pieces, id, point, rects) {
  const piece = pieces.find((each) => each.id === id)
  const docks = piece?.docks ?? []
  const [first] = docks
  if (!first?.side) return null
  if (docks.length > 1 && !docks.every((dock) => dock.side && dock.face === 'outside')) return null
  const outs = docks
    .filter((dock) => dock.side === first.side)
    .map((dock) => {
      const rect = rects.get(dock.on)
      if (!rect) return null
      return {
        top: rect.y - point.y,
        bottom: point.y - rect.y - rect.height,
        left: rect.x - point.x,
        right: point.x - rect.x - rect.width,
      }[dock.side]
    })
  if (outs.includes(null)) return null
  // Its far edge is as far out as it reaches from the side furthest out, which is the least way from the grip.
  const out = Math.min(...outs)
  return setDepth(pieces, id, first.face === 'outside' ? out : -out - INNER_INSET)
}

/** How near a gap between two cells may bring them. */
export const LEAST_GAP = 24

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

/**
 * Widens or narrows a gap between two cells by moving the far one (see gapEndsOf) along the gap's axis, as far as its
 * grip was dragged that way; what is docked to it goes with it. Never nearer than LEAST_GAP, nor nearer at all where
 * the two are nearer than that already.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id - The gap.
 * @param {{x: number, y: number}} delta
 * @param {Map<string, Object>} rects
 * @returns {Array<Object>|null} Null for anything else, or where the two cells are joined by gap junctions, which
 *   hold them together.
 */
export function widenGap(pieces, id, delta, rects) {
  const piece = pieces.find((each) => each.id === id)
  const ends = gapEndsOf(piece, new Map(pieces.map((each) => [each.id, each])))
  const [a, b] = ends ? [rects.get(ends.near.on), rects.get(ends.far.on)] : []
  if (!a || !b) return null
  if (topologyOf(pieces).junctionGroupOf(ends.far.on).includes(ends.near.on)) return null
  const { axis } = ends
  const gap = axis === 'x' ? b.x - (a.x + a.width) : b.y - (a.y + a.height)
  const shift = Math.max(delta[axis], Math.min(0, LEAST_GAP - gap))
  return moveFrame(pieces, ends.far.on, { x: axis === 'x' ? shift : 0, y: axis === 'y' ? shift : 0 }, rects)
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

/**
 * Moves one end of a compartment's stretch of its side (see stretchingOf) to where its grip is dragged: along the
 * side, shortening or lengthening it. It stops short of its other end by the least stretch (see leastStretch), and at
 * the next dock on that side and face, a fold's mouth inside, or the side's end (and a cleft by a fold, short of no
 * longer facing the fold's wall by LEAST_FACING, see foldReach), snapping to that within the least
 * stretch where nothing is on the membrane between, so no sliver is left. It never changes the cell's size: it stops
 * where the stretch either side of it has only the room it needs, as the layout reckons it at the cell's size now (see
 * sizeKeeper), and a cell grown past its frame keeps that size (see holdSize). On a membrane with no bulk, a
 * compartment whose stretch abuts that end goes with it, as far as its own least stretch lets it. The side's spans
 * follow: what the end moves over is a span of whatever is docked there now, or of the membrane alone, a stretch of it
 * then uncovered, which joins the span of the membrane beyond it where nothing else starts or ends there.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {'from'|'to'} end
 * @param {{x: number, y: number}} point - Where the grip is.
 * @param {Map<string, Object>} rects
 * @param {{drawnOf?: Function, memo?: Map}} [options] - How the view measures the cell (see sizeKeeper).
 * @returns {Array<Object>|null}
 */
export function stretchDock(pieces, id, end, point, rects, options = {}) {
  const byId = new Map(pieces.map((each) => [each.id, each]))
  const piece = byId.get(id)
  const stretching = stretchingOf(piece, byId)
  if (!stretching?.ends.includes(end)) return null
  const [first] = stretching.docks
  const rect = rects.get(first.on)
  if (!rect) return null
  const across = isAcross(first.side)
  const length = across ? rect.width : rect.height
  const growth = end === 'to' ? 1 : -1
  const was = end === 'from' ? (first.from ?? 0) : (first.to ?? 1)
  // Where the end is a neck's (see topology's necks), which moves with it, the stretch either side keeps room for half
  // its pocket, its mouth's rounded corner and the proteins' room beside it too.
  const isNeck = topologyOf(pieces).necks.some(
    (neck) => neck.membrane === first.on && neck.at === was && neck.sides.includes(first.side),
  )
  const least = leastStretch(rect, first.side) + (isNeck ? NECK_MOUTH_HALF / length : 0)
  const other = end === 'from' ? (first.to ?? 1) : (first.from ?? 0)
  const carried = abuttingDocks(pieces, id, stretching.docks, end)
  // What it can't pass on the way it grows: the side's end, the next dock on the same face, inside a fold's mouth.
  let stop = end === 'to' ? 1 : 0
  for (const dock of stretching.docks) {
    const stops = pieces
      .flatMap((each) => each.docks ?? [])
      .filter((each) => !stretching.docks.includes(each) && !carried.includes(each))
      .filter((each) => each.on === dock.on && each.side === dock.side && each.face === dock.face)
      .map((each) => ({ from: each.from ?? 0, to: each.to ?? 1 }))
      .concat(dock.face === 'inside' ? foldMouths(pieces, dock.on, dock.side, rect) : [])
    for (const each of stops) {
      if (end === 'to' && each.from >= was - 1e-9) stop = Math.min(stop, each.from)
      if (end === 'from' && each.to <= was + 1e-9) stop = Math.max(stop, each.to)
    }
  }
  // What it carries keeps its least stretch too.
  let reach = stop
  for (const dock of carried) {
    const far = end === 'to' ? (dock.to ?? 1) - least : (dock.from ?? 0) + least
    reach = end === 'to' ? Math.min(reach, far) : Math.max(reach, far)
  }
  let inner = other + growth * least
  // A cleft by a fold keeps facing the fold's wall, so it is drawn where it faces it.
  const facing = foldReach(pieces, piece, first, rects)
  if (facing) {
    const keep = LEAST_FACING / length
    inner = end === 'to' ? Math.max(inner, facing.from + keep) : Math.min(inner, facing.to - keep)
  }
  // Never so as to move it on a drag that hasn't moved, where it is nearer its limits than they allow already.
  const [low, high] =
    end === 'to' ? [Math.min(was, inner), Math.max(was, reach)] : [Math.min(was, reach), Math.max(was, inner)]
  const pointed = fraction(clamp((across ? point.x - rect.x : point.y - rect.y) / length, low, high))
  if (pointed === was) return copy(pieces)
  // Nor so as to change the cell's size: it stops where a stretch either side of it has no more than the room it
  // needs, as the layout reckons it (its proteins', what stands in it, a neck's), the cell as big as it is now.
  const keeps = sizeKeeper(options, first.on, rect, (value) => stretchedTo(pieces, id, end, value, rect))
  // Short of the end it stops at, the uncovered sliver it leaves is a span: closed, it is none, which tells nothing of
  // how near it may come.
  const bound = pointed > was ? high : low
  const short = !carried.length && bound === stop ? fraction(stop - growth * 0.001) : bound
  // An uncovered sliver shorter than the least stretch closes, where the end could come that near: nothing on it.
  const sliver = fraction(stop - growth * least)
  const isClosing = !carried.length && Math.abs(stop - pointed) < least && (pointed - was) * growth > 0
  const isNear = () => (furthestKept(was, short, keeps) - sliver) * growth >= -0.002
  if (isClosing && keeps(stop) && isNear()) return stretchedTo(pieces, id, end, stop, rect)
  // Shortened where the membrane it leaves is a span of its own, at the side's end or beside another compartment's,
  // that span opens no shorter than the least stretch.
  const isOpening = (pointed - was) * growth < 0 && !keeps(fraction(was - growth * 0.001))
  const from = isOpening ? fraction(was - growth * least) : was
  if ((pointed - from) * (from - was) < 0 || !keeps(from)) return copy(pieces)
  const limit = furthestKept(from, short, keeps)
  const value = pointed > was ? Math.min(pointed, limit) : Math.max(pointed, limit)
  return value === was ? copy(pieces) : stretchedTo(pieces, id, end, value, rect)
}

/** How much of its stretch of its side a cleft by a fold keeps facing the fold's wall, at least. */
const LEAST_FACING = CELL_RADIUS

/**
 * The stretch of a membrane's side, as shares of it, that the wall of a fold a cleft is docked into reaches along,
 * from its mouth to its rounded end, as the layout draws the cleft between them (see its foldGap).
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {Object} compartment
 * @param {Object} dock - Its dock out from the side.
 * @param {Map<string, Object>} rects
 * @returns {{from: number, to: number}|null} Null for a compartment not docked into a fold, or a fold that doesn't run
 *   along the side.
 */
function foldReach(pieces, compartment, dock, rects) {
  const onFold = compartment.docks.find(
    (each) => each.face === 'inside' && pieces.find((piece) => piece.id === each.on)?.kind === 'fold',
  )
  const fold = onFold && pieces.find((piece) => piece.id === onFold.on)
  const [cell, rect] = [fold && rects.get(fold.membrane), rects.get(dock.on)]
  if (!cell || !rect || isAcross(fold.side) === isAcross(dock.side)) return null
  const pocket = foldPocket(cell, { fold: fold.side, at: fold.at, depth: fold.depth })
  const mouth = foldPoint(cell, pocket.edge, pocket.at, 0)
  const end = foldPoint(cell, pocket.edge, pocket.at, pocket.depth - pocket.half)
  const [axis, size] = isAcross(dock.side) ? ['x', 'width'] : ['y', 'height']
  const [from, to] = [mouth[axis], end[axis]].map((value) => (value - rect[axis]) / rect[size]).sort((a, b) => a - b)
  return { from, to }
}

/**
 * The pieces with one end of a compartment's stretch of its side moved to a value (see stretchDock), its spans and
 * what it carries following.
 */
function stretchedTo(pieces, id, end, value, rect) {
  const byId = new Map(pieces.map((each) => [each.id, each]))
  const piece = byId.get(id)
  const stretching = stretchingOf(piece, byId)
  const [first] = stretching.docks
  const growth = end === 'to' ? 1 : -1
  const was = end === 'from' ? (first.from ?? 0) : (first.to ?? 1)
  const carried = abuttingDocks(pieces, id, stretching.docks, end)
  const raw = copy(pieces)
  const own = raw.find((each) => each.id === id)
  const membrane = raw.find((each) => each.id === first.on)
  const validated = byId.get(first.on)
  const ids = new Set(
    Object.values(validated.sides)
      .flat()
      .map((span) => span.id),
  )
  const setEnd = (dock, which, at) => {
    dock[which] = at
    if (which === 'from' && !at) delete dock.from
    if (which === 'to' && at === 1) delete dock.to
  }
  const indexOf = (dock) => (byId.get(id).docks ?? []).indexOf(dock)
  for (const dock of stretching.docks) setEnd(own.docks[indexOf(dock)], end, value)
  // Carried: the end it abuts moves too.
  const carriers = []
  for (const neighbour of pieces) {
    neighbour.docks?.forEach((dock, index) => {
      if (!carried.includes(dock)) return
      setEnd(raw.find((each) => each.id === neighbour.id).docks[index], end === 'to' ? 'from' : 'to', value)
      carriers.push({ piece: neighbour, dock })
    })
  }
  // The spans follow: the stretch between where the end was and is now is a span of what covers it now, the span of
  // its that ended at the end taking it where nothing else starts or ends there; one it leaves uncovered goes to the
  // span of the membrane beyond it likewise, so it grows as the end moves, as one of its own would not.
  const [from, to] = [Math.min(was, value), Math.max(value, was)]
  const isGrowing = (value - was) * growth > 0
  const moving = new Set([...stretching.docks, ...carried])
  for (const side of new Set(stretching.docks.map((dock) => dock.side))) {
    const by = carriers.find(({ dock }) => dock.side === side)?.piece
    const covering = isGrowing ? piece : by
    const stretch = covering
      ? { id: freeId(covering.id, ids), label: `${membrane.label} (${covering.label})`, made: true }
      : { id: freeId(side, ids), label: `${membrane.label} (${side})`, made: true }
    let spans = splitSpans(validated.sides[side], from, to, stretch, ids)
    const edges = pieces
      .flatMap((each) => each.docks ?? [])
      .filter((dock) => !moving.has(dock) && dock.on === first.on && dock.side === side)
      .flatMap((dock) => [dock.from ?? 0, dock.to ?? 1])
    const added = spans.find((span) => span.id === stretch.id && span.from === from && span.to === to)
    const beside = spans.find((span) => (was === to ? span.from === to : span.to === from) && span !== added)
    if (added && beside && !edges.some((edge) => edge >= from - 1e-9 && edge <= to + 1e-9)) {
      spans = spans
        .filter((span) => span !== added)
        .map((span) =>
          span === beside ? { ...span, from: Math.min(span.from, from), to: Math.max(span.to, to) } : span,
        )
    }
    membrane.sides[side] = writtenSpans(spans)
  }
  holdSize(membrane, rect)
  return raw
}

/**
 * Keeps a membrane with a frame as big as it is drawn while its spans change along a side, as a drag along it does: a
 * cell grown past its frame for a stretch too short for what is on it stays that big as the stretch lengthens, rather
 * than shrinking under the pointer.
 *
 * @param {Object} membrane - Raw, changed in place.
 * @param {{width: number, height: number}} rect - Where it is drawn.
 */
function holdSize(membrane, rect) {
  if (!membrane.frame) return
  membrane.frame.width = Math.max(membrane.frame.width, Math.ceil(rect.width))
  membrane.frame.height = Math.max(membrane.frame.height, Math.ceil(rect.height))
}

/** A side's spans as a template writes them: each with its end, the last running to the end of the side. */
const writtenSpans = (spans) =>
  spans.map(({ from: _, to, ...span }, index) => (index === spans.length - 1 ? span : { ...span, to }))

/**
 * How far along its side a fold may go (`at`, low and high) with its mouth kept within the stretch it is in now
 * between the compartments docked inside along that side (see foldMouths). Where its mouth lies across one already,
 * as a file may have it, or the stretch is too short to move in, it goes nowhere it isn't.
 *
 * @returns {[number, number]}
 */
function mouthRoom(pieces, fold, rect) {
  const anywhere = [-Infinity, Infinity]
  const [mouth] = foldMouths(pieces, fold.membrane, fold.side, rect, fold)
  if (!mouth) return anywhere
  const docks = pieces
    .flatMap((piece) => piece.docks ?? [])
    .filter((dock) => dock.on === fold.membrane && dock.side === fold.side && dock.face === 'inside')
    .map((dock) => ({ from: dock.from ?? 0, to: dock.to ?? 1 }))
  if (!docks.length || overlapsAny(mouth, docks)) return anywhere
  const low = Math.max(0, ...docks.filter((dock) => dock.to <= mouth.from).map((dock) => dock.to))
  const high = Math.min(1, ...docks.filter((dock) => dock.from >= mouth.to).map((dock) => dock.from))
  const length = isAcross(fold.side) ? rect.width : rect.height
  const half = (FOLD.width / 2 + FOLD.clearance) / length
  // A thousandth in, for the mouth's rounding outwards.
  const [least, most] = [Math.ceil((low + half) * 1000) / 1000 + 0.001, Math.floor((high - half) * 1000) / 1000 - 0.001]
  const at = fold.at ?? mouth.from + (mouth.to - mouth.from) / 2
  return least <= most ? [least, most] : [at, at]
}

/**
 * Moves a fold to where its grip, at its far end, is dragged: along its side, and as deep in. Along its side, its mouth
 * stays clear of the compartments docked inside along it.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {{x: number, y: number}} point - Where the grip is.
 * @param {Map<string, Object>} rects
 * @returns {Array<Object>|null}
 */
export function moveFold(pieces, id, point, rects) {
  const raw = copy(pieces)
  const fold = raw.find((each) => each.id === id)
  const rect = fold && rects.get(fold.membrane)
  if (!rect) return null
  const across = isAcross(fold.side)
  const at = clamp(across ? (point.x - rect.x) / rect.width : (point.y - rect.y) / rect.height, 0.05, 0.95)
  fold.at = fraction(clamp(at, ...mouthRoom(pieces, fold, rect)))
  const inward = {
    top: point.y - rect.y,
    bottom: rect.y + rect.height - point.y,
    left: point.x - rect.x,
    right: rect.x + rect.width - point.x,
  }[fold.side]
  // The grip is at the fold's far end, so the fold is as deep as the grip is in.
  fold.depth = round(clamp(inward, LIMITS.fold.min, LIMITS.fold.max))
  return raw
}

/**
 * Bends a tube through a point: its way runs square through it, its module's room there.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {{x: number, y: number}|null} point - Null to straighten it again.
 * @returns {Array<Object>|null}
 */
export function bendTube(pieces, id, point) {
  const raw = copy(pieces)
  const tube = raw.find((each) => each.id === id)
  if (tube?.kind !== 'tube') return null
  if (point) tube.bends = [{ x: round(point.x), y: round(point.y) }]
  else delete tube.bends
  return raw
}

/**
 * Reverses a tube: its upstream end becomes its downstream one, and the way it runs with it.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @returns {Array<Object>|null}
 */
export function reverseTube(pieces, id) {
  const raw = copy(pieces)
  const tube = raw.find((each) => each.id === id)
  if (tube?.kind !== 'tube') return null
  tube.ends = [tube.ends[1], tube.ends[0]]
  if (tube.bends) tube.bends = [...tube.bends].reverse()
  return raw
}

/**
 * Joins one end of a tube to another compartment, carrying what a tube added between the two would: a gap junction
 * between two cells unless `flux` makes it a bridge, an open channel within one cell, else a flow. A diffusion is
 * kept, being no tube's by default. Its name follows what it carries, unless someone has named it.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {0|1} end - Upstream (0) or downstream (1).
 * @param {string} compartment
 * @param {string} [flux] - What it carries, where the user chose; else worked out from what it joins.
 * @returns {Array<Object>|null} Null where it would join a compartment to itself.
 */
export function reattachTube(pieces, id, end, compartment, flux) {
  const raw = copy(pieces)
  const tube = raw.find((each) => each.id === id)
  if (tube?.kind !== 'tube' || tube.ends[1 - end] === compartment) return null
  tube.ends[end] = compartment
  delete tube.bends
  const was = tube.flux
  if (was !== 'diffusion') tube.flux = flux ?? fluxBetween(raw, tube.ends)
  if (tube.flux !== was && isDefaultTubeName(tube.label, was)) {
    tube.label = tubeName(
      raw.filter((each) => each.id !== id),
      tube.flux,
    )
  }
  return raw
}
