/**
 * Reads and writes localStorage without throwing. Storage can be unavailable (a private window, blocked cookies) or
 * full, and a remembered preference is never worth failing for.
 */

/** Keys more than one module needs to know. Changing one loses what users have stored under it. */
export const STORAGE_KEYS = Object.freeze({
  noticesCache: 'phlynx-notices-cache',
  nodeThemesCache: 'phlynx-node-themes-cache',
})

/**
 * Reads a stored string.
 *
 * @param {string} key
 * @param {*} [fallback=null] - Returned when nothing is stored, storage is unavailable or `parse` throws.
 * @param {(raw: string) => *} [parse] - Turns the stored string into the value returned.
 * @returns {*}
 */
export function readStored(key, fallback = null, parse) {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null) return fallback
    return parse ? parse(raw) : raw
  } catch {
    return fallback
  }
}

/**
 * Stores a value as a string.
 *
 * @param {string} key
 * @param {*} value
 * @returns {boolean} Whether it was stored; false when storage is full or unavailable.
 */
export function writeStored(key, value) {
  try {
    window.localStorage.setItem(key, String(value))
    return true
  } catch {
    return false
  }
}

/**
 * Reads a value stored as JSON.
 *
 * @param {string} key
 * @param {*} [fallback=null] - Returned when nothing is stored, storage is unavailable or the JSON is unreadable.
 * @returns {*}
 */
export function readJson(key, fallback = null) {
  return readStored(key, fallback, JSON.parse)
}

/**
 * Stores a value as JSON.
 *
 * @param {string} key
 * @param {*} value
 * @returns {boolean} Whether it was stored; false when storage is full or unavailable, or the value can't be written.
 */
export function writeJson(key, value) {
  try {
    return writeStored(key, JSON.stringify(value))
  } catch {
    return false
  }
}

/**
 * Removes a stored value.
 *
 * @param {string} key
 */
export function removeStored(key) {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Storage unavailable: nothing to remove.
  }
}
