import { overlaps } from '../bioView/rects'

/** The room left between modules, enough for a connection to show. */
const MODULE_GAP = 60
const MAX_PASSES = 1000

/**
 * Moves rectangles that overlap, or stand closer than the gap, apart: each pair by half the shorter way out, until
 * none is left. Those already clear of the others stay where they are.
 *
 * @param {{ x: number, y: number, width: number, height: number }[]} rects - Moved in place.
 * @param {number} [gap] - The least room between two.
 */
export function separateRects(rects, gap = MODULE_GAP) {
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let moved = false
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]
        const b = rects[j]
        if (!overlaps(a, b, gap)) continue
        moved = true
        const dx = b.x + b.width / 2 - (a.x + a.width / 2)
        const dy = b.y + b.height / 2 - (a.y + a.height / 2)
        // A pixel over, so rounding never leaves the pair just short of the gap.
        const outX = (a.width + b.width) / 2 + gap - Math.abs(dx) + 1
        const outY = (a.height + b.height) / 2 + gap - Math.abs(dy) + 1
        const [axis, by] = outX < outY ? ['x', dx < 0 ? -outX : outX] : ['y', dy < 0 ? -outY : outY]
        a[axis] -= by / 2
        b[axis] += by / 2
      }
    }
    if (!moved) return
  }
}
