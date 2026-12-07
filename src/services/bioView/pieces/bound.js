/**
 * The nodes bound to the pieces' sites, and the names the pieces are shown with from them (see layoutPieces).
 */

import { parseSiteRef } from '../siteRefs.js'
import { byName, inSlotOrder } from '../slotOrder.js'
import { MODULE_KINDS } from './constants.js'
import { PIECES_INSTANCE, pieceSiteRef } from './keys.js'
import { topologyOf } from './topology.js'

/**
 * Finds the nodes bound to the pieces' sites through their bioView.site ('pieces/<path>'). A site the pieces don't
 * offer leaves its node unbound; of several nodes on a one-module site, the first by name holds it and the rest are
 * unbound.
 *
 * @param {ReadonlyArray<Object>} pieces - Validated.
 * @param {Array<{id: string, data?: Object}>} nodes
 * @returns {{occupants: Map<string, string[]>, bound: Map<string, string>}} occupants: site path -> the ids on it, in
 *   slot order; bound: node id -> the site ref it holds.
 */
export function boundToPieces(pieces, nodes) {
  const occupants = new Map()
  const bound = new Map()
  if (!pieces.length || !nodes.length) return { occupants, bound }
  const offered = new Map(topologyOf(pieces).sites.map((site) => [site.path, site]))
  const byId = new Map(nodes.map((node) => [node.id, node]))
  for (const id of nodes.map((node) => node.id).sort(byName(byId))) {
    const parsed = parseSiteRef(byId.get(id).data?.bioView?.site)
    const site = parsed?.instance === PIECES_INSTANCE && offered.get(parsed.path)
    if (!site) continue
    const ids = occupants.get(site.path) ?? []
    if (site.kind === 'single' && ids.length) continue
    occupants.set(site.path, [...ids, id])
  }
  for (const [path, ids] of occupants) {
    occupants.set(path, inSlotOrder(ids, byId))
    for (const id of ids) bound.set(id, pieceSiteRef(path))
  }
  return { occupants, bound }
}

/** A piece's shown name by its id, given the modules on the sites (see pieceNames). */
export function namesFrom(pieces, occupants, nodes) {
  const nameOfNode = new Map(nodes.map((node) => [node.id, node.data?.name]))
  const byId = new Map(pieces.map((piece) => [piece.id, piece]))
  return (id) => {
    const piece = byId.get(id)
    const module = piece && MODULE_KINDS.has(piece.kind) ? occupants.get(id)?.[0] : null
    return (module && nameOfNode.get(module)) || piece?.label
  }
}
