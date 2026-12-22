import { nextTick } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import { notify } from '../utils/notify'
import { leftOutConnectionsNotice } from '../services/import/buildWorkflow'
import { useWorkspaceAppearanceStore } from '../stores/workspaceAppearanceStore'
import { useWorkflowLayout } from './useWorkflowLayout'
import { FLOW_IDS } from '../utils/constants'
import { isPageHidden } from '../utils/layout'

/**
 * Puts a graph built by `buildWorkflowGraph` on the canvas: adds its nodes, lays them out, connects its edges and
 * says which connections could not be made. The layout clears the undo history once the edges are in, so placing a
 * graph leaves no step to undo.
 *
 * @param {object} [options]
 * @param {object|import('vue').Ref<object>} [options.fitViewParams] fitView options applied after layout.
 * @param {string} [flowId=FLOW_IDS.MAIN]
 */
export function usePlaceWorkflow({ fitViewParams } = {}, flowId = FLOW_IDS.MAIN) {
  const { addNodes, updateNodeInternals } = useVueFlow(flowId)
  const appearanceStore = useWorkspaceAppearanceStore()
  const { prepareLayout } = useWorkflowLayout({ fitViewParams }, flowId)

  /**
   * @param {{ pendingInstances: Object[], pendingEdges: Object[], warnings?: string[] }} result
   * @param {object} [options]
   * @param {Function|null} [options.progressCallback]
   * @param {Set<string>|null} [options.nodeIds] - The nodes to lay out when they join others that stay where they
   *   are; null lays out every node.
   * @returns {Promise<void>} Settles once the nodes are laid out and connected.
   */
  const placeWorkflow = async (result, { progressCallback = null, nodeIds = null } = {}) => {
    // The layout waits for the nodes to be measured, so it is armed before they are added.
    const layoutPromise = prepareLayout(
      appearanceStore.withConnectionDefaults(result.pendingEdges),
      progressCallback,
      result.pendingInstances.length,
      nodeIds,
    )
    addNodes(result.pendingInstances)
    if (isPageHidden()) {
      // vue-flow measures nodes with a ResizeObserver, which doesn't run in a hidden tab.
      await nextTick()
      updateNodeInternals(result.pendingInstances.map((node) => node.id))
    }
    await layoutPromise

    const leftOut = leftOutConnectionsNotice(result.warnings)
    if (leftOut) notify.warning(leftOut)
  }

  return { placeWorkflow }
}
