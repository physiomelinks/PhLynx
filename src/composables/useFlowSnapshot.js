import { useVueFlow } from '@vue-flow/core'

import { collectSnapshotMath } from '../services/flowSnapshotMath'
import { scopeFlowObject } from '../services/simulation/scopedModel'
import { buildViewState } from '../services/workspaceFile'
import { useBioPiecesStore } from '../stores/bioPiecesStore'
import { useLibraryStore } from '../stores/libraryStore'
import { useNodeThemeStore } from '../stores/nodeThemeStore'
import { useSkinLibraryStore } from '../stores/skinLibraryStore'
import { FLOW_IDS, PHLYNX_PROJECT_VERSION } from '../utils/constants'
import { edgeHeldPorts, precedingInputs, resolvePortCouplings } from '../utils/edges'

/**
 * A flow's snapshot, as OMEX archives carry it, and the repair of the couplings a loaded flow's edges lack.
 *
 * @param {string} [flowId=FLOW_IDS.MAIN]
 * @returns {{snapshotFlowState: Function, recomputeMissingCouplings: Function}}
 */
export function useFlowSnapshot(flowId = FLOW_IDS.MAIN) {
  const { nodes, edges, toObject } = useVueFlow(flowId)
  const libraryStore = useLibraryStore()
  const viewStores = { bioPieces: useBioPiecesStore(), bioSkins: useSkinLibraryStore(), nodeTheme: useNodeThemeStore() }

  /**
   * Recomputes port-label couplings for edges that have none — e.g. files saved
   * before couplings were introduced, or where edge data was lost on serialisation.
   * Uses the same rule as the live onConnect handler (see resolvePortCouplings), so results
   * are identical to a freshly drawn connection. Might not need in future.
   */
  function recomputeMissingCouplings() {
    const nodeMap = new Map(nodes.value.map((n) => [n.id, n]))

    // Normalise ports on every node: migrate legacy field names.
    for (const node of nodes.value) {
      if (!node.data?.ports) continue
      node.data.ports = node.data.ports.map((p) => ({
        ...p,
        multiportType: p.multiportType ?? 'None',
      }))
    }

    for (const edge of edges.value) {
      if (edge.data?.couplings?.length) continue // already has valid couplings

      const sourceNode = nodeMap.get(edge.source)
      const targetNode = nodeMap.get(edge.target)
      if (!sourceNode || !targetNode) continue

      const sourcePorts = sourceNode.data.ports ?? []
      const targetPorts = targetNode.data.ports ?? []
      const couplings = resolvePortCouplings(sourcePorts, targetPorts, {
        held: edgeHeldPorts(edge.source, sourcePorts, edge.target, targetPorts, edges.value, edge.id),
        precedingInputs: precedingInputs(edge.target, edges.value, (id) => nodeMap.get(id)?.data?.ports, edge.id),
      })

      if (couplings.length) {
        edge.data = { ...edge.data, couplings }
      }
    }
  }

  /**
   * Snapshots the flow (nodes, edges, math, its sidecars and global parameters) as JSON, for OMEX archives and for
   * detecting changes since one was imported. The whole flow's snapshot also draws it as it was: its physiology pieces,
   * skins and node colour theme (see buildViewState).
   *
   * @param {string[]|null} [nodeIds] - Only these nodes and the edges between them, or every node.
   * @returns {string} The snapshot JSON.
   */
  function snapshotFlowState(nodeIds = null) {
    const flowState = scopeFlowObject(toObject(), nodeIds)

    const nodeData = flowState.nodes.map((node) => {
      const { handles, ...restData } = node.data ?? {}
      return {
        id: node.id,
        data: {
          ...restData,
          handles: handles?.filter((handle) => handle.variant !== 'ghost') ?? [],
        },
        position: node.position,
        dimensions: node.dimensions,
        // A resized node's size.
        ...(node.style ? { style: node.style } : {}),
        type: node.type,
      }
    })
    const { mathLibrary, mathSources, annotations } = collectSnapshotMath(nodeData, libraryStore)

    return JSON.stringify({
      id: 'phlynx-flow-snapshot',
      version: PHLYNX_PROJECT_VERSION,
      nodeData,
      edges: flowState.edges,
      mathLibrary,
      // Only with math generated from a source, so a CellML-only snapshot reads as before.
      ...(Object.keys(mathSources).length ? { mathSources } : {}),
      ...(Object.keys(annotations).length ? { annotations } : {}),
      globalParameters: Array.from(libraryStore.globalVariables.entries()),
      ...(nodeIds ? {} : buildViewState(nodeData, viewStores)),
    })
  }

  return { snapshotFlowState, recomputeMissingCouplings }
}
