import { getHandleId, buildHandles, buildGhostHandles } from '../../utils/handles'
import { MAIN_NODE_TYPE, SOURCE_HANDLE_TYPE, TARGET_HANDLE_TYPE } from '../../utils/constants'
import { edgeHeldPorts, resolvePortCouplings } from '../../utils/edges'
import { getId as getNextNodeId } from '../../utils/nodes'
import { getPortVariables, reconcileRows } from '../math/reconcileRows'
import { isBlank } from '../../utils/variables'
import { seedInstance, seedRefFor } from '../../utils/parameters/seed'
import { findModule } from '../../utils/namespaces'
import { notify } from '../../utils/notify'
import { escapeHtml } from '../../utils/importBatch'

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

/** An instance array row's names in one of its connection lists. */
const listedNames = (list) => (list ?? '').split(' ').filter((name) => name.trim())

/** CA connects a terminal to its outputs whether or not they list it as an input. */
const isTerminal = (ref) => !!ref?.module_type?.endsWith('terminal')

/**
 * Whether CA refuses an edge for want of a matching port: the source has exit and general ports, and no port of
 * either kind shares a label with the target's entrance or general ports.
 */
function lacksMatchingPort(sourcePorts, targetPorts) {
  const targetLabels = new Set(
    targetPorts.filter((p) => p.portType === 'entrance_ports' || p.portType === 'general_ports').map((p) => p.label)
  )
  const kinds = ['exit_ports', 'general_ports'].map((kind) => sourcePorts.filter((p) => p.portType === kind))
  return kinds.every((ports) => ports.length && !ports.some((p) => targetLabels.has(p.label)))
}

/**
 * The problem a label with no free slot makes, in CA's words.
 *
 * @param {{label: string, side: 'source'|'target'}} full - From resolvePortCouplings.
 * @param {string} source
 * @param {string} target
 * @returns {string}
 */
function fullSlotProblem({ label, side }, source, target) {
  return side === 'target'
    ? `module ${target} has a single port ${label}, connected to multiple ports. ` +
        `Should it have a multiport:True entry in the module_config.json file?`
    : `Cannot connect '${source}' to '${target}': all '${label}' ports on '${source}' are already connected. ` +
        `If this port is meant to accept more than one connection, add "multi_port":"True" to it.`
}

/**
 * Builds the edges an instance array's connection lists describe, as circulatory_autogen (CA) maps them: rows in
 * order, each to the instances in its out_instances. Where CA would stop, or a connection or a coupling is left
 * out, a problem says so, in CA's words where CA has them.
 *
 * @param {Array<Object>} instanceRefs - Instance array rows.
 * @param {Array<Object>} pendingInstances - Their nodes.
 * @returns {{pendingEdges: Array, problems: string[]}}
 */
function buildEdges(instanceRefs, pendingInstances) {
  const pendingEdges = []
  const problems = []
  const nodeMap = new Map(pendingInstances.map((n) => [n.data.name, n]))
  const refMap = new Map(instanceRefs.map((ref) => [ref.name, ref]))
  const incorrectlyConnected = (source, target) =>
    `"${source}" and "${target}" are incorrectly connected, check that they have eachother as output/input`

  instanceRefs.forEach((instanceRef) => {
    // An input that doesn't list this row as an output: CA stops when it reads the input list.
    for (const inputName of listedNames(instanceRef.inp_instances)) {
      const input = refMap.get(inputName)
      if (!input) problems.push(`the input module of ${inputName} is not defined`)
      else if (!isTerminal(input) && !listedNames(input.out_instances).includes(instanceRef.name)) {
        problems.push(incorrectlyConnected(inputName, instanceRef.name))
      }
    }

    const sourceNode = nodeMap.get(instanceRef.name)
    if (!sourceNode || sourceNode.data.error) return

    listedNames(instanceRef.out_instances).forEach((targetName) => {
      const targetNode = nodeMap.get(targetName)
      if (!targetNode) {
        problems.push(`the output module of ${targetName} is not defined`)
        return
      }
      if (targetNode.data.error) return

      const inputs = listedNames(refMap.get(targetName)?.inp_instances)
      if (!inputs.includes(instanceRef.name)) {
        problems.push(
          isTerminal(instanceRef)
            ? `"${targetName}" doesn't list the terminal "${instanceRef.name}" as an input, so the connection is left out`
            : incorrectlyConnected(instanceRef.name, targetName)
        )
        return
      }

      const sourceHandle = sourceNode.data.handles.find((p) => p.type === SOURCE_HANDLE_TYPE && p.name === targetName)
      const targetHandle = targetNode.data.handles.find((p) => p.type === TARGET_HANDLE_TYPE && p.name === instanceRef.name)
      if (!sourceHandle || !targetHandle) return

      // As CA maps the array: rows in order, past the slots edges made so far use, the target's entrance ports
      // of a label taken by its inputs in inp_instances order (see resolvePortCouplings).
      const precedingInputs = inputs
        .slice(0, inputs.indexOf(instanceRef.name))
        .map((name) => nodeMap.get(name)?.data.ports ?? [])
      const sourcePorts = sourceNode.data.ports ?? []
      const targetPorts = targetNode.data.ports ?? []
      const held = edgeHeldPorts(sourceNode.id, sourcePorts, targetNode.id, targetPorts, pendingEdges, null)
      const full = []
      const couplings = resolvePortCouplings(sourcePorts, targetPorts, { held, precedingInputs, full })
      problems.push(...full.map((label) => fullSlotProblem(label, instanceRef.name, targetName)))

      if (couplings.length === 0) {
        if (!full.length) {
          problems.push(
            lacksMatchingPort(sourcePorts, targetPorts)
              ? `upstream module ${instanceRef.name} and downstream module ${targetName} do not have a matching port, ` +
                  `check the module configuration file`
              : `no port of "${instanceRef.name}" couples to one of "${targetName}" (their labels, port kinds or ` +
                  `variable counts differ), so the connection is left out`
          )
        }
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

  return { pendingEdges, problems }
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
 * @returns {{pendingInstances: Array, pendingEdges: Array, problems: string[]}} `problems` lists, in CA's words
 *   where CA has them, what CA would stop on and the connections and couplings left out.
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
  const { pendingEdges, problems } = buildEdges(instanceRefs, pendingInstances)
  return { pendingInstances, pendingEdges, problems }
}

/**
 * Shows the problems buildWorkflowGraph found until the user closes them, so a connection left out is never missed:
 * one a line, escaped, as the toast renders its detail as HTML.
 *
 * @param {string[]} problems
 */
export function reportImportProblems(problems) {
  if (!problems.length) return
  notify.warning({
    title: `${problems.length} connection problem${problems.length === 1 ? '' : 's'} on import`,
    message: problems.map(escapeHtml).join('<br>'),
    duration: 0,
  })
}
