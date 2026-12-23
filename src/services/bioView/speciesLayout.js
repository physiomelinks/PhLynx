/**
 * Where species mode draws the species network (see species.js) over the physiological view: a token for each
 * species a compartment shows, and a path for each way a protein carries one across its membrane. A region's
 * tokens go towards its edge away from the cells, a cell's in a row across its middle; each sits under or over the
 * proteins its paths run to (midway between them), nudged along so none overlap, and the rest are split between
 * the two ends of the row so it sits evenly in the compartment. Tokens keep inside the membrane and clear of
 * names, symbols and flux zones, wrapping onto more rows where one is too long. A compartment whose tokens the
 * user put in order keeps those places, filled in that order. Paths run from a token to the
 * protein's face on that side and stop there, as the symbol shows what crosses; so does a dependence, ending in an
 * open circle.
 */

import { facePoint, tubeEndPoint } from './faces.js'
import { HEAD_OFFSET, foldPoint } from './geometry.js'
import { SYMBOL_HEIGHT, SYMBOL_WIDTH, CELL_RADIUS } from './metrics.js'
import { DEFAULT_ARROW_ROOM } from './skinLibrary.js'
import { processSize } from './layout.js'
import {
  CELL_INSET,
  CLEARANCE,
  cellNameBox,
  facetLabelBoxes,
  nestedIn,
  processBoxes,
  proteinBoxes,
  regionNameAt,
  regionNameBox,
} from './nameLayout.js'
import { OUTWARD, between, box, grownBy, inwardFrom, isAcross, middleOf, overlapArea } from './rects.js'

/** A token's height, the space between two in a row, and the least space where a compartment is crowded. */
export const TOKEN = { height: 22, gap: 8, tight: 4 }
/** How far from a region's far edge its tokens' centres sit, as a share of its depth. */
const REGION_DEPTH = 0.42
/** How far a path leaves a face or token before it bends. */
const BEND = 40
/** The thinnest and thickest a path is drawn, its width following the size of its flow after a run. */
const WIDTH = { min: 1.5, max: 5 }
/** How many widths a path can have between the least and the most. */
const WIDTH_STEPS = 14

/** The radius of the open circle a dependence link ends in at its protein (SBGN's modulation). */
export const DEPENDENCE_END = 4

/**
 * An arrowhead's length and width for a path of a width, so a thick line never covers it.
 *
 * @param {number} width - The path's.
 * @returns {number}
 */
export const arrowHead = (width) => Math.round((6 + 2 * width) * 10) / 10

/** How far apart, roughly, the arrowheads running along a moving path are: four of its dash periods (10 on, 6 off). */
export const ARROW_SPACING = 64

/**
 * The arrowheads that run along a leg: the track they ride, how many, and the even gap between them, about
 * ARROW_SPACING. The track is the leg carried straight on past its end by a head's length, under the token or protein
 * there, so an arrowhead is wholly under it before it goes. Its start is the leg's own: an arrowhead's tip sets off
 * from there, its body already hidden behind it.
 *
 * @param {string} d - The leg's SVG path, `M x,y C x,y x,y x,y` as `leg` draws it.
 * @param {number} [head=0] - The arrowheads' length.
 * @param {number} [spacing=ARROW_SPACING]
 * @returns {{track: string, count: number, gap: number}} No arrows for a path it can't read or of no length.
 */
export function legArrows(d, head = 0, spacing = ARROW_SPACING) {
  const none = { track: d, count: 0, gap: 0 }
  const numbers = (d.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number)
  if (numbers.length !== 8) return none
  const [p0, p1, p2, p3] = [0, 2, 4, 6].map((i) => ({ x: numbers[i], y: numbers[i + 1] }))
  const at = (t) => {
    const u = 1 - t
    const [a, b, c, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
    return { x: a * p0.x + b * p1.x + c * p2.x + e * p3.x, y: a * p0.y + b * p1.y + c * p2.y + e * p3.y }
  }
  let length = 0
  let last = at(0)
  for (let step = 1; step <= 32; step++) {
    const next = at(step / 32)
    length += Math.hypot(next.x - last.x, next.y - last.y)
    last = next
  }
  if (!(length > 0)) return none
  // Which way the curve meets its end: from the last point before it that isn't the end.
  const from = [p2, p1, p0].find((point) => point.x !== p3.x || point.y !== p3.y)
  const run = Math.hypot(p3.x - from.x, p3.y - from.y)
  const after = { x: tenth(p3.x + ((p3.x - from.x) / run) * head), y: tenth(p3.y + ((p3.y - from.y) / run) * head) }
  const track = head > 0 ? `${d} L${after.x},${after.y}` : d
  const total = length + head
  const count = Math.max(1, Math.round(total / spacing))
  return { track, count, gap: total / count }
}

/**
 * A token's width for its label.
 *
 * @param {string} label
 * @returns {number}
 */
export const tokenWidth = (label) => Math.round(18 + 7.5 * [...label].length)

/** The key a species token has: the compartment it is in, and the species. */
export const tokenKey = (nodeId, species) => `${nodeId}::${species}`

/** Orders by label, then as given, so tokens that want the same place come out the same way round every time. */
const byLabel = (a, b) => {
  const [x, y] = [a.label ?? '', b.label ?? '']
  return x < y ? -1 : x > y ? 1 : a.index - b.index
}

/**
 * Spreads items along a line so none overlap: each starts where it wants, the run is moved back over where they
 * wanted to be, then kept within bounds where it fits.
 *
 * @param {Array<{want: number, size: number}>} items - Wanted centres and sizes along the line.
 * @param {number} gap
 * @param {[number, number]} bounds
 * @returns {number[]} Each item's centre, in the order given.
 */
export function spreadAlong(items, gap, [low, high]) {
  const order = items.map((item, index) => ({ ...item, index })).sort((a, b) => a.want - b.want || byLabel(a, b))
  const at = []
  for (const [i, item] of order.entries()) {
    const previous = order[i - 1]
    at[i] = previous ? Math.max(item.want, at[i - 1] + (previous.size + item.size) / 2 + gap) : item.want
  }
  let shift = mean(order.map((item) => item.want)) - mean(at)
  const first = at[0] + shift - order[0]?.size / 2
  const last = at[at.length - 1] + shift + order[order.length - 1]?.size / 2
  if (last - first <= high - low) shift += Math.max(0, low - first) - Math.max(0, last - high)
  const centres = []
  for (const [i, item] of order.entries()) centres[item.index] = at[i] + shift
  return centres
}

/** How far in from a region's edge its tokens stay. */
const REGION_INSET = 16
/** A row whose tokens, side by side, take more than this share of its space is centred in it. */
const CENTRE_SHARE = 0.7
/** How far a block of rows is moved at a time when looking for somewhere clear. */
const STEP = 2
const sum = (values) => values.reduce((total, value) => total + value, 0)
const mean = (values) => (values.length ? sum(values) / values.length : null)
/** A value rounded to a tenth, as paths are written. */
const tenth = (value) => Math.round(value * 10) / 10
/** A point as a path writes it: each coordinate to a tenth. */
const pointText = (point) => `${tenth(point.x)},${tenth(point.y)}`

/**
 * What else is drawn in a compartment, for its tokens to keep clear of: a cell's name, flux zones and cards,
 * and its proteins with their names; a region's name, its flux zones and cards, the cells over it with their
 * facets' names, and the symbols that stick into it.
 *
 * @param {string} nodeId - The compartment's.
 * @param {Map<string, Object>} layout - The view's places: layoutPieces', and layoutPhysiology's for modules on no
 *   piece.
 * @param {(id: string) => {name?: string, detail?: string}|undefined} [labelOf] - A node's name, and for a protein
 *   what it carries.
 * @returns {Array<Object>} Boxes.
 */
export function obstaclesOf(nodeId, layout, labelOf = () => undefined) {
  const place = layout.get(nodeId)
  const name = labelOf(nodeId)?.name ?? ''
  const boxes = []
  if (place.kind === 'cell') {
    const named = cellNameBox(nodeId, layout, labelOf)
    if (named) boxes.push(named)
    for (const zone of place.zones ?? []) boxes.push(zone.rect)
    // What lies within it and is not its inside: its organelles, its microdomains, its folds and a neck's pockets,
    // which reach along as far as their mouths' rounded corners.
    for (const fold of [...(place.folds ?? []), ...(place.necks ?? [])]) {
      const reach = fold.half + (fold.flat ? CELL_RADIUS : 0) + HEAD_OFFSET + 4
      const a = foldPoint(place.rect, fold.edge, fold.at - reach, 0)
      const b = foldPoint(place.rect, fold.edge, fold.at + reach, fold.depth + HEAD_OFFSET + 4)
      boxes.push(between(a, b))
    }
    for (const [id, other] of layout) {
      if (other.parent === nodeId && other.rect) boxes.push(grownBy(other.rect, HEAD_OFFSET + 4))
      if (other.cell !== nodeId) continue
      if (other.kind === 'protein') boxes.push(...proteinBoxes(other, labelOf(id)))
      if (other.kind === 'cytosolic') boxes.push(...processBoxes(other, labelOf(id)))
      if (other.kind === 'zone' && other.rect) boxes.push(other.rect)
    }
    boxes.push(...jointsIn(place.rect, layout))
    return boxes
  }
  if (name) boxes.push(regionNameBox(place, name, regionNameAt(nodeId, layout, labelOf)))
  // What is nested in it.
  boxes.push(...nestedIn(nodeId, layout))
  for (const [id, other] of layout) {
    // Its flux zones, and the processes drawn in them.
    if (other.cell === nodeId && other.kind === 'zone' && other.rect) boxes.push(other.rect)
    if (other.cell === nodeId && other.kind === 'cytosolic') boxes.push(...processBoxes(other, labelOf(id)))
    // A microdomain lies within its cell, which is no obstacle to it; the cell's organelles are.
    if (other.kind === 'cell' && id !== place.parent) boxes.push(grownBy(other.rect, HEAD_OFFSET + 4))
    for (const facet of other.kind === 'cell' ? facetLabelBoxes(id, layout, labelOf) : []) {
      boxes.push(box(other.rect.x + facet.x, other.rect.y + facet.y, facet.width, facet.height))
    }
    // A protein's symbol, and its name, which is in the region where the region is within the cell (a microdomain).
    if (other.kind === 'protein') boxes.push(...proteinBoxes(other, labelOf(id)))
  }
  boxes.push(...jointsIn(place.rect, layout))
  return boxes
}

/**
 * The rooms of the joints that reach into a compartment (an exchange's arrows into a microdomain, a diffusion's
 * channel), where their symbols and names are drawn.
 *
 * @param {Object} rect - The compartment's.
 * @param {Map<string, Object>} layout
 * @returns {Array<Object>} Boxes.
 */
function jointsIn(rect, layout) {
  return [...layout.values()]
    .filter((other) => other.kind === 'link' && other.joint && other.zone && overlapArea(other.zone, rect) > 0)
    .map((other) => other.zone)
}

const rowLength = (row, gap) => sum(row.map((item) => item.size)) + gap * Math.max(0, row.length - 1)

/**
 * Splits tokens into as few rows as fit a length. A coupled token goes on the row nearest the proteins it is
 * coupled to, where there is room; the rest go, by label, where there is most room.
 *
 * @param {Array<{size: number, side: number|null, want: number|null, label: string, index: number}>} items - side:
 *   where across the rows its proteins are, from 0 (the first row's side) to 1.
 * @param {number} length
 * @param {number} gap
 * @returns {Array<Array<Object>>} The rows, first to last, each in no particular order.
 */
function wrapRows(items, length, gap) {
  if (rowLength(items, gap) <= length) return [items]
  const coupled = items
    .filter((item) => item.side !== null)
    .sort((a, b) => a.side - b.side || a.want - b.want || byLabel(a, b))
  const free = items.filter((item) => item.side === null).sort(byLabel)
  const fits = (row, item) => rowLength([...row, item], gap) <= length
  for (let count = 2; count <= items.length; count++) {
    const rows = Array.from({ length: count }, () => [])
    const room = (r) => length - rowLength(rows[r], gap)
    const indices = [...rows.keys()]
    const placed = [
      ...coupled.map((item) => {
        const nearest = Math.round(item.side * (count - 1))
        return [item, [...indices].sort((a, b) => Math.abs(a - nearest) - Math.abs(b - nearest) || a - b)]
      }),
      ...free.map((item) => [item, null]),
    ].every(([item, order]) => {
      const row = (order ?? [...indices].sort((a, b) => room(b) - room(a) || a - b)).find((r) => fits(rows[r], item))
      if (row === undefined) return false
      rows[row].push(item)
      return true
    })
    if (placed) return rows.filter((row) => row.length)
  }
  return items.map((item) => [item])
}

/**
 * Spreads coupled tokens as spreadAlong does, closing the spaces between them when that leaves them too long for
 * their bounds: packed side by side, in the same order, about where they wanted to be and within the bounds.
 *
 * @param {Array<{want: number, size: number}>} items
 * @param {number} gap
 * @param {[number, number]} bounds
 * @returns {number[]} Each item's centre, in the order given.
 */
function squeeze(items, gap, [low, high]) {
  const at = spreadAlong(items, gap, [low, high])
  const first = Math.min(...at.map((centre, i) => centre - items[i].size / 2))
  const last = Math.max(...at.map((centre, i) => centre + items[i].size / 2))
  if (last - first <= high - low) return at
  const order = items.map((item, index) => ({ ...item, index })).sort((a, b) => a.want - b.want || byLabel(a, b))
  const length = rowLength(order, gap)
  const middle = mean(order.map((item) => item.want))
  let start = Math.min(Math.max(middle - length / 2, low), Math.max(low, high - length))
  const centres = []
  for (const item of order) {
    centres[item.index] = start + item.size / 2
    start += item.size + gap
  }
  return centres
}

/**
 * Lays a row of tokens along a line. Coupled tokens go where they want (spread so none overlap, closed up where
 * the row would not otherwise fit); the rest are split, by label, between the two ends of that run, so the space
 * left at each end is as even as it can be. A row whose tokens would take most of the line side by side is centred
 * on it.
 *
 * @param {Array<{size: number, want: number|null, label: string, index: number}>} items
 * @param {[number, number]} bounds
 * @param {number} gap
 * @returns {number[]} Each item's centre, in the order given.
 */
export function arrangeRow(items, [low, high], gap) {
  const coupled = items.filter((item) => item.want !== null)
  const free = items.filter((item) => item.want === null).sort(byLabel)
  const centres = new Map()
  const reach = (list) => sum(list.map((item) => item.size + gap))
  const pack = (list, start) => {
    let at = start
    for (const item of list) {
      centres.set(item, at + item.size / 2)
      at += item.size + gap
    }
  }
  if (!coupled.length) pack(free, (low + high) / 2 - (reach(free) - gap) / 2)
  else {
    let best = null
    for (let k = 0; k <= free.length; k++) {
      const [left, right] = [free.slice(0, k), free.slice(k)]
      const at = squeeze(coupled, gap, [low + reach(left), high - reach(right)])
      const first = Math.min(...at.map((centre, i) => centre - coupled[i].size / 2))
      const last = Math.max(...at.map((centre, i) => centre + coupled[i].size / 2))
      const score = Math.abs(first - reach(left) - low - (high - last - reach(right)))
      if (!best || score < best.score - 0.5) best = { score, left, right, at, first, last }
    }
    coupled.forEach((item, i) => centres.set(item, best.at[i]))
    pack(best.left, best.first - reach(best.left))
    pack(best.right, best.last + gap)
  }
  const start = Math.min(...items.map((item) => centres.get(item) - item.size / 2))
  const end = Math.max(...items.map((item) => centres.get(item) + item.size / 2))
  const shift = rowLength(items, gap) > CENTRE_SHARE * (high - low) ? (low + high) / 2 - (start + end) / 2 : 0
  return items.map((item) => centres.get(item) + shift)
}

/**
 * Places a compartment's tokens: in rows along it (or columns down it) within its inner bounds, the block of
 * them as near the line given as it can be without touching anything else drawn there. Where that is nowhere, the
 * block slides along too, and failing that is tried as shorter rows, then with less space between its tokens.
 *
 * @param {Array<{size: number, cross: number, want: number|null, crossAt: number|null, label: string,
 *   index: number}>} items - size along the rows and cross across them; crossAt: where its proteins are, across.
 * @param {Object} options
 * @param {Object} options.inner - The box tokens stay in.
 * @param {boolean} options.across - Rows run across (along x), else down (along y).
 * @param {number} options.line - Where the block's middle would be, across.
 * @param {Array<Object>} [options.obstacles]
 * @param {boolean} [options.ordered=false] - Items carry a `rank`, the user's order: the rows keep the places worked
 *   out for them, and the items fill those places in rank order, first row first, each row along its line.
 * @returns {Array<{x: number, y: number}>} Each item's centre, in the order given.
 */
export function placeTokens(items, { inner, across, line, obstacles = [], ordered = false }) {
  const [low, high] = across ? [inner.x, inner.x + inner.width] : [inner.y, inner.y + inner.height]
  const options = { inner, across, line, obstacles, ordered }
  let best = placeBlock(items, options, high - low)
  // Nowhere clear: shorter rows, more of them, may fit beside what is in the way; failing that, closer together.
  const longest = Math.max(0, ...items.map((item) => item.size))
  // Each way of splitting them into rows is tried once.
  const tried = new Set()
  for (const gap of [TOKEN.gap, TOKEN.tight]) {
    for (let length = high - low; best.cost > 0 && length >= longest; length *= NARROWING) {
      const found = placeBlock(items, { ...options, tried }, length, gap)
      if (found && found.cost < best.cost) best = found
    }
  }
  return best.centres
}

/** How many clear places a block with links tries, for the one whose links cross least. */
const CLEAR_TRIES = 400

/**
 * How many times a block's links cross, each drawn roughly as `leg` draws it: out of its token as legStart has it,
 * across to just off its face, and in. Two links crossing count, as does one running over another token.
 *
 * @param {Array<[Object, number, number]>} centres - Each item, with its centre along and across.
 * @returns {number}
 */
function crossingsAt(centres) {
  const links = centres.flatMap(([item, along, cross]) =>
    (item.ends ?? []).map((end) => {
      const token = { x: along, y: cross, width: item.size, height: item.cross }
      const { toward, edge, reach } = legStart(token, end, end.direction)
      const bend = { x: edge.x + toward.x * reach, y: edge.y + toward.y * reach }
      const turn = end.direction ? { x: end.x + end.direction.x * reach, y: end.y + end.direction.y * reach } : end
      return { item, segments: [[edge, bend], [bend, turn], [turn, end]] }
    }),
  )
  const side = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x))
  const meet = (a, b, c, d) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
  const meets = (one, [c, d]) => one.segments.some(([a, b]) => meet(a, b, c, d))
  let count = 0
  links.forEach((one, i) => {
    for (const other of links.slice(i + 1)) {
      if (other.item !== one.item && other.segments.some((segment) => meets(one, segment))) count++
    }
    // Over another token: across either of its diagonals.
    for (const [item, along, cross] of centres) {
      if (item === one.item) continue
      const [w, h] = [item.size / 2, item.cross / 2]
      const diagonals = [-1, 1].map((sign) => [
        { x: along - w, y: cross - sign * h },
        { x: along + w, y: cross + sign * h },
      ])
      if (diagonals.some((diagonal) => meets(one, diagonal))) count++
    }
  })
  return count
}

/** Each narrower try at a crowded compartment's rows is this share of the last. */
const NARROWING = 0.85

/**
 * Places a compartment's tokens in rows of at most a length, as placeTokens does.
 *
 * @param {Array<Object>} items
 * @param {Object} options - As placeTokens takes.
 * @param {number} length - The longest a row may be.
 * @param {number} [gap=TOKEN.gap] - Between two tokens, along a row and across.
 * @returns {{centres: Array<{x: number, y: number}>, cost: number}|null} With how much of them is still covered;
 *   null where the rows don't fit across.
 */
function placeBlock(items, { inner, across, line, obstacles, ordered, tried = new Set() }, length, gap = TOKEN.gap) {
  const [low, high] = across ? [inner.x, inner.x + inner.width] : [inner.y, inner.y + inner.height]
  const [crossLow, crossHigh] = across ? [inner.y, inner.y + inner.height] : [inner.x, inner.x + inner.width]
  const sided = items.map((item) => ({
    ...item,
    side:
      item.crossAt === null ? null : Math.min(1, Math.max(0, (item.crossAt - crossLow) / (crossHigh - crossLow || 1))),
  }))
  const wrapped = wrapRows(sided, length, gap)
  const split = `${gap}:${wrapped.map((row) => row.map((item) => item.index).join()).join('|')}`
  if (tried.has(split)) return null
  tried.add(split)
  // In the user's order, each row takes as many items as it was given, in rank order.
  const sequence = [...sided].sort((a, b) => a.rank - b.rank || byLabel(a, b))
  const counts = wrapped.map((row) => row.length)
  const rows = ordered
    ? counts.map((count, r) => sequence.slice(sum(counts.slice(0, r)), sum(counts.slice(0, r)) + count))
    : wrapped
  // Each row's centres along it, laid within bounds; in the user's order, at about the places worked out for it. With
  // the order worked out (`auto`), which is where the block goes: a drag of one of its tokens doesn't move it.
  const alongsIn = (bounds) => {
    const auto = wrapped.map((row) => arrangeRow(row, bounds, gap))
    if (!ordered) return { alongs: auto, auto }
    const alongs = rows.map((row, r) => {
      const slots = [...auto[r]].sort((a, b) => a - b)
      const wanted = row.map((item, i) => ({ ...item, want: slots[i] + i * 1e-6 }))
      return squeeze(wanted, gap, bounds)
    })
    return { alongs, auto }
  }
  const thickness = rows.map((row) => Math.max(...row.map((item) => item.cross)))
  const block = sum(thickness) + gap * (rows.length - 1)
  const offsets = []
  let at = -block / 2
  for (const thick of thickness) {
    offsets.push(at + thick / 2)
    at += thick + gap
  }
  const [min, max] = [crossLow + block / 2, crossHigh - block / 2]
  if (min > max && length < high - low) return null
  // Only what is in the compartment can be in the way.
  const hits = obstacles.map((obstacle) => grownBy(obstacle, CLEARANCE)).filter((hit) => overlapArea(hit, inner) > 0)
  /** The block with its rows' centres along, nearest its line where clear; slid along too, if `slide`. */
  const settle = ({ alongs, auto }, slide) => {
    const centresAt = (middle, shift = 0) =>
      rows.flatMap((row, r) => row.map((item, i) => [item, alongs[r][i] + shift, middle + offsets[r]]))
    const autoCentresAt = (middle, shift = 0) =>
      wrapped.flatMap((row, r) => row.map((item, i) => [item, auto[r][i] + shift, middle + offsets[r]]))
    const boxesAt = (middle, shift = 0) =>
      centresAt(middle, shift).map(([item, along, cross]) =>
        across
          ? box(along - item.size / 2, cross - item.cross / 2, item.size, item.cross)
          : box(cross - item.cross / 2, along - item.size / 2, item.cross, item.size),
      )
    // How much of the block is covered, counted no further than `enough`.
    const cost = (middle, shift = 0, enough = Infinity) => {
      let total = 0
      for (const token of boxesAt(middle, shift)) {
        for (const hit of hits) total += overlapArea(token, hit)
        if (total >= enough) break
      }
      return total
    }
    let best = { middle: (crossLow + crossHigh) / 2, shift: 0, cost: 0 }
    const isLinked = items.some((item) => item.ends?.length)
    if (min <= max) {
      const start = Math.min(max, Math.max(min, line))
      const distance = ({ shift, middle }) => Math.abs(shift) + Math.abs(middle - start)
      // Clear places found, for the one whose links cross least.
      const clear = []
      // The nearest clear place across the row's own line, as near as STEP finds it; every one, where links count.
      best = { middle: start, shift: 0, cost: cost(start) }
      if (!best.cost) clear.push(best)
      for (let offset = STEP; start - offset >= min || start + offset <= max; offset += STEP) {
        if (!best.cost && !isLinked) break
        for (const candidate of [start - offset, start + offset]) {
          if (candidate < min || candidate > max) continue
          const found = cost(candidate, 0, best.cost || Infinity)
          if (!found) clear.push({ middle: candidate, shift: 0, cost: 0 })
          if (found < best.cost) best = { middle: candidate, shift: 0, cost: found }
        }
      }
      // The block slides along too, each of its rows tried against each edge of what is in the way, nearest first:
      // where nothing across is clear, or where somewhere else may cross fewer links.
      if (best.cost > 0 || isLinked) {
        const spans = rows.map((row, r) => {
          const ends = row.map((item, i) => [alongs[r][i] - item.size / 2, alongs[r][i] + item.size / 2])
          return [Math.min(...ends.map(([a]) => a)), Math.max(...ends.map(([, b]) => b)), offsets[r], thickness[r]]
        })
        const first = Math.min(...spans.map(([a]) => a))
        const last = Math.max(...spans.map(([, b]) => b))
        const [back, ahead] = slide ? [Math.min(0, low - first), Math.max(0, high - last)] : [0, 0]
        const [hitLow, hitHigh, hitCrossLow, hitCrossHigh] = across
          ? ['x', 'width', 'y', 'height'].map((key) => (hit) => hit[key])
          : ['y', 'height', 'x', 'width'].map((key) => (hit) => hit[key])
        const shifts = [0, back, ahead]
        const middles = [start, min, max]
        for (const hit of hits) {
          const [a, b] = [hitLow(hit), hitLow(hit) + hitHigh(hit)]
          const [c, d] = [hitCrossLow(hit), hitCrossLow(hit) + hitCrossHigh(hit)]
          for (const [from, to, offset, thick] of spans) {
            shifts.push(b - from, a - to)
            middles.push(d - offset + thick / 2, c - offset - thick / 2)
          }
        }
        const near = (values, from, [least, most]) =>
          [...new Set(values.filter((value) => value >= least && value <= most))].sort(
            (x, y) => Math.abs(x - from) - Math.abs(y - from),
          )
        const tries = near(shifts, 0, [back, ahead]).flatMap((shift) =>
          near(middles, start, [min, max]).map((middle) => ({ shift, middle })),
        )
        tries.sort((x, y) => distance(x) - distance(y))
        for (const { shift, middle } of tries) {
          if (clear.length >= CLEAR_TRIES || (!best.cost && !isLinked)) break
          const found = cost(middle, shift, best.cost || Infinity)
          if (!found) clear.push({ middle, shift, cost: 0 })
          if (found < best.cost) best = { middle, shift, cost: found }
        }
      }
      if (isLinked && clear.length) {
        const crossingsOf = (place) => crossingsAt(autoCentresAt(place.middle, place.shift))
        const scored = clear.map((place) => ({ ...place, crossings: crossingsOf(place) }))
        scored.sort((x, y) => x.crossings - y.crossings || distance(x) - distance(y))
        best = scored[0]
      }
    }
    const placed = new Map(
      centresAt(best.middle, best.shift).map(([item, along, cross]) => [item.index, { along, cross }]),
    )
    const centres = items.map((item) => {
      const { along, cross } = placed.get(item.index)
      return across ? { x: along, y: cross } : { x: cross, y: along }
    })
    return { centres, cost: best.cost }
  }
  if (length >= high - low) return settle(alongsIn([low, high]), true)
  // Shorter rows are laid as a column no longer than they are, about their proteins (else midway), slid from there.
  const centre = mean(items.filter((item) => item.want !== null).map((item) => item.want)) ?? (low + high) / 2
  const from = Math.min(high - length, Math.max(low, centre - length / 2))
  return settle(alongsIn([from, from + length]), true)
}

/**
 * Finds where a region's far edge is: the side of it away from the first cell given (the one it is coupled
 * through, where there is one).
 *
 * @param {Object} rect - The region's.
 * @param {Array<Object>} cells - Cell rects, the one it is coupled through first.
 * @returns {'top'|'bottom'|'left'|'right'|null} null without cells.
 */
function farEdge(rect, cells) {
  if (!cells.length) return null
  const centre = middleOf(rect)
  const nearest = cells[0]
  const cell = middleOf(nearest)
  if (rect.width >= rect.height) return centre.y <= cell.y ? 'top' : 'bottom'
  return centre.x <= cell.x ? 'left' : 'right'
}

/**
 * How far along a protein's faces a species' paths attach: under its arrow on the symbol, which spreads them
 * evenly across its arrow room in the order they are carried (one alone down the middle). A species the symbol
 * shows no arrow for attaches at the middle of the face.
 *
 * @param {{species: string[], room?: {left: number, right: number}}|undefined} arrows - What the symbol's arrows
 *   carry, in order, and where it spreads them, in its unturned box.
 * @param {string} species
 * @returns {number} The offset from the face's middle, as the unturned box's x runs.
 */
export function arrowOffset(arrows, species) {
  const index = arrows?.species?.indexOf(species) ?? -1
  return index < 0 ? 0 : spreadOffset(index, arrows.species.length, arrows.room)
}

/** The offset from a face's middle of the index-th of count points spread evenly across a symbol's arrow room. */
function spreadOffset(index, count, { left, right } = DEFAULT_ARROW_ROOM) {
  const x = count > 1 ? left + ((right - left) * index) / (count - 1) : (left + right) / 2
  return x - SYMBOL_WIDTH / 2
}

/** A protein's place in the layout, if it is in a membrane. */
const proteinPlaceIn = (layout) => (id) => {
  const place = layout.get(id)
  return place?.kind === 'protein' ? place : null
}

/**
 * Gives the way into a fold for a path to the outside of a protein on it: the fold's mouth, met from outside the
 * cell, and the point in its lumen level with the protein. A path from the space outside then runs down the fold, in
 * place of across the cell.
 *
 * @param {Object} place - The protein's place.
 * @param {Map<string, Object>} layout
 * @returns {{through?: {mouth: {point: Object, direction: Object}, lumen: Object}}} Nothing for a protein on a side.
 */
function foldWay(place, layout) {
  const cell = layout.get(place.cell)
  const fold = cell?.folds?.find((each) => each.facetId === place.part)
  if (!fold) return {}
  const { rect } = cell
  const inward = inwardFrom(rect, fold.edge, place)
  const direction = OUTWARD[fold.edge]
  return {
    through: {
      mouth: { point: foldPoint(rect, fold.edge, fold.at, 0), direction },
      lumen: foldPoint(rect, fold.edge, fold.at, inward),
    },
  }
}

/** A process card's place in the layout: in a cell or free. Its x and y are its top-left corner. */
const cardPlaceIn = (layout) => (id) => {
  const place = layout.get(id)
  return place?.kind === 'cytosolic' || place?.kind === 'card' ? place : null
}

/**
 * The way of the tube a module is drawn on, as the card on a conduit's way is, or through the joint it is drawn as:
 * its points, from its upstream end.
 *
 * @param {Map<string, Object>} layout
 * @returns {(id: string) => Array<{x: number, y: number}>|null} Null for a module on no tube with a way.
 */
const tubeWayIn = (layout) => (id) => {
  const card = layout.get(id)
  const link = card?.kind === 'card' && card.link ? layout.get(card.link) : null
  const points = link?.points ?? link?.way
  return points?.length >= 2 ? points : null
}

/** How far apart the runs of different species along one tube are drawn. */
const LANE_GAP = 6

/**
 * A way moved sideways, each of its stretches by the same distance, its corners mitred.
 *
 * @param {Array<{x: number, y: number}>} points
 * @param {number} by - To the left of its run, in the y-down plane; negative to the right.
 * @returns {Array<{x: number, y: number}>}
 */
export function offsetWay(points, by) {
  if (!by) return points
  const normal = (a, b) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return { x: (b.y - a.y) / length, y: -(b.x - a.x) / length }
  }
  const normals = points.slice(1).map((point, i) => normal(points[i], point))
  return points.map((point, i) => {
    const before = normals[i - 1] ?? normals[i]
    const after = normals[i] ?? normals[i - 1]
    const scale = by / (1 + before.x * after.x + before.y * after.y || 1)
    return { x: point.x + (before.x + after.x) * scale, y: point.y + (before.y + after.y) * scale }
  })
}

/**
 * A leg from one token along a tube's way to another: curving into the way's first point as though from the
 * compartment it leaves, straight along the way, and curving out of its last to the token.
 *
 * @param {Object} from - The token it leaves.
 * @param {Object} to - The token it reaches.
 * @param {Array<{x: number, y: number}>} points - The way, from `from`'s end.
 * @returns {string} An SVG path, running from `from` to `to`.
 */
function wayLeg(from, to, points) {
  const unit = (a, b) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
  }
  const start = points[0]
  const end = points.at(-1)
  const into = leg(from, { point: start, direction: unit(points[1], start) }, false)
  const out = leg(to, { point: end, direction: unit(points.at(-2), end) }, true)
  const along = points.slice(1).map((point) => `L${pointText(point)}`)
  return `${into} ${along.join(' ')} ${out.slice(out.indexOf('C'))}`
}

/** How far apart the legs meeting one side of a process card are kept. */
const CARD_LEG_GAP = 20

/** How far apart the legs meeting one end of a tube are kept. */
const TUBE_LEG_GAP = 12

/**
 * Where the legs between a tube's module and tokens meet it: at the end of its tube on the side of each token's
 * compartment (see tubeEndPoint), those sharing an end spread across it in the order of their tokens, so they don't
 * cross.
 *
 * @param {Array<{id: string, process?: string, protein?: string, compartment: string, token: Object}>} legs - Each
 *   leg's own key, its module, its compartment and its token.
 * @param {Map<string, Object>} layout
 * @returns {Map<string, {point: {x: number, y: number}, direction: {x: number, y: number}}>} Leg id -> its face;
 *   none for a leg whose module is on no tube, or whose compartment is at neither of its ends.
 */
function tubeFaces(legs, layout) {
  const groups = new Map()
  for (const entry of legs) {
    const module = entry.process ?? entry.protein
    const at = tubeEndPoint(layout, module, entry.compartment)
    if (!at) continue
    const key = `${module}::${at.end}`
    groups.set(key, [...(groups.get(key) ?? []), { ...entry, at }])
  }
  const faces = new Map()
  for (const group of groups.values()) {
    const { point, direction } = group[0].at
    const across = { x: -direction.y, y: direction.x }
    const along = (entry) => entry.token.x * across.x + entry.token.y * across.y
    group.sort((a, b) => along(a) - along(b) || byLabel(a, b))
    for (const [index, entry] of group.entries()) {
      const offset = (index - (group.length - 1) / 2) * TUBE_LEG_GAP
      faces.set(entry.id, { point: { x: point.x + across.x * offset, y: point.y + across.y * offset }, direction })
    }
  }
  return faces
}

/**
 * Where the legs between process cards and tokens meet the cards: each on the side of its card that faces its
 * token, those sharing a side spread along it in the order of their tokens, so they don't cross.
 *
 * @param {Array<{id: string, place: Object, token: Object}>} legs - Each leg's own key, its card's place and its
 *   token.
 * @returns {Map<string, {point: {x: number, y: number}, direction: {x: number, y: number}}>} Leg id -> its face.
 */
function cardFaces(legs) {
  const cardSideOf = ({ place, token }) => {
    const { width, height } = processSize(place)
    const dx = token.x - (place.x + width / 2)
    const dy = token.y - (place.y + height / 2)
    if (Math.abs(dy) * width >= Math.abs(dx) * height) return dy < 0 ? 'top' : 'bottom'
    return dx < 0 ? 'left' : 'right'
  }
  const groups = new Map()
  for (const entry of legs) {
    const side = cardSideOf(entry)
    const key = `${entry.place.x},${entry.place.y},${side}`
    groups.set(key, [...(groups.get(key) ?? []), { ...entry, side }])
  }
  const faces = new Map()
  for (const group of groups.values()) {
    const { side, place } = group[0]
    const isFlat = isAcross(side)
    const { width, height } = processSize(place)
    const length = isFlat ? width : height
    const gap = Math.min(CARD_LEG_GAP, (length - CARD_LEG_GAP) / group.length)
    const along = (entry) => (isFlat ? entry.token.x : entry.token.y)
    group.sort((a, b) => along(a) - along(b) || byLabel(a, b))
    for (const [index, entry] of group.entries()) {
      const offset = (index - (group.length - 1) / 2) * gap
      const centre = { x: place.x + width / 2, y: place.y + height / 2 }
      const direction = OUTWARD[side]
      faces.set(entry.id, {
        point: {
          x: centre.x + (direction.x * width) / 2 + (isFlat ? offset : 0),
          y: centre.y + (direction.y * height) / 2 + (isFlat ? 0 : offset),
        },
        direction,
      })
    }
  }
  return faces
}

/**
 * Places the network's tokens: the part of the species layout a run doesn't change.
 *
 * @param {Object} network - From speciesNetwork.
 * @param {Map<string, Object>} layout - The view's places: layoutPieces', and layoutPhysiology's for modules on no
 *   piece.
 * @param {Object} [options]
 * @param {(id: string) => {name?: string, detail?: string}|undefined} [options.labelOf] - A node's name, and for a
 *   protein what it carries, so tokens keep clear of them.
 * @param {(id: string) => string[]|undefined} [options.orderOf] - A compartment's own order of its tokens' species,
 *   as the user dragged them (bioView.speciesOrder). Species it leaves out follow those it names, by label.
 * @param {string} [options.only] - The one compartment whose tokens are placed, as when previewing a new order.
 * @param {(id: string) => Object|undefined} [options.facesOf] - A protein's symbol's face anchors, as routeSpecies
 *   takes them.
 * @param {(id: string) => Object|undefined} [options.arrowsOf] - What a protein's symbol's arrows carry, as
 *   routeSpecies takes them.
 * @returns {Array<Object>} Tokens with their centre, size and label, and the `row` they can be dragged along: its
 *   axis ('x' or 'y') and the bounds their centres' row keeps within.
 */
export function placeSpeciesTokens(network, layout, options = {}) {
  // Placed once under the proteins their paths run to, then again by where all their links end up, so tokens go in
  // the order their links do and their block sits where most of its links go, and links cross as little as they can.
  const first = placeEachCompartment(network, layout, { ...options, only: null })
  const { paths, dependences } = routeSpecies(network, layout, first, options)
  const ends = new Map()
  for (const { ends: legs } of [...paths, ...dependences]) {
    for (const end of legs?.token ? [legs] : Object.values(legs ?? {})) {
      const { point, direction } = end.face.through?.mouth ?? end.face
      ends.set(end.token, [...(ends.get(end.token) ?? []), { ...point, direction }])
    }
  }
  return placeEachCompartment(network, layout, { ...options, ends })
}

/** A point, and the way it looks, with x and y swapped: as a column's tokens see it, along it and across. */
const turned = ({ x, y, direction }) => ({
  x: y,
  y: x,
  ...(direction && { direction: { x: direction.y, y: direction.x } }),
})

/**
 * Places each compartment's tokens, as placeSpeciesTokens does.
 *
 * @param {Object} network
 * @param {Map<string, Object>} layout
 * @param {Object} options - As placeSpeciesTokens takes, and:
 * @param {Map<string, Array<{x: number, y: number}>>} [options.ends] - Token key -> where its links end. Without,
 *   a token lines up with the proteins its paths run to.
 * @returns {Array<Object>}
 */
function placeEachCompartment(
  network,
  layout,
  { labelOf = () => undefined, orderOf = () => undefined, only = null, ends = null } = {},
) {
  const proteinPlace = proteinPlaceIn(layout)
  const cells = [...layout.values()].filter((place) => place.kind === 'cell').map((place) => place.rect)

  const tokens = []
  for (const [nodeId, entries] of network.compartments) {
    if (only && nodeId !== only) continue
    const place = layout.get(nodeId)
    if (!place?.rect || (place.kind !== 'cell' && place.kind !== 'region')) continue
    const { rect } = place
    // Only proteins a path is drawn to: a token with none (ATP at a pump, say) has nothing to line up with, and
    // pulling it there would crowd one end of the row.
    const coupledTo = (species) => [
      ...new Set(
        network.paths
          .filter((path) => path.species === species && (path.outside === nodeId || path.inside === nodeId))
          .map((path) => proteinPlace(path.protein))
          .filter(Boolean),
      ),
    ]
    const others = cells.filter((cell) => cell !== rect)
    const firstProtein = network.links
      .filter((link) => link.compartment === nodeId)
      .map((link) => proteinPlace(link.protein))
      .find(Boolean)
    const near = firstProtein ? [layout.get(firstProtein.cell)?.rect, ...others].filter(Boolean) : others
    const edge = place.kind === 'region' ? farEdge(rect, near) : null
    const across = edge !== 'left' && edge !== 'right'
    const order = orderOf(nodeId)
    const ordered = Array.isArray(order) && order.length > 0
    const items = entries.map((entry, index) => {
      const width = tokenWidth(entry.label)
      // Where its links end, once they are drawn; else (or with none drawn) the proteins its paths run to.
      const proteins = ends?.get(tokenKey(nodeId, entry.species)) ?? coupledTo(entry.species)
      const rank = ordered ? order.indexOf(entry.species) : -1
      return {
        index,
        rank: rank < 0 ? Infinity : rank,
        label: entry.label,
        size: across ? width : TOKEN.height,
        cross: across ? TOKEN.height : width,
        want: mean(proteins.map((protein) => (across ? protein.x : protein.y))),
        crossAt: mean(proteins.map((protein) => (across ? protein.y : protein.x))),
        ends: ends ? proteins.map((end) => (across ? end : turned(end))) : [],
      }
    })
    const inset = place.kind === 'cell' ? CELL_INSET : REGION_INSET
    const inner = grownBy(rect, -Math.min(inset, rect.width / 2, rect.height / 2))
    // A cell's row goes across the middle of its inside, a region's towards its far edge; within a cell (a
    // microdomain) or once its links are known, a cell's goes across where they end, on average.
    const linked = items.map((item) => item.crossAt).filter((at) => at !== null)
    const isInside = place.kind === 'cell' || !!place.parent
    const line =
      (ends && isInside && linked.length ? mean(linked) : null) ??
      {
        top: rect.y + rect.height * REGION_DEPTH,
        bottom: rect.y + rect.height * (1 - REGION_DEPTH),
        left: rect.x + rect.width * REGION_DEPTH,
        right: rect.x + rect.width * (1 - REGION_DEPTH),
      }[edge] ?? middleOf(inner).y
    const obstacles = obstaclesOf(nodeId, layout, labelOf)
    const centres = placeTokens(items, { inner, across, line, obstacles, ordered })
    const row = across
      ? { axis: 'x', low: inner.x, high: inner.x + inner.width }
      : { axis: 'y', low: inner.y, high: inner.y + inner.height }
    for (const [index, entry] of entries.entries()) {
      const token = {
        key: tokenKey(nodeId, entry.species),
        nodeId,
        species: entry.species,
        label: entry.label,
        ...centres[index],
        width: tokenWidth(entry.label),
        height: TOKEN.height,
        row,
      }
      tokens.push(token)
    }
  }
  return tokens
}

/**
 * A compartment's tokens' species in reading order (row by row, then along each row), with one token moved along its
 * row: the order a drag of it leaves, for bioView.speciesOrder.
 *
 * @param {Array<Object>} tokens - From placeSpeciesTokens.
 * @param {string} key - The dragged token's.
 * @param {number} [along] - Where its centre was let go, along its row; where it is, if not given.
 * @returns {string[]|null} Its compartment's species, or null for no such token.
 */
export function chipOrder(tokens, key, along) {
  const dragged = tokens.find((token) => token.key === key)
  if (!dragged) return null
  const axis = dragged.row?.axis ?? 'x'
  const cross = axis === 'x' ? 'y' : 'x'
  const at = (token) => (token.key === key && Number.isFinite(along) ? along : token[axis])
  return tokens
    .filter((token) => token.nodeId === dragged.nodeId)
    .sort((a, b) => Math.round(a[cross]) - Math.round(b[cross]) || at(a) - at(b))
    .map((token) => token.species)
}

/**
 * Draws the network's paths, exchanges and dependences between placed tokens, proteins and process cards (an
 * exchange is a path of one leg, `legs.process`, with its process as `protein`): the part of the species layout
 * that follows a run.
 *
 * @param {Object} network - From speciesNetwork.
 * @param {Map<string, Object>} layout - The view's places: layoutPieces', and layoutPhysiology's for modules on no
 *   piece.
 * @param {Array<Object>} tokens - From placeSpeciesTokens.
 * @param {Object} [options]
 * @param {(id: string) => Object|undefined} [options.facesOf] - A protein's symbol's face anchors.
 * @param {(id: string) => Object|undefined} [options.arrowsOf] - What a protein's symbol's arrows carry, and
 *   where (see arrowOffset), so each species' path attaches under its own arrow.
 * @param {(path: Object) => {direction: 'in'|'out'|null, size: number}|null} [options.flowOf] - Which way a path's
 *   species went in the last run, and how much.
 * @param {number|((source: Object) => number)|null} [options.largest] - The flow drawn widest, for every path or
 *   for each (asked of the network's own path or exchange); the largest of those drawn, unless given, as when one
 *   point of a run is drawn to compare with its others. A larger flow is drawn as wide.
 * @returns {{paths: Array<Object>, dependences: Array<Object>}} Each with the `ends` its legs were drawn between,
 *   so driftSpecies can redraw a leg alone.
 */
export function routeSpecies(
  network,
  layout,
  tokens,
  { facesOf = () => undefined, arrowsOf = () => undefined, flowOf = () => null, largest: largestGiven = null } = {},
) {
  const proteinPlace = proteinPlaceIn(layout)
  const tokenAt = new Map(tokens.map((token) => [token.key, token]))
  const cardPlace = cardPlaceIn(layout)
  const flows = network.paths.map((path) => flowOf(path))
  // A process's exchanges with compartments, and the species its card only reads: the legs that meet a card.
  const placed = (network.exchanges ?? [])
    .map((exchange) => ({
      ...exchange,
      source: exchange,
      id: `${exchange.process}::${exchange.species}::${exchange.compartment}`,
      place: cardPlace(exchange.process),
      token: tokenAt.get(tokenKey(exchange.compartment, exchange.species)),
    }))
    .filter((exchange) => exchange.place && exchange.token)
  // A tube's exchanges of a species at its two ends are one run along its way, from the one compartment to the other.
  const wayOf = tubeWayIn(layout)
  const runs = []
  const run = new Set()
  for (const down of placed) {
    if (down.end !== 'downstream') continue
    const up = placed.find(
      (other) => other.end === 'upstream' && other.process === down.process && other.species === down.species,
    )
    const points = up && wayOf(down.process)
    if (!points) continue
    runs.push({ up, down, points })
    run.add(up).add(down)
  }
  // Side by side across their tube, in the order of their species, so none hides another.
  for (const entry of runs) {
    const lanes = runs.filter((other) => other.down.process === entry.down.process).map((other) => other.down.species)
    lanes.sort()
    entry.points = offsetWay(entry.points, (lanes.indexOf(entry.down.species) - (lanes.length - 1) / 2) * LANE_GAP)
  }
  const exchanges = placed.filter((exchange) => !run.has(exchange))
  // A membrane protein's flow on one side only, met at its face on that side.
  const proteinExchanges = (network.exchanges ?? [])
    .filter((exchange) => exchange.side)
    .map((exchange) => ({
      ...exchange,
      source: exchange,
      place: proteinPlace(exchange.process),
      token: tokenAt.get(tokenKey(exchange.compartment, exchange.species)),
    }))
    .filter((exchange) => exchange.place && exchange.token)
  const proteinExchangeFlows = proteinExchanges.map((exchange) => flowOf(exchange.source))
  // Which way a run went: downstream while its flow is into its downstream end, or out of its upstream one.
  const runFlows = runs.map(({ up, down }) => {
    const downFlow = flowOf(down.source)
    if (downFlow?.direction) return { ...downFlow, downstream: downFlow.direction === 'out' }
    const upFlow = flowOf(up.source)
    if (upFlow?.direction) return { ...upFlow, downstream: upFlow.direction === 'in' }
    return null
  })
  const read = (network.dependences ?? [])
    .map((dependence) => ({
      ...dependence,
      id: `read::${dependence.protein}::${dependence.species}::${dependence.compartment}`,
      place: cardPlace(dependence.protein),
      token: tokenAt.get(tokenKey(dependence.compartment, dependence.species)),
    }))
    .filter((dependence) => dependence.place && dependence.token)
  // A tube's module meets each token at its tube's end on the token's side; any other card, on the side facing it.
  const tubeFace = tubeFaces([...exchanges, ...read], layout)
  const cardFace = new Map([
    ...cardFaces([...exchanges, ...read].filter((entry) => !tubeFace.has(entry.id))),
    ...tubeFace,
  ])
  // Asked of the network's own exchange, as a path's flow is of its own path: a caller may know them by identity.
  const exchangeFlows = exchanges.map((exchange) => flowOf(exchange.source))
  const largest =
    largestGiven ??
    Math.max(
      0,
      ...[...flows, ...exchangeFlows, ...proteinExchangeFlows, ...runFlows].map((flow) => Math.abs(flow?.size ?? 0))
    )
  // In WIDTH_STEPS steps, so a flow followed through a run redraws its arrowheads only as it changes visibly.
  const widthOf = (flow, source) => {
    const most = typeof largest === 'function' ? largest(source) : largest
    const share = most > 0 && flow?.size ? Math.min(1, Math.sqrt(Math.abs(flow.size) / most)) : 0
    return WIDTH.min + ((WIDTH.max - WIDTH.min) * Math.round(share * WIDTH_STEPS)) / WIDTH_STEPS
  }
  const paths = []
  for (const [index, path] of network.paths.entries()) {
    const place = proteinPlace(path.protein)
    const outer = tokenAt.get(tokenKey(path.outside, path.species))
    const inner = tokenAt.get(tokenKey(path.inside, path.species))
    if (!place || !outer || !inner) continue
    const size = { width: SYMBOL_WIDTH, height: SYMBOL_HEIGHT }
    const anchors = facesOf(path.protein)
    const offset = arrowOffset(arrowsOf(path.protein), path.species)
    const out = { ...facePoint(place, 'outside', size, anchors, offset), ...foldWay(place, layout) }
    const into = facePoint(place, 'inside', size, anchors, offset)
    const flow = flows[index]
    const width = widthOf(flow, path)
    const head = flow?.direction ? arrowHead(width) : 0
    paths.push({
      key: `${path.protein}::${path.species}::${path.outside}::${path.inside}`,
      protein: path.protein,
      species: path.species,
      outside: path.outside,
      inside: path.inside,
      direction: flow?.direction ?? null,
      width,
      head,
      legs: {
        outside: leg(outer, out, flow?.direction === 'out'),
        inside: leg(inner, into, flow?.direction !== 'out'),
      },
      ends: {
        outside: { token: outer.key, face: out, toToken: flow?.direction === 'out' },
        inside: { token: inner.key, face: into, toToken: flow?.direction !== 'out' },
      },
    })
  }

  // A process's exchange is one leg between its card and the token, running the way the species goes: 'out' of
  // the process into the compartment, or 'in' to it.
  for (const [index, exchange] of exchanges.entries()) {
    const flow = exchangeFlows[index]
    const width = widthOf(flow, exchange.source)
    const face = cardFace.get(exchange.id)
    const toToken = flow?.direction === 'out'
    paths.push({
      key: exchange.id,
      protein: exchange.process,
      species: exchange.species,
      compartment: exchange.compartment,
      direction: flow?.direction ?? null,
      width,
      head: flow?.direction ? arrowHead(width) : 0,
      legs: { process: leg(exchange.token, face, toToken) },
      ends: { process: { token: exchange.token.key, face, toToken } },
    })
  }

  // A membrane protein's one-sided flow is one leg between the token and the protein's face on that side, running the
  // way the species goes, under the species' arrow if the symbol has one.
  for (const [index, exchange] of proteinExchanges.entries()) {
    const flow = proteinExchangeFlows[index]
    const width = widthOf(flow, exchange.source)
    const { process: protein, species, compartment, place, token, side } = exchange
    const offset = arrowOffset(arrowsOf(protein), species)
    const face = facePoint(place, side, { width: SYMBOL_WIDTH, height: SYMBOL_HEIGHT }, facesOf(protein), offset)
    const toToken = flow?.direction === 'out'
    paths.push({
      key: `${protein}::${species}::${compartment}`,
      protein,
      species,
      compartment,
      direction: flow?.direction ?? null,
      width,
      head: flow?.direction ? arrowHead(width) : 0,
      legs: { process: leg(token, face, toToken) },
      ends: { process: { token: token.key, face, toToken } },
    })
  }

  // A tube's run is one leg from the token at the end it leaves, along the tube's way, to the token at the other, so
  // its arrows run with the species down the tube. Drawn again when laid out again, it keeps no ends to drift by.
  for (const [index, { up, down, points }] of runs.entries()) {
    const flow = runFlows[index]
    const width = widthOf(flow, down.source)
    const isBack = flow && !flow.downstream
    paths.push({
      key: `${down.process}::${down.species}::${up.compartment}::${down.compartment}`,
      protein: down.process,
      species: down.species,
      upstream: up.compartment,
      downstream: down.compartment,
      direction: flow ? (flow.downstream ? 'downstream' : 'upstream') : null,
      width,
      head: flow ? arrowHead(width) : 0,
      legs: { way: isBack ? wayLeg(down.token, up.token, [...points].reverse()) : wayLeg(up.token, down.token, points) },
    })
  }

  // A dependence goes to the face on its compartment's side: under the species' arrow if the symbol has one, else
  // spread with the protein's other such dependences on that face, in the order of their tokens along it.
  const placedDependences = []
  for (const dependence of network.dependences ?? []) {
    const place = proteinPlace(dependence.protein)
    const token = tokenAt.get(tokenKey(dependence.compartment, dependence.species))
    if (!place || !token) continue
    // A cell's inside, or a microdomain within the protein's cell, meets its inside face; anything else its outside.
    const compartment = layout.get(dependence.compartment)
    const isInside = compartment?.kind === 'cell' || (!!compartment?.parent && compartment.parent === place.cell)
    const face = dependence.side ?? (isInside ? 'inside' : 'outside')
    placedDependences.push({ ...dependence, place, token, face })
  }
  const dependences = read.map(({ id, protein, compartment, species, token }) => {
    const at = cardFace.get(id)
    return dependenceOf({ protein, compartment, species, token }, at)
  })
  for (const dependence of placedDependences) {
    const { protein, compartment, species, place, token, face } = dependence
    const arrows = arrowsOf(protein)
    const hasArrow = (entry) => !!arrows?.species?.includes(entry.species)
    // Along the face as the symbol's x runs: on screen, reversed where it is turned upside down or onto the left.
    const along = (entry) =>
      ({ top: entry.token.x, bottom: -entry.token.x, left: -entry.token.y, right: entry.token.y })[place.outward] ??
      entry.token.x
    const shared = placedDependences
      .filter((other) => other.protein === protein && other.face === face && !hasArrow(other))
      .sort((a, b) => along(a) - along(b) || byLabel(a, b))
    const offset = hasArrow(dependence)
      ? arrowOffset(arrows, species)
      : shared.length > 1
        ? spreadOffset(shared.indexOf(dependence), shared.length, arrows?.room)
        : 0
    const at = facePoint(place, face, { width: SYMBOL_WIDTH, height: SYMBOL_HEIGHT }, facesOf(protein), offset)
    dependences.push(dependenceOf(dependence, at))
  }
  return { paths, dependences }
}

/**
 * The species drawing while something is dragged, without laying it out again: tokens of the compartments moved
 * shift with them, a token put somewhere of its own goes there, and only the legs with an end that moved are drawn
 * again (a protein's face moves with its cell). Moved tokens keep their centre and gain an `offset`, so they can be
 * drawn where they were and translated, and slide there.
 *
 * @param {{tokens: Array<Object>, paths: Array<Object>, dependences: Array<Object>}|null} species - The tokens
 *   from placeSpeciesTokens, with the paths and dependences routeSpecies drew between them.
 * @param {Map<string, Object>} layout - The view's places, as the species were laid out over.
 * @param {Object} [drift]
 * @param {Map<string, {x: number, y: number}>} [drift.moved] - Cell or region id -> how far it has moved.
 * @param {Map<string, {x: number, y: number}>} [drift.placed] - Token key -> where its centre is now.
 * @returns {Object|null} The species as given if nothing moved; otherwise a copy, unmoved pieces kept as they were.
 */
export function driftSpecies(species, layout, { moved = new Map(), placed = new Map() } = {}) {
  if (!species || (!moved.size && !placed.size)) return species
  const offsets = new Map()
  const tokens = species.tokens.map((token) => {
    const at = placed.get(token.key)
    const offset = at ? { x: at.x - token.x, y: at.y - token.y } : moved.get(token.nodeId)
    if (!offset || (!offset.x && !offset.y)) return token
    offsets.set(token.key, offset)
    return { ...token, offset }
  })
  const faceShift = (protein) => moved.get(layout.get(protein)?.cell)
  const tokenOf = new Map(species.tokens.map((token) => [token.key, token]))
  // A leg drawn again from its ends, moved; the one it had if neither end moved.
  const redraw = (ends, d, shift) => {
    const offset = offsets.get(ends.token)
    if (!offset && !shift) return d
    const token = tokenOf.get(ends.token)
    const at = offset ? { ...token, x: token.x + offset.x, y: token.y + offset.y } : token
    const move = (point) => ({ x: point.x + shift.x, y: point.y + shift.y })
    const through = shift && ends.face.through
    const face = shift
      ? {
          ...ends.face,
          point: move(ends.face.point),
          ...(through && {
            through: { mouth: { ...through.mouth, point: move(through.mouth.point) }, lumen: move(through.lumen) },
          }),
        }
      : ends.face
    return leg(at, face, ends.toToken, ends.head)
  }
  const paths = species.paths.map((path) => {
    if (!path.ends) return path
    const shift = faceShift(path.protein)
    const sides = Object.keys(path.legs)
    const legs = Object.fromEntries(sides.map((side) => [side, redraw(path.ends[side], path.legs[side], shift)]))
    return sides.every((side) => legs[side] === path.legs[side]) ? path : { ...path, legs }
  })
  const dependences = species.dependences.map((dependence) => {
    if (!dependence.ends) return dependence
    const shift = faceShift(dependence.protein)
    const d = redraw(dependence.ends, dependence.d, shift)
    if (d === dependence.d) return dependence
    const end = shift
      ? { ...dependence.end, x: dependence.end.x + shift.x, y: dependence.end.y + shift.y }
      : dependence.end
    return { ...dependence, d, end }
  })
  return { ...species, tokens, paths, dependences }
}

/**
 * A dependence as routeSpecies draws it: a leg from its token to where it meets its process card or protein, ending
 * in a dot rather than an arrow.
 *
 * @param {{protein: string, compartment: string, species: string, token: Object}} dependence
 * @param {{point: Object, direction: Object}} at - Where it meets the card or protein, and which way that faces.
 * @returns {Object}
 */
function dependenceOf({ protein, compartment, species, token }, at) {
  return {
    key: `${protein}::${species}::${compartment}`,
    protein,
    compartment,
    species,
    d: leg(token, at, false, 2 * DEPENDENCE_END),
    ends: { token: token.key, face: at, toToken: false, head: 2 * DEPENDENCE_END },
    end: {
      x: at.point.x + at.direction.x * DEPENDENCE_END,
      y: at.point.y + at.direction.y * DEPENDENCE_END,
      r: DEPENDENCE_END,
    },
  }
}

/**
 * Where a leg leaves its token: from the side facing the face it runs to, that face's own way round where the face
 * looks back at the token with room between them for the curve to turn (so a leg to a face below leaves from the
 * token's bottom, not along its row past the tokens beside it), else whichever side the face is most towards. And
 * how far it runs straight on before it bends, no further than halfway to the face.
 *
 * @param {{x: number, y: number, width: number, height: number}} token - Its centre and size.
 * @param {{x: number, y: number}} point - The face's.
 * @param {{x: number, y: number}} [direction] - Which way the face looks.
 * @returns {{toward: {x: number, y: number}, edge: {x: number, y: number}, reach: number}}
 */
export function legStart(token, point, direction) {
  const dx = point.x - token.x
  const dy = point.y - token.y
  const facesAcross = !!direction && Math.abs(direction.y) > Math.abs(direction.x)
  const isFacing = !!direction && (facesAcross ? direction.y * dy < 0 : direction.x * dx < 0)
  const hasRoom = facesAcross ? Math.abs(dy) >= token.height : Math.abs(dx) >= token.width
  const isHeadOn = isFacing && hasRoom
  const isVertical = isHeadOn ? facesAcross : Math.abs(dy) * token.width >= Math.abs(dx) * token.height
  const toward = isVertical ? { x: 0, y: Math.sign(dy) || 1 } : { x: Math.sign(dx) || 1, y: 0 }
  const edge = { x: token.x + (toward.x * token.width) / 2, y: token.y + (toward.y * token.height) / 2 }
  const gap = isVertical ? Math.abs(point.y - edge.y) : Math.abs(point.x - edge.x)
  const reach = Math.min(BEND, Math.hypot(point.x - edge.x, point.y - edge.y) / 2, isHeadOn ? gap / 2 : Infinity)
  return { toward, edge, reach }
}

/**
 * Draws a path's leg between a token's edge and a protein's face, as a curve leaving each square on.
 *
 * @param {Object} token - Its centre and size.
 * @param {{point: Object, direction: Object}} face
 * @param {boolean} toToken - Whether the leg runs from the face to the token, so an arrow at its end points there.
 * @param {number} [head=0] - How far short of its end it stops, for an arrowhead to fill.
 * @returns {string} An SVG path.
 */
function leg(token, face, toToken, head = 0) {
  // To a protein down a fold: to the fold's mouth as to a face, then down its lumen to the protein.
  if (face.through) {
    const { mouth, lumen } = face.through
    const curve = leg(token, mouth, toToken)
    return toToken
      ? `M${pointText(face.point)} L${pointText(lumen)} L${pointText(mouth.point)} ${curve.slice(curve.indexOf('C'))}`
      : `${curve} L${pointText(lumen)} L${pointText(face.point)}`
  }
  const { toward, edge, reach } = legStart(token, face.point, face.direction)
  const nearEdge = { x: edge.x + toward.x * reach, y: edge.y + toward.y * reach }
  const nearFace = { x: face.point.x + face.direction.x * reach, y: face.point.y + face.direction.y * reach }
  const [start, c1, bend, tip] = toToken
    ? [face.point, nearFace, nearEdge, edge]
    : [edge, nearEdge, nearFace, face.point]
  // Its last stretch moves back along itself, so it still meets the arrowhead's base head on.
  const along = Math.hypot(tip.x - bend.x, tip.y - bend.y)
  const back = along > 0 ? Math.min(head, Math.hypot(tip.x - start.x, tip.y - start.y) / 2) : 0
  const shift = (point) => ({
    x: point.x - ((tip.x - bend.x) / along) * back,
    y: point.y - ((tip.y - bend.y) / along) * back,
  })
  const [c2, end] = back > 0 ? [shift(bend), shift(tip)] : [bend, tip]
  return `M${pointText(start)} C${pointText(c1)} ${pointText(c2)} ${pointText(end)}`
}
