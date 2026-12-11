/**
 * The links a module dropped on a site of the pieces makes with the modules on the sites next to it, and the port
 * couplings each link gives its edge. A link is typed:
 * - 'across': through a membrane, outside → protein → inside;
 * - 'flow': along a conduit, upstream → downstream;
 * - 'exchange': between neighbours that share something, such as a membrane and a protein in it, which runs from
 *   what gives it (the membrane, its potential) to what takes it.
 * Every link couples as any edge does (see resolvePortCouplings): its first module's exit or general ports to its
 * second's entrance or general ports, as physiome_schemas defines them. A single-connection port never joins two
 * links.
 */

import { heldPorts, resolvePortCouplings } from '../../utils/edges.js'
import { isAnnotatedPort } from '../../utils/portIdentity.js'

/** The kinds of link. */
const LINK_KINDS = Object.freeze(['flow', 'across', 'exchange'])

/**
 * Which way a neighbour's link runs, by the dropped site's role and how the neighbour lies to it (see
 * topologyOf().neighbours): 'in' when it runs neighbour → dropped, 'out' when dropped → neighbour. A membrane, and
 * the bulk of a cell whose membrane a protein is in, give the protein their area and potential.
 */
const DIRECTIONS = {
  membraneProtein: { outside: ['across', 'in'], inside: ['across', 'out'], membrane: ['exchange', 'in'] },
  // The cell is inside each protein of its membrane, a compartment outside those against it.
  cytosol: { protein: ['across', 'in'], embedded: ['exchange', 'out'] },
  region: { protein: ['across', 'out'] },
  membrane: { protein: ['exchange', 'out'] },
  // A state zone is inside the proteins whose inner face its compartment is, and outside those it meets outside them.
  cytosolic: { protein: ['across', 'in'], outerProtein: ['across', 'out'] },
}
/** Conduit relations, the same whatever the dropped site is. */
const FLOWS = { upstream: ['flow', 'in'], downstream: ['flow', 'out'] }

/**
 * Turns a dropped site's relationships into typed links.
 *
 * @param {string} id - The dropped node.
 * @param {string} role - Its site's role, e.g. 'membraneProtein', 'cytosol' or 'region'.
 * @param {Array<{id: string, relation: string}>} neighbours - The nodes on the sites next to it, each with how its
 *   site lies to the dropped one (see topologyOf().neighbours and neighbourNodes).
 * @returns {Array<{from: string, to: string, kind: 'flow'|'across'|'exchange'}>} One per neighbour, in order.
 */
export function siteLinks(id, role, neighbours) {
  return neighbours.map(({ id: other, relation }) => {
    const [kind, way] = FLOWS[relation] ?? DIRECTIONS[role]?.[relation] ?? ['exchange', 'out']
    return way === 'in' ? { from: other, to: id, kind } : { from: id, to: other, kind }
  })
}

/**
 * The port couplings an edge from `from` to `to` gets: label matches (see resolvePortCouplings), past any
 * single-connection port another edge already couples. The same for every edge, however it is made.
 *
 * @param {{id: string, ports?: Array<Object>}} from
 * @param {{id: string, ports?: Array<Object>}} to
 * @param {Array<Object>} [edges] - The workspace's edges, before this one.
 * @returns {Array<{sourcePort: Object, targetPort: Object}>}
 */
export function linkCouplings(from, to, edges = []) {
  // The Nth edge out of the source and into the target, as in out_modules / inp_modules.
  const sourceIndex = edges.filter((e) => e.source === from.id).length
  const targetIndex = edges.filter((e) => e.target === to.id).length
  // The edge this link makes is not among them yet, so every edge given is another's.
  const self = `${from.id}--${to.id}`
  const held = new Set([
    ...heldPorts(from.id, from.ports ?? [], edges, self),
    ...heldPorts(to.id, to.ports ?? [], edges, self),
  ])
  return resolvePortCouplings(from.ports ?? [], to.ports ?? [], sourceIndex, targetIndex, { held })
}

/**
 * The couplings a placement edge left empty now gets, once an end's ports have changed: a module dropped before its
 * math had ports, such as a new one, is joined to its neighbours but coupled to none of them until its math is
 * saved. Only edges placement made (data.placement is their link's kind) that still couple nothing are filled, so
 * no coupling made or removed by hand is undone; an edge between two annotated nodes is left to the annotation
 * matcher, as connectNodes leaves it.
 *
 * @param {Object} options
 * @param {Array<Object>} options.nodes - Workspace nodes.
 * @param {Array<Object>} options.edges - Workspace edges.
 * @param {Array<string>} options.nodeIds - The nodes whose ports changed.
 * @param {(node: Object) => boolean} [options.isAnnotated] - Whether a node couples by annotation.
 * @returns {Map<string, Array<Object>>} Each filled edge's new couplings, by edge id.
 */
export function fillPlacementCouplings({ nodes, edges, nodeIds, isAnnotated = () => false }) {
  const ids = new Set(nodeIds)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const end = (node) => ({ id: node.id, ports: node.data?.ports ?? [] })
  const filled = new Map()
  for (const edge of edges) {
    if (!ids.has(edge.source) && !ids.has(edge.target)) continue
    const { placement, couplings = [], manualCouplings } = edge.data ?? {}
    if (!LINK_KINDS.includes(placement) || couplings.length || manualCouplings?.length) continue
    const from = byId.get(edge.source)
    const to = byId.get(edge.target)
    if (!from || !to || (isAnnotated(from) && isAnnotated(to))) continue
    // The edges as they would be had this one been made last, its ports clear of those another already holds.
    const others = edges
      .filter((other) => other.id !== edge.id)
      .map((other) => (filled.has(other.id) ? { ...other, data: { ...other.data, couplings: filled.get(other.id) } } : other))
    const found = linkCouplings(end(from), end(to), others)
    if (found.length) filled.set(edge.id, found)
  }
  return filled
}

/**
 * Whether placement made an edge, so a move that takes one end away from the other may remove it. The edges a
 * drop makes carry their link's kind in data.placement; an edge drawn or edited by hand has data.placement false.
 * An edge with neither comes from a workspace saved before edges were marked: it counts as placement-made when
 * every coupling it has is annotation-driven (or it has none) and it keeps no manual couplings aside, since a drop
 * between annotated modules couples only through annotated ports while hand-made couplings go through manual ones.
 *
 * @param {{data?: Object}} edge
 * @returns {boolean}
 */
export function isPlacementEdge(edge) {
  const { placement, couplings = [], manualCouplings } = edge?.data ?? {}
  if (placement !== undefined) return !!placement
  if (manualCouplings?.length) return false
  return couplings.every(({ sourcePort, targetPort }) => isAnnotatedPort(sourcePort) && isAnnotatedPort(targetPort))
}

/**
 * The edges a node's move leaves behind: those between it and the nodes it lay next to before and no longer does.
 * Those placement made go (see isPlacementEdge); those drawn or edited by hand stay, apart, so the user can be
 * told.
 *
 * @param {string} id - The moved node.
 * @param {Iterable<string>} before - Its neighbours where it was.
 * @param {Iterable<string>} after - Its neighbours where it is now.
 * @param {Array<{source: string, target: string, data?: Object}>} edges - The workspace's edges.
 * @returns {{remove: Array<Object>, keep: Array<Object>}}
 */
export function staleLinks(id, before, after, edges) {
  const kept = new Set(after)
  const former = new Set([...before].filter((other) => other !== id && !kept.has(other)))
  const stale = edges.filter(
    ({ source, target }) => (source === id && former.has(target)) || (target === id && former.has(source))
  )
  return { remove: stale.filter(isPlacementEdge), keep: stale.filter((edge) => !isPlacementEdge(edge)) }
}

/**
 * Whether a module or node has ports to couple through.
 *
 * @param {Object} [holder] - A node's data or a library module, with its `ports`.
 * @returns {boolean}
 */
export const hasPorts = (holder) => !!holder?.ports?.length

/** What a drop on each kind of area makes; a compartment is said by its own label. */
const AREA_WORDS = { cell: 'intracellular space', membrane: 'membrane', process: 'new process' }

/**
 * Names a drop target for the label that follows the pointer, with what the drop makes there: the cell's inside
 * or its membrane, a new protein or process, or one put before the protein or process in a slot.
 *
 * @param {Object} site - A drop target, from dropSites.
 * @param {(id: string) => string} [nameOf] - A node's name.
 * @returns {string}
 */
export function siteLabel(site, nameOf = (id) => id) {
  if (site.type === 'area') return AREA_WORDS[site.area] ? `${site.label} (${AREA_WORDS[site.area]})` : site.label
  const what = site.role === 'cytosolic' ? 'process' : 'protein'
  return site.occupant ? `${site.label} (${what}, before ${nameOf(site.occupant)})` : `${site.label} (new ${what})`
}

/**
 * The label a drop on a site shows: the site, the neighbours it couples to, and, when the dropped module
 * or a neighbour has no ports, that those edges are placed but not coupled.
 *
 * @param {string} siteLabel
 * @param {{name: string, hasPorts: boolean}} dropped
 * @param {Array<{label: string, name: string, hasPorts: boolean}>} neighbours - The nodes on the sites next to it.
 * @returns {string}
 */
export function dropLabel(siteLabel, dropped, neighbours) {
  if (!neighbours.length) return siteLabel
  const coupled = dropped.hasPorts ? neighbours.filter((n) => n.hasPorts) : []
  const portless = dropped.hasPorts
    ? [...new Set(neighbours.filter((n) => !n.hasPorts).map((n) => n.name))]
    : [dropped.name]
  const parts = [siteLabel]
  if (coupled.length) parts.push(`connects to ${coupled.map((n) => `${n.label} (${n.name})`).join(', ')}`)
  if (portless.length) {
    parts.push(`Placed — not coupled (${portless.join(', ')} ${portless.length > 1 ? 'have' : 'has'} no ports)`)
  }
  return parts.join(' · ')
}
