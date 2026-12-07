import { useVueFlow } from '@vue-flow/core'
import { useLibraryStore } from '../stores/libraryStore'
import { notify } from '../utils/notify'
import { useGA4 } from './useGA4'
import { useClearWorkspace } from './useClearWorkspace'
import { buildWorkflowGraph } from '../services/import/buildWorkflow'
import { usePlaceWorkflow } from './usePlaceWorkflow'
import { FLOW_IDS, PARAMETER_COMPONENT_NAMES } from '../utils/constants'

function applyParameterTypes(mod, parameterData) {
  const localParams = parameterData.parameters?.[mod.name] ?? []
  const globalParamNames = new Set((parameterData.globalParameters ?? []).map((p) => p.name?.trim()).filter(Boolean))

  mod.variables = mod.variables.map((variable) => {
    const trimmedName = variable.name.trim()

    const localParam = localParams.find((p) => p.name?.trim() === trimmedName)
    if (localParam) {
      return {
        ...variable,
        value: localParam.value?.trim() ?? variable.value,
        data_reference: localParam.data_reference?.trim() ?? variable.data_reference,
        type: 'constant',
      }
    }

    if (globalParamNames.has(trimmedName)) {
      return {
        ...variable,
        type: 'global_constant',
      }
    }

    return variable
  })

  return mod
}

/**
 * @param {object} [options]
 * @param {object|import('vue').Ref<object>} [options.fitViewParams] fitView options applied after layout.
 * @param {string} [flowId=FLOW_IDS.MAIN] - The flow loaded into, which is also the one cleared.
 */
export function useLoadFromCellML({ fitViewParams } = {}, flowId = FLOW_IDS.MAIN) {
  const { nodes: currentNodes } = useVueFlow(flowId)
  const store = useLibraryStore()
  const { trackEvent } = useGA4()
  const { clearWorkspace } = useClearWorkspace(flowId)
  const { placeWorkflow } = usePlaceWorkflow({ fitViewParams }, flowId)

  /**
   * Records a load, or a failed one, in analytics, as the instance-array loader does.
   *
   * @param {string} label - What was placed, or the error.
   */
  const trackLoad = (label) =>
    trackEvent('cellml_connection_load', {
      category: 'CellML',
      action: 'load_from_cellml_connections',
      label,
      file_type: 'cellml',
    })

  /**
   * Replaces the workspace with the modules and connections parsed from a CellML file, or adds them beside it.
   *
   * @param {Object} parsedCellmlPayload
   * @param {string} componentFile
   * @param {Object|null} [parameterData]
   * @param {Object} [options]
   * @param {boolean} [options.clear=true] - False adds the new modules to the workspace as it is, keeping its
   *   nodes, settings, constants and Bio pieces, and lays out only the new nodes.
   * @returns {Promise<boolean>} False when the file has no modules to place; the workspace is left as is.
   * @throws When the graph can't be built or laid out; it is recorded, and the caller tells the user, once.
   */
  const loadFromCellML = async (...args) => {
    try {
      return await placeCellml(...args)
    } catch (error) {
      trackLoad(`Error: ${error.message}`)
      throw error
    }
  }

  /** Does the work of loadFromCellML, which records a failure. */
  const placeCellml = async (parsedCellmlPayload, componentFile, parameterData = null, { clear = true } = {}) => {
    const { components = [], modules = [], edges = [], cellmlModuleSubtype } = parsedCellmlPayload
    const parameterComponents = new Set(parsedCellmlPayload.parameterComponents ?? PARAMETER_COMPONENT_NAMES)

    // Keep modules wired only to parameter components (e.g. a one-module export), but only
    // build edges between modules.
    const namesWithEdges = new Set(edges.flatMap((e) => [e.source, e.target]))
    const liveComponents = new Set(
      components.filter((name) => !parameterComponents.has(name) && namesWithEdges.has(name))
    )
    const prunedComponents = components.filter((name) => liveComponents.has(name))
    const prunedModules = modules.filter((mod) => liveComponents.has(mod.name))
    const prunedEdges = edges.filter((e) => liveComponents.has(e.source) && liveComponents.has(e.target))

    if (prunedComponents.length === 0) {
      notify.info({
        title: 'No Connections Found',
        message: `${componentFile} contains no inter-component connections.`,
      })
      return false
    }

    if (clear) await clearWorkspace({ recordHistory: false })

    if (parameterData) {
      prunedModules.forEach((mod) => applyParameterTypes(mod, parameterData))

      for (const p of parameterData.globalParameters ?? []) {
        store.assignGlobalConstant(p.name, p.value, p.units, p.data_reference)
      }
    }

    prunedModules.forEach((mod) => {
      store.addModule(mod)
    })

    const instanceRefs = prunedComponents.map((compName) => {
      const outInstances = prunedEdges
        .filter((e) => e.source === compName)
        .map((e) => e.target)
        .join(' ')

      const inInstances = prunedEdges
        .filter((e) => e.target === compName)
        .map((e) => e.source)
        .join(' ')

      return {
        name: compName,
        module_type: `${compName}`,
        module_subtype: cellmlModuleSubtype,
        out_instances: outInstances,
        inp_instances: inInstances,
      }
    })

    const result = buildWorkflowGraph(
      instanceRefs,
      store.availableModules,
      store.getMathAnalysis,
      currentNodes.value,
      null,
      store.getMathDefaults
    )

    await placeWorkflow(result, {
      nodeIds: clear ? null : new Set(result.pendingInstances.map((node) => node.id)),
    })

    trackLoad(`Components: ${prunedComponents.length}, Edges: ${prunedEdges.length}`)
    return true
  }

  return { loadFromCellML }
}
