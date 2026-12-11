/**
 * Edges between nodes with annotated ports also couple through them: the matcher's couplings are added to the
 * couplings the edge already has (by label, chosen by hand or read from a module array), except where one of those
 * already joins the same variables. Placed nodes match at their places; an edge with an unplaced end matches its two
 * nodes alone, the edge standing for their adjacency (see edgeContext). Manual couplings an older workspace kept
 * aside in data.manualCouplings come back. Pure: the caller writes the results.
 */

import { findPort, isAnnotatedPort, samePort, preferAnnotated } from '../../utils/portIdentity.js'
import { annotatedMatches, couplingsFromMatches, edgeContext, edgeMatches, isLocatedNode } from './couple.js'
import { plural } from '../../utils/text'

const hasAnnotatedPorts = (node) => (node?.data?.ports ?? []).some(isAnnotatedPort)
const sameCoupling = (a, b) => samePort(a.sourcePort, b.sourcePort) && samePort(a.targetPort, b.targetPort)
const clone = (value) => JSON.parse(JSON.stringify(value))

/** The couplings with repeats left out, first kept. */
export function uniqueCouplings(couplings) {
  return couplings.filter((coupling, index) => couplings.findIndex((other) => sameCoupling(other, coupling)) === index)
}

/**
 * The matched couplings an edge between two nodes gets, in its direction, and the ports they need.
 *
 * @param {Object} sourceNode - The edge's source.
 * @param {Object} targetNode - The edge's target.
 * @param {Object} options
 * @param {Array<Object>} options.nodes - Every workspace node, placed or not.
 * @param {Object} options.context - From buildCouplingContext.
 * @param {Array<Object>} [options.matches] - From annotatedMatches, to reuse across edges.
 * @returns {{ couplings: Array<{ sourcePort: Object, targetPort: Object }>, addedPorts: Map<string, Array<Object>> }}
 */
export function annotatedCouplingsForEdge(sourceNode, targetNode, { nodes, context, matches }) {
  return couplingsFromMatches(matches ?? annotatedMatches(nodes, context), sourceNode, targetNode)
}

/**
 * An edge's data with new couplings, without manualCouplings when there are none to keep.
 *
 * @param {Object} data - The edge's data.
 * @param {{ couplings: Array<Object>, manualCouplings?: Array<Object> }} after - From driveEdgesByAnnotations.
 * @returns {Object}
 */
export function withCouplings(data, { couplings, manualCouplings }) {
  const { manualCouplings: _previous, ...rest } = data ?? {}
  return { ...rest, couplings, ...(manualCouplings ? { manualCouplings } : {}) }
}

/**
 * Adds the matcher's couplings to edges whose two ends have annotated ports, beside their label couplings, matched at
 * their places or, with an unplaced end, across the edge (see edgeContext). A label coupling joining the same
 * variables as an annotated one is left out (see preferAnnotated). An edge with manual couplings kept aside in
 * data.manualCouplings gets them back. Idempotent.
 *
 * @param {Object} options
 * @param {Array<Object>} options.nodes - Workspace nodes.
 * @param {Array<Object>} options.edges - Workspace edges.
 * @param {Object} options.context - From buildCouplingContext.
 * @param {Set<string>|Array<string>} [options.edgeIds] - Only these edges; all by default.
 * @returns {{ edges: Array<Object>, ports: Map<string, Array<Object>>, changed: Array<{ edgeId: string,
 *   before: Object, after: { couplings: Array<Object> }, kind: 'added'|'restored' }> }} The edges with the changed
 *   ones replaced, each node's ports where new annotated ports were added, and the changes: annotated couplings
 *   added, or manual ones restored.
 */
export function driveEdgesByAnnotations({ nodes, edges, context, edgeIds }) {
  const only = edgeIds ? new Set(edgeIds) : null
  const working = new Map(nodes.map((node) => [node.id, node]))
  const ports = new Map()
  const changed = []
  let matches = null

  const next = edges.map((edge) => {
    if (only && !only.has(edge.id)) return edge
    const source = working.get(edge.source)
    const target = working.get(edge.target)
    if (!source || !target) return edge
    const current = edge.data?.couplings ?? []
    const stored = edge.data?.manualCouplings
    // Only couplings whose ports are still on both nodes: a save may have removed a stored coupling's port.
    const restored = stored
      ? uniqueCouplings([...stored, ...current]).filter(
          ({ sourcePort, targetPort }) =>
            findPort(source.data?.ports ?? [], sourcePort) && findPort(target.data?.ports ?? [], targetPort)
        )
      : current

    let fresh = []
    const pair = edgeContext(source, target, context)
    const isDriven = (node) => hasAnnotatedPorts(node) && isLocatedNode(node, pair)
    if (isDriven(source) && isDriven(target)) {
      if (pair === context) matches ??= annotatedMatches(nodes, context)
      const pairMatches = pair === context ? matches : edgeMatches(source, target, pair)
      const matched = annotatedCouplingsForEdge(source, target, { matches: pairMatches })
      const unseen = matched.couplings.filter((coupling) => !restored.some((other) => sameCoupling(other, coupling)))
      fresh = unseen.map(clone)
      // Only the ports the fresh couplings use; the others are already on their nodes.
      for (const [node, side] of [[source, 'sourcePort'], [target, 'targetPort']]) {
        const added = (matched.addedPorts.get(node.id) ?? []).filter((port) =>
          fresh.some((coupling) => findPort([coupling[side]], port))
        )
        if (!added.length) continue
        const nodePorts = [...(node.data.ports ?? []), ...added.map(clone)]
        ports.set(node.id, nodePorts)
        working.set(node.id, { ...node, data: { ...node.data, ports: nodePorts } })
      }
    }
    if (!stored && !fresh.length) return edge
    const after = { couplings: preferAnnotated([...restored, ...fresh]) }
    changed.push({
      edgeId: edge.id,
      before: { couplings: current, ...(stored ? { manualCouplings: stored } : {}) },
      after,
      kind: fresh.length ? 'added' : 'restored',
    })
    return { ...edge, data: withCouplings(edge.data, after) }
  })
  return { edges: next, ports, changed }
}

/**
 * Whether driving could change anything: some node has annotated ports or some edge has manual couplings set aside.
 * A quick test before building a coupling context.
 *
 * @param {Array<Object>} nodes
 * @param {Array<Object>} edges
 * @returns {boolean}
 */
export function mayDrive(nodes, edges) {
  return nodes.some(hasAnnotatedPorts) || edges.some((edge) => edge.data?.manualCouplings)
}

/**
 * Gives each of the nodes the ports the map holds for it, leaving the others alone.
 *
 * @param {Array<Object>} nodes - Changed in place.
 * @param {Map<string, Array<Object>>} ports - By node id.
 */
export function writeNodePorts(nodes, ports) {
  for (const node of nodes) {
    if (ports.has(node.id)) node.data = { ...node.data, ports: ports.get(node.id) }
  }
}

/**
 * Writes what driveEdgesByAnnotations found onto the given nodes and edges. Only these are written, so a caller can
 * drive against every node but change only those it owns.
 *
 * @param {{ ports: Map<string, Array<Object>>, changed: Array<Object> }} result - From driveEdgesByAnnotations.
 * @param {Array<Object>} nodes - Changed in place.
 * @param {Array<Object>} edges - Changed in place.
 */
export function applyDriven({ ports, changed }, nodes, edges) {
  writeNodePorts(nodes, ports)
  const changes = new Map(changed.map((change) => [change.edgeId, change.after]))
  for (const edge of edges) {
    if (changes.has(edge.id)) edge.data = withCouplings(edge.data, changes.get(edge.id))
  }
}

/**
 * A summary of driven edges for a notification, or null when none gained annotated couplings.
 *
 * @param {ReturnType<typeof driveEdgesByAnnotations>['changed']} changed
 * @returns {string|null}
 */
export function drivenSummary(changed) {
  const added = changed.filter((change) => change.kind === 'added').length
  if (!added) return null
  return `${plural(added, 'connection')} also couple${added === 1 ? 's' : ''} through annotation ports.`
}
