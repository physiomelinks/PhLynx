import { nextSequentialId } from "./identifiers"

/**
 * Each node's name by its id, the id standing in for a node without one.
 *
 * @param {Array<{id: string, data?: {name?: string}}>} nodes
 * @returns {Map<string, string>}
 */
export function nodeNamesById(nodes) {
  return new Map(nodes.map((node) => [node.id, node.data?.name ?? node.id]))
}

/**
 * Names a connection by the instances at its ends, 'source → target'.
 *
 * @param {{source: string, target: string}} edge
 * @param {Map<string, string>} names - From nodeNamesById; an id stands in for a node it lacks.
 * @returns {string}
 */
export const connectionLabel = (edge, names) =>
  `${names.get(edge.source) ?? edge.source} → ${names.get(edge.target) ?? edge.target}`

/**
 * Generates a unique node ID for drag-and-drop nodes.
 *
 * @param {Array<string>} nodeIds - The ids already taken.
 * @param {string} [prefix='dndnode_']
 * @returns {string} Unique node ID.
 */
export function getId(nodeIds, prefix = 'dndnode_') {
  return nextSequentialId(nodeIds, prefix)
}

/**
 * Puts new modules in the same reference frame if user imported using instance array
 * containing x and y (z ignored for now).
 */
export function attachNewNodeToFrame(position, existingNodeData) {
  const frame = existingNodeData?.layoutFrame
  if (!frame) return null

  const refX = position.x / frame.xScale + frame.xCentre
  const refY = position.y / frame.yScale + frame.yCentre

  return {
    layoutFrame: frame,
    layoutRef: { refX, refY }
  }
}
