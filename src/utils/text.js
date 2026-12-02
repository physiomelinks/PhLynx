/**
 * Counts a noun: `1 file`, `2 files`.
 *
 * @param {number} count
 * @param {string} noun - The singular.
 * @param {string} [pluralForm] - The plural, when it isn't the noun plus `s`.
 * @returns {string}
 */
export function plural(count, noun, pluralForm = `${noun}s`) {
  return `${count} ${count === 1 ? noun : pluralForm}`
}

/**
 * Joins the first items of a list, saying how many more there are: `a, b and 3 more`.
 *
 * @param {string[]} items
 * @param {number} limit - How many to show.
 * @param {Object} [options]
 * @param {string} [options.separator=', ']
 * @param {string} [options.more=' and '] - What comes before the count of the rest; toasts use ` …and `.
 * @returns {string}
 */
export function listWithMore(items, limit, { separator = ', ', more = ' and ' } = {}) {
  const shown = items.slice(0, limit).join(separator)
  return items.length > limit ? `${shown}${more}${items.length - limit} more` : shown
}

/**
 * Joins a list as prose: `a, b and c`. A single item is returned as it is.
 *
 * @param {string[]} items
 * @returns {string}
 */
export function joinWithAnd(items) {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]
}
