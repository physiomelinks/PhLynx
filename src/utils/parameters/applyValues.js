/**
 * Applies loaded parameter values to instance rows. A value never changes a row's type: a boundary
 * condition's value stays a fallback, used only while no connection supplies it (as in
 * circulatory_autogen), and a computed row's value is not applied.
 */

import { listWithMore } from '../text'

/** Most skipped rows a message names. */
const MAX_NAMED_SKIPPED = 3

/**
 * A value as compared: a number by value, a blank as itself.
 *
 * @param {*} value
 * @returns {*}
 */
export const comparableValue = (value) =>
  value !== null && value !== '' && Number.isFinite(Number(value)) ? String(Number(value)) : value

/**
 * The data reference of a loaded value. A value read from CellML has none: it keeps the current one while the value
 * and its units are the same.
 *
 * @param {{value?: string, units?: string, data_reference?: string}} loaded
 * @param {{value?: string, units?: string, data_reference?: string}} [current] - What the loaded value replaces.
 * @returns {string}
 */
export function loadedDataReference(loaded, current) {
  if (loaded.data_reference != null) return loaded.data_reference.trim()
  const text = (value) => comparableValue(String(value ?? '').trim())
  const isSame = text(loaded.value) === text(current?.value) && text(loaded.units) === text(current?.units)
  return isSame ? (current?.data_reference ?? '') : ''
}

/**
 * Applies values to a node's rows, keeping each row's type.
 *
 * @param {Array} variables - The node's rows.
 * @param {(name: string) => ({value?: string, data_reference?: string}|undefined)} valueFor - The value for a row name.
 * @returns {{variables: Array, updated: number, skipped: string[]}} New rows, how many took a value, and the names of
 *   computed rows whose value was not applied.
 */
export function applyParameterValues(variables, valueFor) {
  let updated = 0
  const skipped = []
  const rows = variables.map((variable) => {
    const match = valueFor(variable.name.trim())
    if (!match) return variable
    if (variable.type === 'variable') {
      skipped.push(variable.name)
      return variable
    }
    updated++
    return { ...variable, value: match.value?.trim() ?? '', data_reference: loadedDataReference(match, variable) }
  })
  return { variables: rows, updated, skipped }
}

/** The config type of a parameter shared by every module. */
const GLOBAL_TYPE = 'global_constant'
/** The module circulatory_autogen writes a global constant under: `global/R` is the global `R`. */
const GLOBAL_COMPONENT = 'global'
/** Joins the levels of a nested instance's path in circulatory_autogen's flat (instance) name: heart/lv is heart__lv. */
const LEVEL_SEPARATOR = '__'

/**
 * The global constant a parameters file's row names: `R` for `R` or `global/R`.
 *
 * @param {string} variableName - A row's `variable_name`.
 * @returns {string}
 */
export function globalParameterName(variableName) {
  const name = variableName.trim()
  return name.startsWith(`${GLOBAL_COMPONENT}/`) ? name.slice(GLOBAL_COMPONENT.length + 1) : name
}

/** A skipped entry for a row whose units differ from its variable's. */
const unitMismatch = (nodeName, name, fileUnits, units) => ({
  nodeName,
  name,
  unitMismatch: true,
  detail: `${fileUnits.trim()}, not ${units.trim()}`,
})

/**
 * The rows of a parameters file that set a global constant, as `R` or `global/R`, each with its constant's `name`.
 * As in circulatory_autogen, the first row for a name wins, and one whose units differ from the constant's is refused.
 *
 * @param {Array<{variable_name: string, units: string}>} rows
 * @param {Map<string, string>} units - The units of each global constant a row may set.
 * @returns {{globals: Array<Object>, skipped: Array}} The rows to set, and the refused rows as skipped entries.
 */
export function globalParameters(rows, units) {
  const globals = new Map()
  for (const entry of rows) {
    const name = globalParameterName(entry.variable_name)
    if (!name.includes('/') && units.has(name) && !globals.has(name)) globals.set(name, { ...entry, name })
  }
  const matching = (entry) => entry.units.trim() === units.get(entry.name).trim()
  return {
    globals: [...globals.values()].filter(matching),
    skipped: [...globals.values()]
      .filter((entry) => !matching(entry))
      .map((entry) => unitMismatch(GLOBAL_COMPONENT, entry.name, entry.units, units.get(entry.name))),
  }
}

/**
 * Sets the global constants a parameters file's rows name, replacing values already set: the file is authoritative,
 * as in circulatory_autogen. Only constants the nodes declare as global are set, in the units they declare.
 *
 * @param {Array} nodes - Workspace nodes with `data.variables`.
 * @param {Array<Object>} rows - The file's rows.
 * @param {{getGlobalConstant: Function, assignGlobalConstant: Function}} store - The library store.
 * @returns {{updated: number, skipped: Array}} How many values changed, and the refused rows as skipped entries.
 */
export function loadGlobalParameters(nodes, rows, store) {
  const units = new Map()
  for (const variable of nodes.flatMap((node) => node.data.variables)) {
    const name = variable.name.trim()
    if (variable.type === GLOBAL_TYPE && !units.has(name)) units.set(name, variable.units)
  }
  const { globals, skipped } = globalParameters(rows, units)
  let updated = 0
  for (const { name, value, units: rowUnits, data_reference } of globals) {
    const current = store.getGlobalConstant(name)
    if (current?.value === value && current?.data_reference === data_reference) continue
    store.assignGlobalConstant(name, value, rowUnits, data_reference, true)
    updated++
  }
  return { updated, skipped }
}

/**
 * Splits `<instance>/<variable>` names (circulatory_autogen's form; `heart/lv/E_A` for a nested instance) into
 * values by node name, then by variable name. A nested path names the node of its flat name (`heart__lv`), else
 * the node of its last instance segment (`lv`); paths that differ before that segment and name the same row,
 * none naming the node exactly, are ambiguous.
 *
 * @returns {{byInstance: Map<string, Map<string, object>>, ambiguous: Array}} Values by node name then variable
 *   name, and the ambiguous rows as skipped entries.
 */
function slashParameters(instanceNames, rows) {
  const candidates = new Map()
  for (const entry of rows) {
    const path = entry.variable_name.trim()
    const split = path.lastIndexOf('/')
    const prefix = path.slice(0, split)
    const flat = prefix.split('/').join(LEVEL_SEPARATOR)
    const instance = [prefix, flat].find((name) => instanceNames.has(name)) ?? prefix.split('/').pop()
    const key = `${instance}/${path.slice(split + 1)}`
    if (!candidates.has(key)) candidates.set(key, new Map())
    // As in circulatory_autogen, the first row for a name wins.
    if (candidates.get(key).has(prefix)) continue
    candidates.get(key).set(prefix, { entry, exact: instance === prefix || instance === flat })
  }

  const byInstance = new Map()
  const ambiguous = []
  for (const [key, byPrefix] of candidates) {
    const split = key.lastIndexOf('/')
    const [instance, name] = [key.slice(0, split), key.slice(split + 1)]
    // A path naming the instance itself beats nested paths ending in it.
    const exact = [...byPrefix.values()].filter((candidate) => candidate.exact)
    const chosen = exact.length === 1 ? exact[0] : byPrefix.size === 1 ? [...byPrefix.values()][0] : undefined
    if (!chosen) {
      ambiguous.push(...[...byPrefix.keys()].map((prefix) => ({ nodeName: prefix, name, ambiguous: true })))
      continue
    }
    if (!byInstance.has(instance)) byInstance.set(instance, new Map())
    byInstance.get(instance).set(name, chosen.entry)
  }
  return { byInstance, ambiguous }
}

/**
 * Matches a parameters file's `<instance>/<variable>` and `<variable>_<instance>` rows to each node's constants and
 * boundary conditions, by exact name, and applies them. Bare and `global/<variable>` rows are left to
 * globalParameters.
 *
 * @param {Array} nodes - Workspace nodes with `data.name` and `data.variables`; not changed.
 * @param {Array<{variable_name: string, units: string, value: string, data_reference: string}>} rows
 * @returns {{variablesById: Map<string, Array>, updated: number, skipped: Array}}
 *   Each changed node's new rows, how many rows took a value, and the rows left as they were: computed rows,
 *   rows in other units than their variable's (`unitMismatch`, with the two units as `detail`), nested names that
 *   end in the same instance and variable as another (`ambiguous`), whether or not that instance is a node, and
 *   `global/` names with a path after `global/` (`nestedGlobal`), which name no global.
 */
export function applyParametersToNodes(nodes, rows) {
  const variablesById = new Map()
  let updated = 0

  // `global/R` rows set global constants (globalParameters), never a node's rows: `global/lv/E` is skipped.
  const isSlashName = (entry) => entry.variable_name.includes('/')
  const isGlobalName = (entry) => globalParameterName(entry.variable_name) !== entry.variable_name.trim()
  const isInstanceName = (entry) => isSlashName(entry) && !isGlobalName(entry)
  const instanceNames = new Set(nodes.map((node) => node.data.name))
  const { byInstance, ambiguous } = slashParameters(instanceNames, rows.filter(isInstanceName))
  const nestedGlobals = rows
    .filter(isGlobalName)
    .map((entry) => globalParameterName(entry.variable_name))
    .filter((name) => name.includes('/'))
    .map((name) => ({ nodeName: GLOBAL_COMPONENT, name, nestedGlobal: true }))
  const skipped = [...ambiguous, ...nestedGlobals]

  // `<variable>_<instance>` names match exactly, the first row for a name winning, as in circulatory_autogen.
  const underscoreByName = new Map()
  for (const entry of rows.filter((entry) => !isSlashName(entry))) {
    const name = entry.variable_name.trim()
    if (!underscoreByName.has(name)) underscoreByName.set(name, entry)
  }

  for (const node of nodes) {
    const instance = node.data.name
    const slashByName = byInstance.get(instance)
    const byName = new Map(node.data.variables.map((variable) => [variable.name.trim(), variable]))
    // A `<instance>/<variable>` row wins over a `<variable>_<instance>` row; one in other units is refused. A global
    // constant takes only its bare name's value (globalParameters), never an instance's.
    const valueFor = (name) => {
      const { type, units } = byName.get(name)
      const entry = type === GLOBAL_TYPE ? undefined : (slashByName?.get(name) ?? underscoreByName.get(`${name}_${instance}`))
      if (!entry || entry.units.trim() === units.trim()) return entry
      skipped.push(unitMismatch(instance, name, entry.units, units))
    }
    const result = applyParameterValues(node.data.variables, valueFor)
    if (result.updated || result.skipped.length) variablesById.set(node.id, result.variables)
    updated += result.updated
    skipped.push(...result.skipped.map((name) => ({ nodeName: instance, name })))
  }

  return { variablesById, updated, skipped }
}

/**
 * Describes the rows whose loaded values were not applied, naming at most three of each kind.
 *
 * @param {Array<{nodeName: string, name: string, ambiguous?: boolean, nestedGlobal?: boolean,
 *   unitMismatch?: boolean, detail?: string}>} skipped
 * @returns {string}
 */
export function skippedParametersMessage(skipped) {
  const describe = (rows, one, many, separator) => {
    if (!rows.length) return ''
    const list = listWithMore(
      rows.map(({ nodeName, name, detail }) => `${nodeName}${separator}${name}${detail ? ` (${detail})` : ''}`),
      MAX_NAMED_SKIPPED
    )
    if (rows.length === 1) return `1 value wasn't applied, as ${one}: ${list}.`
    return `${rows.length} values weren't applied, as ${many}: ${list}.`
  }
  return [
    describe(
      skipped.filter((row) => row.unitMismatch),
      "its units differ from its variable's",
      "their units differ from their variables'",
      '.'
    ),
    describe(
      skipped.filter((row) => !row.ambiguous && !row.nestedGlobal && !row.unitMismatch),
      "its variable is computed by its module's math",
      "their variables are computed by their modules' math",
      '.'
    ),
    describe(
      skipped.filter((row) => row.ambiguous),
      'its nested name ends in the same instance and variable as another',
      'their nested names end in the same instance and variable as another',
      '/'
    ),
    describe(
      skipped.filter((row) => row.nestedGlobal),
      'a global/ row sets only a global constant, and its name has a path after global/',
      'a global/ row sets only a global constant, and their names have a path after global/',
      '/'
    ),
  ]
    .filter(Boolean)
    .join(' ')
}
