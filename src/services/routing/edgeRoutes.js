import { getRouter, nodeObstacles, routeRequests } from './index'
import { MAX_WAYPOINTS, getEdgeWaypoints, withEdgeWaypoints } from '../../utils/edgeRoute'
import { isSame } from '../../utils/misc'

const sameWaypoints = (a, b) => isSame(a ?? null, b ?? null)

/**
 * Sets an edge's waypoints as one undo step. The edge is found by id on undo and redo, so the step
 * still applies after the edge is re-created.
 *
 * @param {Object} options
 * @param {Function} options.findEdge
 * @param {Object} options.history - The flow history store.
 * @param {string} edgeId
 * @param {Array<{x: number, y: number}>|undefined} waypoints - None goes back to smoothstep.
 * @returns {boolean} Whether anything changed.
 */
export function setEdgeRoute({ findEdge, history }, edgeId, waypoints) {
  const edge = findEdge(edgeId)
  if (!edge) return false
  const before = getEdgeWaypoints(edge)
  const after = waypoints?.length ? waypoints : undefined
  // A longer route would be refused when drawn, so it isn't stored.
  if ((after?.length ?? 0) > MAX_WAYPOINTS || sameWaypoints(before, after)) return false

  const apply = (value) => {
    const target = findEdge(edgeId)
    if (target) target.data = withEdgeWaypoints(target.data, value)
  }
  apply(after)
  history.addCommand({ type: 'edge-route', undo: () => apply(before), redo: () => apply(after) })
  return true
}

/**
 * Routes edges around the modules, as one undo step. An edge whose plain line is already clear
 * goes back to it; one with no way through keeps its route.
 *
 * @param {Object} options
 * @param {Function} options.findEdge
 * @param {Function} options.findNode
 * @param {Array<Object>} options.nodes - The flow's nodes, as obstacles.
 * @param {Object} options.history - The flow history store.
 * @param {Array<Object>} edges - The edges to route.
 * @param {string} [routerName] - A registered router; the default otherwise.
 * @returns {{ changed: number, unrouted: number }} How many routes changed, and how many edges had no way through.
 */
export function routeEdgesAroundModules({ findEdge, findNode, nodes, history }, edges, routerName) {
  const requests = routeRequests(edges, findNode)
  const routes = getRouter(routerName).routeAll(requests, { obstacles: nodeObstacles(nodes) })
  let changed = 0
  history.startBatch()
  try {
    routes.forEach((waypoints, id) => {
      if (setEdgeRoute({ findEdge, history }, id, waypoints)) changed++
    })
  } finally {
    history.endBatch()
  }
  return { changed, unrouted: requests.length - routes.size }
}
