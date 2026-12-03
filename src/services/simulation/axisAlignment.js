/**
 * Putting several series' x values on one axis: the times of a protocol's experiments shown together, or the input
 * values of a prediction plot. Values equal to 12 significant figures are one point. (Tracked runs line their
 * variables of integration up by their own rule, in trackedRuns.js.)
 */

// Times equal to 12 significant figures are the same point, as experiments on one grid compute theirs apart.
const keyOf = (time) => Number(time).toPrecision(12)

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
  const byKey = new Map()
  for (const values of timeArrays) for (const time of values) if (!byKey.has(keyOf(time))) byKey.set(keyOf(time), time)
  const times = [...byKey.values()].sort((a, b) => a - b)
  const indexByKey = new Map(times.map((time, index) => [keyOf(time), index]))
  return {
    times,
    positions: timeArrays.map((values) => Int32Array.from(values, (time) => indexByKey.get(keyOf(time)))),
  }
}

/**
 * Lists each value once, in order, those equal to 12 significant figures being one, as mergeTimes does.
 *
 * @param {number[]} values
 * @returns {{values: number[], indexOf: Function}} `indexOf` gives a value's place.
 */
export function mergeValues(values) {
  const byKey = new Map()
  for (const value of values) if (!byKey.has(keyOf(value))) byKey.set(keyOf(value), value)
  const merged = [...byKey.values()].sort((a, b) => a - b)
  const places = new Map(merged.map((value, index) => [keyOf(value), index]))
  return { values: merged, indexOf: (value) => places.get(keyOf(value)) }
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
