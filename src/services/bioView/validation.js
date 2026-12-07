/**
 * What the Bio view's file validators share: the pieces of a template (pieces/model.js) and skin libraries
 * (skinLibrary.js). Each collects errors and warnings as messages naming where in the file they are.
 */

/** Whether a value is a plain object: not null, not an array. */
export const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

/** What an id's rule says, for an id of `lengths` characters ('1-32', say). */
export const idRule = (lengths) =>
  `must start with a letter and use only lower-case letters, digits and hyphens (${lengths} characters)`

/** Warns about, and so drops, every key of `raw` that `known` does not list. */
export function warnUnknown(raw, known, where, warnings) {
  for (const key of Object.keys(raw)) {
    if (!known.includes(key)) warnings.push(`${where}: unknown key "${key}" was ignored.`)
  }
}

/**
 * Reads a trimmed, bounded text.
 *
 * @param {Object} raw
 * @param {string} field
 * @param {number} max - The most characters it may have.
 * @param {string} where
 * @param {string[]} errors
 * @param {{required?: boolean}} [options]
 * @returns {string|undefined} Undefined when left out or blank.
 */
export function readText(raw, field, max, where, errors, { required = false } = {}) {
  const value = raw[field]
  if (value === undefined || value === null || value === '') {
    if (required) errors.push(`${where}: "${field}" is required.`)
    return undefined
  }
  if (typeof value !== 'string') {
    errors.push(`${where}: "${field}" must be text.`)
    return undefined
  }
  const text = value.trim()
  if (required && !text) errors.push(`${where}: "${field}" is required.`)
  if (text.length > max) errors.push(`${where}: "${field}" must be at most ${max} characters.`)
  return text || undefined
}

/**
 * Freezes a value and everything in it.
 *
 * @param {*} value
 * @param {{skipFrozen?: boolean}} [options] - Whether to leave what is frozen already, and what is in it, as it is.
 * @returns {*} The value.
 */
export function deepFreeze(value, { skipFrozen = false } = {}) {
  if (value && typeof value === 'object' && !(skipFrozen && Object.isFrozen(value))) {
    Object.values(value).forEach((each) => deepFreeze(each, { skipFrozen }))
    Object.freeze(value)
  }
  return value
}
