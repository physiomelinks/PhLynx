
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
 * - Its couplings pair unannotated ports by label, as circulatory_autogen (CA) maps a module array: a source's exit
 *   and general ports to a target's entrance and general ports (TARGET_COMPATIBLE). An entrance port never starts
 *   a coupling and an exit port never ends one.
 * - Each label couples at most once per edge: one source slot to one target slot (see resolvePortCouplings).
 * - An edge couples every label its nodes share, or only those in `edge.data.portTypes` where it has them: the
 *   port_types a module array's connection names.
 *
 * Single-connection ports
 * -----------------------
 * A port whose multiportType is absent or 'None' takes one connection in each role: a general port may be the
 * target of one edge and the source of another. Any other multiportType takes any number.
 */

import { ARROW_SIZES, BUILT_IN_EDGE_APPEARANCE, EDGE_PATHS, EDGE_WIDTHS, TARGET_COMPATIBLE } from './constants'
import {
  activePorts,
  findPort,
  isAnnotatedCoupling,
  isAnnotatedPort,
  isHiddenPort,
  portDisplayName,
  portIdentity,
  preferAnnotated,
} from './portIdentity'
import { canKeepCoupling } from './ports'
import { nextSequentialId } from './identifiers'
import { isSame } from './misc'
import { isMultiport } from './multiport'

/** The annotation fields that decide whether a port couples; a renamed subject alone keeps its couplings. */
const ANNOTATION_MEANING = ['property', 'species', 'location', 'role']

/** The port types that start a coupling, in the order CA takes a module's slots of one label: exit, then general. */
const SOURCE_KINDS = Object.keys(TARGET_COMPATIBLE)

/** The port types that end a coupling, in the order CA takes them: entrance, then general. */
const TARGET_KINDS = ['entrance_ports', 'general_ports']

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
 * Returns true when a port takes one connection: whatever isMultiport (utils/multiport.js) doesn't read as a
 * multiport, so the two always agree. 'None', a missing or false value, and 'none' or an unknown word in any case are
 * single-connection; 'True', 'Sum', 'Multiply' and any list are not.
 */
export function isSingleConnection(port) {
  return !isMultiport(port)
}

/**
 * Resolves the port-label couplings for ONE conduit edge, as circulatory_autogen (CA) maps a module array.
 *
 * - The source's exit and general ports are grouped by label, exit ports first; the target's entrance and general
 *   ports likewise, entrance ports first. Within a kind, ports keep their config order.
 * - Each label both nodes have couples once: the source's first free slot of the label to one target slot. A
 *   multiport slot is always free; a single-connection slot is free while no other edge couples it in the same
 *   role (see heldPorts). When both slots are multiport, every multiport slot of their port types and the label
 *   on each side couples, so a Sum takes each of them (see multiportPairs).
 * - The target slot: when the target has two or more single-connection entrance ports of the label, the n-th of
 *   its inputs with a port of the label takes the n-th of them while it is free (see precedingInputs). Otherwise,
 *   or once that one is taken, the first free slot.
 * - A slot the edge's stored couplings name is kept, so a slot chosen in the edge dialog survives later saves.
 * - Labels are taken in the source's order: those of its exit ports, then those of its general ports. Once a
 *   coupling ends at a target port with `onlyOnePort`, the edge couples no further labels.
 * - The two ports must pair the same number of variables, which the export joins one by one; a port with no
 *   variables yet, or no label, couples to nothing. A label with no free slot on a side couples nothing.
 *
 * This is the one rule for every coupling: edge creation, import, the instance editor's save, and the edge dialog,
 * so the dialog shows what export applies.
 *
 * Annotated ports are skipped: they couple by annotation, never by label. A node with annotated ports matches none
 * of its manual ones, which they hide (see activePorts).
 *
 * @param {Array} sourcePorts - node.data.ports of the source node.
 * @param {Array} targetPorts - node.data.ports of the target node.
 * @param {Object} [options]
 * @param {Array} [options.stored] - The edge's current couplings, whose slots it keeps.
 * @param {Set<Object>} [options.held] - Single-connection ports of either node that other edges couple in the role
 *   they have on this edge (see edgeHeldPorts).
 * @param {Array<Array>} [options.precedingInputs] - The ports of each of the target's inputs listed before the
 *   source, in its inp_instances order (see precedingInputs).
 * @param {string[]} [options.portTypes] - The only labels to couple (`edge.data.portTypes`), besides those the stored
 *   couplings name; every shared label when not given.
 * @param {Array<{label: string, side: 'source'|'target'}>} [options.full] - Gets each label both nodes have that
 *   couples nothing because a side has no free slot of it.
 * @returns {Array<{ sourcePort: Object, targetPort: Object }>}
 */
export function resolvePortCouplings(
  sourcePorts,
  targetPorts,
  { stored = [], held = new Set(), precedingInputs = [], portTypes, full = null } = {}
) {
  const couplings = []
  const targetGroups = groupByLabel(targetPorts, TARGET_KINDS)
  for (const [label, sourceSlots] of groupByLabel(sourcePorts, SOURCE_KINDS)) {
    const targetSlots = targetGroups.get(label)
    if (!targetSlots) continue
    if (portTypes && !portTypes.includes(label) && !stored.some(({ sourcePort }) => matchPort(sourceSlots, sourcePort))) continue
    const facing = precedingInputs.filter((ports) => groupByLabel(ports, SOURCE_KINDS).has(label)).length
    const sourcePort = pickSlot(sourceSlots, stored.map((c) => c.sourcePort), held)
    const targetPort = pickSlot(targetSlots, stored.map((c) => c.targetPort), held, orderedSlot(targetSlots, facing))
    if (!sourcePort || !targetPort) {
      full?.push({ label, side: sourcePort ? 'target' : 'source' })
      continue
    }
    const pairs = isSingleConnection(sourcePort) || isSingleConnection(targetPort)
      ? [{ sourcePort, targetPort }]
      : multiportPairs(sameKindMultiports(sourceSlots, sourcePort), sameKindMultiports(targetSlots, targetPort))
    const coupled = pairs.filter((pair) => variableCount(pair.sourcePort) && variableCount(pair.sourcePort) === variableCount(pair.targetPort))
    couplings.push(...coupled)
    if (coupled.length && targetPort.onlyOnePort) break
  }
  return couplings
}

/**
 * The labels two nodes' facing ports share, in the source's order.
 *
 * @param {Array} sourcePorts
 * @param {Array} targetPorts
 * @returns {string[]}
 */
export function sharedLabels(sourcePorts, targetPorts) {
  const targetGroups = groupByLabel(targetPorts, TARGET_KINDS)
  return [...groupByLabel(sourcePorts, SOURCE_KINDS).keys()].filter((label) => targetGroups.has(label))
}

/**
 * A node's ports that a connection may couple, its annotated ones included, as they couple without a label.
 *
 * @param {Array} ports
 * @param {string[]} [portTypes] - The connection's `data.portTypes`; every port when not given.
 * @returns {Array}
 */
export const portsOfTypes = (ports, portTypes) =>
  portTypes ? ports.filter((port) => isAnnotatedPort(port) || portTypes.includes(port.label)) : ports

/**
 * An edge's data with the couplings chosen for it by hand, whose labels join the ones it is limited to.
 *
 * @param {Object} data - `edge.data`.
 * @param {Array} couplings
 * @returns {Object}
 */
export function withChosenCouplings(data, couplings) {
  if (!data?.portTypes) return { ...data, couplings }
  const labels = couplings.filter((coupling) => !isAnnotatedCoupling(coupling)).map(({ sourcePort }) => sourcePort.label)
  return { ...data, couplings, portTypes: [...new Set([...data.portTypes, ...labels])] }
}

/** A group's multiport slots of the same port type as one of them. */
const sameKindMultiports = (slots, picked) =>
  slots.filter((slot) => !isSingleConnection(slot) && slot.portType === picked.portType)

/**
 * Every pairing of two sides' multiport slots of a label, so a Sum couples each same-label multiport slot on the
 * other node whichever way the edge points (a pump's Na and K fluxes into one membrane sum). CA does this only from
 * the source side's slots; from the target side's it couples the first.
 *
 * @param {Array} sourceSlots
 * @param {Array} targetSlots
 * @returns {Array<{ sourcePort: Object, targetPort: Object }>}
 */
const multiportPairs = (sourceSlots, targetSlots) =>
  sourceSlots.flatMap((sourcePort) => targetSlots.map((targetPort) => ({ sourcePort, targetPort })))

/**
 * The slot of one label's group a side of an edge uses: the one the edge's stored couplings name, else `preferred`
 * while it is free, else the first free one.
 *
 * @param {Array} slots - The group's ports, in CA's order.
 * @param {Array} storedPorts - One end of each of the edge's stored couplings.
 * @param {Set<Object>} held - Single-connection ports other edges couple.
 * @param {Object|null} [preferred]
 * @returns {Object|null}
 */
function pickSlot(slots, storedPorts, held, preferred = null) {
  const isFree = (slot) => !isSingleConnection(slot) || !held.has(slot)
  const chosen = storedPorts.map((port) => matchPort(slots, port)).find(Boolean)
  if (chosen) return chosen
  if (preferred && isFree(preferred)) return preferred
  return slots.find(isFree) ?? null
}

/**
 * The target slot CA gives an input by order: with two or more single-connection entrance ports of the label, the
 * n-th of them for the n-th input that has the label, n counted from 0. Null otherwise, or past the last.
 *
 * @param {Array} slots - The target's group of one label.
 * @param {number} facing - How many of the target's earlier inputs have a source port of the label.
 * @returns {Object|null}
 */
function orderedSlot(slots, facing) {
  const ordered = slots.filter((slot) => slot.portType === 'entrance_ports' && isSingleConnection(slot))
  return ordered.length < 2 ? null : (ordered[facing] ?? null)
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
 * The single-connection ports of a node that edges other than one couple in one role. A general port takes one
 * connection as a source and another as a target, as in CA.
 *
 * @param {string} nodeId
 * @param {Array} ports - The node's ports.
 * @param {Array} edges - Workspace edges.
 * @param {string|null} edgeId - The edge to leave out.
 * @param {'source'|'target'} role - The node's end of the edges to count.
 * @returns {Set<Object>} Ports from `ports`.
 */
export function heldPorts(nodeId, ports, edges, edgeId, role) {
  const held = new Set()
  for (const edge of edges) {
    if (edge.id === edgeId || edge[role] !== nodeId) continue
    for (const coupling of edge.data?.couplings ?? []) {
      const port = matchPort(ports, role === 'source' ? coupling.sourcePort : coupling.targetPort)
      if (port && isSingleConnection(port)) held.add(port)
    }
  }
  return held
}

/**
 * The ports other edges hold at an edge's two ends: its source's as a source, its target's as a target.
 *
 * @param {string} sourceId
 * @param {Array} sourcePorts
 * @param {string} targetId
 * @param {Array} targetPorts
 * @param {Array} edges - Workspace edges.
 * @param {string|null} edgeId - The edge itself, left out.
 * @returns {Set<Object>}
 */
export function edgeHeldPorts(sourceId, sourcePorts, targetId, targetPorts, edges, edgeId) {
  return new Set([
    ...heldPorts(sourceId, sourcePorts, edges, edgeId, 'source'),
    ...heldPorts(targetId, targetPorts, edges, edgeId, 'target'),
  ])
}

/**
 * The single-connection ports that more than one edge couples in the same role, which circulatory_autogen (CA)
 * refuses: an edge drawn by hand, or a coupling chosen in the edge dialog, can reuse one. A general port may still
 * be the target of one edge and the source of another (see heldPorts). Annotated ports couple by annotation, which
 * this leaves to the matcher.
 *
 * @param {Array} nodes - Workspace nodes.
 * @param {Array} edges - Workspace edges.
 * @returns {string[]} One message per port, in CA's words, naming the instances it connects to.
 */
export function singleConnectionConflicts(nodes, edges) {
  const names = new Map(nodes.map((node) => [node.id, node.data?.name ?? node.id]))
  const conflicts = []
  for (const node of nodes) {
    const ports = node.data?.ports ?? []
    for (const role of ['source', 'target']) {
      const users = new Map()
      for (const edge of edges) {
        if (edge[role] !== node.id) continue
        for (const coupling of edge.data?.couplings ?? []) {
          const port = matchPort(ports, role === 'source' ? coupling.sourcePort : coupling.targetPort)
          if (!port || isAnnotatedPort(port) || !isSingleConnection(port)) continue
          const other = names.get(role === 'source' ? edge.target : edge.source)
          users.set(port, new Set([...(users.get(port) ?? []), other]))
        }
      }
      for (const [port, others] of users) {
        if (others.size < 2) continue
        conflicts.push(
          `module ${names.get(node.id)} has a single port ${port.label}, connected to multiple ports ` +
            `(${[...others].join(', ')}). Should it have a multiport:True entry in the module_config.json file?`
        )
      }
    }
  }
  return conflicts
}

/**
 * Orders the edges at one end of a node as circulatory_autogen (CA) needs them listed to give each the slot its
 * couplings use: by the first of the node's slots they couple, in CA's order (exit then general ports for a source,
 * entrance then general for a target). CA gives a source's outputs, and a target's inputs facing several single
 * entrance ports, the slots of a label in list order. An edge coupling none of the node's ports keeps its place
 * after them.
 *
 * @param {Array} edges - Edges with `role` at the node, in canvas order.
 * @param {Array} ports - The node's ports.
 * @param {'source'|'target'} role - The node's end of the edges.
 * @returns {Array} A sorted copy.
 */
export function slotOrderedEdges(edges, ports, role) {
  const slots = (role === 'source' ? SOURCE_KINDS : TARGET_KINDS).flatMap((kind) =>
    ports.filter((port) => port.portType === kind)
  )
  const rank = (edge) =>
    Math.min(
      ...(edge.data?.couplings ?? []).map((coupling) => {
        const index = slots.indexOf(matchPort(slots, role === 'source' ? coupling.sourcePort : coupling.targetPort))
        return index === -1 ? Infinity : index
      })
    )
  return edges.map((edge) => ({ edge, rank: rank(edge) })).sort((a, b) => a.rank - b.rank).map(({ edge }) => edge)
}

/** The number of variables a port pairs. */
const variableCount = (port) => (port.variables ?? []).length

/**
 * The ports of the nodes an edge's target takes input from before it: the sources of the edges into the target
 * that come before it, in edge order, as the CA export lists them in inp_instances. For an edge not yet among
 * `edges`, every edge into the target comes before it. An edge limited to some port types gives only its source's
 * ports of those, as CA doesn't count an input for a type its connection leaves out.
 *
 * @param {string} targetId
 * @param {Array} edges - Workspace edges, in canvas order.
 * @param {(nodeId: string) => Array|undefined} portsOf - A node's ports.
 * @param {string|null} [edgeId] - The edge.
 * @returns {Array<Array>}
 */
export function precedingInputs(targetId, edges, portsOf, edgeId = null) {
  const into = edges.filter((edge) => edge.target === targetId)
  const position = into.findIndex((edge) => edge.id === edgeId)
  return (position === -1 ? into : into.slice(0, position)).map((edge) => portsOfTypes(portsOf(edge.source) ?? [], edge.data?.portTypes))
}

// Whether a node holds its summed flows at 0.
const isHeld = (node) => !!node?.data?.annotationOverlay?.heldConstant

/**
 * Recomputes the couplings of every edge touching a node, as they would be with the given ports for that node.
 * Each edge keeps the slots its couplings name, and otherwise picks its slots as CA would, past those other edges
 * hold (see resolvePortCouplings).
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
  // The edges as recomputed so far: an edge's slots are held for the edges after it, as CA maps them in order.
  let current = edges
  for (const edge of edges) {
    if (edge.source !== nodeId && edge.target !== nodeId) continue
    const sourceNode = nodeOf(edge.source)
    const targetNode = nodeOf(edge.target)
    if (!sourceNode || !targetNode) continue
    const sourcePorts = sourceNode.data?.ports ?? []
    const targetPorts = targetNode.data?.ports ?? []
    const held = edgeHeldPorts(edge.source, sourcePorts, edge.target, targetPorts, current, edge.id)
    const stored = edge.data?.couplings ?? []
    const inputs = precedingInputs(edge.target, current, (id) => nodeOf(id)?.data?.ports, edge.id)
    const resolved = resolvePortCouplings(sourcePorts, targetPorts, {
      stored,
      held,
      precedingInputs: inputs,
      portTypes: edge.data?.portTypes,
    })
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
    const label = [...resolved, ...kept.filter((coupling) => !isAnnotatedCoupling(coupling))]
    const result = carryDrivesState(stored, preferAnnotated([...label, ...kept.filter(isAnnotatedCoupling)]))
    couplings.set(edge.id, result)
    current = current.map((other) => (other.id === edge.id ? { ...other, data: { ...other.data, couplings: result } } : other))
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

// --- Internal helpers --------------------------------------------------------

/**
 * Groups a node's active, unannotated, labelled ports of the given kinds by label: each label's ports in the order
 * of `kinds`, then config order, and the labels in the order their first port comes so.
 *
 * @param {Array} ports
 * @param {Array<string>} kinds - Port types, in the order CA takes them.
 * @returns {Map<string, Array>}
 */
function groupByLabel(ports, kinds) {
  const groups = new Map()
  const active = activePorts(ports ?? [])
  for (const kind of kinds) {
    for (const port of active) {
      if (port.portType !== kind || isAnnotatedPort(port) || !port.label?.trim()) continue
      if (!groups.has(port.label)) groups.set(port.label, [])
      groups.get(port.label).push(port)
    }
  }
  return groups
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
