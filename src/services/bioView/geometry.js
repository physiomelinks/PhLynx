/**
 * Geometry of the physiological view. A cell is a rounded rectangle whose outline is its membrane, and its
 * shape (shape.js) puts each facet of the membrane along one edge. The default shape is the epithelial cell:
 * the top edge is the apical facet, the bottom edge the basolateral facet, and the left and right edges are
 * the lateral facet's two sides. Membrane proteins sit in slots along a facet, centred on the outline. A drop
 * prompt sits on each protein, and one spare past the last is somewhere to drop the next.
 */

import { Position } from '@vue-flow/core'

import { CELL_RADIUS, FACET_INSET, SYMBOL_WIDTH, LABEL_GAP, MIN_CELL, SLOT_PITCH, proteinLabelWidth } from './metrics.js'
import { EPITHELIAL_SHAPE, facetById } from './shape.js'
import { LEAST_SHARE } from './pieces/constants.js'

/** How rounded a cell's corners are drawn: CELL_RADIUS, or less where the cell is too small for it. */
export const cornerRadius = (width, height) => Math.max(0, Math.min(CELL_RADIUS, width / 2, height / 2))

/**
 * Where each edge of a cell points, which way a protein on it is turned, and the axis its slots run along.
 */
const EDGES = Object.freeze({
  top: Object.freeze({ outward: Position.Top, rotation: 0, axis: 'x' }),
  bottom: Object.freeze({ outward: Position.Bottom, rotation: 180, axis: 'x' }),
  left: Object.freeze({ outward: Position.Left, rotation: -90, axis: 'y' }),
  right: Object.freeze({ outward: Position.Right, rotation: 90, axis: 'y' }),
})

/** The narrowest a protein's name is drawn: a spare slot's, which has none, counts as that too. */
const NARROWEST = proteinLabelWidth()

/**
 * The distance between two neighbouring slots along a top or bottom edge: SLOT_PITCH, or more, so their names,
 * centred under them, keep LABEL_GAP apart.
 *
 * @param {number} [a] - One name's width (see proteinLabelWidth).
 * @param {number} [b] - The other's.
 * @returns {number}
 */
export function pitchBetween(a = NARROWEST, b = NARROWEST) {
  return Math.max(SLOT_PITCH, (a + b) / 2 + LABEL_GAP)
}

/**
 * The distance from each slot to the next in a row.
 *
 * @param {number} count - Slots in the row.
 * @param {number[]} [widths] - Each slot's name width, in order: none along a side edge, where names don't meet.
 * @returns {number[]} count - 1 of them.
 */
function rowPitches(count, widths) {
  return Array.from({ length: Math.max(0, count - 1) }, (_, i) =>
    widths ? pitchBetween(widths[i], widths[i + 1]) : SLOT_PITCH
  )
}

/**
 * Spreads slot centres along a line, centred on its middle.
 *
 * @param {number} start
 * @param {number} end
 * @param {number} count
 * @param {number[]} [widths] - As for rowPitches.
 * @returns {number[]}
 */
function spread(start, end, count, widths) {
  const pitches = rowPitches(count, widths)
  let at = (start + end) / 2 - pitches.reduce((total, pitch) => total + pitch, 0) / 2
  return Array.from({ length: count }, (_, i) => (i ? (at += pitches[i - 1]) : at))
}

/**
 * @param {Object} shape
 * @param {string} part - A facet id.
 * @returns {Object} The EDGES entry of that facet's edge.
 */
function edgeOf(shape, part, facet = facetById(shape, part)) {
  const name = facet?.edge
  if (!EDGES[name]) throw new Error(`The cell has no facet "${part}".`)
  return { name, ...EDGES[name] }
}

/**
 * A fold's measures: how wide its lumen is between the outlines of its two walls; how deep it is unless its
 * template or its proteins ask for more; how far it stands in from the corner at the far end of its side; how far
 * down its walls the first protein sits; and how far the proteins along its side keep from its mouth.
 */
export const FOLD = Object.freeze({ width: 76, depth: 160, margin: 24, lead: 30, clearance: 44 })

/** The side a protein on each wall of a fold faces as one on that side of a cell does: out, into the fold's lumen. */
const FOLD_WALLS = Object.freeze({
  top: { low: 'right', high: 'left' },
  bottom: { low: 'right', high: 'left' },
  left: { low: 'bottom', high: 'top' },
  right: { low: 'bottom', high: 'top' },
})

/**
 * How deep a fold must be for its proteins: a row down each wall, or down the one facing an organelle, and a
 * spare slot.
 *
 * @param {number} count - Proteins on it.
 * @param {{lead?: number, facing?: boolean}} [fold] - As withFolds draws it.
 * @returns {number}
 */
export function foldDepthFor(count, { lead = FOLD.lead, facing = false } = {}) {
  const rows = facing ? count + 1 : Math.ceil((count + 1) / 2)
  return lead + SYMBOL_WIDTH / 2 + (rows - 1) * SLOT_PITCH + SYMBOL_WIDTH / 2 + FOLD.width / 2 + 8
}

/**
 * Gives where a fold is in its cell: how far along its side its middle is (from the side's left or top end), half
 * its lumen's width, and its depth in from the side. It comes in near the far end of its side, clear of the side's
 * own proteins, which are centred on what is left.
 *
 * @param {{width: number, height: number}} rect - The cell.
 * @param {{fold: string, depth?: number, lead?: number, facing?: boolean}} facet - The fold, from the cell's shape.
 * @returns {{edge: string, at: number, half: number, depth: number}}
 */
export function foldPocket(rect, facet) {
  const half = FOLD.width / 2
  const along = EDGES[facet.fold].axis === 'x' ? rect.width : rect.height
  const across = EDGES[facet.fold].axis === 'x' ? rect.height : rect.width
  const depth = Math.min(facet.depth ?? FOLD.depth, Math.max(FOLD.width, across - CELL_RADIUS))
  // Where its piece puts it along the side (`at`, 0 to 1), kept clear of the corners; else near the far end.
  const end = along - CELL_RADIUS - FOLD.margin - half
  const at = Number.isFinite(facet.at) ? Math.min(end, Math.max(CELL_RADIUS + FOLD.margin + half, facet.at * along)) : end
  return { edge: facet.fold, at, half, depth }
}

/**
 * A neck's measures: a cell pinched, as a rod's is at its connecting cilium, to two rounded bodies joined by a bridge, a
 * straight open channel walled by the cell's own membrane. It is drawn as two flat-ended pockets, one in from each of a
 * pair of opposite sides: each turns in round a corner as rounded as the cell's own, runs down one body's end, along
 * the channel's wall and back up the other's. `half` is half the channel's length, between the two bodies' ends; its
 * lumen stays `open` either side of the cell's middle, as a bridge between two cells does.
 */
export const NECK = Object.freeze({ half: 75, open: 28 })

/**
 * Gives where one of a neck's two pockets is in its cell, in a fold's terms (see foldPocket): how far along its side
 * its middle is, kept clear of the corners with its mouth's rounded corners, half its width (the channel's length), and
 * how deep it reaches in, to the channel's wall, leaving the channel open. It is `flat`: its end is the channel's
 * straight wall, and its mouth is rounded (see leafletPath).
 *
 * @param {{width: number, height: number}} rect - The cell.
 * @param {{edge: string, at: number}} neck - The side it is in from, and where along it (0 to 1), as a shape's neck.
 * @returns {{edge: string, at: number, half: number, depth: number, flat: true}}
 */
export function neckPocket(rect, neck) {
  const half = NECK.half
  const along = EDGES[neck.edge].axis === 'x' ? rect.width : rect.height
  const across = EDGES[neck.edge].axis === 'x' ? rect.height : rect.width
  const corners = 2 * CELL_RADIUS + half
  const at = Math.min(along - corners, Math.max(corners, neck.at * along))
  return { edge: neck.edge, at, half, depth: Math.max(CELL_RADIUS, across / 2 - NECK.open), flat: true }
}

/**
 * Gives the closed outline of a flat pocket (see neckPocket), as what lies outside a necked cell there: from its side,
 * in round its mouth's rounded corners, down the two bodies' ends to the channel's wall. Grown by `grow` into the cell
 * (and as far out past the side), as the hole a compartment over it leaves (see pieces' layout), its mouth's corners are
 * as much less rounded, and its inner corners as much more, as the compartment's own are.
 *
 * @param {{x: number, y: number, width: number, height: number}} rect - The cell.
 * @param {{edge: string, at: number, half: number, depth: number}} pocket - From neckPocket.
 * @param {number} [grow=0]
 * @returns {string} An SVG path.
 */
export function notchPath(rect, { edge, at, half, depth }, grow = 0) {
  const r = cornerRadius(rect.width, rect.height)
  const a = Math.max(0, r - grow)
  const c = CHANNEL_CORNER + grow
  const [low, high] = [at - half, at + half]
  const point = (along, inward) => {
    const { x, y } = foldPoint(rect, edge, along, inward)
    return `${x} ${y}`
  }
  // The mouth's corners are rounded the same way as the cell's own, as seen from inside it, and the inner corners the
  // other way: each sense flips where the pocket's own terms are a mirror image of the cell's.
  const out = edge === 'top' || edge === 'right' ? 1 : 0
  return [
    `M ${point(low - r, -grow)}`,
    `L ${point(low - r, grow)}`,
    `A ${a} ${a} 0 0 ${out} ${point(low - grow, r)}`,
    `L ${point(low - grow, depth + grow - c)}`,
    `A ${c} ${c} 0 0 ${1 - out} ${point(low - grow + c, depth + grow)}`,
    `L ${point(high + grow - c, depth + grow)}`,
    `A ${c} ${c} 0 0 ${1 - out} ${point(high + grow, depth + grow - c)}`,
    `L ${point(high + grow, r)}`,
    `A ${a} ${a} 0 0 ${out} ${point(high + r, grow)}`,
    `L ${point(high + r, -grow)}`,
    'Z',
  ].join(' ')
}

/**
 * Turns a place in a fold's own terms, how far along its side and how far in from it, into the cell's.
 *
 * @param {{x: number, y: number, width: number, height: number}} rect - The cell.
 * @param {string} edge - The side the fold dips in from.
 * @param {number} along
 * @param {number} inward
 * @returns {{x: number, y: number}}
 */
export function foldPoint(rect, edge, along, inward) {
  if (edge === 'top') return { x: rect.x + along, y: rect.y + inward }
  if (edge === 'bottom') return { x: rect.x + along, y: rect.y + rect.height - inward }
  if (edge === 'left') return { x: rect.x + inward, y: rect.y + along }
  return { x: rect.x + rect.width - inward, y: rect.y + along }
}

/**
 * Gives the centres of a fold's slots: down its two walls in turn, the wall nearer its side's start first; or, where
 * the fold faces a gap along one wall (`facing`, 'low' or 'high', and `window`, how far in from its mouth the gap's
 * stretch of that wall runs, as the pieces' layout gives them), down that wall alone, centred on that stretch.
 *
 * @param {Object} rect - The cell.
 * @param {Object} facet - The fold.
 * @param {number} count
 * @returns {Array<{x: number, y: number, faces: string}>} faces: the side of a cell a protein there is drawn as on.
 */
function foldSlotPositions(rect, facet, count) {
  const pocket = foldPocket(rect, facet)
  const lead = facet.lead ?? FOLD.lead
  // Beside a gap that lies along one wall, as a cleft does: down that wall alone, spread over the gap's stretch of it.
  if (facet.window && facet.facing) {
    const wall = facet.facing === 'high' ? 'high' : 'low'
    const along = pocket.at + (wall === 'low' ? -pocket.half : pocket.half)
    return spread(...facet.window, count).map((inward) => ({
      ...foldPoint(rect, pocket.edge, along, inward),
      faces: FOLD_WALLS[pocket.edge][wall],
    }))
  }
  return Array.from({ length: count }, (_, order) => {
    // Down the wall facing an organelle alone, where a microdomain lies between the two.
    const wall = !facet.facing && order % 2 ? 'high' : 'low'
    const along = pocket.at + (wall === 'low' ? -pocket.half : pocket.half)
    const inward = lead + SYMBOL_WIDTH / 2 + (facet.facing ? order : Math.floor(order / 2)) * SLOT_PITCH
    return { ...foldPoint(rect, pocket.edge, along, inward), faces: FOLD_WALLS[pocket.edge][wall] }
  })
}

/**
 * How much of a side's length, from its far end, a fold in from it takes from the side's own proteins.
 *
 * @param {Object} shape
 * @param {string} edge
 * @returns {number} 0 for a side with no fold.
 */
function foldReserve(shape, edge) {
  return shape.facets.some((facet) => facet.fold === edge) ? CELL_RADIUS + FOLD.margin + FOLD.width + FOLD.clearance - FACET_INSET : 0
}

/** Whether a facet is a span of a piece's membrane along only part of its side. */
const isPartSpan = (facet) =>
  Number.isFinite(facet?.from) && Number.isFinite(facet?.to) && (facet.from > 0 || facet.to < 1)

/** How much of a side a fold's mouth keeps clear, from its middle each way: its own width and its proteins' room. */
export const FOLD_MOUTH_HALF = FOLD.width / 2 + FOLD.clearance

/**
 * How much of a side a neck's pocket keeps clear, from its middle each way: each body's end is a cell's, its proteins
 * kept as far from it, past its mouth's rounded corner, as from the cell's own corners.
 */
export const NECK_MOUTH_HALF = NECK.half + FACET_INSET

/** Whether a neck pinches a cell in from a side. */
const isNecked = (shape, edge) => !!shape.necks?.some((neck) => neck.edge === edge)

/**
 * The mouths along a side, from its start: of each fold in from it, and of a neck's pocket; each its middle and how
 * much of the side it keeps clear each way.
 *
 * @returns {Array<{at: number, half: number, neck?: number}>} A neck's also says where it is along the side, 0 to 1.
 */
function mouthsAlong(rect, shape, edge) {
  return [
    ...shape.facets
      .filter((facet) => facet.fold === edge)
      .map((fold) => ({ at: foldPocket(rect, fold).at, half: FOLD_MOUTH_HALF })),
    ...(shape.necks ?? [])
      .filter((neck) => neck.edge === edge)
      .map((neck) => ({ at: neckPocket(rect, neck).at, half: NECK_MOUTH_HALF, neck: neck.at })),
  ]
}

/**
 * Where along a folded or necked side a span holds its proteins: the stretch a compartment docked there takes (0 to
 * the side's length), clear of the rounded corners, less the mouth of any fold in from that side, or the pocket of a
 * neck, which leaves the longer part of it either side.
 *
 * @returns {[number, number]} From the side's start.
 */
function foldedStretch(rect, shape, edge, span) {
  const length = edge.axis === 'x' ? rect.width : rect.height
  let low = Math.max(FACET_INSET, (span.from ?? 0) * length)
  let high = Math.min(length - FACET_INSET, (span.to ?? 1) * length)
  for (const { at, half } of mouthsAlong(rect, shape, edge.name)) {
    const [a, b] = [at - half, at + half]
    if (b <= low || a >= high) continue
    if (a - low >= high - b) high = Math.min(high, a)
    else low = Math.max(low, b)
  }
  return [low, Math.max(low, high)]
}

/**
 * Gives the centres of a membrane part's slots. A span facing a gap compartment over only some of its side, as one
 * facing a cleft does, has a `window` (as the pieces' layout gives it): how far along the side, from its start, the
 * gap runs, less its ends' margins. Its slots stay within that too.
 *
 * @param {{x: number, y: number, width: number, height: number}} rect - The cell.
 * @param {string} part - One of the shape's facet ids.
 * @param {number} count - How many slots.
 * @param {Object} [shape=EPITHELIAL_SHAPE]
 * @param {number[]} [widths] - The names' widths in slot order, which space a top or bottom row out.
 * @returns {Array<{x: number, y: number}>}
 */
export function slotPositions(rect, part, count, shape = EPITHELIAL_SHAPE, widths = []) {
  const { x, y, width, height } = rect
  const span = facetById(shape, part)
  if (span?.fold) return foldSlotPositions(rect, span, count).map((slot) => ({ x: slot.x, y: slot.y }))
  const edge = edgeOf(shape, part, span)
  let [low, high] = stretchOf(rect, shape, part, edge, span)
  // Facing a gap that covers only some of its side, as a cleft does, it holds them where the gap is (see the facet's
  // window), and where that leaves them too little room, centred on the gap.
  if (span?.window) [low, high] = [Math.max(low, span.window[0]), Math.min(high, span.window[1])]
  if (edge.axis === 'x') {
    const lineY = edge.name === 'top' ? y : y + height
    return spread(x + low, x + high, count, widths).map((cx) => ({ x: cx, y: lineY }))
  }
  const lineX = edge.name === 'left' ? x : x + width
  return spread(y + low, y + high, count).map((cy) => ({ x: lineX, y: cy }))
}

/**
 * Where along its side a span holds its proteins, from the side's start: the stretch they are spread over.
 *
 * @returns {[number, number]}
 */
function stretchOf(rect, shape, part, edge, span = facetById(shape, part)) {
  const length = edge.axis === 'x' ? rect.width : rect.height
  // A fold in from this side takes its far end.
  const reserve = foldReserve(shape, edge.name)
  // A span along only part of a folded side, as a compartment docked there cuts, takes the stretch the dock does; any
  // span on a side a neck pinches in from keeps its proteins clear of its pocket's mouth.
  if ((reserve && isPartSpan(span)) || isNecked(shape, edge.name)) return foldedStretch(rect, shape, edge, span)
  // Facets that share a side take a stretch of it each, in the order the shape lists them.
  const [from, to] = [FACET_INSET, length - FACET_INSET - reserve]
  // A span of a piece's membrane says which stretch of the side it takes (0 to 1).
  if (Number.isFinite(span?.from) && Number.isFinite(span?.to)) {
    return [from + span.from * (to - from), from + span.to * (to - from)]
  }
  const sharing = shape.facets.filter((facet) => facet.edge === edge.name)
  const each = (to - from) / Math.max(1, sharing.length)
  const index = Math.max(
    0,
    sharing.findIndex((facet) => facet.id === part),
  )
  return [from + index * each, from + (index + 1) * each]
}

/**
 * Gives where a membrane part's drop slots are: one on each protein drawn there, where a drop goes before it,
 * and a spare one pitch past the last (the part's middle while it is empty), where a drop goes last.
 *
 * @param {Object} rect - The cell.
 * @param {string} part - One of the shape's facet ids.
 * @param {number} count - Proteins drawn on that part.
 * @param {Object} [shape=EPITHELIAL_SHAPE]
 * @param {{ spare?: boolean, widths?: number[] }} [options] - spare: false leaves out the spare slot; widths: as
 *   for slotPositions.
 * @returns {Array<{x: number, y: number, order: number, spare: boolean}>} In slot order.
 */
export function facetSlots(rect, part, count, shape = EPITHELIAL_SHAPE, { spare = true, widths = [] } = {}) {
  const slots = slotPositions(rect, part, count, shape, widths).map((slot, order) => ({ ...slot, order, spare: false }))
  if (!spare) return slots
  // A fold's spare is the next place down its walls.
  if (facetById(shape, part)?.fold) {
    return [...slots, { ...slotPositions(rect, part, count + 1, shape)[count], order: count, spare: true }]
  }
  const last = slots.at(-1)
  const step =
    edgeOf(shape, part).axis === 'x' ? { x: pitchBetween(widths[count - 1]), y: 0 } : { x: 0, y: SLOT_PITCH }
  const next = last ? { x: last.x + step.x, y: last.y + step.y } : slotPositions(rect, part, 1, shape)[0]
  return [...slots, { ...next, order: count, spare: true }]
}

/**
 * Places a membrane protein in its slot.
 *
 * @param {Object} rect - The cell.
 * @param {string} part - One of the shape's facet ids.
 * @param {number} order - Its slot.
 * @param {number} count - Proteins on that part.
 * @param {Object} [shape=EPITHELIAL_SHAPE]
 * @param {number[]} [widths] - As for slotPositions.
 * @returns {{x: number, y: number, rotation: number, outward: string}} The centre of its symbol, how far
 *   to turn it, and the side of it facing out of the cell.
 */
export function proteinPlacement(rect, part, order, count, shape = EPITHELIAL_SHAPE, widths = []) {
  const fold = facetById(shape, part)
  if (fold?.fold) {
    const slot = foldSlotPositions(rect, fold, Math.max(count, order + 1))[order]
    const { outward, rotation } = EDGES[slot.faces]
    return { x: slot.x, y: slot.y, rotation, outward }
  }
  const slot = slotPositions(rect, part, Math.max(count, order + 1), shape, widths)[order]
  const { outward, rotation } = edgeOf(shape, part)
  return { x: slot.x, y: slot.y, rotation, outward }
}

/**
 * How long a stretch of a side an empty span needs, its spare's symbol clear of the rounded corners: shorter, and
 * the cell grows until it is that long (see fitCellRect).
 */
export const EMPTY_SPAN = SYMBOL_WIDTH + 2 * CELL_RADIUS

/**
 * Grows a cell so every part of its membrane has room for its proteins and the spare slot past them, whose
 * centre stays clear of the corner insets. Along a top or bottom edge, wide names take more room.
 *
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @param {Object<string, number>} counts - Proteins per part (the shape's facet ids).
 * @param {Object} [shape=EPITHELIAL_SHAPE]
 * @param {Object<string, number[]>} [widths] - The names' widths per part, in slot order.
 * @param {{width: number, height: number}} [least=MIN_CELL] - The smallest it may be, as an organelle's is smaller.
 * @returns {{x: number, y: number, width: number, height: number}} The same corner, at least as big.
 */
export function fitCellRect(rect, counts, shape = EPITHELIAL_SHAPE, widths = {}, least = MIN_CELL) {
  const along = (axis) => shape.facets.filter((facet) => EDGES[facet.edge]?.axis === axis)
  // The proteins' pitches, centred, and the spare's past the last, whose centre stays clear of the inset.
  const row = (facet, axis) => {
    const count = counts[facet.id] ?? 0
    const pitches = rowPitches(count + 1, axis === 'x' ? (widths[facet.id] ?? []) : null)
    const spare = pitches.pop() ?? 0
    const proteins = pitches.reduce((total, pitch) => total + pitch, 0)
    return proteins + spare + Math.max(SLOT_PITCH / 2 + SYMBOL_WIDTH, spare)
  }
  // A span that takes only a stretch of its side needs the whole side long enough for its row to fit that stretch.
  const share = (facet) => (Number.isFinite(facet.from) && Number.isFinite(facet.to) ? Math.max(LEAST_SHARE, facet.to - facet.from) : 1)
  // An empty one with no fold in from its side has its spare in its middle, so it needs only its symbol's room
  // clear of the rounded corners.
  // One along part of a folded side holds its row in its own stretch (see foldedStretch), less a fold's mouth in it;
  // so does any on a necked side, less the part of the neck's pocket in it.
  const partFolded = (facet, axis) => {
    const [low, high] = [facet.from ?? 0, facet.to ?? 1].map((at) => at * (axis === 'x' ? rect.width : rect.height))
    // A fold's mouth may come in anywhere along it. A neck's pocket is where a span ends, as a compartment docked there
    // ends, and takes only half its mouth from it; from one it lies within, all of it.
    const taken = ({ at, half, neck }) => {
      if (neck === undefined) return at - half < high && low < at + half ? 2 * half : 0
      const [from, to] = [facet.from ?? 0, facet.to ?? 1]
      if (neck < from || neck > to) return 0
      return from < neck && neck < to ? 2 * half : half
    }
    const mouth = Math.max(0, ...mouthsAlong(rect, shape, facet.edge).map(taken))
    return (row(facet, axis) + mouth) / share(facet) + 2 * FACET_INSET
  }
  const need = (facet, axis) =>
    (foldReserve(shape, facet.edge) && isPartSpan(facet)) || isNecked(shape, facet.edge)
      ? partFolded(facet, axis)
      : counts[facet.id] || facet.fold || foldReserve(shape, facet.edge)
        ? row(facet, axis) / share(facet) + foldReserve(shape, facet.edge) + 2 * FACET_INSET
        : EMPTY_SPAN / share(facet)
  const length = (axis) => Math.max(0, ...along(axis).map((facet) => need(facet, axis)))
  // A fold needs its side long enough to come in from, and the cell deep enough to hold it and its proteins.
  const folds = (axis) => shape.facets.filter((facet) => facet.fold && EDGES[facet.fold].axis === axis)
  const mouth = (axis) => (folds(axis).length ? 2 * CELL_RADIUS + 2 * FOLD.margin + FOLD.width : 0)
  const reach = (axis) =>
    Math.max(0, ...folds(axis).map((facet) => Math.max(facet.depth ?? FOLD.depth, foldDepthFor(counts[facet.id] ?? 0)) + CELL_RADIUS + 24))
  // A neck needs its sides long enough for a pocket, its mouth's rounded corners and all, clear of the cell's corners,
  // and the cell wide enough across it for the channel and both bodies' straight ends either side of it. Several along
  // a side, a row of bodies, need a pocket each and a body's rounded ends between each and the next.
  const necks = (axis) => (shape.necks ?? []).filter((neck) => EDGES[neck.edge].axis === axis)
  const notch = (axis) => {
    const count = new Set(necks(axis).map((neck) => neck.at)).size
    return count ? 2 * CELL_RADIUS * (count + 1) + count * (2 * FOLD.margin + 2 * NECK.half) : 0
  }
  const waist = (axis) => (necks(axis).length ? 2 * (NECK.open + CELL_RADIUS + MEMBRANE_BAND_HALF) : 0)
  return {
    x: rect.x,
    y: rect.y,
    width: Math.max(rect.width, least.width, length('x'), mouth('x'), reach('y'), notch('x'), waist('y')),
    height: Math.max(rect.height, least.height, length('y'), mouth('y'), reach('x'), notch('y'), waist('x')),
  }
}

/**
 * Gives the SVG path of a rounded rectangle, drawn clockwise from the top-left corner's end.
 *
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @param {number} [radius=CELL_RADIUS]
 * @returns {string}
 */
export function roundedRectPath({ x, y, width, height }, radius = CELL_RADIUS) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  return [
    `M ${x + r} ${y}`,
    `H ${x + width - r}`,
    `A ${r} ${r} 0 0 1 ${x + width} ${y + r}`,
    `V ${y + height - r}`,
    `A ${r} ${r} 0 0 1 ${x + width - r} ${y + height}`,
    `H ${x + r}`,
    `A ${r} ${r} 0 0 1 ${x} ${y + height - r}`,
    `V ${y + r}`,
    `A ${r} ${r} 0 0 1 ${x + r} ${y}`,
    'Z',
  ].join(' ')
}

/** How far each leaflet of a cell's bilayer sits out from (or in from) its outline. */
export const HEAD_OFFSET = 7

/** How far either side of a cell's outline its membrane is selected or dropped on: the bilayer and a little more. */
export const MEMBRANE_BAND_HALF = HEAD_OFFSET + 5

/**
 * Gives how far a point is from a cell's rounded outline, as its bilayer is drawn: negative inside.
 *
 * @param {{x: number, y: number, width: number, height: number}} rect - The cell.
 * @param {{x: number, y: number}} point
 * @param {number} [radius=CELL_RADIUS]
 * @returns {number}
 */
export function leafletDistance({ x, y, width, height }, point, radius = CELL_RADIUS) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  const qx = Math.abs(point.x - (x + width / 2)) - (width / 2 - r)
  const qy = Math.abs(point.y - (y + height / 2)) - (height / 2 - r)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

/**
 * Gives a cell's outline, in the cell's own coordinates, grown by an offset (outward when positive), as
 * its bilayer's leaflets are drawn.
 *
 * @param {number} width - The cell's width.
 * @param {number} height - The cell's height.
 * @param {number} [offset=0]
 * @param {Array<{edge: string, at: number, half: number, depth: number, flat?: boolean}>} [folds] - The cell's
 *   folds, from foldPocket, and a neck's pockets, from neckPocket: the outline dips in round each.
 * @returns {string} An SVG path.
 */
export function leafletPath(width, height, offset = 0, folds = []) {
  const rect = { x: -offset, y: -offset, width: width + 2 * offset, height: height + 2 * offset }
  if (!folds.length) return roundedRectPath(rect, CELL_RADIUS + offset)
  // Round the outline as roundedRectPath goes, with each fold's pocket on the way along its side: down one wall,
  // round its end the other way from a corner, and back up the other. Grown outward, a pocket narrows.
  const r = Math.max(0, Math.min(CELL_RADIUS + offset, rect.width / 2, rect.height / 2))
  // Several along a side, a row of necks' pockets, in the order the outline meets them: it runs the bottom and left
  // sides back towards their start.
  const pocket = (edge) =>
    folds
      .filter((each) => each.edge === edge)
      .sort((a, b) => (edge === 'bottom' || edge === 'left' ? b.at - a.at : a.at - b.at))
      .flatMap((fold) => onePocket(edge, fold))
  const onePocket = (edge, fold) => {
    if (fold.flat) return flatPocket(width, height, offset, fold)
    const half = Math.max(1, fold.half - offset)
    const end = fold.depth - fold.half
    const arc = (x, y) => `A ${half} ${half} 0 0 0 ${x} ${y}`
    if (edge === 'top') return [`H ${fold.at - half}`, `V ${end}`, arc(fold.at + half, end), `V ${-offset}`]
    if (edge === 'right') return [`V ${fold.at - half}`, `H ${width - end}`, arc(width - end, fold.at + half), `H ${width + offset}`]
    if (edge === 'bottom') return [`H ${fold.at + half}`, `V ${height - end}`, arc(fold.at - half, height - end), `V ${height + offset}`]
    return [`V ${fold.at + half}`, `H ${end}`, arc(end, fold.at - half), `H ${-offset}`]
  }
  const { x, y } = rect
  const right = x + rect.width
  const bottom = y + rect.height
  return [
    `M ${x + r} ${y}`,
    ...pocket('top'),
    `H ${right - r}`,
    `A ${r} ${r} 0 0 1 ${right} ${y + r}`,
    ...pocket('right'),
    `V ${bottom - r}`,
    `A ${r} ${r} 0 0 1 ${right - r} ${bottom}`,
    ...pocket('bottom'),
    `H ${x + r}`,
    `A ${r} ${r} 0 0 1 ${x} ${bottom - r}`,
    ...pocket('left'),
    `V ${y + r}`,
    `A ${r} ${r} 0 0 1 ${x + r} ${y}`,
    'Z',
  ].join(' ')
}

/**
 * How rounded the inner corners of a neck's pocket are, where each body's end meets the channel's wall, along the
 * membrane's middle: so the bilayer's outer heads meet there in a point and its inner ones turn round it.
 */
export const CHANNEL_CORNER = HEAD_OFFSET

/**
 * Gives a flat pocket's piece of a cell's outline (see neckPocket), grown by an offset as leafletPath's is, the way the
 * outline goes round its side: in round a corner as rounded as the cell's own, down one body's end, along the
 * channel's wall and back up the other body's end, out round the other corner. Grown outward, it narrows.
 *
 * @returns {string[]} Path commands, on from the side's line.
 */
function flatPocket(width, height, offset, { edge, at, half, depth }) {
  const r = cornerRadius(width, height)
  const a = Math.max(0, r + offset)
  const c = Math.max(0, CHANNEL_CORNER - offset)
  // The outline runs the bottom and left sides back towards their start.
  const back = edge === 'bottom' || edge === 'left'
  const way = back ? -1 : 1
  const [near, far] = back ? [at + half, at - half] : [at - half, at + half]
  const point = (along, inward) => {
    const { x, y } = foldPoint({ x: 0, y: 0, width, height }, edge, along, inward)
    return `${x} ${y}`
  }
  const wall = depth - offset
  // Grown outward as far as the inner corners' rounding, or further, they are square.
  const inner = (to) => (c > 0 ? [`A ${c} ${c} 0 0 0 ${to}`] : [])
  return [
    `L ${point(near - way * r, -offset)}`,
    `A ${a} ${a} 0 0 1 ${point(near + way * offset, r)}`,
    `L ${point(near + way * offset, wall - c)}`,
    ...inner(point(near + way * (offset + c), wall)),
    `L ${point(far - way * (offset + c), wall)}`,
    ...inner(point(far - way * offset, wall - c)),
    `L ${point(far - way * offset, r)}`,
    `A ${a} ${a} 0 0 1 ${point(far + way * r, -offset)}`,
  ]
}

/** How far apart a bilayer's lipids are, along its leaflets. */
export const LIPID_PITCH = 5

/** A lipid's head group's radius; its tails reach TAIL_HALF either side of the membrane's middle, between the heads. */
export const HEAD_RADIUS = 2.25
export const TAIL_HALF = 4.5
/** Half the width of a straight strip of bilayer: room for both rows of heads. */
export const STRIP_HALF = HEAD_OFFSET + HEAD_RADIUS + 1

/**
 * Gives the straight sides of a cell's outline, each as the transform that lays a strip along it: x runs along the
 * side, from 0 to `length`, and y across it. Each length is a whole number of lipids, stretched or squeezed a
 * little to fill its side exactly, so the lipids meet the corners' (see cornerLipids) without a gap or a crowd.
 *
 * A side a fold dips in from is in two pieces, either side of the fold's mouth, and the fold's two walls are strips
 * too.
 *
 * @param {number} width - The cell's width.
 * @param {number} height - The cell's height.
 * @param {Array<{edge: string, at: number, half: number, depth: number}>} [folds] - From foldPocket.
 * @returns {Array<{edge: string, length: number, transform: string}>}
 */
export function leafletSides(width, height, folds = []) {
  const r = cornerRadius(width, height)
  const sides = [
    { edge: 'top', x: r, y: 0, angle: 0, span: width - 2 * r },
    { edge: 'right', x: width, y: r, angle: 90, span: height - 2 * r },
    { edge: 'bottom', x: width - r, y: height, angle: 180, span: width - 2 * r },
    { edge: 'left', x: 0, y: height - r, angle: 270, span: height - 2 * r },
  ]
  // Each strip in its side's own terms: from how far along the side it starts, how far in, how long, and whether it
  // turns in.
  const strips = sides.flatMap((side) => {
    const pockets = foldsAlong(side, folds, width, height)
    if (!pockets.length) return [{ ...side, from: 0 }]
    // The side in pieces between the mouths, a neck's stopping at its mouth's rounded corners (see leafletFoldEnds).
    const pieces = []
    let at = 0
    for (const fold of pockets) {
      const corner = fold.flat ? r : 0
      pieces.push({ ...side, from: at, span: fold.at - fold.half - corner - at })
      at = fold.at + fold.half + corner
    }
    pieces.push({ ...side, from: at, span: side.span - at })
    // Then each pocket's walls.
    const walls = pockets.flatMap((fold) => {
      const [low, high] = [fold.at - fold.half, fold.at + fold.half]
      if (fold.flat) {
        // A neck's pocket: each body's end runs in from past its corner to the channel's wall, which runs along
        // between them.
        const end = { ...side, inward: r, span: fold.depth - r - CHANNEL_CORNER, turned: true }
        return [
          { ...end, from: low },
          { ...end, from: high },
          { ...side, from: low + CHANNEL_CORNER, inward: fold.depth, span: high - low - 2 * CHANNEL_CORNER },
        ]
      }
      const wall = { ...side, span: fold.depth - fold.half, turned: true }
      return [
        { ...wall, from: low },
        { ...wall, from: high },
      ]
    })
    return [...pieces, ...walls]
  })
  return strips
    .filter((strip) => strip.span >= LIPID_PITCH / 2)
    .map(({ edge, x, y, angle, span, from, inward = 0, turned }) => {
      const length = Math.max(1, Math.round(span / LIPID_PITCH)) * LIPID_PITCH
      const within = `${from || inward ? ` translate(${from} ${inward})` : ''}${turned ? ' rotate(90)' : ''}`
      const place = `translate(${x} ${y}) rotate(${angle})${within}`
      return { edge, length, transform: `${place} scale(${span / length} 1)` }
    })
}

/**
 * Gives a fold in from a side in the side's own terms: how far along the side, as the outline goes round it, its
 * middle is.
 *
 * @param {Object} fold - From foldPocket, or neckPocket, which measure from a side's left or top end.
 * @param {number} width
 * @param {number} height
 * @returns {{at: number, half: number, depth: number, flat: boolean}}
 */
function foldAlong(fold, width, height) {
  const r = cornerRadius(width, height)
  // The outline runs the bottom and left sides back towards their start.
  const at = { top: fold.at - r, right: fold.at - r, bottom: width - r - fold.at, left: height - r - fold.at }[fold.edge]
  return { at, half: fold.half, depth: fold.depth, flat: !!fold.flat }
}

/**
 * Gives the folds in from a side in the side's own terms (see foldAlong), in the order the outline meets them: one
 * fold at most, or a row of necks' pockets.
 *
 * @param {{edge: string}} side
 * @param {Array<Object>} folds - From foldPocket, and neckPocket.
 * @returns {Array<{at: number, half: number, depth: number, flat: boolean}>}
 */
function foldsAlong(side, folds, width, height) {
  return folds
    .filter((each) => each.edge === side.edge)
    .map((fold) => foldAlong(fold, width, height))
    .sort((a, b) => a.at - b.at)
}

/**
 * Gives the rounded end of each fold's pocket, grown by an offset (outward when positive, which narrows it), each
 * with the transform that puts it in its cell and its length in lipids: what of a leaflet the strips down a fold's
 * walls (see leafletSides) leave. A neck's flat pocket (see neckPocket) has no rounded end, but its mouth's two rounded
 * corners, each drawn as a corner of the cell is.
 *
 * @param {number} width - The cell's width.
 * @param {number} height - The cell's height.
 * @param {Array<Object>} folds - From foldPocket, and neckPocket.
 * @param {number} [offset=0]
 * @returns {Array<{key: string, edge: string, d: string, transform: string, lipids: number}>}
 */
export function leafletFoldEnds(width, height, folds, offset = 0) {
  const r = cornerRadius(width, height)
  const sides = {
    top: `translate(${r} 0)`,
    right: `translate(${width} ${r}) rotate(90)`,
    bottom: `translate(${width - r} ${height}) rotate(180)`,
    left: `translate(0 ${height - r}) rotate(270)`,
  }
  return folds.flatMap((each, index) => {
    const fold = foldAlong(each, width, height)
    // Keyed by its side, and where there are several on one side, a row of necks', by which it is after the first.
    const nth = folds.slice(0, index).filter((other) => other.edge === each.edge).length
    const name = nth ? `${each.edge}-${nth}` : each.edge
    if (fold.flat) {
      // Round each corner of its mouth, from the side's line to the body's end, as a cell's own corner turns; and each
      // inner corner, from the body's end to the channel's wall, the other way, its outer heads all in one point (none).
      const a = Math.max(0, r + offset)
      const c = CHANNEL_CORNER - offset
      const [low, high] = [fold.at - fold.half, fold.at + fold.half]
      const wall = fold.depth - CHANNEL_CORNER
      const corner = (key, d, lipids) => ({
        key: `${name}-${key}`,
        edge: each.edge,
        d,
        transform: sides[each.edge],
        lipids,
      })
      const inner = Math.max(1, Math.round(((Math.PI / 2) * (CHANNEL_CORNER + HEAD_OFFSET)) / LIPID_PITCH))
      return [
        corner('low', `M ${low - r} ${-offset} A ${a} ${a} 0 0 1 ${low + offset} ${r}`, cornerLipids(width, height)),
        corner(
          'low-inner',
          c > 0 ? `M ${low + offset} ${wall} A ${c} ${c} 0 0 0 ${low + CHANNEL_CORNER} ${fold.depth - offset}` : '',
          inner,
        ),
        corner(
          'high-inner',
          c > 0 ? `M ${high - CHANNEL_CORNER} ${fold.depth - offset} A ${c} ${c} 0 0 0 ${high - offset} ${wall}` : '',
          inner,
        ),
        corner('high', `M ${high - offset} ${r} A ${a} ${a} 0 0 1 ${high + r} ${-offset}`, cornerLipids(width, height)),
      ]
    }
    const half = Math.max(1, fold.half - offset)
    const end = fold.depth - fold.half
    return [
      {
        key: name,
        edge: each.edge,
        d: `M ${fold.at - half} ${end} A ${half} ${half} 0 0 0 ${fold.at + half} ${end}`,
        transform: sides[each.edge],
        lipids: Math.max(1, Math.round((Math.PI * fold.half) / LIPID_PITCH)),
      },
    ]
  })
}

/**
 * Counts the lipids round each corner of a cell's outline: a whole number, as near the usual pitch along the
 * outline as fits. Drawn evenly, half a space in from each end, a corner's lipids line up across its leaflets and
 * carry on from those of the sides it joins.
 *
 * @param {number} width - The cell's width.
 * @param {number} height - The cell's height.
 * @returns {number} At least 1.
 */
export function cornerLipids(width, height) {
  const r = cornerRadius(width, height)
  return Math.max(1, Math.round(((Math.PI / 2) * r) / LIPID_PITCH))
}

/**
 * Gives the four corner arcs of a cell's outline, grown by an offset (outward when positive), as one SVG path of
 * four pieces: what of a leaflet its straight sides (see leafletSides) leave.
 *
 * @param {number} width - The cell's width.
 * @param {number} height - The cell's height.
 * @param {number} [offset=0]
 * @returns {string} An SVG path; empty when the corners have no room.
 */
export function leafletCorners(width, height, offset = 0) {
  const r = cornerRadius(width, height)
  const a = r + offset
  if (a <= 0) return ''
  const arc = (x1, y1, x2, y2) => `M ${x1} ${y1} A ${a} ${a} 0 0 1 ${x2} ${y2}`
  return [
    arc(r - a, r, r, r - a),
    arc(width - r, r - a, width - r + a, r),
    arc(width - r + a, height - r, width - r, height - r + a),
    arc(r, height - r + a, r - a, height - r),
  ].join(' ')
}

/** A mask's rect over the whole view. */
export const EVERYWHERE = Object.freeze({ x: -1e5, y: -1e5, width: 2e5, height: 2e5 })
