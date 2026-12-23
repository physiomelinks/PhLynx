/** The library's units files, and what is derived from them: names, definitions and expansions. */

import { computed, ref } from 'vue'

import { AFFINE_UNIT_CONVERSIONS, GENERATED_UNITS_FILE, STANDARD_UNITS } from '../../utils/constants'
import { unitsModelXml } from '../../utils/unitExpression'
import { expandUnits, extractUnitDefinitions, extractUnitNames, mergeUnitDefinitions } from '../../utils/units'

/**
 * The units files' state, actions and derived state, as the library store composes them.
 *
 * @returns {Object}
 */
export function createUnits() {
  const availableUnits = ref([])

  // TODO - move to a storage of units - currently store entire units files.
  /**
   * Adds a units file, or replaces the model of the file already under its name.
   *
   * @param {{ componentFile: string, model: string }} payload
   * @param {{ replace?: boolean }} [options] - replace: false keeps a file already under the name, so a built-in
   *   units file never displaces a workspace's own one.
   */
  function addUnitsFile(payload, { replace = true } = {}) {
    const existingFile = availableUnits.value.find((f) => f.componentFile === payload.componentFile) // SMELL - units files also called component files
    if (existingFile) {
      if (replace) existingFile.model = payload.model
    } else {
      availableUnits.value.push(payload)
    }
  }

  /**
   * Removes a units file.
   *
   * @param {string} componentFile
   */
  function removeUnitsFile(componentFile) {
    availableUnits.value = availableUnits.value.filter((f) => f.componentFile !== componentFile)
  }

  /**
   * Adds a units made from a typed expression, or a new base units, to the generated units file, creating the file
   * if needed.
   *
   * @param {{ name: string, parts: Array<{ units: string, prefix: number, exponent: number, multiplier: number }> }} units
   *   From interpretUnitExpression, every part a CellML built-in units or a base units in the generated file; or no
   *   parts for a new base units.
   */
  function addGeneratedUnits({ name, parts }) {
    const file = availableUnits.value.find((f) => f.componentFile === GENERATED_UNITS_FILE)
    const definitions = extractUnitDefinitions(file?.model)
    definitions.set(name, parts)
    addUnitsFile({ componentFile: GENERATED_UNITS_FILE, model: unitsModelXml(definitions) })
  }

  const availableUnitNames = computed(() => {
    const names = new Set([...STANDARD_UNITS, ...Object.keys(AFFINE_UNIT_CONVERSIONS)])
    for (const file of availableUnits.value) {
      extractUnitNames(file.model).forEach((name) => names.add(name))
    }
    return names
  })

  /** Every library units definition, the first of each name winning. Derived, so never saved. */
  const unitDefinitions = computed(() => mergeUnitDefinitions(availableUnits.value.map((file) => file.model)))

  /** Each units name's SI base-unit expansion, for display. Derived, so never saved. */
  const unitExpansions = computed(() => expandUnits(availableUnits.value.map((file) => file.model)))

  /** Each units name expanded only as far as CellML's built-in units, e.g. "10⁻³ V". Derived, so never saved. */
  const builtInUnitExpansions = computed(() =>
    expandUnits(
      availableUnits.value.map((file) => file.model),
      { builtIn: true },
    ),
  )

  /** Base units in the generated units file, e.g. `number_of_sharks`, which new generated units can build on. */
  const generatedBaseUnits = computed(() => {
    const file = availableUnits.value.find((f) => f.componentFile === GENERATED_UNITS_FILE)
    const definitions = extractUnitDefinitions(file?.model)
    return new Set([...definitions].filter(([, parts]) => !parts.length).map(([name]) => name))
  })

  return {
    availableUnits,
    addUnitsFile,
    removeUnitsFile,
    addGeneratedUnits,
    availableUnitNames,
    unitDefinitions,
    unitExpansions,
    builtInUnitExpansions,
    generatedBaseUnits,
  }
}
