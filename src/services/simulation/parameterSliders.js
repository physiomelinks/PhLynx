/**
 * Parameter sliders: values a run can try out without changing the model. As in circulatory_autogen, those are the
 * model's parameters: global constants, constants nothing they are connected to supplies, and boundary conditions that
 * use their own value. They are the parameter scan selections in simulationSettingsStore.parameterScanConfig, which
 * SimSettingsDialog also edits and the OMEX export writes for web OpenCOR.
 */
import { isSetAsConstant, resolveBoundaryValues, storeOptions } from '../export/boundaryValues'
import { globalKey, variableKey } from '../../utils/variableKeys'

/**
 * Makes the test of whether a row can have a slider, resolving the workspace's connections once. An initial value
 * (`<state>_init`) is a constant row. Where the connections can't be resolved (a port export rejects), constants can.
 *
 * @param {Array<Object>} nodes - Workspace nodes.
 * @param {Array<Object>} edges - Workspace edges.
 * @param {Object} [libraryStore] - Provides getMathAnalysis, getMathSource and unitDefinitions, as export uses them.
 * @returns {(nodeId: string, row: Object) => boolean}
 */
export function slidableTest(nodes, edges, libraryStore = null) {
  let boundaryValues = null
  try {
    boundaryValues = resolveBoundaryValues(nodes ?? [], edges ?? [], libraryStore?.getMathAnalysis ?? null, storeOptions(libraryStore))
  } catch {
    // Export reports the port; meanwhile only constants slide.
  }
  return (nodeId, row) => {
    if (!row?.name) return false
    if (row.type === 'global_constant') return true
    return boundaryValues ? isSetAsConstant(boundaryValues, nodeId, row) : row.type === 'constant'
  }
}

/**
 * Picks a row's current value as a number.
 *
 * @param {Object} row
 * @param {Function} getGlobalConstant - libraryStore.getGlobalConstant.
 * @returns {number|null}
 */
export function pickDefaultValue(row, getGlobalConstant) {
  // A global constant's value is shared, so a node's own copy may be out of date.
  const value = row.type === 'global_constant' ? getGlobalConstant(row.name)?.value : row.value
  const candidate = row.defaultValue ?? row.initialValue ?? value
  const numeric = Number(candidate)
  return Number.isFinite(numeric) ? numeric : null
}

/**
 * Gives the range a slider starts with: 10% either side of the value.
 *
 * @param {number|null} defaultValue
 * @returns {{min: number|null, max: number|null}}
 */
export function computeScanBounds(defaultValue) {
  if (defaultValue === null || defaultValue === undefined || Number.isNaN(defaultValue)) return { min: null, max: null }
  const spread = Math.abs(defaultValue) * 0.1
  return { min: defaultValue - spread, max: defaultValue + spread }
}

/**
 * Builds a slider definition for a node's row, as a parameter scan selection.
 *
 * @param {Object} node
 * @param {Object} row
 * @param {Function} getGlobalConstant
 * @returns {Object}
 */
export function createSliderDefinition(node, row, getGlobalConstant) {
  const defaultValue = pickDefaultValue(row, getGlobalConstant)
  const bounds = computeScanBounds(defaultValue)
  return {
    key: variableKey(node.id, row.name),
    nodeId: node.id,
    nodeName: node.data.name,
    parameterName: row.name,
    selected: true,
    units: row.units || '',
    type: row.type,
    min: bounds.min,
    default: defaultValue,
    max: bounds.max,
    step: null,
    // A display name, such as a CUFLynx params_for_id `name_for_plotting`; null falls back to nodeName/parameterName.
    label: null,
  }
}

/**
 * Adds or replaces a slider definition.
 *
 * @param {Object} scanConfig - parameterScanConfig.
 * @param {Object} definition
 * @returns {Object} The new config.
 */
export function putSlider(scanConfig, definition) {
  const selections = (scanConfig?.selections ?? []).filter((selection) => selection.key !== definition.key)
  return { ...scanConfig, selections: [...selections, definition] }
}

/**
 * Removes a slider definition.
 *
 * @param {Object} scanConfig
 * @param {string} key
 * @returns {Object} The new config.
 */
export function removeSlider(scanConfig, key) {
  return { ...scanConfig, selections: (scanConfig?.selections ?? []).filter((selection) => selection.key !== key) }
}

/**
 * Gets the key a slider's value is kept under: a global constant's sliders share one value, whichever node
 * they were added on.
 *
 * @param {Object} definition
 * @returns {string}
 */
export function sliderValueKey(definition) {
  return definition.type === 'global_constant' ? globalKey(definition.parameterName) : definition.key
}

/**
 * Groups items by the slider value their definitions share, in the order each value is first met: sliders on one
 * global constant from several instances share one value.
 *
 * @param {Array<Object>} items - Slider definitions, or things holding them.
 * @param {(item: Object) => Object} [definitionOf] - An item's definition; the item itself by default.
 * @returns {Array<{valueKey: string, items: Array<Object>}>}
 */
export function groupBySliderValue(items, definitionOf = (item) => item) {
  const byValue = new Map()
  for (const item of items) {
    const valueKey = sliderValueKey(definitionOf(item))
    if (!byValue.has(valueKey)) byValue.set(valueKey, { valueKey, items: [] })
    byValue.get(valueKey).items.push(item)
  }
  return [...byValue.values()]
}

/**
 * Turns slider values into the overrides a run applies, for the sliders still defined.
 *
 * @param {Array<Object>} definitions - parameterScanConfig.selections.
 * @param {Map<string, number>} values - Slider values by sliderValueKey.
 * @returns {{rows: Map<string, number>, globals: Map<string, number>}}
 */
export function buildParameterOverrides(definitions, values) {
  const rows = new Map()
  const globals = new Map()
  for (const definition of definitions ?? []) {
    const key = sliderValueKey(definition)
    if (!values.has(key)) continue
    const value = values.get(key)
    if (definition.type === 'global_constant') globals.set(definition.parameterName, value)
    else rows.set(definition.key, value)
  }
  return { rows, globals }
}
