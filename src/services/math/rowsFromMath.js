import { getModuleFormat } from '../moduleFormats'
import { configuredTypes, fillBlankValues, getPortVariables, reconcileRows } from './reconcileRows'

/**
 * Rebuilds a node's rows from its math, keeping their values. A row the math newly needs starts blank: the math's
 * defaults only seed new instances. Locked math (e.g. generated from a diagram) can't be edited to fill them, so its
 * blank rows take the math's defaults.
 *
 * @param {Object} libraryStore
 * @param {Object} data - The node's data: its rows, ports and module.
 * @param {string} mathRef - The math the node now uses.
 * @returns {Array|null} The rows, or null while the math has no analysis.
 */
export function rowsFromMath(libraryStore, data, mathRef) {
  const analysis = libraryStore.getMathAnalysis(mathRef)
  if (!analysis) return null
  const isLocked = getModuleFormat(libraryStore.getMathFormat(mathRef)).isMathLocked
  const defaults = isLocked ? libraryStore.getMathDefaults(mathRef) : new Map()
  const rows = reconcileRows(analysis, data.variables ?? [], {
    portVariables: getPortVariables(data.ports),
    defaults,
    configTypes: configuredTypes(libraryStore.availableModules.get(data.moduleRef)),
  })
  return isLocked ? fillBlankValues(rows, defaults) : rows
}
