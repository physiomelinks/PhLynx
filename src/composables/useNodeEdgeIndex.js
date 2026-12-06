/**
 * Which edges each node of the workspace diagram has, kept up to date as edges are added and removed, so the edges
 * round one edge can be found without a walk over them all.
 */

import { ref } from 'vue'

import { detachReactivity } from '../utils/reactivity'

/**
 * The edges by node.
 *
 * @param {import('vue').Ref<Array<Object>>} edges - The diagram's edges.
 * @param {(id: string) => Object|undefined} findEdge
 * @returns {{rebuildNodeEdgeIndex: Function, indexAddEdge: Function, indexRemoveEdge: Function, buildEdgeSubgraph:
 *   Function}}
 */
export function useNodeEdgeIndex(edges, findEdge) {
  const nodeEdgeIndex = ref(new Map())

  function rebuildNodeEdgeIndex() {
    const map = new Map()

    for (const edge of edges.value) {
      if (!map.has(edge.source)) map.set(edge.source, new Set())
      if (!map.has(edge.target)) map.set(edge.target, new Set())

      map.get(edge.source).add(edge.id)
      map.get(edge.target).add(edge.id)
    }

    nodeEdgeIndex.value = map
  }

  function indexAddEdge(edge) {
    const index = nodeEdgeIndex.value

    if (!index.has(edge.source)) index.set(edge.source, new Set())
    if (!index.has(edge.target)) index.set(edge.target, new Set())

    index.get(edge.source).add(edge.id)
    index.get(edge.target).add(edge.id)
  }

  function indexRemoveEdge(change) {
    const edge = findEdge(change.id)
    const source = edge?.source ?? change.source
    const target = edge?.target ?? change.target
    const index = nodeEdgeIndex.value

    index.get(source)?.delete(change.id)
    index.get(target)?.delete(change.id)

    if (index.get(source)?.size === 0) index.delete(source)
    if (index.get(target)?.size === 0) index.delete(target)
  }

  // Extract subgraph (1 degree of separation from the active edge).
  function buildEdgeSubgraph(activeEdge) {
    const adjacentIds = new Set([
      ...(nodeEdgeIndex.value.get(activeEdge.source) || []),
      ...(nodeEdgeIndex.value.get(activeEdge.target) || []),
    ])

    const edgeSubgraph = new Map()
    for (const edgeId of adjacentIds) {
      const edge = findEdge(edgeId)
      if (edge) edgeSubgraph.set(edgeId, detachReactivity(edge))
    }
    return edgeSubgraph
  }

  return { rebuildNodeEdgeIndex, indexAddEdge, indexRemoveEdge, buildEdgeSubgraph }
}
