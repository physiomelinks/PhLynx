/**
 * Config values: a module config holds its rows' names and kinds, never their values, which a parameter set holds.
 * Values a config still holds, from an older workspace or a module built with them, move to the set it points to.
 *
 * @typedef {import('./parse').Param} Param
 * @typedef {import('../../stores/defaultParametersStore').ParamSet} ParamSet
 */
import { isEmpty } from '../variables'
import { setEntriesFromVariables } from './instanceSet'

/**
 * Whether rows hold any value.
 *
 * @param {Array<{value?: string|null}>|undefined} rows
 * @returns {boolean}
 */
export const holdsValues = (rows) => (rows ?? []).some((row) => !isEmpty(row.value))

/**
 * Gives a config's rows without their values or their sources.
 *
 * @param {Array} rows
 * @returns {Array} New rows.
 */
export const withoutValues = (rows) => (rows ?? []).map((row) => ({ ...row, value: null, data_reference: null }))

/**
 * Gives the values rows hold as a set's entries, leaving out the blank ones.
 *
 * @param {Array} rows
 * @returns {{globals: Map<string, Param>, values: Map<string, Param>}}
 */
export const valuedSetEntries = (rows) => setEntriesFromVariables((rows ?? []).filter((row) => !isEmpty(row.value)))

/** A set's entries that hold a value, by name. */
const valuedEntries = (set) =>
  new Map([...set.globals, ...set.values].filter(([, param]) => param.value !== null).map(([name, param]) => [name, param.value]))

/**
 * Whether a set holds exactly the given values: the same names, each with the same value.
 *
 * @param {ParamSet} set
 * @param {{globals: Map<string, Param>, values: Map<string, Param>}} entries
 * @returns {boolean}
 */
export function holdsSameValues(set, entries) {
  const held = valuedEntries(set)
  const wanted = valuedEntries(entries)
  return held.size === wanted.size && [...wanted].every(([name, value]) => held.get(name) === value)
}

/**
 * Gives a set's entries with the given values added where it holds none, so an instance it seeds takes them as it
 * took its config's.
 *
 * @param {ParamSet} set
 * @param {{globals: Map<string, Param>, values: Map<string, Param>}} entries
 * @returns {{globals: Map<string, Param>, values: Map<string, Param>}|null} Null when the set already holds them all.
 */
export function fillSetGaps(set, entries) {
  const globals = new Map(set.globals)
  const values = new Map(set.values)
  let isFilled = false
  const fill = (list, name, param) => {
    const held = values.get(name) ?? globals.get(name)
    if (held && held.value !== null) return
    const target = values.has(name) ? values : globals.has(name) ? globals : list
    target.set(name, held ? { ...held, value: param.value } : param)
    isFilled = true
  }
  entries.globals.forEach((param, name) => fill(globals, name, param))
  entries.values.forEach((param, name) => fill(values, name, param))
  return isFilled ? { globals, values } : null
}
