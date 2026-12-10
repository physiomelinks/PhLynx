/**
 * The `@opencor/plot` groups that simulation charts line up and move together in, one per sync key. A group is a
 * symbol, so unrelated plots on the page can't join it by using the same name.
 */
const groups = new Map()

/**
 * Gets the group of the charts with a sync key.
 *
 * @param {string|null} key
 * @returns {symbol|undefined} The group, or undefined with no key.
 */
export function plotGroup(key) {
  if (!key) return undefined
  if (!groups.has(key)) groups.set(key, Symbol(key))
  return groups.get(key)
}
