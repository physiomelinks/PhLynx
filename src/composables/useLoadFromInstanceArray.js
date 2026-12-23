import { useVueFlow } from '@vue-flow/core'
import { useLibraryStore } from '../stores/libraryStore'
import { useModuleCatalogueStore } from '../stores/moduleCatalogueStore'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import { extractGlobalConstants } from '../utils/variables'
import { FLOW_IDS } from '../utils/constants'
import { useGA4 } from './useGA4'
import { useClearWorkspace } from './useClearWorkspace'
import { buildWorkflowGraph } from '../services/import/buildWorkflow'
import { notify } from '../utils/notify'
import { usePlaceWorkflow } from './usePlaceWorkflow'

/**
 * @param {object} [options]
 * @param {object|import('vue').Ref<object>} [options.fitViewParams] fitView options applied after layout.
 * @param {string} [flowId=FLOW_IDS.MAIN] - The flow loaded into, which is also the one cleared.
 */
export function useLoadFromInstanceArray({ fitViewParams } = {}, flowId = FLOW_IDS.MAIN) {
  const { nodes } = useVueFlow(flowId)
  const store = useLibraryStore()
  const moduleCatalogue = useModuleCatalogueStore()
  const defaultParameters = useDefaultParametersStore()
  const { trackEvent } = useGA4()
  const { clearWorkspace } = useClearWorkspace(flowId)
  const { placeWorkflow } = usePlaceWorkflow({ fitViewParams }, flowId)

  /**
   * Replaces the workspace with the instances an instance array describes.
   *
   * @param {{ instances: Object[] }} instanceArray
   * @param {Function} [progressCallback]
   * @param {Object} [options]
   * @param {string|null} [options.preferredNamespace] - The namespace the instance array targets; its modules are
   *   preferred where several namespaces define a row's type and subtype.
   */
  const loadFromInstanceArray = async (instanceArray, progressCallback = null, { preferredNamespace = null } = {}) => {
    try {
      await clearWorkspace({ recordHistory: false })
      await moduleCatalogue.loadModulesFor(instanceArray.instances)

      if (progressCallback) {
        progressCallback(0, instanceArray.instances.length, 'Building graph...')
      }

      const result = buildWorkflowGraph(
        instanceArray.instances,
        store.availableModules,
        store.getMathAnalysis,
        nodes.value,
        progressCallback,
        store.getMathDefaults,
        defaultParameters.getSet,
        preferredNamespace
      )
      if (result.problems.length) {
        notify.warning({ title: 'Instances Left Out', message: result.problems.join('\n') })
      }

      // A parameter set's globals seed the constants not yet set.
      for (const node of result.pendingInstances.filter((instance) => instance.data.parameterisation)) {
        for (const g of extractGlobalConstants(node.data.variables)) {
          store.assignGlobalConstant(g.name, g.value, g.units, g.data_reference)
        }
      }

      if (progressCallback) {
        progressCallback(
          instanceArray.instances.length,
          instanceArray.instances.length,
          'Graph built, calculating layout...'
        )
      }

      await placeWorkflow(result, { progressCallback })

      trackEvent('workflow_load_action', {
        category: 'Workflow',
        action: 'load_from_instance_array',
        label: `Modules: ${instanceArray.instances.length}`,
        file_type: 'instance_array',
      })
    } catch (error) {
      trackEvent('workflow_load_action', {
        category: 'Workflow',
        action: 'load_from_instance_array',
        label: `Error: ${error.message}`,
        file_type: 'instance_array',
      })
      // The caller tells the user, once.
      throw error
    }
  }

  return { loadFromInstanceArray }
}
