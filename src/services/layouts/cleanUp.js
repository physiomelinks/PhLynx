import { setEdgeRoute } from '../routing/edgeRoutes'
import { relayoutNodes } from './cytoscape'

/**
 * Lays the workspace's modules out again and clears every connection's route, as one undo step.
 *
 * @param {Object} options
 * @param {Array<Object>} options.nodes - The flow's nodes.
 * @param {Array<Object>} options.edges - The flow's edges.
 * @param {Function} options.findNode
 * @param {Function} options.findEdge
 * @param {Object} options.history - The flow history store.
 * @returns {Promise<void>}
 */
export async function cleanUpWorkspace({ nodes, edges, findNode, findEdge, history }) {
  const positions = () => nodes.map(({ id, position }) => ({ id, position: { ...position } }))
  // Nodes are found by id, so the step still applies after a node is re-created.
  const place = (placed) =>
    placed.forEach(({ id, position }) => {
      const node = findNode(id)
      if (node) node.position = { ...position }
    })

  const before = positions()
  await relayoutNodes(nodes, edges)
  const after = positions()

  history.startBatch()
  try {
    history.addCommand({ type: 'clean-up', undo: () => place(before), redo: () => place(after) })
    // Every node moved, so hand-placed routes no longer fit.
    edges.forEach(({ id }) => setEdgeRoute({ findEdge, history }, id, undefined))
  } finally {
    history.endBatch('clean-up')
  }
}
