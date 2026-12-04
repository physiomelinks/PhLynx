import { getHandleId, buildHandles, buildGhostHandles } from '../../utils/handles'
import { MAIN_NODE_TYPE, SOURCE_HANDLE_TYPE, TARGET_HANDLE_TYPE } from '../../utils/constants'
import { edgeHeldPorts, resolvePortCouplings } from '../../utils/edges'
import { getId as getNextNodeId } from '../../utils/nodes'
import { getPortVariables, reconcileRows } from '../math/reconcileRows'
import { isBlank } from '../../utils/variables'
import { seedInstance, seedRefFor } from '../../utils/parameters/seed'
import { findModule } from '../../utils/namespaces'

/**
 * Builds an instance's variables from its math analysis, keeping the module's configured values
 * and filling the rest from the values taken out of its math.
 *
 * @param {Object} moduleData
 * @param {Object|null} mathAnalysis
 * @param {Map<string, string>} mathDefaults - From libraryStore.getMathDefaults.
 * @returns {Array} Parameter rows.
 */
function resolveInstanceVariables(moduleData, mathAnalysis, mathDefaults) {
  // A module's blank value means none was configured, so the math's default should fill it.
  const templateRows = (moduleData.variables ?? []).map((variable) =>
    isBlank(variable.value) ? { ...variable, value: null } : variable
  )
  if (mathAnalysis) {
    return reconcileRows(mathAnalysis, templateRows, {
      portVariables: getPortVariables(moduleData.ports),
      defaults: mathDefaults,
    })
  }
  return templateRows.map((variable) => ({
    ...variable,
    value: variable.value ?? mathDefaults.get(variable.name) ?? null,
  }))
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
 * Builds an instance node for each instance array row, seeded with its parameter set: the row's `parameterisation`,
 * else its module's default.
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
    if (ambiguous.length) {
      console.warn(
        `Module "${instanceRef.name}" (${instanceRef.module_type}:${instanceRef.module_subtype}) ` +
          `is defined in several namespaces: ${ambiguous.join(', ')}`
      )
    } else if (!module) {
      console.warn(
        `No config found for module "${instanceRef.name}" ` +
          `(module_type: ${instanceRef.module_type}, module_subtype: ${instanceRef.module_subtype})`
      )
    }

    if (progressCallback && index === instanceRefs.length) {
      progressCallback(instanceRefs.length, instanceRefs.length, 'Building connections...')
    }

    const nodeType = MAIN_NODE_TYPE
    const ghostHandles = buildGhostHandles()
    const handles = buildHandles(instanceRef, ghostHandles)
    
    let position = null
    if (instanceRef.x !== undefined && instanceRef.y !== undefined) {
      position = { x: instanceRef.x, y: instanceRef.y }
    }

    const mathAnalysis = module ? getMathAnalysis?.(module.mathRef) ?? null : null
    const mathDefaults = (module && getMathDefaults?.(module.mathRef)) ?? new Map()
    const instance = buildInstance(nodeId, instanceRef.name, nodeType, module, handles, position, mathAnalysis, mathDefaults)
    const seedRef = module && seedRefFor(module, instanceRef.parameterisation)
    pendingInstances.push(seedInstance(instance, (seedRef && getParameterSet?.(module.mathRef, seedRef)) || null))

    nodeId = getNextNodeId([nodeId])
  })

  return pendingInstances
}

function buildEdges(instanceRefs, pendingInstances) {

  const pendingEdges = []

  const nodeMap = new Map(pendingInstances.map((n) => [n.data.name, n]))

  // Each row's inputs, in the order its inp_instances lists them, which orders its same-label entrance ports.
  const inputsOf = new Map(
    instanceRefs.map((ref) => [ref.name, (ref.inp_instances ?? '').split(' ').filter((name) => name.trim())])
  )

  instanceRefs.forEach((instanceRef) => {

    if (!instanceRef.out_instances) return

    const sourceNode = nodeMap.get(instanceRef.name)

    if (!sourceNode || sourceNode.data.error) return

    const targets = instanceRef.out_instances.split(' ').filter((t) => t.trim())
    targets.forEach((targetName) => {
      const targetNode = nodeMap.get(targetName)
      if (!targetNode || targetNode.data.error) return

      const sourceHandle = sourceNode.data.handles.find(
        (p) => p.type === SOURCE_HANDLE_TYPE && p.name === targetName
      )

      const targetHandle = targetNode.data.handles.find(
        (p) => p.type === TARGET_HANDLE_TYPE && p.name === instanceRef.name
      )

      if (!sourceHandle || !targetHandle) {
        console.warn(
          `[buildEdges] Could not find matching handles between "${instanceRef.name}" and "${targetName}" — skipping.`
        )
        return
      }

      // As CA maps the array: rows in order, past the slots edges made so far use, the target's entrance ports
      // of a label taken by its inputs in inp_instances order (see resolvePortCouplings).
      const inputs = inputsOf.get(targetName) ?? []
      const precedingInputs = inputs
        .slice(0, Math.max(inputs.indexOf(instanceRef.name), 0))
        .map((name) => nodeMap.get(name)?.data.ports ?? [])
      const sourcePorts = sourceNode.data.ports ?? []
      const targetPorts = targetNode.data.ports ?? []
      const held = edgeHeldPorts(sourceNode.id, sourcePorts, targetNode.id, targetPorts, pendingEdges, null)
      const couplings = resolvePortCouplings(sourcePorts, targetPorts, { held, precedingInputs })

      if (couplings.length === 0) {
        console.warn(
          `[buildEdges] No compatible port label matches between "${instanceRef.name}" and "${targetName}" — conduit edge skipped.`
        )
        return
      }

      pendingEdges.push({
        id: `${sourceNode.id}--${targetNode.id}`,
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

  return pendingEdges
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
 * @returns {{pendingInstances: Array, pendingEdges: Array}}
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
  const pendingInstances = buildInstances(
    instanceRefs,
    availableModules,
    getMathAnalysis,
    currentNodes,
    progressCallback,
    getMathDefaults,
    getParameterSet,
    preferredNamespace
  )
  const pendingEdges = buildEdges(instanceRefs, pendingInstances)
  return { pendingInstances, pendingEdges }
}
