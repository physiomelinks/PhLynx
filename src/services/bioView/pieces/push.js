/**
 * Pushing one piece out of another's way, as the layout does for a piece drawn bigger than its frame and a resize
 * does for what stands beside the piece resized.
 */

import { bottomOf, overlaps, rightOf } from '../rects.js'

/**
 * Where a piece is pushed to by another that has moved or grown: right or down, whichever way it lay from the other
 * before, the lesser where both, keeping the gap it had from it, `gap` at most. It starts to move as the other comes
 * that near and moves as far as the other's edge does from then on.
 *
 * @param {Object} wasA - Where the pushing piece was.
 * @param {Object} nowA - Where it is now.
 * @param {Object} wasB - Where the piece in its way was.
 * @param {Object} nowB - Where that one is now.
 * @param {number} gap - The most room kept between them.
 * @returns {Object|null} Where the piece in the way goes; null where it isn't in the way.
 */
export function pushedClear(wasA, nowA, wasB, nowB, gap) {
  const kept = { x: Math.min(gap, wasB.x - rightOf(wasA)), y: Math.min(gap, wasB.y - bottomOf(wasA)) }
  // As near as it may come either way; it is in the way where it is nearer both ways.
  const reach = { ...nowA, width: nowA.width + Math.max(0, kept.x), height: nowA.height + Math.max(0, kept.y) }
  if (!overlaps(reach, nowB)) return null
  const right = kept.x >= 0 ? rightOf(reach) - nowB.x : Infinity
  const down = kept.y >= 0 ? bottomOf(reach) - nowB.y : Infinity
  if (right === Infinity && down === Infinity) return null
  return right <= down ? { ...nowB, x: nowB.x + right } : { ...nowB, y: nowB.y + down }
}
