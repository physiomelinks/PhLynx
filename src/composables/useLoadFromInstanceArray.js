import { useVueFlow } from '@vue-flow/core'
import { useLibraryStore } from '../stores/libraryStore'
import { useDefaultParametersStore } from '../stores/defaultParametersStore'
import { extractGlobalConstants } from '../utils/variables'
import { useFlowHistoryStore } from '../stores/historyStore'
import { useGtm } from './useGtm'
import { useClearWorkspace } from '../composables/useClearWorkspace'
import { buildWorkflowGraph, leftOutConnectionsNotice } from '../services/import/buildWorkflow'
import { useWorkspaceAppearanceStore } from '../stores/workspaceAppearanceStore'
import { notify } from '../utils/notify'
import { useWorkflowLayout } from './useWorkflowLayout'

/**
 * @param {object} [options]
 * @param {object|import('vue').Ref<object>} [options.fitViewParams] fitView options applied after layout.
 */
export function useLoadFromInstanceArray({ fitViewParams } = {}) {
  const { nodes, addNodes } = useVueFlow()
  const store = useLibraryStore()
  const defaultParameters = useDefaultParametersStore()
  const appearanceStore = useWorkspaceAppearanceStore()
  const { trackEvent } = useGtm()
  const { clearWorkspace } = useClearWorkspace()
  const { prepareLayout } = useWorkflowLayout({ fitViewParams })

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

      // 1. Prepare the layout promise chain
      const layoutPromise = prepareLayout(
        appearanceStore.withConnectionDefaults(result.pendingEdges),
        progressCallback,
        result.pendingInstances.length
      )

      // 2. Add nodes as a single undoable batch so this import is not split into
      //    separate node and edge history entries.
      useFlowHistoryStore().startBatch()
      try {
        addNodes(result.pendingInstances)
      } finally {
        useFlowHistoryStore().endBatch()
      }

      // 3. Await the layout completion
      await layoutPromise
      const leftOut = leftOutConnectionsNotice(result.warnings)
      if (leftOut) notify.warning(leftOut)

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
