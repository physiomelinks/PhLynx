import { useVueFlow } from '@vue-flow/core'
import { nextTick, toValue } from 'vue'

import { useFlowHistoryStore } from '../stores/historyStore'
import { runFcoseLayout } from '../services/layouts/cytoscape'
import { runRescaleLayout } from '../services/layouts/rescale'
import { notify } from '../utils/notify'
import { reorganiseHandles } from '../utils/handles'
import { FLOW_IDS } from '../utils/constants'

/**
 * Lays out freshly added nodes, then connects edges and fits the view.
 * @param {object} [options]
 * @param {object|import('vue').Ref<object>} [options.fitViewParams] fitView options (e.g. padding clear of the library panel).
 * @param {string} [flowId=FLOW_IDS.MAIN]
 */
export function useWorkflowLayout({ fitViewParams } = {}, flowId = FLOW_IDS.MAIN) {
  const { onNodesInitialized, addEdges, updateNodeInternals, fitView } = useVueFlow(flowId)
  const historyStore = useFlowHistoryStore()
  
  let layoutPending = false
  let pendingEdges = []
  let pendingProgressCallback = null
  let pendingNodeIds = null
  let layoutCompleteResolve = null
  let layoutCompleteReject = null

  /**
   * Arms the layout for the nodes about to be added; resolves once they are laid out.
   *
   * @param {Array} edges - Edges to add after layout.
   * @param {Function} [progressCallback]
   * @param {number} [nodeCount] - Nodes about to be added; 0 resolves at once, as no nodes means no layout event.
   * @param {Set<string>|null} [nodeIds] - The nodes to lay out, when they are added beside others that must stay
   *   where they are; null lays out every node, as the flow reports them all once initialised.
   * @returns {Promise<void>}
   */
  const prepareLayout = (edges, progressCallback = null, nodeCount = null, nodeIds = null) => {
    if (nodeCount === 0) return Promise.resolve()

    pendingEdges = edges
    pendingProgressCallback = progressCallback
    pendingNodeIds = nodeIds
    layoutPending = true
    
    return new Promise((resolve, reject) => {
      layoutCompleteResolve = resolve
      layoutCompleteReject = reject
    })
  }

  onNodesInitialized(async (flowNodes) => {
    const initializedNodes = pendingNodeIds ? flowNodes.filter((node) => pendingNodeIds.has(node.id)) : flowNodes
    if (!layoutPending || initializedNodes.length === 0) return

    const callback = pendingProgressCallback
    const resolveFunc = layoutCompleteResolve
    const rejectFunc = layoutCompleteReject

    try {
      if (callback) callback(initializedNodes.length, initializedNodes.length, 'Organizing layout...')

      // Run layout algorithm based on whether positions were pre-defined
      if (initializedNodes[0].style?.opacity !== 0) {
        runRescaleLayout(initializedNodes)
      } else {
        await runFcoseLayout(initializedNodes, pendingEdges)
        reorganiseHandles(initializedNodes, pendingEdges)
      }

      await nextTick()
      updateNodeInternals(initializedNodes.map((n) => n.id))

      if (callback) callback(initializedNodes.length, initializedNodes.length, 'Connecting nodes...')
      
      addEdges(pendingEdges)
      historyStore.clear()
      
      await nextTick()

      if (callback) callback(initializedNodes.length, initializedNodes.length, 'Finalizing view...')
      
      fitView({ padding: 0.2, ...toValue(fitViewParams), duration: 800 })
      await new Promise((resolve) => setTimeout(resolve, 800))

      if (callback) callback(initializedNodes.length, initializedNodes.length, 'Complete.')
      if (resolveFunc) resolveFunc()

    } catch (error) {
      historyStore.clear()
      notify.error({ message: 'Error organizing graph layout' })
      if (rejectFunc) rejectFunc(error)
    } finally {
      layoutPending = false
      pendingEdges = []
      pendingProgressCallback = null
      pendingNodeIds = null
      layoutCompleteResolve = null
      layoutCompleteReject = null
    }
  })

  return { prepareLayout }
}
