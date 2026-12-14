/**
 * The ports the CA export writes for instances coupled by annotations. CA pairs the ports of connected instances by
 * port_type (an instance's exit or general ports with its out instance's entrance or general ports), and annotated
 * ports have no label, so each annotation coupling is written as a named port at both ends:
 *
 * - a variable is one port, however many edges couple it, and every variable it is coupled to shares its port_type,
 *   so a port_type names a group of variables coupled to each other;
 * - a port_type is the group's property and species, e.g. `c_Na`, with its owner's or aggregator's instance added
 *   where several groups would have the same name, e.g. `c_Na_enterocyte`;
 * - a port is an exit port where its instance is the source of every edge coupling it, an entrance port where it is
 *   the target of every one, else a general port;
 * - a port takes several connections (multi_port True, or its own Sum or Multiply) where several edges couple it.
 *
 * Such an instance's manual couplings are written through the label ports they name, as before. Its other ports, its
 * hidden manual ones among them, are left out, as are the couplings kept aside in an edge's manualCouplings and an
 * aggregator of an instance holding its summed flows at 0. Instances with no annotated port and no annotated coupling
 * keep their ports as they are.
 */

import { variableTypes, multiplyFactor } from '../../utils/multiport'
import { isAnnotatedCoupling, isAnnotatedPort, findPort, samePort } from '../../utils/portIdentity'
import { uniqueName } from '../../utils/identifiers'
import { canonicalCurie, isSelfLocation, OPB } from '../annotations/iris'
import { speciesToken } from '../annotations/species'

// The short name each property's port_type starts with.
const PROPERTY_SYMBOLS = new Map([
  [OPB.concentration, 'c'],
  [OPB.amount, 'q'],
  [OPB.molarFlowRate, 'v'],
  [OPB.amountDensityFlowRate, 'dcdt'],
  [OPB.fluidVolume, 'volume'],
  [OPB.spatialArea, 'area'],
  [OPB.chemicalPotential, 'mu'],
  [OPB.electricalPotential, 'u_e'],
  [OPB.chargeFlowRate, 'v_e'],
])

// The roles of a group's own quantity, whose instance names the group.
const HUB_ROLES = new Set(['owner', 'aggregator'])

const SEP = '\u0000'

/**
 * Works out the ports the CA export writes for each instance coupled by annotations (see the module comment).
 *
 * @param {Array} nodes - Workspace nodes.
 * @param {Array} edges - Workspace edges, their couplings in effect in data.couplings.
 * @returns {{ ports: Map<string, Array<Object>>, problems: string[] }} The ports of each such instance by node id, as
 *   PhLynx stores ports, and why the couplings can't be written as CA ports; an instance not in the map keeps its own.
 */
export function deriveCaPorts(nodes, edges) {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const couplingsOf = (edge) => effectiveCouplings(edge, nodeById)
  const derived = new Set()
  for (const node of nodes) if ((node.data?.ports ?? []).some(isAnnotatedPort)) derived.add(node.id)
  for (const edge of edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue
    if (couplingsOf(edge).some(isAnnotatedCoupling)) [edge.source, edge.target].forEach((id) => derived.add(id))
  }
  const ports = new Map()
  if (!derived.size) return { ports, problems: [] }

  const nameOf = (id) => nodeById.get(id)?.data?.name ?? id
  const labelPorts = new Map([...derived].map((id) => [id, []]))
  const ends = new Map()
  const groups = new UnionFind()
  // The variable pairs each directed instance pair couples, as `source var SEP target var`.
  const expected = new Map()

  const addEnd = (nodeId, port, index, edge, isSource) => {
    const variable = port.variables[index]
    const key = `${nodeId}${SEP}${variable}`
    if (!ends.has(key)) ends.set(key, { nodeId, variable, types: [], factor: undefined, annotation: null, edges: new Set(), isSource: false, isTarget: false })
    const end = ends.get(key)
    let type = 'None'
    try {
      type = variableTypes(port)[index]
    } catch {
      // A malformed multiport is reported by the CellML checks; here it reads as a plain link.
    }
    end.types.push(type)
    if (type === 'Multiply' && end.factor === undefined) end.factor = multiplyFactor(port, index)
    if (isAnnotatedPort(port) && !end.annotation) end.annotation = port.annotation
    end.edges.add(edge.id)
    if (isSource) end.isSource = true
    else end.isTarget = true
    return key
  }

  for (const edge of edges) {
    if (!derived.has(edge.source) && !derived.has(edge.target)) continue
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue
    for (const coupling of couplingsOf(edge)) {
      if (!isAnnotatedCoupling(coupling)) {
        // An instance with no annotations keeps all its ports.
        if (derived.has(edge.source)) addLabelPort(labelPorts.get(edge.source), nodeById.get(edge.source), coupling.sourcePort)
        if (derived.has(edge.target)) addLabelPort(labelPorts.get(edge.target), nodeById.get(edge.target), coupling.targetPort)
        continue
      }
      const { sourcePort, targetPort } = coupling
      const count = Math.min(sourcePort.variables?.length ?? 0, targetPort.variables?.length ?? 0)
      for (let i = 0; i < count; i++) {
        if (!sourcePort.variables[i] || !targetPort.variables[i]) continue
        const a = addEnd(edge.source, sourcePort, i, edge, true)
        const b = addEnd(edge.target, targetPort, i, edge, false)
        groups.union(a, b)
        const direction = `${edge.source}${SEP}${edge.target}`
        if (!expected.has(direction)) expected.set(direction, new Set())
        expected.get(direction).add(`${sourcePort.variables[i]}${SEP}${targetPort.variables[i]}`)
      }
    }
  }

  const problems = []
  const members = groupMembers(ends, groups)
  for (const keys of members) {
    const byNode = new Map()
    for (const key of keys) {
      const { nodeId, variable } = ends.get(key)
      byNode.set(nodeId, [...(byNode.get(nodeId) ?? []), variable])
    }
    for (const [nodeId, variables] of byNode) {
      if (variables.length > 1) {
        problems.push(`${nameOf(nodeId)}'s ${variables.join(' and ')} are coupled through the same variables, which CA would join in one port`)
      }
    }
  }

  const taken = new Set(nodes.flatMap((node) => (node.data?.ports ?? []).filter((port) => !isAnnotatedPort(port)).map((port) => port.label).filter(Boolean)))
  const names = groupNames(members, ends, nameOf, taken)

  for (const id of derived) ports.set(id, [...labelPorts.get(id)])
  members.forEach((keys, i) => {
    for (const key of keys) {
      const end = ends.get(key)
      ports.get(end.nodeId).push(endPort(end, names[i]))
    }
  })

  for (const id of derived) {
    const seen = new Map()
    for (const port of ports.get(id)) {
      for (const variable of port.variables.filter(Boolean)) {
        if (seen.has(variable) && seen.get(variable) !== port) {
          problems.push(`${nameOf(id)}.${variable} is in two ports, "${seen.get(variable).label}" and "${port.label}"`)
        }
        seen.set(variable, port)
      }
    }
  }
  problems.push(...unexpectedPairs(edges, ports, new Set(names), expected, nameOf))
  return { ports, problems: [...new Set(problems)] }
}

/**
 * An edge's couplings in effect, less those through the aggregator of an instance holding its summed flows at 0,
 * which couple nothing (see services/annotations/couple.js).
 *
 * @param {Object} edge
 * @param {Map<string, Object>} nodeById
 * @returns {Array<Object>}
 */
function effectiveCouplings(edge, nodeById) {
  const isHeldAggregator = (port, id) =>
    isAnnotatedPort(port) && port.annotation.role === 'aggregator' && !!nodeById.get(id)?.data?.annotationOverlay?.heldConstant
  return (edge.data?.couplings ?? []).filter(
    ({ sourcePort, targetPort }) => !isHeldAggregator(sourcePort, edge.source) && !isHeldAggregator(targetPort, edge.target)
  )
}

/**
 * Adds the label port a manual coupling names to an instance's ports, once: the node's own, else the coupling's copy.
 *
 * @param {Array<Object>} list - Added to.
 * @param {Object} node
 * @param {Object} port - The coupling's port.
 */
function addLabelPort(list, node, port) {
  const own = findPort(node.data?.ports ?? [], port) ?? port
  if (!list.some((other) => samePort(other, own))) list.push(own)
}

/**
 * Lists the keys of each group of coupled variables, in the order their first variable was met.
 *
 * @param {Map<string, Object>} ends
 * @param {UnionFind} groups
 * @returns {string[][]}
 */
function groupMembers(ends, groups) {
  const byRoot = new Map()
  for (const key of ends.keys()) {
    const root = groups.find(key)
    byRoot.set(root, [...(byRoot.get(root) ?? []), key])
  }
  return [...byRoot.values()]
}

/**
 * Names each group of coupled variables (see the module comment): its property and species, with its owner's or
 * aggregator's instance where groups share that, made unique against the labels in use.
 *
 * @param {string[][]} members
 * @param {Map<string, Object>} ends
 * @param {(nodeId: string) => string} nameOf
 * @param {Set<string>} taken - Labels in use; added to.
 * @returns {string[]} A name for each group.
 */
function groupNames(members, ends, nameOf, taken) {
  const described = members.map((keys) => {
    const groupEnds = keys.map((key) => ends.get(key))
    const hub =
      groupEnds.find((end) => HUB_ROLES.has(end.annotation?.role)) ??
      groupEnds.find((end) => isSelfLocation(end.annotation?.location)) ??
      groupEnds.find((end) => end.annotation) ??
      groupEnds[0]
    return { base: quantityName(hub) ?? hub.variable, instance: nameOf(hub.nodeId) }
  })
  const counts = new Map()
  for (const { base } of described) counts.set(base, (counts.get(base) ?? 0) + 1)
  return described.map(({ base, instance }) => {
    const stem = counts.get(base) > 1 ? `${base}_${instance.replace(/[^A-Za-z0-9_]/g, '_')}` : base
    const name = uniqueName(stem, (candidate) => taken.has(candidate), { start: 2 })
    taken.add(name)
    return name
  })
}

/**
 * A quantity's name from its annotation: its property's symbol and its species, e.g. `c_Na`.
 *
 * @param {{ annotation: Object|null }} end
 * @returns {string|null} Null when its property has no symbol.
 */
function quantityName({ annotation }) {
  const symbol = annotation?.property ? PROPERTY_SYMBOLS.get(canonicalCurie(annotation.property)) : null
  if (!symbol) return null
  const species = [annotation.species ?? []].flat().filter(Boolean).map(speciesToken)
  return [symbol, ...species].join('_')
}

/**
 * The port a coupled variable is written as.
 *
 * @param {Object} end - The variable, how its couplings type it and the edges that couple it.
 * @param {string} label - Its group's port_type.
 * @returns {Object} A port as PhLynx stores ports.
 */
function endPort(end, label) {
  const portType = end.isSource && end.isTarget ? 'general_ports' : end.isSource ? 'exit_ports' : 'entrance_ports'
  let multiportType = 'None'
  if (end.types.includes('Sum')) multiportType = 'Sum'
  else if (end.types.includes('Multiply')) multiportType = 'Multiply'
  else if (end.types.includes('True') || end.edges.size > 1) multiportType = 'True'
  return {
    portType,
    label,
    variables: [end.variable],
    multiportType,
    ...(multiportType === 'Multiply' && { multiplyFactor: end.factor }),
  }
}

/**
 * Lists the variable pairs CA would make through the named ports that PhLynx doesn't couple: on each edge, the source's
 * exit and general ports pair with the target's entrance and general ports of the same port_type.
 *
 * @param {Array} edges
 * @param {Map<string, Array<Object>>} ports
 * @param {Set<string>} names - The port_types of the annotation ports.
 * @param {Map<string, Set<string>>} expected - The pairs each directed instance pair couples.
 * @param {(nodeId: string) => string} nameOf
 * @returns {string[]}
 */
function unexpectedPairs(edges, ports, names, expected, nameOf) {
  const problems = []
  const named = (id, kinds) => (ports.get(id) ?? []).filter((port) => names.has(port.label) && kinds.includes(port.portType))
  const checked = new Set()
  for (const edge of edges) {
    const direction = `${edge.source}${SEP}${edge.target}`
    if (checked.has(direction)) continue
    checked.add(direction)
    const targets = named(edge.target, ['entrance_ports', 'general_ports'])
    for (const out of named(edge.source, ['exit_ports', 'general_ports'])) {
      for (const into of targets.filter((port) => port.label === out.label)) {
        if (expected.get(direction)?.has(`${out.variables[0]}${SEP}${into.variables[0]}`)) continue
        problems.push(
          `CA would couple ${nameOf(edge.source)}.${out.variables[0]} to ${nameOf(edge.target)}.${into.variables[0]} through "${out.label}", which PhLynx doesn't`
        )
      }
    }
  }
  return problems
}

/** Disjoint sets of string keys. */
class UnionFind {
  #parent = new Map()

  /**
   * @param {string} key
   * @returns {string} The key its set is known by.
   */
  find(key) {
    let root = key
    while (this.#parent.has(root) && this.#parent.get(root) !== root) root = this.#parent.get(root)
    this.#parent.set(key, root)
    return root
  }

  /**
   * @param {string} a
   * @param {string} b
   */
  union(a, b) {
    const rootA = this.find(a)
    const rootB = this.find(b)
    if (rootA !== rootB) this.#parent.set(rootA, rootB)
  }
}
