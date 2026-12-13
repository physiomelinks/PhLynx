import { useVueFlow } from '@vue-flow/core'

import { collectSnapshotMath } from '../services/flowSnapshotMath'
import { scopeFlowObject } from '../services/simulation/scopedModel'
import { useLibraryStore } from '../stores/libraryStore'
import { FLOW_IDS, PHLYNX_PROJECT_VERSION } from '../utils/constants'
import { resolvePortCouplings } from '../utils/edges'

/**
 * A flow's snapshot, as OMEX archives carry it, and the repair of the couplings a loaded flow's edges lack.
 *
 * @param {string} [flowId=FLOW_IDS.MAIN]
 * @returns {{snapshotFlowState: Function, recomputeMissingCouplings: Function}}
 */
export function useFlowSnapshot(flowId = FLOW_IDS.MAIN) {
  const { nodes, edges, toObject } = useVueFlow(flowId)
  const libraryStore = useLibraryStore()

  /**
   * Recomputes port-label couplings for edges that have none — e.g. files saved
   * before couplings were introduced, or where edge data was lost on serialisation.
   * Uses the same ordinal-index logic as the live onConnect handler so results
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

    // Track inbound/outbound ordinal counts per node, matching buildEdges semantics.
    const sourceOutCount = new Map()
    const targetInCount = new Map()

    for (const edge of edges.value) {
      if (edge.data?.couplings?.length) continue // already has valid couplings

      const sourceNode = nodeMap.get(edge.source)
      const targetNode = nodeMap.get(edge.target)
      if (!sourceNode || !targetNode) continue

      const sourceIndex = sourceOutCount.get(edge.source) ?? 0
      const targetIndex = targetInCount.get(edge.target) ?? 0

      const couplings = resolvePortCouplings(
        sourceNode.data.ports ?? [],
        targetNode.data.ports ?? [],
        sourceIndex,
        targetIndex
      )

      if (couplings.length) {
        edge.data = { ...edge.data, couplings }
      }

      sourceOutCount.set(edge.source, sourceIndex + 1)
      targetInCount.set(edge.target, targetIndex + 1)
    }
  }

  /**
   * Snapshots the flow (nodes, edges, math and global parameters) as JSON, for OMEX archives and for
   * detecting changes since one was imported.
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
        type: node.type,
      }
    })
    const { mathLibrary, mathSources } = collectSnapshotMath(nodeData, libraryStore)

    return JSON.stringify({
      id: 'phlynx-flow-snapshot',
      version: PHLYNX_PROJECT_VERSION,
      nodeData,
      edges: flowState.edges,
      mathLibrary,
      // Only with math generated from a source, so a CellML-only snapshot reads as before.
      ...(Object.keys(mathSources).length ? { mathSources } : {}),
      globalParameters: Array.from(libraryStore.globalVariables.entries()),
    })
  }

  return { snapshotFlowState, recomputeMissingCouplings }
}
