import { locatePlace, preparePlacement } from '../../../src/services/bioView/placement.js'

/**
 * The places of every node.
 *
 * @param {Array<{id: string, data?: Object}>} nodes
 * @param {Object} [options] - As for preparePlacement.
 * @returns {Map<string, Array<Object>>} Node id -> its places.
 */
export function placementsOf(nodes, options) {
  const prepared = preparePlacement(options)
  return new Map(nodes.map((node) => [node.id, locatePlace(node, prepared)]))
}
