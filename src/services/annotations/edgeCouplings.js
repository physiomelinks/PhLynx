/**
 * Edges between placed nodes with annotated ports also couple through them: the matcher's couplings are added to
 * the couplings the edge already has (by label, chosen by hand or read from a module array), except where one of
 * those already joins the same variables. Manual couplings an
 * older workspace kept aside in data.manualCouplings come back. Pure: the caller writes the results.
 */

import { findPort, isAnnotatedPort, samePort, withoutLabelDuplicates } from '../../utils/portIdentity.js'
import { annotatedMatches, couplingsFromMatches, isLocatedNode } from './couple.js'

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
 * Adds the matcher's couplings to edges whose two ends are placed and have annotated ports, beside their label
 * couplings (see withoutLabelDuplicates). An edge with manual couplings kept aside in data.manualCouplings gets them
 * back. Idempotent.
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
  const isDriven = (node) => hasAnnotatedPorts(node) && isLocatedNode(node, context)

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
    if (isDriven(source) && isDriven(target)) {
      matches ??= annotatedMatches(nodes, context)
      const matched = annotatedCouplingsForEdge(source, target, { matches })
      const unseen = matched.couplings.filter((coupling) => !restored.some((other) => sameCoupling(other, coupling)))
      fresh = withoutLabelDuplicates(unseen, restored).map(clone)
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
    const after = { couplings: [...restored, ...fresh] }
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
 * A summary of driven edges for a notification, or null when none gained annotated couplings.
 *
 * @param {ReturnType<typeof driveEdgesByAnnotations>['changed']} changed
 * @returns {string|null}
 */
export function drivenSummary(changed) {
  const added = changed.filter((change) => change.kind === 'added').length
  if (!added) return null
  return `${added} connection${added === 1 ? '' : 's'} also couple${added === 1 ? 's' : ''} through annotation ports.`
}
