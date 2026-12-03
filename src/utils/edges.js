
/**
 * edges.js
 *
 * Utilities for resolving which port labels are coupled across a conduit edge,
 * for enforcing the non-multiport single-connection constraint, and for reading a
 * connection's appearance (`edge.data.appearance`).
 *
 * Core concepts
 * -------------
 * - A conduit edge is a single VueFlow edge between two module nodes.
 * - The CellML variable connections implied by a conduit are determined by
 *   matching port labels between the two nodes with compatible portTypes.
 * - Port type compatibility (source → target):
 *     exit_ports    → entrance_ports | general_ports
 *     general_ports → entrance_ports | exit_ports | general_ports
 *   (entrance_ports on the source side cannot initiate a coupling)
 *
 * Positional (ordinal) slot assignment
 * -------------------------------------
 * When a label appears more than once under the same portType (e.g. a heart
 * module with three entrance "vessel_port" slots), the Nth occurrence is
 * assigned to the Nth neighbour in the space-separated instance list:
 *
 *   out_instances:  "a_0 a_1"        <- a_0 is index 0, a_1 is index 1
 *   exit vessel_ports: [slot0, slot1] <-  slot0 couples to a_0, slot1 to a_1
 *
 * The same logic applies on the target side via inp_instances.
 *
 * resolvePortCouplings therefore needs both indices so it can pick the correct
 * occurrence of each repeated label.
 *
 * Non-multiport constraint
 * ------------------------
 * A port whose multiportType is 'None' (Python None serialised as a string,
 * which config.js also reads an absent multi_port as) may only participate
 * in ONE conduit edge across the entire graph (see isSingleConnection). Any
 * other value means the port is unrestricted.
 */

import { ARROW_SIZES, BUILT_IN_EDGE_APPEARANCE, EDGE_PATHS, EDGE_WIDTHS, TARGET_COMPATIBLE } from './constants'
import { activePorts, findPort, isAnnotatedPort, isHiddenPort, portDisplayName, portIdentity } from './portIdentity'
import { canKeepCoupling } from './ports'
import { nextSequentialId } from './identifiers'
import { isSame } from './misc'

/** The annotation fields that decide whether a port couples; a renamed subject alone keeps its couplings. */
const ANNOTATION_MEANING = ['property', 'species', 'location', 'role']

/** portTypes that may appear on the source (outgoing) side of a coupling. */
const SOURCE_COMPATIBLE_TYPES = new Set(Object.keys(TARGET_COMPATIBLE))

/**
 * Generates a unique edge ID.
 *
 * @param {Iterable<string>} edgeIds - The ids already taken.
 * @param {string} [prefix='edge_']
 * @returns {string} Unique edge ID.
 */
export function getId(edgeIds, prefix = 'edge_') {
  return nextSequentialId(edgeIds, prefix)
}

/**
 * Names the edge between two nodes, as imports, migrations and connections name it. Saved workspaces keep the id, so
 * its form mustn't change.
 *
 * @param {string} source - The source node's id.
 * @param {string} target - The target node's id.
 * @returns {string}
 */
export const edgeIdBetween = (source, target) => `${source}--${target}`

/**
 * The ids of the edges that start or end at any of the nodes.
 *
 * @param {Array<Object>} edges
 * @param {Array<string>} nodeIds
 * @returns {Array<string>}
 */
export function incidentEdgeIds(edges, nodeIds) {
  const ids = new Set(nodeIds)
  return edges.filter((edge) => ids.has(edge.source) || ids.has(edge.target)).map((edge) => edge.id)
}

/**
 * The ids of the nodes at either end of the given edges, each once.
 *
 * @param {Array<Object>} edges
 * @param {Array<string>} edgeIds
 * @returns {Array<string>}
 */
export function edgeEndIds(edges, edgeIds) {
  const ids = new Set(edgeIds)
  return [...new Set(edges.filter((edge) => ids.has(edge.id)).flatMap((edge) => [edge.source, edge.target]))]
}

/**
 * Returns true when a portLabel entry is single-connection (non-multiport).
 *
 * config.js reads a config's multi_port into multiportType ('None' when absent), so:
 *   'None'               → single-connection (Python None serialised as string)
 *   null / undefined / false → single-connection (absent or falsy)
 *   any other truthy value   → multiport (unrestricted)
 *
 * isMultiport (utils/multiport.js) answers the same question by parsing the value, so the two disagree on a string
 * other than exactly 'None' that parseMultiport doesn't read as a multiport: 'none' in another case, or an unknown
 * word, is single-connection there and multiport here. They agree on every value a config's normalisation writes.
 */
export function isSingleConnection(port) {
  const mp = port.multiportType
  return !mp || mp === 'None'
}

/**
 * Resolves the port-label couplings for ONE specific conduit edge.
 *
 * For each compatible (source portType, target portType, label) group, the
 * correct occurrence is selected by ordinal index:
 *   - sourceIndex: position of the target module instance in the source's out_instances list
 *   - targetIndex: position of the source module instance in the target's inp_instances list
 *
 * Within each (portType, label) group on a given side, occurrences are ordered
 * as they appear in ports (which mirrors the config file order). The Nth
 * occurrence is selected by index, clamped to the last slot if the index exceeds
 * the group size — matching the instance array semantics.
 *
 * For labels that appear only once (the common case), the index is irrelevant
 * and that single entry is always selected.
 *
 * Only single-connection slots are picked by index. Every multiport slot in a
 * group takes part on every edge, so a Sum couples to each same-label multiport
 * slot on the other node, whichever way the edge points. A single-connection
 * slot couples at most once. Ports couple only with the same number of
 * variables, which the export pairs one by one; a port without variables yet
 * or without a label couples to nothing.
 *
 * A single-connection slot the edge's stored couplings name is kept, so a slot
 * the user chose in the edge dialog survives later saves. Otherwise the slot at
 * the ordinal index is taken while no other edge holds it, then the first one
 * free; with every slot held, that side couples nothing.
 *
 * This is the one rule for every coupling: edge creation, import, the instance
 * editor's save, and the edge dialog, so the dialog shows what export applies.
 *
 * Annotated ports are skipped: they couple by annotation, never by label. A node
 * with annotated ports matches none of its manual ones, which they hide (see
 * activePorts).
 *
 * @param {Array}  sourcePorts node.data.ports of the source node
 * @param {Array}  targetPorts  node.data.ports of the target node
 * @param {number} sourceIndex  position of target in source's out_instances (0-based)
 * @param {number} targetIndex  position of source in target's inp_instances (0-based)
 * @param {Object} [options]
 * @param {Array} [options.stored] - The edge's current couplings, whose single-connection slots it keeps.
 * @param {Set<Object>} [options.held] - Single-connection ports of either node other edges couple (see heldPorts).
 * @returns {Array<{ sourcePort: Object, targetPort: Object }>}
 */
export function resolvePortCouplings(
  sourcePorts,
  targetPorts,
  sourceIndex = 0,
  targetIndex = 0,
  { stored = [], held = new Set() } = {}
) {
  const couplings = []

  // Group source ports by (portType, label) — preserving config order
  const sourceGroups = groupByTypeAndLabel(activePorts(sourcePorts), SOURCE_COMPATIBLE_TYPES)

  for (const [groupKey, srcSlots] of sourceGroups) {
    const [srcPortType, label] = groupKey.split('\x00')
    if (!label.trim()) continue
    const validTargetTypes = TARGET_COMPATIBLE[srcPortType]

    // Group matching target ports by (portType, label)
    const targetGroups = groupByTypeAndLabel(activePorts(targetPorts), validTargetTypes)

    for (const [tgtGroupKey, tgtSlots] of targetGroups) {
      const [, tgtLabel] = tgtGroupKey.split('\x00')
      if (tgtLabel !== label) continue

      const used = new Set()
      const srcPicked = slotsOnEdge(srcSlots, sourceIndex, chosenSlot(srcSlots, stored.map((c) => c.sourcePort)), held)
      const tgtPicked = slotsOnEdge(tgtSlots, targetIndex, chosenSlot(tgtSlots, stored.map((c) => c.targetPort)), held)
      for (const srcSlot of srcPicked) {
        for (const tgtSlot of tgtPicked) {
          if (used.has(srcSlot) || used.has(tgtSlot)) continue
          const count = variableCount(srcSlot)
          if (!count || count !== variableCount(tgtSlot)) continue
          couplings.push({ sourcePort: srcSlot, targetPort: tgtSlot })
          if (isSingleConnection(srcSlot)) used.add(srcSlot)
          if (isSingleConnection(tgtSlot)) used.add(tgtSlot)
        }
      }
    }
  }

  return couplings
}

/**
 * The slots of one (portType, label) group that take part on an edge: every multiport slot, and one
 * single-connection slot: the chosen one, else the one at the edge's ordinal index (clamped to the last)
 * while it is free, else the first free one.
 *
 * @param {Array} slots - The group's ports, in config order.
 * @param {number} index - The edge's ordinal index on this side.
 * @param {Object|null} chosen - The slot the edge's stored couplings name (see chosenSlot).
 * @param {Set<Object>} held - Single-connection ports other edges couple.
 * @returns {Array}
 */
function slotsOnEdge(slots, index, chosen, held) {
  const single = slots.filter(isSingleConnection)
  const ordinal = single[Math.min(index, single.length - 1)]
  const picked = chosen ?? (ordinal && !held.has(ordinal) ? ordinal : single.find((slot) => !held.has(slot)))
  return slots.filter((slot) => !isSingleConnection(slot) || slot === picked)
}

/**
 * The single-connection slot of a group that an edge's stored couplings name, or null.
 *
 * @param {Array} slots - The group's ports.
 * @param {Array} storedPorts - One end of each of the edge's stored couplings.
 * @returns {Object|null}
 */
function chosenSlot(slots, storedPorts) {
  for (const stored of storedPorts) {
    const port = matchPort(slots, stored)
    if (port && isSingleConnection(port)) return port
  }
  return null
}

/**
 * Finds the port a stored coupling end refers to, by its `_uid` and otherwise by label, type and variables.
 *
 * @param {Array} ports
 * @param {Object} stored - A coupling's sourcePort or targetPort.
 * @returns {Object|null}
 */
function matchPort(ports, stored) {
  if (!stored) return null
  return (stored._uid && ports.find((port) => port._uid === stored._uid)) || findPort(ports, stored)
}

/**
 * The single-connection ports of a node that edges other than one couple, as either end.
 *
 * @param {string} nodeId
 * @param {Array} ports - The node's ports.
 * @param {Array} edges - Workspace edges.
 * @param {string} edgeId - The edge to leave out.
 * @returns {Set<Object>} Ports from `ports`.
 */
export function heldPorts(nodeId, ports, edges, edgeId) {
  const held = new Set()
  for (const edge of edges) {
    if (edge.id === edgeId) continue
    for (const { sourcePort, targetPort } of edge.data?.couplings ?? []) {
      const end = edge.source === nodeId ? sourcePort : edge.target === nodeId ? targetPort : null
      const port = matchPort(ports, end)
      if (port && isSingleConnection(port)) held.add(port)
    }
  }
  return held
}

/** The number of variables a port pairs. */
const variableCount = (port) => (port.variables ?? []).length

/**
 * An edge's ordinal indices: its position among the edges sharing its source, and among those sharing its target.
 *
 * @param {Object} edge
 * @param {Array} edges - Workspace edges, in canvas order.
 * @returns {{ sourceIndex: number, targetIndex: number }}
 */
export function edgeOrdinals(edge, edges) {
  return {
    sourceIndex: edges.filter((e) => e.source === edge.source).findIndex((e) => e.id === edge.id),
    targetIndex: edges.filter((e) => e.target === edge.target).findIndex((e) => e.id === edge.id),
  }
}

// Whether a node holds its summed flows at 0.
const isHeld = (node) => !!node?.data?.annotationOverlay?.heldConstant

/**
 * Recomputes the couplings of every edge touching a node, as they would be with the given ports for that node.
 * Each edge keeps the single-connection slots its couplings name, and otherwise picks its slots by its position
 * among the edges sharing its source and its target, past those other edges hold (see resolvePortCouplings).
 * A coupling with an annotated port is kept while both its ports are still there, since labels can't recreate
 * it; with a context, a coupling whose port's annotation changed, or at a node holding its sums at 0, is kept
 * only while it still couples (see canKeepCoupling). A coupling through a manual port that annotated ports now hide is kept as stored while both
 * its ports are there, so it still generates. Pure: neither the edges nor the nodes are changed.
 *
 * @param {string} nodeId
 * @param {Array} ports - The node's ports.
 * @param {Array} nodes - Workspace nodes, for the other end's ports.
 * @param {Array} edges - Workspace edges.
 * @param {Object} [options]
 * @param {Object} [options.context] - From buildCouplingContext, to re-check kept annotated couplings.
 * @param {Map<string, Array<{ before: Object, after: Object }>>} [options.portChanges] - Ports replaced on each
 *   node, so a coupling held by a port's old self follows it.
 * @returns {Map<string, Array>} Each touching edge's id to its couplings; an edge whose other node is missing is left out.
 */
export function previewCouplings(nodeId, ports, nodes, edges, { context, portChanges } = {}) {
  const nodeOf = (id) => {
    const node = nodes.find((candidate) => candidate.id === id)
    if (id === nodeId) return { ...(node ?? { id }), data: { ...node?.data, ports } }
    return node
  }
  const findChange = (id, port) => portChanges?.get(id)?.find(({ before }) => findPort([before], port)) ?? null
  const findCurrentPort = (id, nodePorts, port) => {
    const replaced = findChange(id, port)?.after
    return findPort(nodePorts, port) ?? (replaced ? findPort(nodePorts, replaced) : null)
  }
  const isReannotated = (id, port) => {
    const change = findChange(id, port)
    return !!change && ANNOTATION_MEANING.some((key) => !isSame(change.before.annotation?.[key], change.after.annotation?.[key]))
  }
  const couplings = new Map()
  for (const edge of edges) {
    if (edge.source !== nodeId && edge.target !== nodeId) continue
    const sourceNode = nodeOf(edge.source)
    const targetNode = nodeOf(edge.target)
    if (!sourceNode || !targetNode) continue
    const sourcePorts = sourceNode.data?.ports ?? []
    const targetPorts = targetNode.data?.ports ?? []
    const { sourceIndex, targetIndex } = edgeOrdinals(edge, edges)
    const held = new Set([...heldPorts(edge.source, sourcePorts, edges, edge.id), ...heldPorts(edge.target, targetPorts, edges, edge.id)])
    const stored = edge.data?.couplings ?? []
    const resolved = resolvePortCouplings(sourcePorts, targetPorts, sourceIndex, targetIndex, { stored, held })
    const kept = stored.flatMap(({ sourcePort, targetPort, ...rest }) => {
      if (!isAnnotatedPort(sourcePort) && !isAnnotatedPort(targetPort)) {
        const source = findPort(sourcePorts, sourcePort)
        const target = findPort(targetPorts, targetPort)
        const isHidden = isHiddenPort(source, sourcePorts) || isHiddenPort(target, targetPorts)
        return isHidden && source && target ? [{ ...rest, sourcePort: source, targetPort: target }] : []
      }
      const source = findCurrentPort(edge.source, sourcePorts, sourcePort)
      const target = findCurrentPort(edge.target, targetPorts, targetPort)
      if (!source || !target) return []
      // A node holding its sums at 0 re-checks them too, so they couple nothing (see annotatedCompatible).
      const isChanged =
        isReannotated(edge.source, sourcePort) || isReannotated(edge.target, targetPort) || isHeld(sourceNode) || isHeld(targetNode)
      if (context && isChanged && !canKeepCoupling(source, sourceNode, target, targetNode, context)) return []
      return [{ ...rest, sourcePort: source, targetPort: target }]
    })
    couplings.set(edge.id, carryDrivesState(stored, [...resolved, ...kept]))
  }
  return couplings
}

/**
 * Whether two couplings join the same ports, by type and identity (see portIdentity), and, unless `byLabel`, the
 * same variables.
 *
 * @param {Object} a
 * @param {Object} b
 * @param {boolean} [byLabel] - Ignore the variables, as a save may have renamed them.
 * @returns {boolean}
 */
export function isSameCoupling(a, b, byLabel = false) {
  const same = (x, y) =>
    x?.portType === y?.portType &&
    portIdentity(x) === portIdentity(y) &&
    (byLabel || JSON.stringify(x?.variables ?? []) === JSON.stringify(y?.variables ?? []))
  return same(a.sourcePort, b.sourcePort) && same(a.targetPort, b.targetPort)
}

/**
 * Couplings in a form for comparing: each port's type, label, variables and annotation subject, and the coupling's
 * `drivesState` mark, sorted. Dialog uids and other fields are left out, so a copy that only gained those is equal.
 *
 * @param {Array} couplings
 * @returns {Array<string>}
 */
export function comparableCouplings(couplings) {
  const portOf = (port) => ({
    portType: port?.portType ?? null,
    label: port?.label ?? '',
    variables: port?.variables ?? [],
    subject: port?.annotation?.subject ?? null,
  })
  return (couplings ?? [])
    .map(({ sourcePort, targetPort, drivesState }) =>
      JSON.stringify({ sourcePort: portOf(sourcePort), targetPort: portOf(targetPort), drivesState: !!drivesState })
    )
    .sort()
}

/**
 * Keeps the `drivesState` mark of couplings that recomputing them from the ports left in place (see
 * resolveBoundaryValues). A coupling whose variables changed loses it, so driving what it now joins is asked again.
 *
 * @param {Array} previous - The couplings before.
 * @param {Array} next - The recomputed couplings.
 * @param {Object} [options]
 * @param {boolean} [options.byLabel] - Match by port alone, for `previous` already confirmed under the old names.
 * @returns {Array} `next`, its couplings marked as before; the same array when none was.
 */
export function carryDrivesState(previous, next, { byLabel = false } = {}) {
  const marked = previous.filter((coupling) => coupling.drivesState)
  if (!marked.length) return next
  return next.map((coupling) =>
    !coupling.drivesState && marked.some((old) => isSameCoupling(old, coupling, byLabel))
      ? { ...coupling, drivesState: true }
      : coupling
  )
}

/**
 * Checks whether adding a new conduit (with the given resolved couplings) would
 * violate the non-multiport single-connection constraint, and if not, marks those
 * port labels as consumed.
 *
 * The constraint is per port-label slot on a specific node: once a specific
 * portLabel occurrence on node A is coupled via any edge, no further edge may
 * also couple that same slot. The same label on a different node is unaffected.
 *
 * All-or-nothing: either all couplings are free (success, usedPortKeys updated)
 * or at least one is already consumed (failure, usedPortKeys NOT modified).
 *
 * @param {string} sourceNodeName
 * @param {string} targetNodeName
 * @param {Array}  couplings     output of resolvePortCouplings()
 * @param {Set}    usedPortKeys  mutable Set, updated in-place on success
 * @returns {{ valid: boolean, conflicts: Array<string> }}
 */
export function checkAndClaimCouplings(sourceNodeId, targetNodeId, couplings, usedPortKeys) {
  const conflicts = []
  const toMark = []

  for (const { sourcePort, targetPort } of couplings) {
    if (isSingleConnection(sourcePort)) {
      const key = portKey(sourceNodeId, sourcePort)
      if (usedPortKeys.has(key)) {
        conflicts.push(
          `"${portDisplayName(sourcePort)}" (${sourcePort.portType}) on "${sourceNodeId}" ` +
            `is non-multiport and already has a connection.`
        )
      } else {
        toMark.push(key)
      }
    }

    if (isSingleConnection(targetPort)) {
      const key = portKey(targetNodeId, targetPort)
      if (usedPortKeys.has(key)) {
        conflicts.push(
          `"${portDisplayName(targetPort)}" (${targetPort.portType}) on "${targetNodeId}" ` +
            `is non-multiport and already has a connection.`
        )
      } else {
        toMark.push(key)
      }
    }
  }

  if (conflicts.length === 0) {
    toMark.forEach((k) => usedPortKeys.add(k))
  }

  return { valid: conflicts.length === 0, conflicts }
}

// --- Internal helpers --------------------------------------------------------

/**
 * Groups unannotated portLabel entries by a composite key of `portType\x00label`, but only
 * for portTypes that are in the allowedTypes set. Preserves config-file order
 * within each group (which defines slot assignment).
 *
 * @param {Array}  portLabels
 * @param {Set}    allowedTypes
 * @returns {Map<string, Array>}  key: "portType\x00label", value: ordered array of portLabel entries
 */
function groupByTypeAndLabel(portLabels, allowedTypes) {
  const groups = new Map()
  for (const pl of portLabels) {
    if (!allowedTypes.has(pl.portType) || isAnnotatedPort(pl)) continue
    const key = `${pl.portType}\x00${pl.label}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(pl)
  }
  return groups
}

/**
 * Canonical key identifying one specific port slot on one specific node: its type and identity (see
 * portIdentity), and for an unannotated port its variables, which tell same-label slots apart.
 *
 * Format: "{nodeId}:{portType}:{identity}" plus ":{variables}" for an unannotated port.
 */
function portKey(nodeId, port) {
  const key = `${nodeId}:${port.portType}:${portIdentity(port)}`
  return isAnnotatedPort(port) ? key : `${key}:${JSON.stringify(port.variables ?? [])}`
}

/**
 * Fills a connection's appearance with the built-in values, which also replace any it doesn't know.
 *
 * @param {Object} [appearance] - An `edge.data.appearance`.
 * @returns {{ path: string, arrow: string, width: string }}
 */
export function resolveEdgeAppearance(appearance) {
  const { path, arrow, width } = appearance ?? {}
  return {
    path: EDGE_PATHS.includes(path) ? path : BUILT_IN_EDGE_APPEARANCE.path,
    arrow: arrow === 'none' || Object.hasOwn(ARROW_SIZES, arrow ?? '') ? arrow : BUILT_IN_EDGE_APPEARANCE.arrow,
    width: Object.hasOwn(EDGE_WIDTHS, width ?? '') ? width : BUILT_IN_EDGE_APPEARANCE.width,
  }
}

/**
 * Keeps only the appearance values that differ from the built-in ones.
 *
 * @param {Object} [appearance]
 * @returns {Object} Empty when the appearance is the built-in one.
 */
export function pruneAppearance(appearance) {
  const resolved = resolveEdgeAppearance(appearance)
  return Object.fromEntries(Object.entries(resolved).filter(([key, value]) => value !== BUILT_IN_EDGE_APPEARANCE[key]))
}

/**
 * Gives edge data an appearance, leaving the key out when it is the built-in one.
 *
 * @param {Object} [data] - An edge's data, not changed.
 * @param {Object} [appearance]
 * @returns {Object} New edge data.
 */
export function withEdgeAppearance(data, appearance) {
  const { appearance: _previous, ...rest } = data ?? {}
  const pruned = pruneAppearance(appearance)
  return Object.keys(pruned).length ? { ...rest, appearance: pruned } : rest
}
