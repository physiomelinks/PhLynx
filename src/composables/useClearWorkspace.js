import { useVueFlow } from '@vue-flow/core'
import { nextTick } from 'vue'

import { useFlowHistoryStore } from '../stores/historyStore'
import { useWorkspaceStores } from './useWorkspaceStores'

import { FLOW_IDS } from '../utils/constants'

export function useClearWorkspace(flowId = FLOW_IDS.MAIN) {
  const { nodes, edges, setViewport, getViewport } = useVueFlow(flowId)

  const history = useFlowHistoryStore()
  const stores = useWorkspaceStores()

  const clearWorkspace = async ({ recordHistory = true } = {}) => {
    const oldNodes = nodes.value
    const oldEdges = edges.value
    const oldStores = stores.capture()
    const oldViewport = getViewport()

    const undoState = () => {
      nodes.value = oldNodes
      edges.value = oldEdges
      if (flowId === FLOW_IDS.MAIN) {
        stores.restore(oldStores)
        setViewport(oldViewport)
      }
    }

    // A load clears without history and keeps the parameter sets: a workspace load replaces them itself, and a
    // folder import adds its sets before the model it holds clears the canvas.
    const resetState = ({ keepParameters = false } = {}) => {
      nodes.value = []
      edges.value = []
      if (flowId === FLOW_IDS.MAIN) stores.reset({ keepParameters })
      setViewport({ x: 0, y: 0, zoom: 1 })
    }

    if (!recordHistory) {
      resetState({ keepParameters: true })
      await nextTick()
      return
    }

    history.executeAndAddCommand({
      type: 'clear-workspace',
      undo: undoState,
      redo: () => resetState(),
    })

    await nextTick()
  }

  return { clearWorkspace }
}
