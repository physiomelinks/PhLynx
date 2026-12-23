/**
 * Builds parameter-table rows from a MathAnalysis, keeping whatever the previous rows already hold.
 * Pure (no Vue, no DOM), so it is safe in a worker.
 *
 * A row's type says where its value comes from:
 * - `variable`: this component's math computes it (state, assigned, VoI, or solved implicitly in a
 *   DAE). Only computed rows are variables, and computed rows always are.
 * - `boundary_condition`: another module supplies it through a port.
 * - `constant` / `global_constant`: the parameter pane supplies it. The default for a new row.
 * A port doesn't settle which of these a row is, since the connected module may compute it or take
 * it as its own boundary condition, so a stored type is always kept. A row the module config lists
 * keeps its configured type, as CA does, unless its math computes it (then `variable`: the maths wins).
 * Ports only re-type a stale `variable` of a row the config doesn't list (user-authored math): in a
 * port it becomes a boundary condition, else a constant.
 */
import { ACCESS, NO_ACCESS } from '../../utils/constants'
import { accessFromInterface, findImplicitVariables, findVoiNames, inferType, initialiserNameOf, isEmpty, isNumericLiteral, syncInitialiserUnits } from '../../utils/variables'

export const SIMPLE_MODE = 'simple'
export const ADVANCED_MODE = 'advanced'

/**
 * Maps the editor's Simple Mode flag to a reconcile mode.
 *
 * @param {boolean} isSimple - Whether Simple Mode is on.
 * @returns {'simple'|'advanced'}
 */
export const modeFor = (isSimple) => (isSimple ? SIMPLE_MODE : ADVANCED_MODE)

/**
 * Gets the roles the math gives its variables, as used by inferType. A DAE's implicit unknowns can
 * only be variables nothing supplies: a row with a value, a port or a global supplies one, as do the
 * math's defaults and initial values for a variable without a row yet.
 *
 * @param {import('./analyzeMath').MathAnalysis} analysis
 * @param {Array} rows - Rows giving units the math doesn't declare, and the values and types already set.
 * @param {Map<string, string>} [defaults] - Values for variables without a row.
 * @returns {{states: Set<string>, assigned: Set<string>, voi: Set<string>, implicit: Set<string>}}
 */
function getRoles(analysis, rows, defaults = new Map()) {
  const rowsByName = new Map(rows.map((row) => [row.name, row]))
  const voi = findVoiNames(analysis, (name) => rowsByName.get(name)?.units)
  const roles = { states: new Set(analysis.stateVariables), assigned: new Set(analysis.assigned), voi }
  const initialValues = new Map(analysis.declared.map((variable) => [variable.name, variable.initialValue]))
  const isSupplied = (name) => {
    const row = rowsByName.get(name)
    if (!row) return isNumericLiteral(defaults.get(name)) || isNumericLiteral(initialValues.get(name))
    if (row.type === 'variable') return false
    // A blank constant the math has a value for is a value missing, not an unknown.
    return row.type !== 'constant' || !isEmpty(row.value) || !isEmpty(defaults.get(name))
  }
  const computed = new Set(rows.filter((row) => row.type === 'variable').map((row) => row.name))
  return { ...roles, implicit: findImplicitVariables(analysis, roles, isSupplied, computed) }
}

/**
 * Lists what a math computes itself: its states, assigned variables, VoI and what a DAE solves implicitly.
 *
 * @param {import('./analyzeMath').MathAnalysis} analysis
 * @param {Array} rows - The instance's rows, giving units and the values and types set.
 * @returns {Set<string>}
 */
export function findComputedNames(analysis, rows) {
  const { states, assigned, voi, implicit } = getRoles({ declared: [], stateVariables: [], assigned: [], ...analysis }, rows)
  return new Set([...states, ...assigned, ...voi, ...implicit])
}

/**
 * Resolves a row's type from what the math computes, what the ports carry and the stored type.
 *
 * @param {string} name
 * @param {{states: Set, assigned: Set, voi: Set, implicit: Set}} roles
 * @param {Object|undefined} previousRow
 * @param {Set<string>|null} portVariables - Names the instance's ports carry; null keeps a stored `variable`.
 * @param {string} [configType] - The type the module config gives it, if it lists it.
 * @returns {string} The row type.
 */
function resolveRowType(name, roles, previousRow, portVariables, configType) {
  if (inferType(name, roles) === 'variable') return 'variable'
  const storedType = previousRow?.type
  if (configType) {
    // A `variable` the maths stopped computing goes back to its configured type; any other stored type was chosen.
    return !storedType || (storedType === 'variable' && configType !== 'variable') ? configType : storedType
  }
  if (!storedType) return 'constant'
  if (storedType !== 'variable' || !portVariables) return storedType
  return portVariables.has(name) ? 'boundary_condition' : 'constant'
}

/**
 * Lists the variable names a set of ports carries. Saved ports may hold `{ name }` objects.
 *
 * @param {Array} [ports=[]]
 * @returns {Set<string>}
 */
export function getPortVariables(ports = []) {
  const names = (ports ?? []).flatMap((port) => (Array.isArray(port.variables) ? port.variables : []))
  return new Set(names.map((variable) => (typeof variable === 'object' && variable !== null ? variable.name : variable)))
}

/**
 * The types a module config gives its variables, by name. A module PhLynx made from a CellML model's connections
 * has placeholder types, so it gives none: it is marked `typesInferred`, and its subtype is `cellml_import_…` (see
 * parseCellMLConnections), which also marks those in workspaces saved without the flag.
 *
 * @param {{moduleRef?: string, variables?: Array<{name: string, type?: string}>, typesInferred?: boolean}|null|undefined}
 *   module - A library module.
 * @returns {Map<string, string>}
 */
export function configuredTypes(module) {
  if (module?.typesInferred || /:cellml_import_/.test(module?.moduleRef ?? '')) return new Map()
  return new Map((module?.variables ?? []).filter((variable) => variable.type).map((variable) => [variable.name, variable.type]))
}

/**
 * Lists the rows the math computes though their module config gives them a value type (constant, boundary
 * condition or global constant): they are `variable` here, and an export gives the instance a config of its own.
 *
 * @param {Array} rows
 * @param {Map<string, string>} configTypes - From configuredTypes.
 * @returns {Array<{name: string, configType: string}>}
 */
export function findConfigTypeClashes(rows, configTypes) {
  return (rows ?? [])
    .filter((row) => row.type === 'variable' && configTypes.has(row.name) && configTypes.get(row.name) !== 'variable')
    .map((row) => ({ name: row.name, configType: configTypes.get(row.name) }))
}

/**
 * Re-types rows after the ports change, without rebuilding them. States keep their type.
 *
 * @param {Array} rows - Mutated in place.
 * @param {import('./analyzeMath').MathAnalysis|null} analysis
 * @param {Set<string>} portVariables - Names the instance's ports carry.
 * @param {Map<string, string>} [configTypes] - From configuredTypes: rows the config lists keep its types.
 * @returns {Array} The same `rows`.
 */
export function applyPortTypes(rows, analysis, portVariables, configTypes = new Map()) {
  if (!analysis) return rows
  const roles = getRoles(analysis, rows)
  for (const row of rows) {
    if (row.stateRole === 'state') continue
    const type = resolveRowType(row.name, roles, row, portVariables, configTypes.get(row.name))
    if (type !== row.type) row.type = type
  }
  return rows
}

/**
 * Lists the names the math declares but no equation uses, such as a parameter kept for later.
 * Initialisers named by a declaration's initial value are left out, since their state brings them.
 *
 * @param {import('./analyzeMath').MathAnalysis|null} analysis
 * @returns {string[]} In declaration order.
 */
export function findUnusedDeclared(analysis) {
  if (!analysis) return []
  const referenced = new Set(analysis.referenced)
  const initialisers = new Set(
    analysis.declared.map((variable) => variable.initialValue).filter((value) => value && !isNumericLiteral(value))
  )
  const names = analysis.declared.map((variable) => variable.name)
  return [...new Set(names)].filter((name) => !referenced.has(name) && !initialisers.has(name))
}

/**
 * Pairs each state with the variable supplying its initial value. Declarations win, and previous
 * rows fill in any pairing the declarations can't show.
 *
 * @param {import('./analyzeMath').MathAnalysis} analysis
 * @param {Array} previousRows
 * @param {Set<string>} stateNames
 * @returns {Map<string, string>} State name to initialiser name.
 */
function findInitialiserPairings(analysis, previousRows, stateNames) {
  const declaredByName = new Map(analysis.declared.map((variable) => [variable.name, variable]))
  const initialiserOf = new Map()

  for (const stateName of stateNames) {
    const initialValue = declaredByName.get(stateName)?.initialValue
    if (initialValue && !isNumericLiteral(initialValue)) initialiserOf.set(stateName, initialValue)
  }
  for (const row of previousRows) {
    if (row.stateRole === 'state' && stateNames.has(row.name) && row.initialiser && !initialiserOf.has(row.name)) {
      initialiserOf.set(row.name, row.initialiser)
    }
  }
  return initialiserOf
}

/**
 * @typedef {Object} RowContext
 * @property {{states: Set, assigned: Set, voi: Set, implicit: Set}} roles
 * @property {Set<string>|null} portVariables - Names the instance's ports carry; null if unknown.
 * @property {Map<string, string>} defaults - Values taken out of the math, for rows with none yet.
 * @property {Map<string, string>} configTypes - The module config's types (see configuredTypes).
 */

/** The derivation that sets a row's value, which a rebuilt row keeps so it stays read-only. */
const derivationOf = (row) => (row?.derivation ? { derivation: row.derivation } : {})

/**
 * Builds a Simple Mode row, where the table owns units, value, type and access.
 *
 * @param {string} name
 * @param {import('./analyzeMath').DeclaredVariable|undefined} declaration
 * @param {Object|undefined} previousRow
 * @param {RowContext} context
 * @returns {Object} A new row.
 */
function buildSimpleModeRow(name, declaration, previousRow, { roles, portVariables, defaults, configTypes }) {
  const seededValue = declaration && isNumericLiteral(declaration.initialValue) ? declaration.initialValue.trim() : ''
  return {
    name,
    units: previousRow?.units || declaration?.units || '',
    access: previousRow?.access ?? (declaration ? accessFromInterface(declaration.interface) : ACCESS),
    value: previousRow?.value ?? defaults.get(name) ?? seededValue,
    type: resolveRowType(name, roles, previousRow, portVariables, configTypes.get(name)),
    data_reference: previousRow?.data_reference ?? null,
    ...derivationOf(previousRow),
  }
}

/**
 * Builds an Advanced Mode row, where the text owns units and initial values.
 *
 * @param {string} name
 * @param {import('./analyzeMath').DeclaredVariable} declaration
 * @param {Object|undefined} previousRow
 * @param {RowContext} context
 * @returns {Object} A new row, with `textInit` when the text sets an initial value.
 */
function buildAdvancedModeRow(name, declaration, previousRow, { roles, portVariables, defaults, configTypes }) {
  const hasInitialValue = !!declaration.initialValue
  const defaultAccess = roles.voi.has(name) ? accessFromInterface(declaration.interface) : ACCESS
  return {
    name,
    units: declaration.units,
    access: previousRow?.access ?? defaultAccess,
    value: previousRow?.value ?? defaults.get(name) ?? (declaration.initialValue || ''),
    // A missing initial value doesn't make it a variable: the value is set outside the math.
    type: resolveRowType(name, roles, previousRow, portVariables, configTypes.get(name)),
    data_reference: previousRow?.data_reference ?? null,
    ...derivationOf(previousRow),
    ...(hasInitialValue ? { textInit: declaration.initialValue } : {}),
  }
}

/**
 * Marks each current state and points it at a real initialiser row, creating `<state>_init` only
 * when nothing supplies one. Existing pairings, including shared ones, are left alone.
 *
 * @param {Array} rows - Mutated in place.
 * @param {string[]} stateNames - States in the current math.
 * @returns {Array} The same `rows`.
 */
function resolveStateInitialisers(rows, stateNames) {
  const currentStateNames = new Set(stateNames)
  const rowsByName = new Map(rows.map((row) => [row.name, row]))

  for (const row of rows) {
    if (row.stateRole === 'state' && !currentStateNames.has(row.name)) {
      delete row.stateRole
      delete row.initialiser
    }
  }

  for (const stateName of currentStateNames) {
    const stateRow = rowsByName.get(stateName)
    if (!stateRow) continue

    stateRow.stateRole = 'state'
    stateRow.type = 'variable'
    if (stateRow.initialiser && rowsByName.has(stateRow.initialiser)) continue

    const defaultName = initialiserNameOf(stateName)
    let initialiserRow = rowsByName.get(defaultName)
    if (!initialiserRow) {
      const seed = String(stateRow.value ?? '').trim()
      initialiserRow = {
        name: defaultName,
        value: isNumericLiteral(seed) ? seed : '',
        units: stateRow.units,
        type: 'constant',
        access: NO_ACCESS,
        // The state's value was its initial value, so its source moves with it.
        data_reference: stateRow.data_reference ?? null,
      }
      rows.push(initialiserRow)
      rowsByName.set(defaultName, initialiserRow)
    }
    stateRow.initialiser = defaultName
  }

  return rows
}

/**
 * Builds the parameter rows for an analysis, keeping every value already set in `previousRows`.
 * Used on instance creation, on every editor change, and when saved math is applied to siblings.
 *
 * @param {import('./analyzeMath').MathAnalysis|null} analysis - With null, `previousRows` is returned.
 * @param {Array} [previousRows=[]] - Existing rows; never mutated.
 * @param {Object} [options]
 * @param {'simple'|'advanced'} [options.mode='simple'] - Whether the table or the text owns declarations.
 * @param {Iterable<string>|null} [options.portVariables=null] - Names the instance's ports carry; null keeps stored types.
 * @param {Map<string, string>} [options.defaults] - Values for rows that have none yet: a new instance's
 *   math defaults (libraryStore.getMathDefaults), or values typed into the text. A value someone cleared
 *   stays blank.
 * @param {Map<string, string>} [options.configTypes] - The module config's types (see configuredTypes).
 * @returns {Array} New row objects.
 */
export function reconcileRows(
  analysis,
  previousRows = [],
  { mode = SIMPLE_MODE, portVariables = null, defaults = new Map(), configTypes = new Map() } = {}
) {
  if (!analysis) return previousRows

  const previousByName = new Map(previousRows.map((row) => [row.name, row]))
  const declaredByName = new Map(analysis.declared.map((variable) => [variable.name, variable]))
  const stateNames = new Set(analysis.stateVariables)
  const initialiserOf = findInitialiserPairings(analysis, previousRows, stateNames)
  const context = {
    roles: getRoles(analysis, previousRows, defaults),
    portVariables: portVariables ? new Set(portVariables) : null,
    defaults,
    configTypes,
  }

  const rows = []
  const listedNames = new Set()
  // State roles are set by resolveStateInitialisers; here a state only records its pairing.
  const addRow = (row) => {
    if (listedNames.has(row.name)) return
    listedNames.add(row.name)
    if (stateNames.has(row.name)) row.initialiser = initialiserOf.get(row.name)
    rows.push(row)
  }

  if (mode === SIMPLE_MODE) {
    // A row the math still declares stays even if no equation uses it, so its value and source aren't lost. So does
    // one the defaults give a value, e.g. a generated constant, since its declaration has no value of its own.
    const keptDeclared = analysis.declared
      .map((variable) => variable.name)
      .filter((name) => previousByName.has(name) || isNumericLiteral(defaults.get(name)))
    for (const name of new Set([...analysis.referenced, ...initialiserOf.values(), ...keptDeclared])) {
      addRow(buildSimpleModeRow(name, declaredByName.get(name), previousByName.get(name), context))
    }
  } else {
    for (const declaration of analysis.declared) {
      addRow(buildAdvancedModeRow(declaration.name, declaration, previousByName.get(declaration.name), context))
    }
  }

  // Keep an initialiser known only from previous rows rather than silently dropping it.
  for (const name of new Set(initialiserOf.values())) {
    const previousRow = previousByName.get(name)
    if (!listedNames.has(name) && previousRow) addRow({ ...previousRow })
  }

  resolveStateInitialisers(rows, analysis.stateVariables)
  syncInitialiserUnits(rows, { overwrite: mode === SIMPLE_MODE })
  return rows
}

/**
 * Fills blank row values from defaults, e.g. the values a locked math's source generates. Rows with
 * a value keep it.
 *
 * @param {Array} rows - Never mutated.
 * @param {Map<string, string>} defaults
 * @returns {Array} The rows, with copies for those filled.
 */
export function fillBlankValues(rows, defaults) {
  if (!defaults.size) return rows
  return rows.map((row) => (isEmpty(row.value) && defaults.has(row.name) ? { ...row, value: defaults.get(row.name) } : row))
}

/**
 * Gets the defaults a module keeps when its source regenerates its math, e.g. a diagram saved again: a variable the
 * module already had keeps its default, and only one new to it takes the source's value.
 *
 * @param {Map<string, string>} values - The values the source generates (separateParameters).
 * @param {Map<string, string>} previousDefaults - The module's defaults before the save (libraryStore.getMathDefaults).
 * @returns {Map<string, string>}
 */
export function keepDefaults(values, previousDefaults) {
  return new Map([...values].map(([name, value]) => [name, previousDefaults.has(name) ? previousDefaults.get(name) : value]))
}

/**
 * Renames rows, e.g. after a diagram edit renamed the variables its elements generate, so their values go with them.
 * A row a rename leaves under a name another row now takes is dropped.
 *
 * @param {Array} rows - Never mutated.
 * @param {Map<string, string>} renames - Each old name to its new one.
 * @returns {Array} The rows, with copies for those renamed.
 */
export function renameRows(rows, renames) {
  if (!renames?.size) return rows
  const renamed = rows.map((row) => {
    const name = renames.get(row.name)
    const initialiser = row.initialiser && renames.get(row.initialiser)
    if (!name && !initialiser) return row
    return { ...row, ...(name && { name }), ...(initialiser && { initialiser }) }
  })
  const targets = new Set(renames.values())
  return renamed.filter((row, index) => !targets.has(row.name) || renames.has(rows[index].name))
}

/**
 * Renames a source's values to match renamed rows (renameRows).
 *
 * @param {Map<string, string>} values - Never mutated.
 * @param {Map<string, string>} renames - Each old name to its new one.
 * @returns {Map<string, string>}
 */
export function renameValues(values, renames) {
  if (!renames?.size) return values
  const renamed = new Map([...values].filter(([name]) => !renames.has(name)))
  renames.forEach((name, old) => {
    if (values.has(old)) renamed.set(name, values.get(old))
  })
  return renamed
}

/**
 * Renames the variables ports carry (renameRows).
 *
 * @param {Array} ports - Never mutated.
 * @param {Map<string, string>} renames - Each old name to its new one.
 * @returns {Array}
 */
export function renamePortVariables(ports, renames) {
  if (!renames?.size || !ports) return ports
  return ports.map((port) =>
    (port.variables ?? []).some((name) => renames.has(name))
      ? { ...port, variables: port.variables.map((name) => renames.get(name) ?? name) }
      : port
  )
}
