/**
 * Finds where a connection would drive a CellDL store: a coupling that puts a store's amount in a group another
 * instance computes would set it twice (see resolveBoundaryValues' `overdetermined`), unless it is marked
 * `drivesState`, so the connection sets the store and the store's own equation and initial value are dropped for that
 * instance. drivenStoreQuestions.js asks the user about them.
 */
import { drivenEnd, isDrivableRow, isPlain, resolveBoundaryValues } from './boundaryValues'
import { variableTypes } from '../../utils/multiport'
import { nodeNamesById } from '../../utils/nodes'
import { variableKey } from '../../utils/variableKeys'

/**
 * Finds the first unmarked coupling, on the given edges, whose marking would let the rest of its group drive a CellDL
 * store (resolveBoundaryValues' `drivable`). Only a store a coupling pairs directly counts, at the end a mark drives.
 *
 * @param {Array} nodes - Workspace nodes.
 * @param {Array} edges - Workspace edges, with the couplings as they would be.
 * @param {Set<string>} edgeIds - The edges whose couplings are being made.
 * @param {(mathRef: string) => (Object|null)} [getMathAnalysis] - As resolveBoundaryValues takes it.
 * @param {{isCelldlMath: (mathRef: string) => boolean}} options - As resolveBoundaryValues takes them.
 * @returns {{edgeId: string, index: number, name: string, instance: string, from: string[]}|null}
 */
export function findDrivableCoupling(nodes, edges, edgeIds, getMathAnalysis, options) {
  if (!options?.isCelldlMath) return null
  let resolved
  try {
    resolved = resolveBoundaryValues(nodes, edges, getMathAnalysis, options)
  } catch {
    return null // a malformed multiport, which export reports
  }
  if (!resolved.drivable.length) return null
  const drivable = new Map(resolved.drivable.map((entry) => [entry.key, entry]))
  const rows = new Map(nodes.flatMap((node) => (node.data?.variables ?? []).map((row) => [variableKey(node.id, row.name), { node, row }])))
  // As resolveBoundaryValues picks the end a mark drives.
  const isStore = (key) => {
    const found = rows.get(key)
    return isDrivableRow(found?.row, found?.node.data?.mathRef, options.isCelldlMath)
  }
  const names = nodeNamesById(nodes)

  for (const edge of edges) {
    if (!edgeIds.has(edge.id)) continue
    const couplings = edge.data?.couplings ?? []
    for (let index = 0; index < couplings.length; index++) {
      const { sourcePort, targetPort, drivesState } = couplings[index]
      if (drivesState) continue
      let sourceTypes, targetTypes
      try {
        sourceTypes = variableTypes(sourcePort ?? {})
        targetTypes = variableTypes(targetPort ?? {})
      } catch {
        continue
      }
      for (let i = 0; i < Math.min(sourceTypes.length, targetTypes.length); i++) {
        const sourceName = sourcePort.variables?.[i]
        const targetName = targetPort.variables?.[i]
        if (!sourceName || !targetName || !isPlain(sourceTypes[i]) || !isPlain(targetTypes[i])) continue
        const key = drivenEnd(variableKey(edge.source, sourceName), variableKey(edge.target, targetName), isStore)
        const entry = key && drivable.get(key)
        if (entry) return { edgeId: edge.id, index, name: entry.name, instance: names.get(entry.nodeId), from: entry.from }
      }
    }
  }
  return null
}
