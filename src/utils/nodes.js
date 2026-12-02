import { useVueFlow } from "@vue-flow/core"
import { FLOW_IDS } from "./constants"
import { nextSequentialId } from "./identifiers"

const { getNodes } = useVueFlow(FLOW_IDS.MAIN)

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

export function findAnyNode() {
  return getNodes.value.find(n => n.data?.layoutFrame)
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
