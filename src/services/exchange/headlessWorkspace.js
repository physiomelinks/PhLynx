/**
 * A workspace without a page: the composables WorkspaceView builds its OMEX import from, wired the same way on a flow
 * of its own, so an archive opens headless exactly as a `?open=omex` link opens it in the app.
 */
import { useVueFlow } from '@vue-flow/core'
import { effectScope, ref, watch } from 'vue'

import { useAnnotationDrivenEdges } from '../../composables/useAnnotationDrivenEdges'
import { useClearWorkspace } from '../../composables/useClearWorkspace'
import { useFlowSnapshot } from '../../composables/useFlowSnapshot'
import { useLibraryLoaders } from '../../composables/useLibraryLoaders'
import { useLoadFromCellML } from '../../composables/useLoadFromCellml'
import { useLoadFromInstanceArray } from '../../composables/useLoadFromInstanceArray'
import { useNodeDataHistory } from '../../composables/useNodeDataHistory'
import { useNodeEdgeIndex } from '../../composables/useNodeEdgeIndex'
import { useOmexImport } from '../../composables/useOmexImport'
import { useParametersImport } from '../../composables/useParametersImport'
import { useDefaultParametersStore } from '../../stores/defaultParametersStore'
import { useFlowHistoryStore } from '../../stores/historyStore'
import { useLibraryStore } from '../../stores/libraryStore'
import { useOmexStore } from '../../stores/omexStore'
import { useSessionMetadataStore } from '../../stores/sessionMetadataStore'
import { useSimulationSettingsStore } from '../../stores/simulationSettingsStore'

/** The size a headless node is given, where the page would measure it. */
const NODE_SIZE = { width: 200, height: 80 }

/** Each dialog answered with its default: accept, or a prompt's starting value. */
const headlessDialogs = {
  confirm: async () => true,
  choose: async (options) => (options?.remember ? { action: 'accept', remember: false } : 'accept'),
  prompt: async (options) => options?.value ?? null,
}

/**
 * Stands in for the page measuring nodes: gives each unmeasured node a size and no handle bounds, then reports the
 * flow's nodes initialised, which is what lays out an import.
 */
function measureNodesHeadless({ nodes, emits }) {
  watch(
    () => nodes.value.filter((node) => !node.handleBounds || !node.dimensions?.width).length,
    (unmeasured) => {
      if (!unmeasured) return
      for (const node of nodes.value) {
        if (!node.dimensions?.width) node.dimensions = { ...NODE_SIZE }
        node.handleBounds ??= { source: [], target: [] }
      }
      emits.nodesInitialized(nodes.value)
    },
    { flush: 'post' },
  )
}

/**
 * Builds a headless workspace on its own flow. Needs an active Pinia and libCellML bound (initLibCellML).
 *
 * @param {string} flowId - The flow it builds on, apart from the app's.
 * @returns {{processImportedOmexArchive: Function, snapshotFlowState: Function, nodes: import('vue').Ref<Array>,
 *   edges: import('vue').Ref<Array>, dispose: Function}}
 */
export function createHeadlessWorkspace(flowId) {
  const scope = effectScope(true)
  const workspace = scope.run(() => {
    const flow = useVueFlow(flowId)
    const { nodes, edges, addNodes, addEdges, updateNodeData, fitView, findEdge } = flow
    measureNodesHeadless(flow)

    const libraryStore = useLibraryStore()
    const defaultParametersStore = useDefaultParametersStore()
    const fitViewParams = ref({})

    const { recordEdit } = useNodeDataHistory(flowId)
    const { driveEdgesNow, prepareDriving } = useAnnotationDrivenEdges(flowId)
    const { clearWorkspace } = useClearWorkspace(flowId)
    const { importParameterFile, applyLinkedSets, retryCsvAsModule } = useParametersImport({
      nodes,
      recordEdit,
      ...headlessDialogs,
    })
    const { loadFromInstanceArray } = useLoadFromInstanceArray({ fitViewParams }, flowId)
    const { loadFromCellML } = useLoadFromCellML({ fitViewParams }, flowId)
    const { snapshotFlowState, recomputeMissingCouplings } = useFlowSnapshot(flowId)
    const { rebuildNodeEdgeIndex } = useNodeEdgeIndex(edges, findEdge)
    const { loadCellMLData, loadParametersData, loadFlowSnapshot } = useLibraryLoaders({
      stores: {
        libraryStore,
        historyStore: useFlowHistoryStore(),
        sessionMetadataStore: useSessionMetadataStore(),
        defaultParametersStore,
      },
      diagram: { nodes, addNodes, addEdges, clearWorkspace },
      parameters: { retryCsvAsModule, importParameterFile, applyLinkedSets },
      trackEvent: () => {},
    })

    const { processImportedOmexArchive } = useOmexImport({
      libraryReady: Promise.resolve(),
      stores: {
        libraryStore,
        simulationSettingsStore: useSimulationSettingsStore(),
        omexStore: useOmexStore(),
        defaultParametersStore,
      },
      loaders: { loadCellMLData, loadParametersData, loadFlowSnapshot, loadFromCellML, loadFromInstanceArray },
      diagram: {
        nodes,
        edges,
        updateNodeData,
        fitView,
        fitViewParams,
        rebuildNodeEdgeIndex,
        recomputeMissingCouplings,
        snapshotFlowState,
      },
      driving: { prepareDriving, driveEdgesNow },
    })
    return { processImportedOmexArchive, snapshotFlowState, nodes, edges, flow }
  })

  return {
    processImportedOmexArchive: workspace.processImportedOmexArchive,
    snapshotFlowState: workspace.snapshotFlowState,
    nodes: workspace.nodes,
    edges: workspace.edges,
    dispose: () => {
      workspace.flow.$destroy?.()
      scope.stop()
    },
  }
}
