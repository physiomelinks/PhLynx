export const cleanName = (value) => sanitiseName(String(value ?? ''))

export function sanitiseName(name) {
  let sanitised = name
    .trim()
    .replace(/\s+/g, '_') // Replace spaces (and multiple spaces) with underscore
    .replace(/[^a-zA-Z0-9_]/g, '') // Remove all invalid characters

  // Ensure it starts with a letter or underscore
  if (sanitised && !/^[a-zA-Z_]/.test(sanitised)) {
    sanitised = '_' + sanitised
  }

  return sanitised
}

/**
 * Gets `base` if it is free, else the first free numbered name made from it.
 *
 * @param {string} base
 * @param {(name: string) => boolean} isTaken
 * @param {Object} [options]
 * @param {number} [options.start=1] - The first number tried.
 * @param {(base: string, n: number) => string} [options.format] - Makes a numbered name; `base_n` by default.
 * @returns {string}
 */
export function uniqueName(base, isTaken, { start = 1, format = (stem, n) => `${stem}_${n}` } = {}) {
  let name = base
  for (let n = start; isTaken(name); n++) name = format(base, n)
  return name
}

/**
 * Gets `baseName`, or `baseName_1`, `baseName_2`, ... if it is taken.
 *
 * @param {string} baseName
 * @param {Set<string>} takenNames
 * @returns {string}
 */
export function getUniqueName(baseName, takenNames) {
  return uniqueName(baseName, (name) => takenNames.has(name))
}

/**
 * Gets the id after the highest numbered one with a prefix: `prefix0` when there is none.
 *
 * @param {Iterable<string>} ids - The ids already taken.
 * @param {string} prefix - Such as `edge_`; the number follows it.
 * @returns {string}
 */
export function nextSequentialId(ids, prefix) {
  let maxId = -1
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue
    const number = parseInt(id.slice(prefix.length), 10)
    if (!isNaN(number) && number > maxId) maxId = number
  }
  return `${prefix}${maxId + 1}`
}
