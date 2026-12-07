import { useVueFlow } from '@vue-flow/core'
import { useLibraryStore } from '../stores/libraryStore'
import { useSimulationSettingsStore } from '../stores/simulationSettingsStore'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import { countDroppedCouplings, findSidecarPortChanges, reconcileNodePorts } from '../services/annotations/reconcileNodes'
import { placesOf } from '../services/annotations/couple'
import { parseSidecar } from '../services/annotations/sidecar'
import { renameSidecar } from '../services/annotations/sidecarEdit'
import { analyzeMathXml } from '../services/math/analyzeMath'
import { carryRenames } from '../services/math/carryRenames'
import {
  configuredTypes,
  fillBlankValues,
  getPortVariables,
  keepDefaults,
  reconcileRows,
  renamePortVariables,
  renameRows,
  renameValues,
} from '../services/math/reconcileRows'
import { instanceConfigSource } from '../services/configOwnership'
import { spreadConfig } from '../services/configSpread'
import { separateParameters } from '../services/math/separateParameters'
import { rescaleRows } from '../services/math/unitRescale'
import { fillPlacementCouplings } from '../services/bioView/links'
import { getModuleFormat } from '../services/moduleFormats'
import { FLOW_IDS, PROTECTED_MATH_REFS } from '../utils/constants'
import { carryDrivesState } from '../utils/edges'
import { isAnnotatedPort } from '../utils/portIdentity'
import { detachReactivity } from '../utils/reactivity'
import { useAnnotationDrivenEdges } from './useAnnotationDrivenEdges'
import { useCouplingContext } from '../services/annotations/couplingContext'
import { useNodeDataHistory } from './useNodeDataHistory'
import {
  combineLibraries,
  prepareConfigChange,
  prepareInstanceSetChange,
  prepareModuleChange,
  prepareParameterDefaults,
  preparePlotChange,
  prepareSharedSetChange,
  prepareUnitsChange,
} from '../services/instanceSave/libraryChanges'

const NODE_KEYS = ['name', 'variables', 'ports', 'mathRef', 'moduleRef', 'parameterisation', 'annotationOverlay']

/**
 * Checks whether two math entries (see libraryStore.getMathEntry) hold the same math, defaults, layout and source.
 *
 * @param {Object|null} entry
 * @param {Object|null} otherEntry
 * @returns {boolean}
 */
function isSameMathEntry(entry, otherEntry) {
  const serialise = (value) => value && JSON.stringify([value.math, [...value.defaults], value.layout, value.source])
  return serialise(entry) === serialise(otherEntry)
}

/**
 * Gets a module's rows for a node's: their names and kinds, with the module's own values where it has the row.
 *
 * @param {Array} rows - The node's rows.
 * @param {Array} [moduleRows=rows] - The module's current rows, for their values.
 * @returns {Array}
 */
function toModuleRows(rows, moduleRows = rows) {
  const previous = new Map(moduleRows.map((row) => [row.name, row]))
  return detachReactivity(
    rows.map(({ name, units, access, type }) => ({
      name,
      value: previous.get(name)?.value ?? null,
      units,
      access,
      type,
      data_reference: previous.get(name)?.data_reference ?? null,
    }))
  )
}

/**
 * Copies a node's ports for its module, without the ids the connection dialog gives them, which are each node's own,
 * and without its annotated ports, which each instance's side-car gives it.
 *
 * @param {Array} ports
 * @returns {Array}
 */
function toModulePorts(ports) {
  return detachReactivity(ports ?? [])
    .filter((port) => !isAnnotatedPort(port))
    .map(({ _uid, ...port }) => port)
}

/**
 * Applies an instance editor save to the workspace as one canvas undo step.
 *
 * @param {string} [flowId=FLOW_IDS.MAIN]
 * @returns {Object} saveInstanceEdit, savePortEdit, findDroppedCouplings and findVariableRenames.
 */
export function useInstanceSave(flowId = FLOW_IDS.MAIN) {
  const { nodes, edges, findNode, updateNodeData } = useVueFlow(flowId)
  const libraryStore = useLibraryStore()
  const simulationSettingsStore = useSimulationSettingsStore()
  const defaultParameters = useDefaultParametersStore()
  const { recordEdit, findIncidentEdgeIds } = useNodeDataHistory(flowId)
  const { driveEdgesNow, prepareDriving, findNodesToDrive } = useAnnotationDrivenEdges(flowId)
  const { getContext } = useCouplingContext()
  /** What the library and set changes of a save read (see services/instanceSave/libraryChanges). */
  const changeContext = {
    flowId,
    libraryStore,
    simulationSettingsStore,
    defaultParameters,
    nodes,
    findNode,
    updateNodeData,
    isNewModuleSave,
  }

  /**
   * Rebuilds a node's rows from its math, keeping their values. A row the math newly needs starts
   * blank: the math's defaults only seed new instances. Locked math (e.g. generated from a diagram)
   * can't be edited to fill them, so its blank rows take the math's defaults.
   *
   * @param {Object} node
   * @param {string} mathRef - The math the node now uses.
   */
  function updateVariablesFromMath(node, mathRef) {
    const analysis = libraryStore.getMathAnalysis(mathRef)
    if (!analysis) return
    const isLocked = getModuleFormat(libraryStore.getMathFormat(mathRef)).isMathLocked
    const defaults = isLocked ? libraryStore.getMathDefaults(mathRef) : new Map()
    const rows = reconcileRows(analysis, node.data.variables ?? [], {
      portVariables: getPortVariables(node.data.ports),
      defaults,
      configTypes: configuredTypes(libraryStore.availableModules.get(node.data.moduleRef)),
    })
    node.data.variables = isLocked ? fillBlankValues(rows, defaults) : rows
  }

  /**
   * Sets or clears a node's annotationOverlay.
   *
   * @param {string} id
   * @param {Object|null} overlay - Null removes it.
   */
  function setOverlay(id, overlay) {
    updateNodeData(
      id,
      (node) => {
        const { annotationOverlay: _previous, ...data } = node.data
        return overlay ? { ...data, annotationOverlay: detachReactivity(overlay) } : data
      },
      { replace: true }
    )
  }

  /**
   * Drops ports that carry a variable the node no longer has.
   *
   * @param {Object} node
   */
  function cleanPorts(node) {
    const validVariables = new Set(node.data.variables.map((v) => v.name))
    node.data.ports = node.data.ports.filter((port) => (port.variables || []).every((v) => validVariables.has(v)))
  }

  /**
   * Reconciles the side-car ports of the given nodes and recomputes the couplings of every edge touching them from
   * the current ports, keeping which drive a store; edges between placed nodes then couple through annotated ports
   * where both ends have them (see driveEdgesByAnnotations). Call it after changing ports on one or more nodes.
   *
   * @param {Array<string>} nodeIds
   * @param {Function} sidecarFor - From prepareSidecars.
   * @param {Map<string, Array<Object>>} portChanges - The edited node's side-car ports the editor replaced.
   * @param {Map<string, Array>} [marked] - Edges' couplings as the save confirmed them, whose `drivesState` marks they
   *   keep, matched by port label (see confirmPortEditDrives).
   */
  function reconcileSavedNodes(nodeIds, sidecarFor, portChanges, marked = new Map()) {
    const { ports, couplings } = reconcileNodePorts({
      nodes: nodes.value,
      edges: edges.value,
      nodeIds,
      sidecarFor,
      context: getContext(nodes.value, { sidecarFor }),
      portChanges,
    })
    ports.forEach((nodePorts, nodeId) => updateNodeData(nodeId, { ports: nodePorts }))
    edges.value.forEach((edge) => {
      if (!couplings.has(edge.id)) return
      edge.data = { ...edge.data, couplings: carryDrivesState(marked.get(edge.id) ?? [], couplings.get(edge.id), { byLabel: true }) }
    })
    const context = getContext(nodes.value, { sidecarFor })
    // A placement edge the drop left empty, as a new module's are, couples once the module has ports to couple.
    const isAnnotated = (node) => !!libraryStore.getModuleAnnotations(node.data?.mathRef) && placesOf(node, context).length > 0
    const filled = fillPlacementCouplings({ nodes: nodes.value, edges: edges.value, nodeIds, isAnnotated })
    edges.value.forEach((edge) => {
      if (filled.has(edge.id)) edge.data = { ...edge.data, couplings: filled.get(edge.id) }
    })
    driveEdgesNow({ context, edgeIds: findIncidentEdgeIds(nodeIds) })
  }

  /**
   * Checks whether a save writes math that no library module uses yet, such as a new component. Math whose
   * ids alone changed is the same math.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @returns {boolean}
   */
  function isNewModuleSave({ mathRef, math, idsChanged }) {
    if (math === null || idsChanged) return false
    return !PROTECTED_MATH_REFS.has(mathRef) && !libraryStore.availableCollections.has(mathRef)
  }

  /**
   * Gives a node another node's ports and variable kinds, keeping its values. Rows its math or the new ports
   * need are added blank.
   *
   * @param {Object} node
   * @param {{ports: Array, variables: Array}} config
   */
  function applyConfigTo(node, config) {
    updateNodeData(node.id, spreadConfig(node, config))
    updateVariablesFromMath(findNode(node.id), node.data.mathRef)
    cleanPorts(findNode(node.id))
  }

  /**
   * Writes the edited node's config to the library. The save's `config.action` says how: 'update' writes it to the
   * node's module and every other node on it, 'new' adds `config.moduleRef` as this node's own (see configOwnership),
   * which updates without asking while no other node uses it, and 'follow' moves
   * the module to the node's math. A 'new' with `follow` also moves the module it leaves to that math. A module on
   * changed math takes the ports and rows of an instance staying on it.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @returns {string[]} The other nodes whose ports changed.
   */
  function applyConfig({ id, config, math }) {
    const node = findNode(id)
    if (!config || !node) return []
    const { moduleRef, mathRef, ports, variables } = node.data
    const module = libraryStore.availableModules.get(moduleRef)
    // New math may have dropped rows and ports from the instances staying on the module, so it takes theirs.
    const isMathChanged = math !== null || (module && module.mathRef !== mathRef)
    const stayer = isMathChanged && nodes.value.find((other) => other.id !== id && other.data?.moduleRef === moduleRef && other.data.mathRef === mathRef)
    const stayerConfig = stayer && {
      ports: detachReactivity(stayer.data.ports),
      variables: toModuleRows(stayer.data.variables, module?.variables ?? []),
    }
    if (config.action === 'new') {
      if ((config.follow || stayer) && module) libraryStore.replaceModule({ ...detachReactivity(module), mathRef, ...stayerConfig })
      // A new config keeps the module's default parameter set, so its instances and its export still name it.
      const defaultSet = module?.defaultParameterisation && { defaultParameterisation: module.defaultParameterisation }
      const newModule = {
        ...(module?.configExtras && { configExtras: module.configExtras }),
        moduleRef: config.moduleRef,
        mathRef,
        ports: toModulePorts(ports),
        variables: toModuleRows(variables),
        source: instanceConfigSource(id),
        ...defaultSet,
      }
      libraryStore.addModule(detachReactivity(newModule))
      updateNodeData(id, { moduleRef: config.moduleRef })
      return []
    }

    if (!module) return []
    if (config.action === 'follow') {
      libraryStore.replaceModule({ ...detachReactivity(module), mathRef, ...stayerConfig })
      return []
    }
    libraryStore.replaceModule({
      ...detachReactivity(module),
      mathRef,
      ports: toModulePorts(ports),
      variables: toModuleRows(variables, module.variables ?? []),
    })
    const others = nodes.value.filter((other) => other.id !== id && other.data?.moduleRef === moduleRef)
    others.forEach((other) => applyConfigTo(other, node.data))
    return others.map((other) => other.id)
  }

  /**
   * Writes a save to the library and the nodes: the edited node, the siblings it applies to, and
   * every other node whose math it changed. Math no module uses gets one, built from the saved node,
   * so it shows in the library.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @param {Array<string>} affectedIds - From findAffectedIds; their side-car ports are reconciled.
   * @param {Function} sidecarFor - From prepareSidecars.
   * @returns {string|null} The ref of the module made for the math, if one was.
   */
  function applySave(save, affectedIds, sidecarFor) {
    const { id, name, variables, ports, mathRef, math, layout, isLayoutChanged, source, isSourceChanged, units, globalConstants, updateAll, siblings } =
      save
    const renames = new Map(save.renames ?? [])
    const unitRescales = save.unitRescales ?? []
    // The module's defaults before its source regenerated the math, under the names the source's edit gave them.
    const previousDefaults = save.previousDefaults ? renameValues(new Map(save.previousDefaults), renames) : null
    // Keep the shared units and reference, so one node's fields don't replace them.
    globalConstants.forEach(({ name, value, units, data_reference, overwrite }) => {
      const shared = libraryStore.getGlobalConstant(name)
      libraryStore.assignGlobalConstant(name, value, shared?.units ?? units, shared?.data_reference ?? data_reference, !!overwrite)
    })
    const isNewModule = isNewModuleSave(save)
    // The source first, so the math's format is known once the math is added.
    if (isSourceChanged) libraryStore.setMathSource(mathRef, source ?? null)
    // Units generated with the math, kept in the module's own file, are there before the math is analysed.
    if (units?.model) libraryStore.addUnitsFile(detachReactivity(units))
    else if (units) libraryStore.removeUnitsFile(units.componentFile)
    if (math !== null) {
      libraryStore.addMath(mathRef, math, true, layout)
      // A source's math is laid out afresh with each generation, so a layout from its last one is never kept.
      if (isSourceChanged && !layout) libraryStore.setMathLayout(mathRef, null)
      // Values are each instance's, so a regenerated math keeps the module's defaults; only new variables take the
      // source's values.
      if (previousDefaults) {
        const kept = keepDefaults(separateParameters(math).values, previousDefaults)
        libraryStore.setMathDefaults(mathRef, new Map([...libraryStore.getMathDefaults(mathRef), ...kept]))
      }
    } else if (isLayoutChanged) libraryStore.setMathLayout(mathRef, layout)
    // The source's renames, and the units its math changed, are its own variables', so they move and rescale only the
    // rows of nodes that were on the saved math, not those of another module's it overwrote.
    const previousMathRef = save.previousMathRef ?? mathRef
    const renamedIds = new Set(nodes.value.filter((node) => node.data?.mathRef === previousMathRef).map((node) => node.id))

    // Without its own module, a node would keep its old one's ref, which export keys configs by.
    // Only siblings on the edited node's old module share its ports, so only they move to the new one. When this
    // node saves a config of its own, they keep their old module's.
    const previousModuleRef = findNode(id)?.data.moduleRef
    const previousModule = libraryStore.availableModules.get(previousModuleRef)
    // The old module's config follows the source's renames, as the switching nodes' rows do.
    const moduleSource =
      save.config?.action === 'new' && previousModule
        ? { ports: renamePortVariables(previousModule.ports, renames), variables: renameRows(previousModule.variables ?? [], renames) }
        : { ports: toModulePorts(ports), variables }
    // The node's own config unless it moves to a new one, leaving this module to the siblings switching with it.
    const ownership = save.config?.action === 'new' ? {} : { source: instanceConfigSource(id) }
    const moduleRef = isNewModule ? libraryStore.createModuleForMath(mathRef, { ...detachReactivity(moduleSource), ...ownership }) : null

    const portChanges = new Map([[id, findSidecarPortChanges(findNode(id)?.data.ports, ports)]])
    const moduleFields = moduleRef ? { moduleRef } : {}
    // The parameter set the editor last applied, which a later import of that set re-applies.
    const setFields = save.parameterisation ? { parameterisation: save.parameterisation } : {}
    updateNodeData(id, { name, variables, ports, mathRef, ...moduleFields, ...setFields })
    // Whether its summed flows are held at 0, which the matcher reads.
    if ('annotationOverlay' in save) setOverlay(id, save.annotationOverlay)
    if (updateAll) {
      siblings.forEach((siblingId) => {
        const isSameModule = findNode(siblingId)?.data.moduleRef === previousModuleRef
        updateNodeData(siblingId, { mathRef, ...(isSameModule ? moduleFields : {}) })
      })
    }

    // The edited node's rows are already reconciled by the editor. Every other node on this math is
    // rebuilt here, since an overwrite changes their math too.
    cleanPorts(findNode(id))
    const otherNodes = nodes.value.filter((node) => node.id !== id && node.data?.mathRef === mathRef)
    otherNodes.forEach((node) => {
      // Values, and ports, follow variables the source's edit renamed.
      if (renames.size && renamedIds.has(node.id)) {
        node.data.variables = renameRows(node.data.variables ?? [], renames)
        node.data.ports = renamePortVariables(node.data.ports, renames)
      }
      // Values keep their quantities in the math's new units.
      if (unitRescales.length && renamedIds.has(node.id)) node.data.variables = rescaleRows(node.data.variables ?? [], unitRescales)
      updateVariablesFromMath(node, mathRef)
      cleanPorts(node)
    })

    const configured = applyConfig(save)
    // Marks confirmed for edges of the instances an update spread the ports to are kept as theirs are recomputed.
    reconcileSavedNodes([...new Set([...affectedIds, ...configured])], sidecarFor, portChanges, new Map(save.drivenCouplings ?? []))
    return moduleRef
  }

  /**
   * Finds the variables a save's math renamed, as carryRenames carries their rows.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @returns {Map<string, string>} Old variable name -> new name.
   */
  function findVariableRenames({ mathRef, previousMathRef, math }) {
    if (math === null) return new Map()
    const previousAnalysis = libraryStore.getMathAnalysis(previousMathRef ?? mathRef)
    const rows = [...new Set(previousAnalysis?.references ?? [])].map((name) => ({ name }))
    const { portRenames } = carryRenames(previousAnalysis, analyzeMathXml(math), rows)
    return new Map(portRenames.map(({ from, to }) => [from, to]))
  }

  /**
   * Gets the sidecar a save writes for its math, as a recordEdit `library` entry: the save's own
   * annotations, or else the previous math's sidecar moved to the new math. Its variable subjects are
   * ids, which follow renamed variables as they are. The previous math keeps its own.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @returns {Promise<{text: string|null, apply: Function, library: Object}|null>} Null when the save leaves the
   *   sidecar as it is.
   */
  async function prepareAnnotationChange(save) {
    const { mathRef, annotations } = save
    const previousMathRef = save.previousMathRef ?? mathRef
    let text = annotations?.text
    if (typeof text !== 'string') {
      const previousText = libraryStore.getModuleAnnotations(previousMathRef)
      if (!previousText || mathRef === previousMathRef) return null
      try {
        text = await renameSidecar(previousText, previousMathRef, mathRef)
      } catch (err) {
        console.warn(`Could not move the annotations of ${previousMathRef} to ${mathRef}:`, err)
        return null
      }
    }

    const states = { before: libraryStore.getModuleAnnotations(mathRef), after: text?.trim() ? text : null }
    if (states.after === states.before) return null
    return {
      text: states.after,
      apply: () => libraryStore.setModuleAnnotations(mathRef, states.after),
      library: {
        isAt: (side) => libraryStore.getModuleAnnotations(mathRef) === states[side],
        restore: (side) => libraryStore.setModuleAnnotations(mathRef, states[side]),
      },
    }
  }

  /**
   * Finds the nodes a save writes: the edited node, the siblings it applies to, every node on its old or new
   * math, and every node on its module when the save updates that module's config.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @returns {Array<string>}
   */
  function findAffectedIds({ id, mathRef, previousMathRef, updateAll, siblings, config }) {
    const editedModuleRef = nodes.value.find((node) => node.id === id)?.data?.moduleRef
    return [
      ...new Set([
        id,
        ...(updateAll ? siblings : []),
        ...nodes.value
          .filter(
            (node) =>
              [mathRef, previousMathRef].includes(node.data?.mathRef) ||
              (config?.action === 'update' && node.data?.moduleRef === editedModuleRef)
          )
          .map((node) => node.id),
      ]),
    ]
  }

  /**
   * Parses the side-cars the affected nodes' ports follow: the saved math's as the save leaves it, and the others'
   * as they are.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @param {Object|null} annotationChange - From prepareAnnotationChange.
   * @param {Array<string>} affectedIds
   * @returns {Promise<(mathRef: string) => Object|null|undefined>} A math's side-car, null when the save clears
   *   it, undefined when there is none to follow.
   */
  async function prepareSidecars({ mathRef, math }, annotationChange, affectedIds) {
    const text = annotationChange ? annotationChange.text : libraryStore.getModuleAnnotations(mathRef)
    const cellml = math ?? libraryStore.availableMath.get(mathRef)
    const otherRefs = [
      ...new Set(
        affectedIds
          .map((nodeId) => nodes.value.find((node) => node.id === nodeId)?.data?.mathRef)
          .filter((ref) => ref && ref !== mathRef)
      ),
    ]
    const [target, others] = await Promise.all([
      text ? parseSidecar(text, { mathRef, cellml }) : null,
      Promise.all(otherRefs.map(async (ref) => [ref, await libraryStore.ensureModuleAnnotations(ref)])),
    ])
    const sidecars = new Map(others.filter(([, sidecar]) => sidecar))
    const isCleared = !!annotationChange && !text
    return (ref) => (ref === mathRef ? (target ?? (isCleared ? null : undefined)) : sidecars.get(ref))
  }

  /**
   * Builds the nodes as a save would leave them, before their side-car ports are reconciled.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @returns {Array<Object>} Copies; the workspace nodes are not changed.
   */
  function previewSavedNodes(save) {
    const { id, name, variables, ports, mathRef, updateAll, siblings } = save
    const validVariables = new Set(variables.map((row) => row.name))
    return nodes.value.map((node) => {
      const data = detachReactivity(node.data ?? {})
      if (node.id === id) {
        const { annotationOverlay, ...rest } = data
        const overlay = 'annotationOverlay' in save ? save.annotationOverlay : annotationOverlay
        return { id: node.id, data: { ...rest, name, variables, ports, mathRef, ...(overlay ? { annotationOverlay: overlay } : {}) } }
      }
      const isMoved = updateAll && siblings.includes(node.id)
      if (!isMoved && data.mathRef !== mathRef) return { id: node.id, data }
      const nodePorts = (data.ports ?? []).filter((port) => (port.variables ?? []).every((v) => validVariables.has(v)))
      return { id: node.id, data: { ...data, mathRef, variables, ports: nodePorts } }
    })
  }

  /**
   * Counts the annotated couplings a save would drop, as its side-car ports are reconciled, so the editor can ask
   * first.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @returns {Promise<{ couplings: number, connections: number }>}
   */
  async function findDroppedCouplings(save) {
    const affectedIds = findAffectedIds(save)
    const sidecarFor = await prepareSidecars(save, await prepareAnnotationChange(save), affectedIds)
    const canvasPorts = nodes.value.find((node) => node.id === save.id)?.data?.ports
    const preview = previewSavedNodes(save)
    const { couplings } = reconcileNodePorts({
      nodes: preview,
      edges: edges.value,
      nodeIds: affectedIds,
      sidecarFor,
      context: getContext(preview, { sidecarFor }),
      portChanges: new Map([[save.id, findSidecarPortChanges(canvasPorts, save.ports)]]),
    })
    return countDroppedCouplings(edges.value, couplings)
  }

  /**
   * Applies an instance editor save as one undo step. Undo puts back the math only while it is still
   * what the save wrote, and keeps math a save created while any node still uses it.
   *
   * @param {Object} save - The instance editor's `confirm` payload.
   * @returns {Promise<number>} How many nodes the save updated.
   */
  async function saveInstanceEdit(save) {
    const { mathRef, math, isLayoutChanged, isSourceChanged, updateAll, siblings } = save
    const affectedIds = findAffectedIds(save)
    const sharedSetChange = prepareSharedSetChange(changeContext, save)
    affectedIds.push(...(sharedSetChange?.nodeIds ?? []).filter((nodeId) => !affectedIds.includes(nodeId)))
    const writtenMathRef = math !== null || isLayoutChanged || isSourceChanged ? mathRef : null
    const mathBefore = writtenMathRef && libraryStore.getMathEntry(writtenMathRef)
    let mathAfter = null

    const isUsed = (ref) => nodes.value.some((node) => node.data?.mathRef === ref)
    const annotationChange = await prepareAnnotationChange(save)
    const sidecarFor = await prepareSidecars(save, annotationChange, affectedIds)
    const plotChange = preparePlotChange(changeContext, save)
    const moduleChange = prepareModuleChange(changeContext, save)
    const unitsChange = prepareUnitsChange(changeContext, save)
    const configChange = prepareConfigChange(changeContext, save)
    const setChange = prepareInstanceSetChange(changeContext, save)
    const defaultsChange = prepareParameterDefaults(changeContext, save)
    const edgeIds = findIncidentEdgeIds(affectedIds)
    await prepareDriving()

    await recordEdit({
      type: 'edit-instance',
      // Driving an edge may add ports at its far end too.
      nodeIds: [...new Set([...affectedIds, ...findNodesToDrive(edgeIds)])],
      keys: NODE_KEYS,
      edgeIds,
      apply: () => {
        annotationChange?.apply()
        const moduleRef = applySave(save, affectedIds, sidecarFor)
        setChange?.apply()
        sharedSetChange?.apply()
        // Once the node's set is settled, and before the module changes capture the modules, so they hold a default
        // it gives.
        defaultsChange?.apply()
        moduleChange?.created(moduleRef)
        configChange?.changed()
        mathAfter = writtenMathRef && libraryStore.getMathEntry(writtenMathRef)
        unitsChange?.captureAfter()
        plotChange?.apply()
      },
      library: combineLibraries([
        writtenMathRef && {
          // Math a save created stays while another node uses it, so an undo may leave it in place.
          isAt: (side) => {
            const current = libraryStore.getMathEntry(writtenMathRef)
            if (side === 'after') return isSameMathEntry(current, mathAfter)
            return isSameMathEntry(current, mathBefore) || (!mathBefore && isSameMathEntry(current, mathAfter))
          },
          restore: (side) => {
            if (side === 'after') return libraryStore.restoreMathEntry(writtenMathRef, mathAfter)
            if (!mathBefore && isUsed(writtenMathRef)) return
            libraryStore.restoreMathEntry(writtenMathRef, mathBefore)
          },
        },
        moduleChange?.library,
        unitsChange?.library,
        configChange?.library,
        plotChange?.library,
        setChange?.library,
        sharedSetChange?.library,
        defaultsChange?.library,
        annotationChange?.library,
      ]),
    })

    return 1 + (updateAll ? siblings.length : 0)
  }

  /**
   * Applies a ports edit made outside the instance editor, such as in the connection dialog, as one undo step, with
   * the module change each node's `configs` entry chooses (see useModuleConfigPrompt's resolvePortEdits). An
   * instance an earlier node's update gave that node's ports keeps them unless its own config changed too.
   *
   * @param {Object} edit
   * @param {string} edit.type - The command type.
   * @param {Array<[string, Array]>} edit.ports - Each node's id and ports after the edit, in the order resolved.
   * @param {Map<string, Object>} [edit.configs] - Each changed node's config by id.
   * @param {Map<string, Array>} [edit.drivenCouplings] - Couplings, by edge, confirmed to drive a store, whose marks the
   *   edges of instances an update rewrote keep (see confirmPortEditDrives).
   * @param {Function} [edit.apply] - Makes the rest of the edit once the ports are written, such as edges' couplings.
   * @returns {Promise<boolean>} Whether a step was recorded.
   */
  async function savePortEdit({ type, ports, configs = new Map(), drivenCouplings = new Map(), apply = () => {} }) {
    const ids = ports.map(([id]) => id)
    const updatedRefs = new Set(
      [...configs].filter(([, config]) => config.action === 'update').map(([id]) => findNode(id)?.data.moduleRef)
    )
    const affectedIds = [
      ...new Set([...ids, ...nodes.value.filter((node) => updatedRefs.has(node.data?.moduleRef)).map((node) => node.id)]),
    ]
    const configChanges = [...configs].map(([id, config]) => prepareConfigChange(changeContext, { id, config }))
    // A config made here takes its node's own set as its default.
    const defaultsChanges = [...configs].map(([id]) => prepareParameterDefaults(changeContext, { id }))
    // The side-cars whose ports the instances an update rewrites keep, and what driving their edges needs.
    const sidecarFor = await prepareSidecars({ mathRef: null, math: null }, null, affectedIds)
    const edgeIds = findIncidentEdgeIds(affectedIds)
    await prepareDriving()

    return recordEdit({
      type,
      // Driving an edge may add ports at its far end too.
      nodeIds: [...new Set([...affectedIds, ...findNodesToDrive(edgeIds)])],
      keys: NODE_KEYS,
      edgeIds,
      apply: () => {
        // Instances whose ports an update rewrote after the edit's own, whose couplings follow them.
        const rewritten = new Set()
        ports.forEach(([id, nodePorts]) => {
          const config = configs.get(id)
          if (rewritten.has(id) && !config) return
          updateNodeData(id, { ports: nodePorts })
          rewritten.delete(id)
          applyConfig({ id, config, math: null }).forEach((other) => rewritten.add(other))
        })
        apply()
        defaultsChanges.forEach((change) => change?.apply())
        configChanges.forEach((change) => change?.changed())
        if (rewritten.size) reconcileSavedNodes([...rewritten], sidecarFor, new Map(), drivenCouplings)
      },
      library: combineLibraries([...configChanges, ...defaultsChanges].map((change) => change?.library ?? null)),
    })
  }

  return { saveInstanceEdit, savePortEdit, findDroppedCouplings, findVariableRenames }
}
