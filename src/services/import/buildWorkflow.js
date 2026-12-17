import { getHandleId, buildHandles, buildGhostHandles } from '../../utils/handles'
import { MAIN_NODE_TYPE, SOURCE_HANDLE_TYPE, TARGET_HANDLE_TYPE } from '../../utils/constants'
import { edgeHeldPorts, edgeIdBetween, portsOfTypes, resolvePortCouplings, sharedLabels } from '../../utils/edges'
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
    const seedRef = seedRefFor(module, instanceRef.parameterisation)
    pendingInstances.push(seedInstance(instance, (seedRef && getParameterSet?.(module.mathRef, seedRef)) || null))

    nodeId = getNextNodeId([nodeId])
  })

  return { pendingInstances, problems }
}

/** An instance array row's names in one of its connection lists. */
const listedNames = (list) => (list ?? '').split(' ').filter((name) => name.trim())

/** Port types as CA's messages list them. */
const listedTypes = (types) => `[${types.map((type) => `'${type}'`).join(', ')}]`

/**
 * The port types a connection is limited to, which either of its rows may name.
 *
 * @param {Object} source - The source's row.
 * @param {Object} target - The target's row.
 * @returns {{ portTypes: string[]|undefined, problem: string|null }} Undefined port types when neither row names any;
 *   the problem, in CA's words, when they name different ones.
 */
function connectionPortTypes(source, target) {
  const out = source?.out_port_types?.[target?.name]
  const inp = target?.inp_port_types?.[source?.name]
  const differ = out && inp && (out.length !== inp.length || out.some((type) => !inp.includes(type)))
  return {
    portTypes: out ?? inp,
    problem: differ
      ? `the connection from "${source.name}" to "${target.name}" names port_types ${listedTypes(out)} in ` +
        `"${source.name}"'s out_instances but ${listedTypes(inp)} in "${target.name}"'s inp_instances. ` +
        `Name the same port types on both sides, or on one only.`
      : null,
  }
}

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
 * out, a warning says so, in CA's words where CA has them.
 *
 * @param {Array<Object>} instanceRefs - Instance array rows.
 * @param {Array<Object>} pendingInstances - From buildInstances.
 * @returns {{pendingEdges: Array, warnings: string[]}}
 */
function buildEdges(instanceRefs, pendingInstances) {
  const pendingEdges = []
  const warnings = []
  /** Records a problem with the file's connections, on the console and in the warnings. */
  const warn = (message) => {
    console.warn(`[buildEdges] ${message}`)
    warnings.push(message)
  }
  const nodeMap = new Map(pendingInstances.map((n) => [n.data.name, n]))
  const refMap = new Map(instanceRefs.map((ref) => [ref.name, ref]))
  const incorrectlyConnected = (source, target) =>
    `"${source}" and "${target}" are incorrectly connected, check that they have eachother as output/input`

  instanceRefs.forEach((instanceRef) => {
    // An input that doesn't list this row as an output: CA stops when it reads the input list.
    for (const inputName of listedNames(instanceRef.inp_instances)) {
      const input = refMap.get(inputName)
      if (!input) warn(`the input module of ${inputName} is not defined`)
      else if (!isTerminal(input) && !listedNames(input.out_instances).includes(instanceRef.name)) {
        warn(incorrectlyConnected(inputName, instanceRef.name))
      }
    }

    // A row with no node was left out, and named, by buildInstances.
    const sourceNode = nodeMap.get(instanceRef.name)
    if (!sourceNode) return

    listedNames(instanceRef.out_instances).forEach((targetName) => {
      if (!refMap.has(targetName)) {
        warn(`the output module of ${targetName} is not defined`)
        return
      }
      const targetNode = nodeMap.get(targetName)
      if (!targetNode) return

      const inputs = listedNames(refMap.get(targetName).inp_instances)
      if (!inputs.includes(instanceRef.name)) {
        warn(
          isTerminal(instanceRef)
            ? `"${targetName}" doesn't list the terminal "${instanceRef.name}" as an input, so the connection is left out`
            : incorrectlyConnected(instanceRef.name, targetName)
        )
        return
      }

      const targetRef = refMap.get(targetName)
      const { portTypes: named, problem } = connectionPortTypes(instanceRef, targetRef)
      if (problem) {
        warn(problem)
        return
      }

      const sourceHandle = sourceNode.data.handles.find((p) => p.type === SOURCE_HANDLE_TYPE && p.name === targetName)
      const targetHandle = targetNode.data.handles.find((p) => p.type === TARGET_HANDLE_TYPE && p.name === instanceRef.name)
      if (!sourceHandle || !targetHandle) {
        warn(`${instanceRef.name} → ${targetName}: neither has a handle for the other.`)
        return
      }

      // As CA maps the array: rows in order, past the slots edges made so far use, the target's entrance ports
      // of a label taken by its inputs in inp_instances order (see resolvePortCouplings).
      const precedingInputs = inputs
        .slice(0, inputs.indexOf(instanceRef.name))
        .map((name) => portsOfTypes(nodeMap.get(name)?.data.ports ?? [], connectionPortTypes(refMap.get(name), targetRef).portTypes))
      const sourcePorts = sourceNode.data.ports ?? []
      const targetPorts = targetNode.data.ports ?? []
      const held = edgeHeldPorts(sourceNode.id, sourcePorts, targetNode.id, targetPorts, pendingEdges, null)
      const shared = sharedLabels(sourcePorts, targetPorts)
      const unshared = (named ?? []).filter((type) => !shared.includes(type))
      if (unshared.length) {
        const [lister, other, list] = instanceRef.out_port_types?.[targetName]
          ? [instanceRef.name, targetName, 'out_instances']
          : [targetName, instanceRef.name, 'inp_instances']
        warn(
          `"${lister}" names port_types ${listedTypes(unshared)} for "${other}" in its ${list}, but the facing ports of ` +
            `the two modules share only ${shared.length ? listedTypes(shared) : 'no port type'}.`
        )
      }
      const portTypes = named?.filter((type) => shared.includes(type))
      const full = []
      const couplings = resolvePortCouplings(sourcePorts, targetPorts, { held, precedingInputs, portTypes, full })
      full.forEach((label) => warn(fullSlotProblem(label, instanceRef.name, targetName)))

      if (couplings.length === 0) {
        if (!full.length && !unshared.length) {
          warn(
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
        id: edgeIdBetween(sourceNode.id, targetNode.id),
        source: sourceNode.id,
        target: targetNode.id,
        sourceHandle: getHandleId(sourceHandle),
        targetHandle: getHandleId(targetHandle),
        data: {
          couplings,
          ...(portTypes && { portTypes }),
        },
      })
    })
  })

  return { pendingEdges, warnings }
}

// Problems listed in a notice before the rest are counted.
const MAX_LISTED_PROBLEMS = 5

/**
 * The notice of the problems an import found in the file's connections (buildWorkflowGraph's `warnings`): what CA
 * would stop on, and the connections and couplings left out. It stays until closed, so none is missed.
 *
 * @param {string[]} warnings
 * @returns {{title: string, message: string, duration: number}|null} Null when there are none.
 */
export function connectionProblemsNotice(warnings) {
  if (!warnings?.length) return null
  return {
    title: 'Connection Problems',
    message: `${plural(warnings.length, 'problem')} with the file's connections:\n${listWithMore(warnings, MAX_LISTED_PROBLEMS, { separator: '\n', more: '\n…and ' })}`,
    duration: 0,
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
 *   the rows left out because the library has no one module for them; `warnings` the problems with the file's
 *   connections, in CA's words where CA has them (see connectionProblemsNotice).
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
