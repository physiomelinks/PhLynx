import { getHandleId, buildHandles, buildGhostHandles } from '../../utils/handles'
import { MAIN_NODE_TYPE, SOURCE_HANDLE_TYPE, TARGET_HANDLE_TYPE } from '../../utils/constants'
import { edgeIdBetween, resolvePortCouplings, checkAndClaimCouplings } from '../../utils/edges'
import { getId as getNextNodeId } from '../../utils/nodes'
import { configuredTypes, getPortVariables, reconcileRows } from '../math/reconcileRows'
import { isEmpty } from '../../utils/variables'
import { seedInstance, seedRefFor } from '../../utils/parameters/seed'
import { findModule } from '../../utils/namespaces'
import { listWithMore, plural } from '../../utils/text'

/**
 * Builds an instance's variables from its math analysis. The module's configured rows keep its values and types, a
 * blank one staying blank to be reported missing; only rows the module doesn't list take the values taken out of its
 * math.
 *
 * @param {Object} moduleData
 * @param {Object|null} mathAnalysis
 * @param {Map<string, string>} mathDefaults - From libraryStore.getMathDefaults.
 * @returns {Array} Parameter rows.
 */
function resolveInstanceVariables(moduleData, mathAnalysis, mathDefaults) {
  const moduleRows = moduleData.variables ?? []
  if (!mathAnalysis) return moduleRows.map((variable) => ({ ...variable }))
  // reconcileRows fills only rows with no value (null), so a blank module row is passed as ''.
  const templateRows = moduleRows.map((variable) => (isEmpty(variable.value) ? { ...variable, value: '' } : variable))
  return reconcileRows(mathAnalysis, templateRows, {
    portVariables: getPortVariables(moduleData.ports),
    defaults: mathDefaults,
    configTypes: configuredTypes(moduleData),
  })
}

export function buildInstance(
  nodeId,
  name,
  nodeType,
  moduleData,
  handles,
  position = null,
  mathAnalysis = null,
  mathDefaults = new Map()
) {
  const conditionalProperties = position 
    ? { position } 
    : { position: { x: 100, y: 100 }, style: { opacity: 0 } }

  return {
    id: nodeId,
    type: nodeType,
    ...conditionalProperties, 
    data: {
      name,
      mathRef: moduleData.mathRef,
      moduleRef: moduleData.moduleRef,
      variables: resolveInstanceVariables(moduleData, mathAnalysis, mathDefaults),
      ports: moduleData.ports,
      handles,
    },
  }
}

/**
 * Gives the data an instance of a module starts with, before it has a name or handles: what checks against a module's
 * own configuration and module replacement compare with.
 *
 * @param {Object} moduleData
 * @param {Object|null} [mathAnalysis]
 * @param {Map<string, string>} [mathDefaults] - From libraryStore.getMathDefaults.
 * @returns {Object} The node's data.
 */
export const instanceDataFor = (moduleData, mathAnalysis = null, mathDefaults = new Map()) =>
  buildInstance(null, '', null, moduleData, [], null, mathAnalysis, mathDefaults).data

/**
 * Builds an instance node for each instance array row, seeded with its parameter set: the row's `parameterisation`,
 * else its module's default.
 *
 * @returns {{pendingInstances: Array, problems: string[]}}
 */
function buildInstances(
  instanceRefs,
  availableModules,
  getMathAnalysis,
  currentNodes,
  progressCallback,
  getMathDefaults,
  getParameterSet,
  preferredNamespace
) {
  const pendingInstances = []
  const problems = []
  let nodeId = getNextNodeId(currentNodes.map((n) => n.id))

  instanceRefs.forEach((instanceRef, index) => {
    if (progressCallback) {
      progressCallback(index, instanceRefs.length, instanceRef.name)
    }

    const { module, ambiguous } = findModule(
      availableModules,
      instanceRef.module_type,
      instanceRef.module_subtype,
      preferredNamespace
    )
    // A row the library has no one module for is left out: the dialog checks every row before an import, but a
    // namespace cancelled while it loads leaves out the configs it brought.
    const moduleRef = `${instanceRef.module_type}:${instanceRef.module_subtype}`
    if (ambiguous.length) {
      problems.push(`${instanceRef.name}: ${moduleRef} is defined in several namespaces (${ambiguous.join(', ')}).`)
      return
    }
    if (!module) {
      problems.push(`${instanceRef.name}: no module ${moduleRef} is loaded.`)
      return
    }

    const nodeType = MAIN_NODE_TYPE
    const ghostHandles = buildGhostHandles()
    const handles = buildHandles(instanceRef, ghostHandles)
    
    let position = null
    if (instanceRef.x !== undefined && instanceRef.y !== undefined) {
      position = { x: instanceRef.x, y: instanceRef.y }
    }

    const mathAnalysis = getMathAnalysis?.(module.mathRef) ?? null
    const mathDefaults = getMathDefaults?.(module.mathRef) ?? new Map()
    const instance = buildInstance(nodeId, instanceRef.name, nodeType, module, handles, position, mathAnalysis, mathDefaults)
    if (instanceRef.recordExtras) instance.data.recordExtras = instanceRef.recordExtras
    const seedRef = seedRefFor(module, instanceRef.parameterisation)
    pendingInstances.push(seedInstance(instance, (seedRef && getParameterSet?.(module.mathRef, seedRef)) || null))

    nodeId = getNextNodeId([nodeId])
  })

  return { pendingInstances, problems }
}

/**
 * Builds the edges an instance array's `out_instances` describe, between the instances built for it.
 *
 * @param {Array<Object>} instanceRefs - Instance array rows.
 * @param {Array<Object>} pendingInstances - From buildInstances.
 * @returns {{pendingEdges: Array, warnings: string[]}} `warnings` says which edges were left out, and why.
 */
function buildEdges(instanceRefs, pendingInstances) {
  const pendingEdges = []
  const warnings = []
  /** Leaves an edge out, saying why on the console and in the warnings. */
  const skip = (message) => {
    console.warn(`[buildEdges] ${message}`)
    warnings.push(message)
  }

  const nodeMap = new Map(pendingInstances.map((n) => [n.data.name, n]))

  // Tracks consumed single-connection port label slots across all edges built so far.
  // Populated via checkAndClaimCouplings; see portKey in utils/edges.js for the key format.
  const usedPortKeys = new Set()

  // For each target node, track how many times it has been connected to as a
  // target so far — this is its inp_modules ordinal index for the next edge.
  const targetInboundCount = new Map()

  instanceRefs.forEach((instanceRef) => {

    if (!instanceRef.out_instances) return

    const sourceNode = nodeMap.get(instanceRef.name)

    if (!sourceNode) return

    const targets = instanceRef.out_instances.split(' ').filter((t) => t.trim())
    targets.forEach((targetName, sourceIndex) => {
      const targetNode = nodeMap.get(targetName)
      if (!targetNode) return

      const sourceHandle = sourceNode.data.handles.find(
        (p) => p.type === SOURCE_HANDLE_TYPE && p.name === targetName
      )

      const targetHandle = targetNode.data.handles.find(
        (p) => p.type === TARGET_HANDLE_TYPE && p.name === instanceRef.name
      )

      if (!sourceHandle || !targetHandle) {
        skip(`${instanceRef.name} → ${targetName}: neither has a handle for the other.`)
        return
      }

      // how many times this target node has already been connected
      // to as a target. 
      const targetIndex = targetInboundCount.get(targetName) ?? 0

      // Resolve the specific port couplings for this conduit edge, taking
      // ordinal position into account for repeated same-label slots.
      const couplings = resolvePortCouplings(
        sourceNode.data.ports ?? [],
        targetNode.data.ports ?? [],
        sourceIndex,
        targetIndex,
      )

      if (couplings.length === 0) {
        skip(`${instanceRef.name} → ${targetName}: no ports with matching labels.`)
        return
      }

      // Enforce the non-multiport single-connection constraint.
      // All-or-nothing: if any coupling violates it, the whole conduit is rejected.
      const { valid, conflicts } = checkAndClaimCouplings(
        instanceRef.name,
        targetName,
        couplings,
        usedPortKeys
      )

      if (!valid) {
        skip(`${instanceRef.name} → ${targetName}: ${conflicts.join(' ')}`)
        return
      }

      // Increment the target's inbound count only after a successful edge
      targetInboundCount.set(targetName, targetIndex + 1)

      pendingEdges.push({
        id: edgeIdBetween(sourceNode.id, targetNode.id),
        source: sourceNode.id,
        target: targetNode.id,
        sourceHandle: getHandleId(sourceHandle),
        targetHandle: getHandleId(targetHandle),
        data: {
          couplings,
        },
      })
    })
  })

  return { pendingEdges, warnings }
}

// Connections listed in a notice before the rest are counted.
const MAX_LISTED_CONNECTIONS = 5

/**
 * The notice of the connections an import left out (buildWorkflowGraph's `warnings`).
 *
 * @param {string[]} warnings
 * @returns {{title: string, message: string}|null} Null when none were left out.
 */
export function leftOutConnectionsNotice(warnings) {
  if (!warnings?.length) return null
  return {
    title: 'Connections Left Out',
    message: `${plural(warnings.length, 'connection')} in the file couldn't be made:\n${listWithMore(warnings, MAX_LISTED_CONNECTIONS, { separator: '\n', more: '\n…and ' })}`,
  }
}

/**
 * Builds the nodes and edges an instance array describes.
 *
 * @param {Array<Object>} instanceRefs - Instance array rows.
 * @param {Map<string, Object>} availableModules
 * @param {Function} getMathAnalysis
 * @param {Array} currentNodes
 * @param {Function} [progressCallback]
 * @param {(mathRef: string) => Map<string, string>} [getMathDefaults]
 * @param {(mathRef: string, ref: string) => Object|null} [getParameterSet] - Gives the set an instance is seeded with.
 * @param {string|null} [preferredNamespace] - The namespace the instance array targets; its modules are
 *   preferred where several namespaces define a row's type and subtype (see findModule).
 * @returns {{pendingInstances: Array, pendingEdges: Array, problems: string[], warnings: string[]}} `problems` names
 *   the rows left out because the library has no one module for them; `warnings` the edges left out, and why (see
 *   leftOutConnectionsNotice).
 */
export function buildWorkflowGraph(
  instanceRefs,
  availableModules,
  getMathAnalysis,
  currentNodes,
  progressCallback = null,
  getMathDefaults = null,
  getParameterSet = null,
  preferredNamespace = null
) {
  const { pendingInstances, problems } = buildInstances(
    instanceRefs,
    availableModules,
    getMathAnalysis,
    currentNodes,
    progressCallback,
    getMathDefaults,
    getParameterSet,
    preferredNamespace
  )
  const { pendingEdges, warnings } = buildEdges(instanceRefs, pendingInstances)
  return { pendingInstances, pendingEdges, problems, warnings }
}
