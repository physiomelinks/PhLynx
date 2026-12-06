/**
 * Rects, points and the sides of rects, as the Bio view's layout and edits work with them. A rect is
 * `{x, y, width, height}` from its top-left corner; a side is 'top', 'right', 'bottom' or 'left'.
 */

/** The right edge of a rect. */
export const rightOf = (rect) => rect.x + rect.width

/** The bottom edge of a rect. */
export const bottomOf = (rect) => rect.y + rect.height

/** The middle of a rect. */
export const middleOf = (rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })

/** Whether a side runs across (top or bottom) rather than down. */
export const isAcross = (side) => side === 'top' || side === 'bottom'

/** Whether a rect holds a point, its edges included. */
export const contains = (rect, { x, y }) => x >= rect.x && x <= rightOf(rect) && y >= rect.y && y <= bottomOf(rect)

/**
 * Whether two rects overlap, not just touch. With a gap, whether they come nearer each other than that.
 *
 * @param {Object} a
 * @param {Object} b
 * @param {number} [gap]
 * @returns {boolean}
 */
export const overlaps = (a, b, gap = 0) =>
  a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap

/** How much area two rects share: 0 where they don't overlap. */
export const overlapArea = (a, b) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))

/** A rect from its top-left corner and size. */
export const box = (x, y, width, height) => ({ x, y, width, height })

/** The box round some rects. */
export function boxOf(rects) {
  const left = Math.min(...rects.map((rect) => rect.x))
  const top = Math.min(...rects.map((rect) => rect.y))
  return {
    x: left,
    y: top,
    width: Math.max(...rects.map(rightOf)) - left,
    height: Math.max(...rects.map(bottomOf)) - top,
  }
}

/** A rect grown by `by` on every side (shrunk, when negative, to no less than nothing). */
export const grownBy = (rect, by) => ({
  x: rect.x - by,
  y: rect.y - by,
  width: Math.max(0, rect.width + 2 * by),
  height: Math.max(0, rect.height + 2 * by),
})

/** A box from two corners, in either order. */
export const between = (a, b) => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
})

/** Where a side of a rect is: its y for the top or bottom, its x for the left or right. */
export function sideCoord(rect, side) {
  if (side === 'top') return rect.y
  if (side === 'bottom') return bottomOf(rect)
  if (side === 'left') return rect.x
  return rightOf(rect)
}

/** How far inside a rect a point is from one of its sides: negative outside it. */
export function inwardFrom(rect, side, { x, y }) {
  if (side === 'top') return y - rect.y
  if (side === 'bottom') return rect.y + rect.height - y
  if (side === 'left') return x - rect.x
  return rect.x + rect.width - x
}

/**
 * The stretch of a rect's side from `from` to `to` (0 to 1), as a line, pushed `out` from the side (in, when
 * negative).
 *
 * @returns {[{x: number, y: number}, {x: number, y: number}]}
 */
export function sideLine(rect, side, from, to, out = 0) {
  if (isAcross(side)) {
    const y = side === 'top' ? rect.y - out : bottomOf(rect) + out
    return [
      { x: rect.x + from * rect.width, y },
      { x: rect.x + to * rect.width, y },
    ]
  }
  const x = side === 'left' ? rect.x - out : rightOf(rect) + out
  return [
    { x, y: rect.y + from * rect.height },
    { x, y: rect.y + to * rect.height },
  ]
}

/** Which way is out of a rect through each side. */
export const OUTWARD = Object.freeze({
  top: Object.freeze({ x: 0, y: -1 }),
  bottom: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
  right: Object.freeze({ x: 1, y: 0 }),
})

/**
 * The point nearest another on the segment between two points, and how far along the segment it is.
 *
 * @returns {{t: number, x: number, y: number, distance: number}} t: 0 at `a`, 1 at `b`.
 */
export function nearestOnSegment(point, a, b) {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0
  const [x, y] = [a.x + t * dx, a.y + t * dy]
  return { t, x, y, distance: Math.hypot(point.x - x, point.y - y) }
}
