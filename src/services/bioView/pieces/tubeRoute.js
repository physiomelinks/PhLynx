/**
 * Where tubes and joints between compartments go in the pieces' layout (see layoutPieces): a tube's right-angle path
 * and the room on it for its module, a bridge's channel between two cells that face each other, and where two
 * compartments touch.
 */

import { CARD } from '../layout.js'
import { MEMBRANE_BAND_HALF, NECK } from '../geometry.js'
import { CELL_RADIUS } from '../metrics.js'
import { bottomOf, middleOf, nearestOnSegment, overlaps, rightOf } from '../rects.js'

/** The room a tube leaves for its module, and a joint between two compartments that touch. */
export const TUBE_ZONE = Object.freeze({ width: CARD.width + 16, height: CARD.height + 16 })

/** How close two compartments' edges are to count as touching, for a tube between them. */
const TOUCHING = 8

/**
 * A right-angle path for a tube between two compartments, from the edge of the first to the edge of the second:
 * straight where they face each other, else one bend; or through the bends it is given, square at each.
 *
 * @param {{x: number, y: number, width: number, height: number}} a - The upstream end's rect.
 * @param {{x: number, y: number, width: number, height: number}} b - The downstream end's.
 * @param {Array<{x: number, y: number}>} [bends] - Corners the user put, in absolute coordinates.
 * @returns {Array<{x: number, y: number}>} At least two points.
 */
export function routeTube(a, b, bends = []) {
  if (bends.length) {
    const start = edgeToward(a, bends[0])
    const end = edgeToward(b, bends.at(-1))
    return squared([start, ...bends, end])
  }
  const shared = (lowA, highA, lowB, highB) => [Math.max(lowA, lowB), Math.min(highA, highB)]
  const [left, right] = shared(a.x, rightOf(a), b.x, rightOf(b))
  if (left < right) {
    // One above the other: straight down (or up) through the middle of the stretch they share.
    const x = (left + right) / 2
    return a.y < b.y
      ? [
          { x, y: bottomOf(a) },
          { x, y: b.y },
        ]
      : [
          { x, y: a.y },
          { x, y: bottomOf(b) },
        ]
  }
  const [top, bottom] = shared(a.y, bottomOf(a), b.y, bottomOf(b))
  if (top < bottom) {
    const y = (top + bottom) / 2
    return a.x < b.x
      ? [
          { x: rightOf(a), y },
          { x: b.x, y },
        ]
      : [
          { x: a.x, y },
          { x: rightOf(b), y },
        ]
  }
  // Neither: out of the first's side towards the second, then turning once into the second's top or bottom. The bend
  // lies level with the first and in line with the second, so inside neither.
  const ca = middleOf(a)
  const cb = middleOf(b)
  return [
    { x: cb.x > ca.x ? rightOf(a) : a.x, y: ca.y },
    { x: cb.x, y: ca.y },
    { x: cb.x, y: ca.y < cb.y ? b.y : bottomOf(b) },
  ]
}

/** The point on a rect's edge a path to `toward` leaves from: square to the edge where it can be. */
function edgeToward(rect, toward) {
  if (toward.x >= rect.x && toward.x <= rightOf(rect))
    return { x: toward.x, y: toward.y < rect.y ? rect.y : bottomOf(rect) }
  if (toward.y >= rect.y && toward.y <= bottomOf(rect))
    return { x: toward.x < rect.x ? rect.x : rightOf(rect), y: toward.y }
  const centre = middleOf(rect)
  return { x: toward.x < centre.x ? rect.x : rightOf(rect), y: centre.y }
}

/** A path made square: a corner put in wherever two points in a row are on neither the same line across nor down. */
function squared(points) {
  const out = [points[0]]
  for (const point of points.slice(1)) {
    const last = out.at(-1)
    if (last.x !== point.x && last.y !== point.y) out.push({ x: point.x, y: last.y })
    out.push(point)
  }
  return out
}

/** The middle of a path's longest stretch, where its module's room goes. */
export function pathMiddle(points) {
  let best = { length: -1, point: points[0] }
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]]
    const length = Math.hypot(q.x - p.x, q.y - p.y)
    if (length > best.length) best = { length, point: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } }
  }
  return best.point
}

/**
 * Which way a path runs at `centre`, along its stretch nearest it (the longer of two as near, as at a bend): down
 * or across, and backwards (up or to the left) or not. A conduit's vessel is drawn along it, flowing its way.
 */
export function runAt(points, centre) {
  let best = null
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]]
    const dx = q.x - p.x
    const dy = q.y - p.y
    const length = Math.hypot(dx, dy)
    const { distance } = nearestOnSegment(centre, p, q)
    const nearer = !best || distance < best.distance - 0.5
    const asNearButLonger = best && Math.abs(distance - best.distance) <= 0.5 && length > best.length
    if (nearer || asNearButLonger) best = { distance, length, dx, dy }
  }
  if (!best) return { vertical: false, reverse: false }
  const vertical = Math.abs(best.dy) > Math.abs(best.dx)
  return { vertical, reverse: vertical ? best.dy < 0 : best.dx < 0 }
}

/**
 * A tube's room for its module, moved beside its way where the way is too short to hold it clear of the two
 * compartments it joins, as a link's is: square to the way's longest stretch, the nearer side first.
 */
export function clearOfEnds(zone, points, ends) {
  if (!ends.some((end) => overlaps(zone, end))) return zone
  let longest = [points[0], points[1]]
  for (let i = 1; i < points.length; i++) {
    const [p, q] = [points[i - 1], points[i]]
    if (Math.hypot(q.x - p.x, q.y - p.y) > Math.hypot(longest[1].x - longest[0].x, longest[1].y - longest[0].y))
      longest = [p, q]
  }
  const runsAcross = longest[0].y === longest[1].y
  for (let shift = 8; shift <= 800; shift += 8) {
    for (const sign of [-1, 1]) {
      const moved = runsAcross ? { ...zone, y: zone.y + sign * shift } : { ...zone, x: zone.x + sign * shift }
      if (!ends.some((end) => overlaps(moved, end))) return moved
    }
  }
  return zone
}

export const zoneAt = (centre, size = TUBE_ZONE) => ({ x: centre.x - size.width / 2, y: centre.y - size.height / 2, ...size })

/** Half a bridge's width, between the middles of its two walls: as open as a neck's channel. */
export const BRIDGE_HALF = NECK.open

/**
 * The open channel a bridge makes between two cells that face each other across a gap, side by side or one above the
 * other, clear of their rounded corners: straight across the gap, from one membrane's middle to the other's.
 *
 * @param {{x: number, y: number, width: number, height: number}} a - One cell's outline.
 * @param {{x: number, y: number, width: number, height: number}} b - The other's.
 * @returns {{from: {x: number, y: number}, to: {x: number, y: number}, half: number, vertical: boolean}|null} null
 *   when they overlap, or don't face each other along enough of their sides.
 */
export function bridgeChannel(a, b) {
  const room = 2 * (BRIDGE_HALF + MEMBRANE_BAND_HALF + CELL_RADIUS)
  const across = (low, high) => (high - low >= room ? (low + high) / 2 : null)
  const [left, right] = a.x <= b.x ? [a, b] : [b, a]
  const y = across(Math.max(a.y, b.y), Math.min(bottomOf(a), bottomOf(b)))
  if (right.x > rightOf(left) && y !== null) {
    return { from: { x: rightOf(left), y }, to: { x: right.x, y }, half: BRIDGE_HALF, vertical: false }
  }
  const [upper, lower] = a.y <= b.y ? [a, b] : [b, a]
  const x = across(Math.max(a.x, b.x), Math.min(rightOf(a), rightOf(b)))
  if (lower.y > bottomOf(upper) && x !== null) {
    return { from: { x, y: bottomOf(upper) }, to: { x, y: lower.y }, half: BRIDGE_HALF, vertical: true }
  }
  return null
}

/** The box a bridge's channel takes: its walls, and on into each cell over its membrane. */
export function channelBox({ from, to, half, vertical }) {
  const reach = half + MEMBRANE_BAND_HALF
  return vertical
    ? {
        x: from.x - reach,
        y: from.y - MEMBRANE_BAND_HALF,
        width: 2 * reach,
        height: to.y - from.y + 2 * MEMBRANE_BAND_HALF,
      }
    : {
        x: from.x - MEMBRANE_BAND_HALF,
        y: from.y - reach,
        width: to.x - from.x + 2 * MEMBRANE_BAND_HALF,
        height: 2 * reach,
      }
}

/**
 * Where two rects touch, if they do, and how big a joint there is drawn: on the stretch of edge they share where both
 * run straight, past their rounded corners, as long along it as that stretch allows (no shorter than `least`, nor
 * longer than `size`), as near the middle of what they share as it may; or, with one inside the other, at the middle
 * of the inner one's side facing the most of the outer's inside, across it (see facingInside).
 *
 * @param {Object} a
 * @param {Object} b
 * @param {{radii?: [number, number], size?: {width: number, height: number}, least?: number, keepOut?: Array<Object>,
 *   open?: string}} [options] - How rounded each one's corners are; the joint's size, its height along a side they
 *   share side by side, its width along one they share one above the other; the least it is drawn along it; and, with
 *   one inside the other, what it stops short of in the inner one, such as its name, and the inner one's open side.
 * @returns {{x: number, y: number, size: {width: number, height: number}, nested?: true, vertical?: true,
 *   reverse?: true}|null} Its middle and size; with one inside the other, whether it runs down, and up or left.
 */
export function contact(a, b, { radii = [0, 0], size = { width: 0, height: 0 }, least = 0, keepOut = [], open } = {}) {
  const near = (p, q) => Math.abs(p - q) <= TOUCHING
  const [ra, rb] = radii
  /** Where along the shared stretch the joint's middle goes, and how long it is, at most `length`. */
  const along = (lowA, highA, lowB, highB, length) => {
    const middle = (Math.max(lowA, lowB) + Math.min(highA, highB)) / 2
    const [from, to] = [Math.max(lowA + ra, lowB + rb), Math.min(highA - ra, highB - rb)]
    const long = Math.max(least, Math.min(length, to - from))
    if (to - from < long) return { at: to > from ? (from + to) / 2 : middle, long }
    return { at: Math.min(to - long / 2, Math.max(from + long / 2, middle)), long }
  }
  // One inside the other: at the middle of the inner one's side facing the most of the outer's inside, as a
  // microdomain's open side faces its cell's away from the membrane it lies against.
  const holds = (outer, inner) =>
    inner.x >= outer.x && inner.y >= outer.y && rightOf(inner) <= rightOf(outer) && bottomOf(inner) <= bottomOf(outer)
  const [outer, inner] = holds(a, b) ? [a, b] : holds(b, a) ? [b, a] : []
  if (inner) return facingInside(outer, inner, size, inner === a, { keepOut, open })
  const overlapX = a.x < rightOf(b) && b.x < rightOf(a)
  const overlapY = a.y < bottomOf(b) && b.y < bottomOf(a)
  const sideBySide = (x) => {
    const { at, long } = along(a.y, bottomOf(a), b.y, bottomOf(b), size.height)
    return { x, y: at, size: { width: size.width, height: long } }
  }
  const oneAbove = (y) => {
    const { at, long } = along(a.x, rightOf(a), b.x, rightOf(b), size.width)
    return { x: at, y, size: { width: long, height: size.height } }
  }
  if (overlapY && near(rightOf(a), b.x)) return sideBySide((rightOf(a) + b.x) / 2)
  if (overlapY && near(rightOf(b), a.x)) return sideBySide((rightOf(b) + a.x) / 2)
  if (overlapX && near(bottomOf(a), b.y)) return oneAbove((bottomOf(a) + b.y) / 2)
  if (overlapX && near(bottomOf(b), a.y)) return oneAbove((bottomOf(b) + a.y) / 2)
  return null
}

/** How far short of an inner compartment's far side a joint across its open side stops: clear of the membrane there. */
const FAR_CLEAR = MEMBRANE_BAND_HALF + 4

/** How far short of what it keeps clear of in an inner compartment, as its name, a joint across its open side stops. */
const KEEP_CLEAR = 6

/**
 * Where a joint between a rect and one inside it goes: across the middle of the inner one's open side, as a
 * microdomain's faces its cell's inside, away from the membrane it lies against; where it has none, or no room before
 * the outer one's, its side with the most room.
 * It runs across that side, down across a top or bottom one, from one into the other: into the outer one no further
 * than the room there, into the inner one no further than short of its far side. The way from the first to the
 * second, into the inner one or out of it, is `reverse` where that is up or left. It stops short of what it is to keep
 * clear of in the inner one, as the inner one's name, where that lies across its way.
 *
 * @param {Object} outer
 * @param {Object} inner
 * @param {{width: number, height: number}} size - The joint's size.
 * @param {boolean} fromInner - Whether the inner one is the first.
 * @param {{keepOut?: Array<Object>, open?: string}} [options] - Boxes it stops short of; the inner one's open side.
 * @returns {{x: number, y: number, size: {width: number, height: number}, nested: true, vertical?: true,
 *   reverse?: true, nameAbove?: true}} nameAbove: where the outer one is above it, so its name is drawn there.
 */
function facingInside(outer, inner, size, fromInner, { keepOut = [], open } = {}) {
  const room = {
    right: rightOf(outer) - rightOf(inner),
    left: inner.x - outer.x,
    bottom: bottomOf(outer) - bottomOf(inner),
    top: inner.y - outer.y,
  }
  const roomiest = Object.keys(room).reduce((best, each) => (room[each] > room[best] ? each : best))
  const side = room[open] > 0 ? open : roomiest
  const middle = { x: inner.x + inner.width / 2, y: inner.y + inner.height / 2 }
  // Out of the inner one is right or down from its right or bottom side; into it, from its left or top one.
  const isForward = (side === 'right' || side === 'bottom') === fromInner
  const way = { nested: true, ...(!isForward && { reverse: true }) }
  const isAcrossSide = side === 'right' || side === 'left'
  const half = (isAcrossSide ? size.width : size.height) / 2
  const depth = isAcrossSide ? inner.width : inner.height
  // From the side, signed the way out of the inner one: its far end out, its near end in.
  const edge = { right: rightOf(inner), left: inner.x, bottom: bottomOf(inner), top: inner.y }[side]
  const outward = side === 'right' || side === 'bottom' ? 1 : -1
  // How far in from the side each box across its way lies, along the side its middle and breadth.
  const [across, breadth] = isAcrossSide ? [middle.y, size.height] : [middle.x, size.width]
  const lies = (box) =>
    isAcrossSide
      ? { from: box.y, to: bottomOf(box), depth: outward > 0 ? edge - rightOf(box) : box.x - edge }
      : { from: box.x, to: rightOf(box), depth: outward > 0 ? edge - bottomOf(box) : box.y - edge }
  const shortOf = keepOut
    .map(lies)
    .filter(({ from, to }) => from < across + breadth / 2 && to > across - breadth / 2)
    .map(({ depth }) => depth - KEEP_CLEAR)
  const into = Math.max(0, Math.min(half, depth - FAR_CLEAR, ...shortOf))
  const out = Math.min(half, room[side])
  const centre = edge + (outward * (out - into)) / 2
  if (isAcrossSide) return { x: centre, y: middle.y, size: { width: into + out, height: size.height }, ...way }
  // Its name goes on the outer one's side of it: above, where that is up.
  const vertical = { vertical: true, ...(side === 'top' && { nameAbove: true }) }
  return { x: middle.x, y: centre, size: { width: size.width, height: into + out }, ...vertical, ...way }
}

/**
 * Whether two compartments touch, as the layout sees it: where a gap junction between them can be drawn whole.
 *
 * @param {Object} [a] - The one's rect.
 * @param {Object} [b] - The other's.
 * @returns {boolean}
 */
export function compartmentsTouch(a, b) {
  return !!a && !!b && !!contact(a, b)
}
