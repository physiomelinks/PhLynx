/**
 * Putting several series' x values on one axis: the times of a protocol's experiments shown together, tracked runs'
 * variables of integration, or the input values of a prediction plot. One rule says when two values are one point
 * (isSamePoint), wherever PhLynx asks.
 */

/**
 * Whether two x values are the same point: equal to within a billionth of the larger, or of 1 near zero, as runs on
 * one grid compute their points apart.
 *
 * @param {number} a
 * @param {number} b
 * @returns {boolean}
 */
export const isSamePoint = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

/**
 * Finds where each sub-experiment of a protocol's experiment lies on its time axis.
 *
 * @param {Array<{startIndex: number, endIndex: number}>|undefined} subs - The experiment's, from its plan.
 * @param {Float64Array} values - The times shown.
 * @returns {Array<{from: number, to: number, number: number}>} None for a run of one; `number` counts from 1.
 */
export function findSegments(subs, values) {
  if (!subs || subs.length < 2) return []
  return subs
    .filter(({ startIndex }) => startIndex < values.length)
    .map(({ startIndex, endIndex }, index) => ({
      from: values[startIndex],
      to: values[Math.min(endIndex, values.length - 1)],
      number: index + 1,
    }))
}

/**
 * Puts several runs' times on one axis: every time any of them has, once, in order.
 *
 * @param {Array<ArrayLike<number>>} timeArrays - Each run's times.
 * @returns {{times: number[], positions: Array<Int32Array>}} The axis, and where each run's times are on it.
 */
export function mergeTimes(timeArrays) {
  // Every time, sorted, each the same point as the last one kept joining it.
  const entries = timeArrays.flatMap((values, run) => Array.from(values, (time, index) => ({ time, run, index })))
  entries.sort((a, b) => a.time - b.time)
  const times = []
  const positions = timeArrays.map((values) => new Int32Array(values.length))
  for (const { time, run, index } of entries) {
    if (!times.length || !isSamePoint(times.at(-1), time)) times.push(time)
    positions[run][index] = times.length - 1
  }
  return { times, positions }
}

/**
 * Lists each value once, in order, values that are the same point being one, as mergeTimes does.
 *
 * @param {number[]} values
 * @returns {{values: number[], indexOf: Function}} `indexOf` gives the place of one of the values.
 */
export function mergeValues(values) {
  const { times, positions } = mergeTimes([values])
  const places = new Map(values.map((value, index) => [value, positions[0][index]]))
  return { values: times, indexOf: (value) => places.get(value) }
}

/**
 * Spreads a run's values over a shared time axis, with gaps where it has no point.
 *
 * @param {ArrayLike<number>} values
 * @param {Int32Array} positions - Where each value goes, from mergeTimes.
 * @param {number} length - The axis's length.
 * @returns {Array<number|null>}
 */
export function spreadValues(values, positions, length) {
  const spread = new Array(length).fill(null)
  for (let i = 0; i < values.length; i++) spread[positions[i]] = values[i]
  return spread
}
