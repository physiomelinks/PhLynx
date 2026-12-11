/**
 * Edits to the pieces the physiology view is built from: each takes the validated pieces and gives a new raw list,
 * which validatePieces then checks, so an edit never leaves the pieces broken. Each is what a drop of one of the five
 * pieces does (see drop.js).
 */

import { IMAGE_LABEL, LIMITS, SIDES, TONES, ZONE_LABEL, fail, fraction, freeId, isWithinPiece } from './constants.js'
import { setStretch, writtenPieces, writtenSpans } from './model.js'
import { foldMouths } from './stretches.js'
import { isLumen, lumenParents, parseSpanPath, spanPath, topologyOf } from './topology.js'
import { bottomOf, boxOf, isAcross, rightOf } from '../rects.js'
import { NO_SKIN } from '../skinContext.js'
import { escapeRegExp } from '../../../utils/escape.js'
import { clamp } from '../../../utils/misc.js'

/** How near a compartment's edge must be to its enclosure's to count as meeting it. */
const MEETS = 2

/** The ids of every piece. */
const taken = (pieces) => new Set(pieces.map((piece) => piece.id))

/**
 * Whether some frames stand in a line, side by side or one above the other: apart along it, each clear of the next,
 * and across it sharing a band at least half as wide as the narrowest of them is. Laid out by hand, a row's frames
 * are rarely level to the pixel, though a membrane drawn round them is meant to take them as a row.
 *
 * @param {Array<{x: number, y: number, width: number, height: number}>} frames
 * @returns {{along: 'row'|'column', order: number[]}|null} order: the frames' indexes, in order along the line.
 */
function lineOf(frames) {
  if (frames.length < 2) return null
  for (const [along, start, length, across, breadth] of [
    ['row', 'x', 'width', 'y', 'height'],
    ['column', 'y', 'height', 'x', 'width'],
  ]) {
    const order = frames.map((_, index) => index).sort((a, b) => frames[a][start] - frames[b][start])
    const apart = order.every(
      (index, at) =>
        !at || frames[index][start] >= frames[order[at - 1]][start] + frames[order[at - 1]][length] - MEETS,
    )
    const shared =
      Math.min(...frames.map((frame) => frame[across] + frame[breadth])) -
      Math.max(...frames.map((frame) => frame[across]))
    if (apart && shared >= Math.min(...frames.map((frame) => frame[breadth])) / 2) return { along, order }
  }
  return null
}

/**
 * A piece's label, numbered after the first of its kind: 'Compartment', 'Compartment 2', ...; one past the highest in
 * use, so a label is never given twice, even once an earlier one has gone.
 */
function numbered(pieces, kind, base) {
  const pattern = new RegExp(`^${escapeRegExp(base)}(?: (\\d+))?$`)
  const numbers = pieces
    .filter((piece) => piece.kind === kind)
    .map((piece) => piece.label.match(pattern))
    .filter(Boolean)
    .map((match) => (match[1] ? Number(match[1]) : 1))
  return numbers.length ? `${base} ${Math.max(...numbers) + 1}` : base
}

/** A frame rounded to whole pixels. */
const wholeFrame = ({ x, y, width, height }) => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.round(width),
  height: Math.round(height),
})

/**
 * Cuts a side's spans at `from` and `to`, so the stretch between is a span of its own (a protein site for what is
 * docked there), named `label`. A span the stretch already is, exactly, stays as it is, and so does any span lying
 * wholly within it: its proteins stay on it, and meet what is docked there. Only what is left of the stretch between
 * such spans becomes new spans.
 *
 * @param {Array<{id: string, label: string, from: number, to: number}>} spans - The side's, validated.
 * @param {number} from
 * @param {number} to
 * @param {{id: string, label: string, made?: boolean}} stretch - The new span's id and name, and whether the name is
 *   one made for it (see mergeFreeSpans).
 * @param {Set<string>} ids - Span ids in use on the membrane, added to.
 * @returns {Array<Object>} The side's spans, with from and to.
 */
export function splitSpans(spans, from, to, stretch, ids) {
  if (spans.some((span) => span.from === from && span.to === to)) return spans
  // Taken first, so no part of a span cut round it is given the same id.
  ids.add(stretch.id)
  const out = []
  const kept = []
  for (const span of spans) {
    if (span.to <= from || span.from >= to) {
      out.push(span)
      continue
    }
    if (span.from >= from && span.to <= to) {
      kept.push(span)
      continue
    }
    // The part before the stretch keeps the span's id, and so does the part after it where there is none before.
    if (span.from < from) out.push({ ...span, to: from })
    if (span.to > to) {
      const id = span.from < from ? freeId(span.id, ids) : span.id
      ids.add(id)
      out.push({ ...span, id, from: to })
    }
  }
  // The stretch between the spans kept: the first gap takes the new span's id, any later one a free id from it.
  let at = from
  let first = true
  const gap = (end) => {
    if (end <= at) return
    const id = first ? stretch.id : freeId(stretch.id, ids)
    first = false
    ids.add(id)
    out.push({ ...stretch, id, from: at, to: end })
  }
  for (const span of kept.sort((a, b) => a.from - b.from)) {
    gap(span.from)
    out.push(span)
    at = span.to
  }
  gap(to)
  return out.sort((a, b) => a.from - b.from)
}

/**
 * Joins back up the stretches of a membrane's side that nothing keeps apart any more: two side by side where no dock
 * on that side, on either face, starts or ends between them, neither has a module on it, and both still have a name
 * made for them (flagged `made`, as a dock or a membrane drawn round compartments names them; in a file saved before
 * the flag, named "Membrane (…)" or "<membrane> (…)"), not one a template or the user gave, and both take proteins or
 * neither does (see setSpanSite). The one named for its side is kept, else the first.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated.
 * @param {Set<string>} occupied - The span paths ('<membrane>.<span>') with a module on them.
 * @returns {Array<Object>|null} Raw, for validatePieces; null when nothing joins.
 */
export function mergeFreeSpans(pieces, occupied) {
  const raw = writtenPieces(pieces)
  let merged = false
  for (const membrane of raw.filter((piece) => piece.kind === 'membrane' && piece.sides)) {
    const validated = pieces.find((piece) => piece.id === membrane.id)
    const name = escapeRegExp(membrane.label)
    const made = new RegExp(`^(Membrane|${name}) \\(.+\\)$`)
    for (const side of SIDES) {
      const spans = validated.sides[side]?.map((span) => ({ ...span }))
      if (!spans || spans.length < 2) continue
      const edges = new Set(
        pieces
          .flatMap((piece) => piece.docks ?? [])
          .filter((dock) => dock.on === membrane.id && dock.side === side)
          .flatMap((dock) => [dock.from ?? 0, dock.to ?? 1]),
      )
      // Flagged as made; a file saved before the flag says so by the name alone.
      const free = (span) => (span.made || made.test(span.label)) && !occupied.has(spanPath(membrane.id, span.id))
      const out = [spans[0]]
      for (const span of spans.slice(1)) {
        const last = out.at(-1)
        const isSameSite = (last.site === false) === (span.site === false)
        if (edges.has(span.from) || !free(last) || !free(span) || !isSameSite) {
          out.push(span)
          continue
        }
        const sideName = (each) => each.label === `${membrane.label} (${side})` || each.label === `Membrane (${side})`
        const keep = [last, span].find(sideName) ?? last
        out[out.length - 1] = { ...keep, from: last.from, to: span.to }
        merged = true
      }
      const rejoined = rejoinCuts(out, { free, edges, membrane, side, occupied })
      if (rejoined.length !== spans.length) {
        membrane.sides[side] = writtenSpans(rejoined)
        merged = true
      }
    }
  }
  return merged ? raw : null
}

/**
 * Gives back the stretches cut for compartments no longer docked there: each free one (see mergeFreeSpans) named for
 * a compartment, not its side, with no dock starting or ending at either end but the side's, goes to the span before it, else the
 * one after it. Where it parted one span in two, as docking a microdomain does, the two join again, unless both have
 * proteins on them; the one that has keeps its id. The cut's own say on proteins goes with it.
 *
 * @param {Array<Object>} spans - A side's, in order, with from and to.
 * @param {{free: Function, edges: Set<number>, membrane: Object, side: string, occupied: Set<string>}} context
 * @returns {Array<Object>} The side's spans; the same array where nothing was cut.
 */
function rejoinCuts(spans, { free, edges, membrane, side, occupied }) {
  const sideNamed = (span) => span.label === `${membrane.label} (${side})` || span.label === `Membrane (${side})`
  // A side's ends part nothing, though a dock along all of it starts and ends there.
  const isEdge = (at) => at > 0 && at < 1 && edges.has(at)
  const isCut = (span) => free(span) && !sideNamed(span) && !isEdge(span.from) && !isEdge(span.to)
  if (spans.length < 2 || !spans.some(isCut)) return spans
  const out = [...spans]
  for (let index = 0; index < out.length && out.length > 1; ) {
    const cut = out[index]
    if (!isCut(cut)) {
      index += 1
      continue
    }
    const [before, after] = [out[index - 1], out[index + 1]]
    const isOccupied = (span) => occupied.has(spanPath(membrane.id, span.id))
    const isParted =
      before &&
      after &&
      before.label === after.label &&
      (before.site === false) === (after.site === false) &&
      !(isOccupied(before) && isOccupied(after))
    if (isParted) {
      const keep = isOccupied(after) ? after : before
      out.splice(index - 1, 3, { ...keep, from: before.from, to: after.to })
      index -= 1
    } else if (before) {
      out.splice(index - 1, 2, { ...before, to: cut.to })
      index -= 1
    } else {
      out.splice(index, 2, { ...after, from: cut.from })
    }
  }
  return out
}

/**
 * The stretch of a membrane's side free on one face, around a point along it: from the end of the dock before it to
 * the start of the dock after it. Given where the membrane is drawn, the mouth of a fold bounds it on the inside face
 * as a dock does (see foldMouths).
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} membraneId
 * @param {string} side
 * @param {'inside'|'outside'} face
 * @param {number} at - 0 to 1 along the side.
 * @param {{width: number, height: number}} [rect] - Where the membrane is drawn.
 * @returns {{from: number, to: number}|null} Null when a dock, or on the inside a fold's mouth, covers the point.
 */
export function freeStretch(pieces, membraneId, side, face, at, rect) {
  const mouths = rect && face === 'inside' ? foldMouths(pieces, membraneId, side, rect) : []
  const docks = pieces
    .flatMap((piece) => piece.docks ?? [])
    .filter((dock) => dock.on === membraneId && dock.side === side && dock.face === face)
    .concat(mouths)
  if (docks.some((dock) => dock.from <= at && at < dock.to)) return null
  const from = Math.max(0, ...docks.filter((dock) => dock.to <= at).map((dock) => dock.to))
  const to = Math.min(1, ...docks.filter((dock) => dock.from > at).map((dock) => dock.from))
  return to > from ? { from, to } : null
}

/**
 * Adds a compartment standing freely: on the canvas, or inside another compartment, at a frame from its corner.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {{parent?: string|null, frame: Object, label?: string}} options
 * @returns {{pieces: Array<Object>, id: string}}
 */
export function addCompartment(pieces, { parent = null, frame, label }) {
  const id = freeId('compartment', taken(pieces))
  const piece = {
    id,
    kind: 'compartment',
    label: label ?? numbered(pieces, 'compartment', 'Compartment'),
    ...(parent && { parent }),
    frame: wholeFrame(frame),
  }
  return { pieces: [...writtenPieces(pieces), piece], id }
}

/**
 * Adds a compartment docked to a stretch of a membrane's side: inside it (as a microdomain is, in the membrane's
 * bulk, or among what it encloses where it has none), or outside it (as a fluid beside a cell is). The stretch becomes
 * a span of its own, the protein site between the compartment and what lies across the membrane.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {{membrane: string, side: string, face: 'inside'|'outside', from: number, to: number, label?: string}} options
 * @returns {{pieces: Array<Object>, id: string}}
 */
export function dockCompartment(pieces, { membrane: membraneId, side, face, from, to, label }) {
  const topology = topologyOf(pieces)
  const raw = writtenPieces(pieces)
  const membrane = raw.find((piece) => piece.id === membraneId)
  const validated = pieces.find((piece) => piece.id === membraneId)
  const id = freeId(face === 'inside' ? 'microdomain' : 'compartment', taken(pieces))
  const name =
    label ??
    (face === 'inside'
      ? numbered(pieces, 'compartment', 'Microdomain')
      : numbered(pieces, 'compartment', 'Compartment'))
  const bulk = topology.bulkOf(membraneId)
  const dock = dockOnto(membrane, validated, { side, face, from, to }, id, name, bulk)
  const parent = dockedParentOf(membrane, face, bulk)
  const piece = {
    id,
    kind: 'compartment',
    label: name,
    ...(parent && { parent }),
    docks: [dock],
  }
  return { pieces: [...raw, piece], id }
}

/**
 * Where a compartment docked to a membrane stands: inside, in the membrane's bulk; outside, or inside one with no bulk
 * (as one of what the membrane encloses), where the membrane stands.
 *
 * @param {Object} membrane
 * @param {'inside'|'outside'} face
 * @param {string|null} bulk - The membrane's bulk.
 * @returns {string|null} The compartment it stands in; null for the view.
 */
export function dockedParentOf(membrane, face, bulk) {
  return (face === 'inside' && bulk) || membrane.parent || null
}

/**
 * Docks a compartment to a stretch of a membrane's side: one inside a membrane with no bulk joins what the membrane
 * encloses, and the stretch becomes a span of its own (see cutStretch). Where the compartment stands is the caller's
 * to set (see dockedParentOf).
 *
 * @param {Object} membrane - Raw, changed in place.
 * @param {Object} validated - The same membrane, validated.
 * @param {{side: string, face: string, from: number, to: number}} stretch
 * @param {string} id - The compartment.
 * @param {string} label - Its name, for the span.
 * @param {string|null} bulk - The membrane's bulk.
 * @returns {Object} The dock, as a template writes it.
 */
export function dockOnto(membrane, validated, { side, face, from, to }, id, label, bulk) {
  if (face === 'inside' && !bulk) membrane.encloses.push(id)
  cutStretch(membrane, validated, side, from, to, id, label)
  return { on: membrane.id, side, face, ...(from > 0 && { from }), ...(to < 1 && { to }) }
}

/**
 * Makes the stretch of a membrane's side a compartment is docked to a span of its own: the protein site between that
 * compartment and what lies across the membrane.
 *
 * @param {Object} membrane - The copy, to change.
 * @param {Object} validated - The same membrane, validated, whose spans know where each starts.
 * @param {string} side
 * @param {number} from
 * @param {number} to
 * @param {string} compartmentId - What the span's id is made from.
 * @param {string} name - The compartment's name, in the span's.
 */
export function cutStretch(membrane, validated, side, from, to, compartmentId, name) {
  const ids = new Set(
    Object.values(membrane.sides)
      .flat()
      .map((span) => span.id),
  )
  const stretch = { id: freeId(compartmentId, ids), label: `${membrane.label} (${name})`, made: true }
  membrane.sides = Object.fromEntries(
    SIDES.map((each) => [
      each,
      // The validated spans know where each starts; the copy's are as written.
      each === side ? writtenSpans(splitSpans(validated.sides[each], from, to, stretch, ids)) : membrane.sides[each],
    ]),
  )
}

/** Whether a dock is to the same membrane side, or fold, as another. */
const sameTarget = (a, b) => a.on === b.on && (a.side ?? null) === (b.side ?? null)

/**
 * Docks a compartment already docked somewhere to one more membrane side, or fold, as one lying between the two
 * does: a dyadic cleft between a T-tubule and the junctional SR, say. A stretch of a side becomes a protein site of its
 * own, as a first dock's does; a fold's walls are its site already.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated.
 * @param {string} compartmentId
 * @param {{on: string, side?: string, face: 'inside'|'outside', from?: number, to?: number}} dock
 * @returns {{pieces: Array<Object>|null, id: string|null, error?: string}} Raw, for validatePieces.
 */
export function addDock(pieces, compartmentId, dock) {
  const compartment = pieces.find((piece) => piece.id === compartmentId)
  if (compartment?.kind !== 'compartment' || !compartment.docks?.length) {
    return fail('Only a compartment against a membrane can be docked to another.')
  }
  if (compartment.docks.length >= LIMITS.docks) {
    return fail(`A compartment can be against at most ${LIMITS.docks} membranes or folds.`)
  }
  if (compartment.docks.some((each) => sameTarget(each, dock))) {
    return fail(`${compartment.label} is against that already.`)
  }
  const raw = writtenPieces(pieces)
  const target = raw.find((piece) => piece.id === dock.on)
  if (target?.kind !== 'membrane' && target?.kind !== 'fold') {
    return fail('It can only be docked to a membrane’s side or a fold.')
  }
  const from = dock.from ?? 0
  const to = dock.to ?? 1
  const added = {
    on: dock.on,
    ...(target.kind === 'membrane' && { side: dock.side }),
    face: dock.face,
    ...(target.kind === 'membrane' && from > 0 && { from }),
    ...(target.kind === 'membrane' && to < 1 && { to }),
  }
  raw.find((piece) => piece.id === compartmentId).docks.push(added)
  if (target.kind === 'membrane') {
    const validated = pieces.find((piece) => piece.id === dock.on)
    cutStretch(target, validated, dock.side, from, to, compartmentId, compartment.label)
  }
  return { pieces: raw, id: compartmentId }
}

/**
 * Takes one of a compartment's docks away, leaving it against the rest. The span its stretch was cut into stays, a
 * protein site still.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} compartmentId
 * @param {number} index - Which of its docks.
 * @returns {Array<Object>|null} Null for its only dock, or one it hasn't.
 */
export function removeDock(pieces, compartmentId, index) {
  const raw = writtenPieces(pieces)
  const compartment = raw.find((piece) => piece.id === compartmentId)
  if (!compartment?.docks || compartment.docks.length < 2 || !compartment.docks[index]) return null
  compartment.docks.splice(index, 1)
  rehomeLumens(raw)
  return raw
}

/**
 * Docks a new compartment in a fold's lumen, out from its walls, as a T-tubule's lumen is: standing in the compartment
 * docked out from the side the fold dips in from, in its colour, where there is one; else where the fold's membrane
 * stands. The fold's walls are its site already.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated.
 * @param {{fold: string, label?: string}} options
 * @returns {{pieces: Array<Object>|null, id: string|null, error?: string}} Raw, for validatePieces.
 */
export function dockInLumen(pieces, { fold: foldId, label }) {
  const fold = pieces.find((piece) => piece.id === foldId)
  if (fold?.kind !== 'fold') return fail('Only a fold has a lumen to fill.')
  if (pieces.some((piece) => (piece.docks ?? []).some((dock) => dock.on === foldId && dock.face === 'outside'))) {
    return fail(`${fold.label}’s lumen is filled already.`)
  }
  const [beside, outside] = lumenParents(pieces, foldId)
  const parent = outside ?? beside
  const tone = outside && pieces.find((piece) => piece.id === outside).tone
  const id = freeId('lumen', taken(pieces))
  const piece = {
    id,
    kind: 'compartment',
    label: label ?? numbered(pieces, 'compartment', 'Lumen'),
    ...(parent && { parent }),
    ...(tone && { tone }),
    docks: [{ on: foldId, face: 'outside' }],
  }
  return { pieces: [...writtenPieces(pieces), piece], id }
}

/**
 * Gives each fold's lumen (see isLumen) that stands where it no longer may, as one in a compartment no longer docked
 * out from the side its fold dips in from does, the place its fold's membrane stands in (see lumenParents).
 *
 * @param {Array<Object>} raw - Changed in place.
 * @returns {Array<Object>} The same.
 */
export function rehomeLumens(raw) {
  const byId = new Map(raw.map((piece) => [piece.id, piece]))
  for (const piece of raw) {
    if (piece.kind !== 'compartment' || !isLumen(piece, byId)) continue
    const parents = lumenParents(raw, piece.docks[0].on)
    if (!parents.length || parents.includes(piece.parent ?? null)) continue
    if (parents[0]) piece.parent = parents[0]
    else delete piece.parent
  }
  return raw
}

/**
 * Encloses a compartment, and every compartment joined to it by tubes that stands with it, in a membrane (see
 * tubeGroupOf). One compartment fills the membrane as its bulk; of several, each is docked inside along the sides of
 * the box round them that it meets, so each stretch of membrane meets one of them. Several in a row meet the top and
 * bottom, and the ends the left and right, though they stand a little unlevel; so a column, turned (see lineOf).
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} compartmentId
 * @param {Map<string, Object>} rects - Where each piece is drawn now (see layoutPieces).
 * @returns {{pieces: Array<Object>|null, id: string|null, error?: string}}
 */
export function encloseCompartment(pieces, compartmentId, rects) {
  const topology = topologyOf(pieces)
  const group = topology.tubeGroupOf(compartmentId)
  if (!group.length) return fail('It is enclosed by a membrane already.')
  const raw = writtenPieces(pieces)
  const byId = new Map(raw.map((piece) => [piece.id, piece]))
  const first = byId.get(compartmentId)
  if (group.some((id) => byId.get(id).docks?.length)) {
    return fail('A compartment docked to a membrane can’t be enclosed by another.')
  }
  // Where each is, from the corner of what it stands in.
  const corner = first.parent ? rects.get(first.parent) : { x: 0, y: 0 }
  const frameOf = (id) => {
    const rect = rects.get(id)
    return byId.get(id).frame ?? (rect && { ...rect, x: rect.x - corner.x, y: rect.y - corner.y })
  }
  const frames = new Map(group.map((id) => [id, frameOf(id)]))
  if ([...frames.values()].some((frame) => !frame)) return fail('It has no place yet.')
  const box = boxOf([...frames.values()])
  const [left, top, right, bottom] = [box.x, box.y, rightOf(box), bottomOf(box)]
  const id = freeId(`${compartmentId}-membrane`, taken(pieces))
  const membrane = {
    id,
    kind: 'membrane',
    label: 'Membrane',
    ...(first.parent && { parent: first.parent }),
    encloses: group,
    frame: wholeFrame(box),
  }
  if (group.length > 1) {
    // Each docked along the stretches of the box's sides it meets.
    const sides = Object.fromEntries(SIDES.map((side) => [side, []]))
    let loose = 0
    // In a row, each meets the top and bottom, the first the left and the last the right, however unlevel they stand;
    // so in a column, turned. Else each meets the sides it is within a pixel or two of.
    const line = lineOf(group.map((member) => frames.get(member)))
    const lineMeets = (index) => {
      const at = line.order.indexOf(index)
      const [first, last] = [at === 0, at === line.order.length - 1]
      return line.along === 'row'
        ? { top: true, bottom: true, left: first, right: last }
        : { left: true, right: true, top: first, bottom: last }
    }
    for (const [index, member] of group.entries()) {
      const frame = frames.get(member)
      const piece = byId.get(member)
      const meets = line
        ? lineMeets(index)
        : {
            top: Math.abs(frame.y - top) <= MEETS,
            bottom: Math.abs(frame.y + frame.height - bottom) <= MEETS,
            left: Math.abs(frame.x - left) <= MEETS,
            right: Math.abs(frame.x + frame.width - right) <= MEETS,
          }
      const along = (side) =>
        isAcross(side)
          ? [(frame.x - left) / box.width, (frame.x + frame.width - left) / box.width]
          : [(frame.y - top) / box.height, (frame.y + frame.height - top) / box.height]
      const docks = SIDES.filter((side) => meets[side]).map((side) => {
        const [from, to] = along(side).map((value) => clamp(fraction(value), 0, 1))
        const dock = { on: id, side, face: 'inside', from, to }
        sides[side].push({ from, to, member: piece, dock })
        return dock
      })
      if (docks.length) piece.docks = docks
      else loose++
      delete piece.frame
    }
    if (loose > 1)
      return fail('Only one of them may meet none of the sides: lay them out so the rest each reach a side.')
    // With none filling it, the stretches between them go to the nearer, and the ends of each side to the first and
    // last along it, so every stretch of membrane meets one of them.
    if (!loose) {
      for (const side of SIDES) {
        const docked = sides[side].sort((a, b) => a.from - b.from)
        docked.forEach((entry, index) => {
          const next = docked[index + 1]
          if (next && next.from > entry.to)
            entry.to = next.from = fraction((entry.to + next.from) / 2)
        })
        if (docked.length) {
          docked[0].from = 0
          docked.at(-1).to = 1
        }
        for (const entry of docked) Object.assign(entry.dock, { from: entry.from, to: entry.to })
      }
    }
    // A dock along a whole side leaves its stretch unsaid.
    for (const member of group) {
      for (const dock of byId.get(member).docks ?? []) setStretch(dock, dock.from, dock.to)
    }
    // Each side's spans: a stretch per compartment docked there, and whatever is left between.
    membrane.sides = Object.fromEntries(
      SIDES.map((side) => {
        const ids = new Set()
        const next = (base) => {
          const spanId = freeId(base.slice(0, 32), ids)
          ids.add(spanId)
          return spanId
        }
        const spans = []
        let at = 0
        for (const { from, to, member } of sides[side].sort((a, b) => a.from - b.from)) {
          if (from > at) spans.push({ id: next(side), label: `Membrane (${side})`, from: at, to: from, made: true })
          spans.push({ id: next(`${member.id}-${side}`), label: `${member.label} membrane`, from, to, made: true })
          at = to
        }
        if (at < 1) spans.push({ id: next(side), label: `Membrane (${side})`, from: at, to: 1, made: true })
        return [side, writtenSpans(spans)]
      }),
    )
  } else delete first.frame
  const next = [...raw, membrane]
  // A flow between two of them is now an open channel within one cell.
  refluxTubes(next, new Set(group), { keepBends: true })
  return { pieces: next, id }
}

/**
 * Whether a tube between two compartments would join two cells: each within a membrane of its own, as deep as the
 * other. Such a tube is a gap junction or a bridge, which only the user can say.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {[string, string]} ends
 * @returns {boolean}
 */
export function joinsTwoCells(pieces, ends) {
  const topology = topologyOf(pieces)
  const [a, b] = ends.map((end) => topology.enclosureOf(end))
  return !!a && !!b && a !== b && topology.depthOf(ends[0]) === topology.depthOf(ends[1])
}

/** What a tube carries, by what it joins: two spaces of one cell, an open channel; two cells, a gap junction. */
export function fluxBetween(pieces, ends) {
  const topology = topologyOf(pieces)
  const [a, b] = ends.map((end) => topology.enclosureOf(end))
  if (a && a === b) return 'bridge'
  return joinsTwoCells(pieces, ends) ? 'junction' : 'flow'
}

const TUBE_NAMES = Object.freeze({ junction: 'Gap junction', bridge: 'Bridge' })

/** What a new tube carrying a flux is called, numbered past the first. */
export const tubeName = (pieces, flux) => numbered(pieces, 'tube', TUBE_NAMES[flux] ?? 'Tube')

/** Whether a tube still has the name it was given for what it carries, as no one has named it. */
export const isDefaultTubeName = (label, flux) =>
  new RegExp(`^${TUBE_NAMES[flux] ?? 'Tube'}( \\d+)?$`).test(String(label ?? ''))

/**
 * Gives the tubes to some compartments what they carry now: as a tube added between its ends would, but for a
 * diffusion, and a gap junction or bridge that still joins two cells, which the user chose. A tube renamed by no one
 * is named for what it carries. Their bends go, as the tubes' ends were moved, unless `keepBends`.
 *
 * @param {Array<Object>} raw - Changed in place.
 * @param {Set<string>} ids - The compartments whose tubes are worked out again.
 * @param {{keepBends?: boolean}} [options]
 */
export function refluxTubes(raw, ids, { keepBends = false } = {}) {
  for (const tube of raw) {
    if (tube.kind !== 'tube' || !tube.ends.some((end) => ids.has(end))) continue
    if (!keepBends) delete tube.bends
    if (tube.flux === 'diffusion') continue
    if ((tube.flux === 'junction' || tube.flux === 'bridge') && joinsTwoCells(raw, tube.ends)) continue
    const was = tube.flux
    tube.flux = fluxBetween(raw, tube.ends)
    if (tube.flux !== was && isDefaultTubeName(tube.label, was)) {
      tube.label = tubeName(
        raw.filter((each) => each !== tube),
        tube.flux,
      )
    }
  }
}

/**
 * Adds a tube between two compartments: an open channel between two spaces within one membrane, a gap junction
 * between two cells unless `flux` makes it a bridge, else a flow.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {[string, string]} ends - Upstream first.
 * @param {string} [flux] - What it carries, where the user chose; else worked out from what it joins.
 * @returns {{pieces: Array<Object>, id: string}}
 */
export function addTube(pieces, ends, flux = fluxBetween(pieces, ends)) {
  const id = freeId('tube', taken(pieces))
  const label = tubeName(pieces, flux)
  return { pieces: [...writtenPieces(pieces), { id, kind: 'tube', label, ends: [...ends], flux }], id }
}

/**
 * Whether a side of a membrane has a fold already. A side takes one fold: a second is refused where one is added (see
 * addFold), though pieces read with more, from a file, are drawn as they are.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} membrane - The membrane's id.
 * @param {string} side
 * @returns {boolean}
 */
export const hasFoldOn = (pieces, membrane, side) =>
  pieces.some((piece) => piece.kind === 'fold' && piece.membrane === membrane && piece.side === side)

/**
 * Adds a fold to a membrane, dipping in from one side at a point along it. A side that has a fold takes no other.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {{membrane: string, side: string, at: number}} options
 * @returns {{pieces: Array<Object>|null, id: string|null, error?: string}}
 */
export function addFold(pieces, { membrane, side, at }) {
  const membranePiece = pieces.find((piece) => piece.id === membrane)
  if (!membranePiece?.sides) return fail('Only a membrane can take a fold.')
  if (hasFoldOn(pieces, membrane, side)) {
    return fail(`${membranePiece.label ?? 'It'} has a fold on that side already.`)
  }
  const ids = taken(pieces)
  for (const span of Object.values(membranePiece.sides).flat()) ids.add(span.id)
  const id = freeId('fold', ids)
  const label = numbered(pieces, 'fold', 'Fold')
  return {
    pieces: [...writtenPieces(pieces), { id, kind: 'fold', label, membrane, side, at: fraction(at) }],
    id,
  }
}

/**
 * Adds a process zone within a compartment, in a row with its others.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} compartment
 * @returns {{pieces: Array<Object>, id: string}}
 */
export function addZone(pieces, compartment) {
  const id = freeId('zone', taken(pieces))
  const label = numbered(pieces, 'zone', ZONE_LABEL)
  return { pieces: [...writtenPieces(pieces), { id, kind: 'zone', label, compartment }], id }
}

/**
 * Adds an image on the canvas: a picture to look at, drawn by its frame and nothing more.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {{image?: string, frame: {x: number, y: number, width: number, height: number}, label?: string}} what - Its
 *   picture's id in the image store (none: a placeholder, to choose one later), and where it is drawn on the canvas.
 * @returns {{pieces: Array<Object>, id: string}}
 */
export function addImage(pieces, { image, frame, label }) {
  const id = freeId('image', taken(pieces))
  const name = label?.trim() ? label.trim().slice(0, LIMITS.label) : numbered(pieces, 'image', IMAGE_LABEL)
  const clamped = {
    x: clamp(frame.x, LIMITS.at.min, LIMITS.at.max),
    y: clamp(frame.y, LIMITS.at.min, LIMITS.at.max),
    width: clamp(frame.width, LIMITS.size.min, LIMITS.size.max),
    height: clamp(frame.height, LIMITS.size.min, LIMITS.size.max),
  }
  return {
    pieces: [...writtenPieces(pieces), { id, kind: 'image', label: name, frame: wholeFrame(clamped), ...(image && { image }) }],
    id,
  }
}

/**
 * Sets how solid an image is drawn: 1 is solid.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {number} opacity
 * @returns {Array<Object>|null} Null for no such image.
 */
export function setImageOpacity(pieces, id, opacity) {
  const raw = writtenPieces(pieces)
  const piece = raw.find((each) => each.id === id && each.kind === 'image')
  if (!piece) return null
  if (opacity >= 1) delete piece.opacity
  else piece.opacity = Math.round(opacity * 100) / 100
  return raw
}

/**
 * Sets the colour a compartment is drawn in.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {string} tone - One of TONES.
 * @returns {Array<Object>|null} Null for no such compartment, or no such tone.
 */
export function setTone(pieces, id, tone) {
  if (!TONES.includes(tone)) return null
  const raw = writtenPieces(pieces)
  const piece = raw.find((each) => each.id === id && each.kind === 'compartment')
  if (!piece) return null
  piece.tone = tone
  return raw
}

/**
 * Gives an image a picture, or another one, as wide as it was and as tall as the new picture's shape makes it.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {string} image - The picture's id in the image store.
 * @param {{width: number, height: number}} size - The picture's own size, for its shape.
 * @returns {Array<Object>|null} Null for no such image.
 */
export function replaceImage(pieces, id, image, size) {
  const raw = writtenPieces(pieces)
  const piece = raw.find((each) => each.id === id && each.kind === 'image')
  if (!piece) return null
  piece.image = image
  // A picture takes the place of a skin.
  delete piece.skin
  const height = (piece.frame.width * size.height) / size.width
  piece.frame.height = Math.round(clamp(height, LIMITS.size.min, LIMITS.size.max))
  return raw
}

/**
 * Renames a piece, or a stretch of a membrane.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} path - A piece's id, or '<membrane>.<span>'.
 * @param {string} label - Not blank.
 * @returns {Array<Object>|null} Null when there is no such piece or stretch, or the label is blank.
 */
export function relabelPiece(pieces, path, label) {
  const name = String(label ?? '').trim()
  if (!name) return null
  const { id, span: spanId } = parseSpanPath(path)
  const raw = writtenPieces(pieces)
  const piece = raw.find((each) => each.id === id)
  if (!piece) return null
  if (spanId === undefined) {
    piece.label = name
    return raw
  }
  for (const side of SIDES) {
    const spans = piece.sides?.[side]
    const span = spans?.find((each) => each.id === spanId)
    if (!span) continue
    span.label = name
    // Named by the user now, so not to be joined up with its neighbours.
    delete span.made
    piece.sides[side] = writtenSpans(spans)
    return raw
  }
  return null
}

/**
 * Lets a stretch of a membrane's side, or a fold's walls, take proteins, or not: one that doesn't offers no drop site
 * and shows no slot (`site: false`). One with proteins on it is left taking them: they would be left on no site.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated.
 * @param {string} path - '<membrane>.<span>', or a fold's id.
 * @param {boolean} on - Whether it takes proteins.
 * @param {Set<string>} [occupied] - The site paths with a module on them.
 * @returns {{pieces: Array<Object>|null, id: null, error?: string}} Raw, for validatePieces; no pieces where there
 *   is no such stretch or fold, it is so already, or it has proteins on it (with why).
 */
export function setSpanSite(pieces, path, on, occupied = new Set()) {
  const { id, span: spanId } = parseSpanPath(path)
  const raw = writtenPieces(pieces)
  const piece = raw.find((each) => each.id === id)
  const target =
    spanId === undefined
      ? piece?.kind === 'fold' && piece
      : piece?.kind === 'membrane' &&
        SIDES.flatMap((side) => piece.sides?.[side] ?? []).find((span) => span.id === spanId)
  if (!target || (target.site !== false) === on) return { pieces: null, id: null }
  if (!on && occupied.has(path)) return fail(`${target.label} has proteins on it. Move them off it, or remove them, first.`)
  if (on) delete target.site
  else target.site = false
  return { pieces: raw, id: null }
}

/**
 * Draws a membrane, compartment, tube or image with a skin, or plain. An image given a skin loses its picture.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {string} id
 * @param {{ref: string, mode?: string, opacity?: number}|null} skin - Null for none.
 * @returns {Array<Object>|null} Null when there is no such membrane, compartment, tube or image.
 */
export function skinPiece(pieces, id, skin) {
  const raw = writtenPieces(pieces)
  const piece = raw.find((each) => each.id === id && ['membrane', 'compartment', 'tube', 'image'].includes(each.kind))
  if (!piece) return null
  if (skin) piece.skin = { ...skin }
  else delete piece.skin
  // An image shows a skin in place of its picture, never both.
  if (piece.kind === 'image' && skin && skin.ref !== NO_SKIN) {
    delete piece.image
    delete piece.opacity
  }
  return raw
}

/**
 * What goes with the pieces removed: what stands in them, the tubes to them, the zones in them, the folds on them,
 * the compartments docked to them, and a membrane once all it encloses has gone; each in turn, until nothing more
 * depends on what goes.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {Iterable<string>} ids
 * @returns {Set<string>} The ids that go, those asked for among them.
 */
export function removedWith(pieces, ids) {
  const going = new Set(ids)
  const byId = new Map(pieces.map((piece) => [piece.id, piece]))
  // A compartment a membrane encloses, docked inside it (a segment of a cell with no single inside), stays when the
  // membrane goes, as the compartment it encloses does.
  const enclosedBy = (on, id) => byId.get(on)?.kind === 'membrane' && byId.get(on).encloses.includes(id)
  // A fold's lumen stays while its fold does, though what it stands in goes: it stands where the fold's membrane does.
  const dependsOnGoing = (piece) =>
    (going.has(piece.parent) && !isLumen(piece, byId)) ||
    (piece.kind === 'tube' && piece.ends.some((end) => going.has(end))) ||
    (isWithinPiece(piece) && going.has(piece.compartment)) ||
    (piece.kind === 'fold' && going.has(piece.membrane)) ||
    (piece.docks ?? []).some((dock) => going.has(dock.on) && !enclosedBy(dock.on, piece.id)) ||
    (piece.kind === 'membrane' && piece.encloses.every((id) => going.has(id)))
  for (let grew = true; grew;) {
    grew = false
    for (const piece of pieces) {
      if (going.has(piece.id) || !dependsOnGoing(piece)) continue
      going.add(piece.id)
      grew = true
    }
  }
  return going
}

/**
 * Removes pieces, and what goes with them (see removedWith). A membrane removed on its own leaves what it enclosed
 * standing where it was, its inside a compartment of its own the membrane's size, and each compartment docked inside
 * it standing where it was drawn; the tubes to what it enclosed carry what a tube added between their ends would.
 *
 * @param {ReadonlyArray<Object>} pieces
 * @param {Iterable<string>} ids
 * @param {{rects?: Map<string, Object>}} [options] - Where each piece is drawn, for those left standing.
 * @returns {{pieces: Array<Object>, removed: Set<string>}}
 */
export function removePieces(pieces, ids, { rects } = {}) {
  const removed = removedWith(pieces, ids)
  const topology = topologyOf(pieces)
  const raw = writtenPieces(pieces).filter((piece) => !removed.has(piece.id))
  for (const piece of raw) {
    if (piece.kind === 'membrane') piece.encloses = piece.encloses.filter((id) => !removed.has(id))
  }
  // A bulk whose membrane goes keeps the place the membrane had.
  for (const membrane of pieces.filter((piece) => piece.kind === 'membrane' && removed.has(piece.id))) {
    const bulk = raw.find((piece) => piece.id === topology.bulkOf(membrane.id))
    if (bulk && !bulk.frame && membrane.frame) bulk.frame = { ...membrane.frame }
  }
  // What a membrane that goes enclosed is in no cell of its own any more: its tubes carry what they now would.
  const freed = new Set(
    pieces.filter((piece) => piece.kind === 'membrane' && removed.has(piece.id)).flatMap((piece) => piece.encloses),
  )
  for (const piece of raw) {
    const docks = piece.docks?.filter((dock) => !removed.has(dock.on))
    if (!docks || docks.length === piece.docks.length) continue
    if (docks.length) {
      piece.docks = docks
      continue
    }
    const membrane = pieces.find((each) => each.id === piece.docks[0].on)
    delete piece.docks
    const rect = rects?.get(piece.id)
    if (rect) piece.frame = wholeFrame(rect)
    if (membrane?.parent) piece.parent = membrane.parent
    freed.add(piece.id)
  }
  refluxTubes(raw, freed, { keepBends: true })
  for (const membrane of raw.filter((piece) => piece.kind === 'membrane')) {
    const was = pieces.find((piece) => piece.id === membrane.id).encloses
    if (membrane.encloses.length !== 1 || was.length === 1) continue
    const inside = raw.find((piece) => piece.id === membrane.encloses[0])
    const docks = inside?.docks?.filter((dock) => !(dock.on === membrane.id && dock.face === 'inside'))
    if (!docks) continue
    if (docks.length) inside.docks = docks
    else delete inside.docks
  }
  rehomeLumens(raw)

  return { pieces: raw, removed }
}
