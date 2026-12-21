/**
 * Annotated ports on workspace nodes: locating a port's quantity at its node's places, the compatibility of two
 * annotated ports, the mirrored annotation a copied port gets, and the matched couplings between two nodes. Two
 * nodes the location source places couple at their places; where either is unplaced, the edge between them stands
 * for their adjacency (see edgeContext). Pure: the caller passes the parsed side-cars and the location source as a
 * context.
 */

import { rankPlace } from '../bioView/placement.js'
import { CONTAINER, GO, TUBE_END, ownPlaceLocation } from './iris.js'
import { locateAll } from './locate.js'
import { matchCouplings, matchedAs, pairing, roleOf, sameSpecies } from './match.js'
import { hasUnknownVariable, variableNamesOf } from './nodeData.js'
import { multiportTypeFor, portFor, portVariable } from './ports.js'
import { joinWithAnd } from '../../utils/text.js'

const COMPLEMENTARY_ROLES = { owner: 'reader', reader: 'owner', aggregator: 'contributor', contributor: 'aggregator' }
// The side-car locations a copied annotation may take, most specific to the instance first.
const RELATIVE_LOCATIONS = [
  'self',
  ownPlaceLocation(GO.plasmaMembrane),
  CONTAINER,
  GO.cytoplasm,
  GO.plasmaMembrane,
  GO.extracellularRegion,
]

/**
 * Builds the context the functions here read.
 *
 * @param {Object} options
 * @param {(mathRef: string) => Object|null} [options.sidecarFor] - A math's parsed side-car.
 * @param {Array<Object>} [options.nodes] - Workspace nodes, which the location source prepares its places from.
 * @param {Object|null} [options.source] - The location source (see locationSources.js); without one no node is
 *   placed.
 * @param {Object} [options.data] - What the source reads, e.g. the workspace's pieces.
 * @returns {{ sidecarFor: Function, nodes: Array<Object>, source: Object|null, prepared: Object|null,
 *   places: WeakMap }}
 */
export function buildCouplingContext({ sidecarFor = () => null, nodes, source = null, data = {} } = {}) {
  const context = { sidecarFor, nodes: nodes ?? [], source, prepared: null, places: new WeakMap() }
  if (source) context.prepared = source.prepare(context.nodes, { sidecarFor, data, workedRole: source.workedRole })
  return context
}

/**
 * The places a node's annotated quantities resolve against, its own first, from the context's location source.
 *
 * @param {Object} node
 * @param {Object} context - From buildCouplingContext.
 * @returns {Array<Object>} Empty when the node is not placed.
 */
export function placesOf(node, context) {
  if (!node || !context?.source) return []
  let places = context.places?.get(node)
  if (!places) {
    places = context.source.placeOf(node, context.prepared) ?? []
    context.places?.set(node, places)
  }
  return places
}

// Whether a node is a compartment, whose kind of space only its placement says: one module may be a cell's inside in
// one instance and the space outside cells in another.
const isCompartment = (node, context) => context?.sidecarFor?.(node?.data?.mathRef)?.component?.kind === 'compartment'

// A node's own places across a drawn edge, as its side-car alone says: a compartment owns 'self' (a cell's inside, or
// one of unknown kind, also its membrane), a membrane 'self', a membrane protein or a process nothing. `seen` gives the
// locations its partner reaches each by: a compartment of unknown kind by both sides of a membrane, and, being what a
// process lies in, as its compartment (CONTAINER).
function edgeOwnPlaces(node, context) {
  const component = context?.sidecarFor?.(node?.data?.mathRef)?.component
  const key = `node:${node.id}`
  const label = node.data?.name ?? node.id
  const place = (suffix, kind, as, seen) => ({ key: `${key}${suffix}`, label, kind, as, seen })
  const membrane = () => place('#membrane', 'membrane', [ownPlaceLocation(GO.plasmaMembrane)], [GO.plasmaMembrane])
  switch (component?.kind) {
    case 'compartment':
      return [place('', 'cytosol', ['self'], [GO.cytoplasm, GO.extracellularRegion, CONTAINER]), membrane()]
    case 'membrane':
      return [place('', 'membrane', ['self'], [GO.plasmaMembrane])]
    case 'transporter':
      return [place('', 'membraneProtein', [], [])]
    case 'process':
      return [place('', 'cytosolic', [], [])]
    default:
      return []
  }
}

// A node's places across a drawn edge: its own, then its partner's, reached by the partner's GO terms.
function edgePlaces(node, partner, context) {
  const own = edgeOwnPlaces(node, context)
  if (!own.length) return []
  const strip = ({ seen, ...place }) => place
  // Only a process lies in a compartment, so only one reaches it as its compartment.
  const isProcess = context?.sidecarFor?.(node?.data?.mathRef)?.component?.kind === 'process'
  const reached = edgeOwnPlaces(partner, context)
    .map((place) => ({ ...strip(place), as: place.seen.filter((location) => isProcess || location !== CONTAINER) }))
    .filter((place) => place.as.length)
  return [...own.map(strip), ...reached]
}

/**
 * The context two nodes couple in: the given one where the location source places both, else one where the edge
 * between them stands for their adjacency. There each node's places come from its own side-car (a compartment's
 * inside, a membrane's or a protein's plasma membrane) and its partner's, so a side-car's relative locations
 * resolve to the partner across the edge and to nothing else in the workspace.
 *
 * @param {Object} nodeA
 * @param {Object} nodeB
 * @param {Object} context - From buildCouplingContext.
 * @returns {Object} A context that only places nodeA and nodeB when either is unplaced.
 */
export function edgeContext(nodeA, nodeB, context) {
  if (!nodeA || !nodeB || !context) return context
  if (placesOf(nodeA, context).length && placesOf(nodeB, context).length) return context
  return {
    ...context,
    source: { ...(context.source ?? {}), placeOf: () => [], locate: locateAll, rank: rankPlace },
    places: new WeakMap([
      [nodeA, edgePlaces(nodeA, nodeB, context)],
      [nodeB, edgePlaces(nodeB, nodeA, context)],
    ]),
  }
}

// Resolves a side-car location at a node's places.
const locateAt = (node, location, context) =>
  location ? (context?.source?.locate ?? locateAll)(placesOf(node, context), location) : []

/**
 * A place's name: the instances bound to its site, else its own label.
 *
 * @param {Object} place - A located place, with its key 'site:<site ref>' and label.
 * @param {Object} context - From buildCouplingContext.
 * @returns {string|undefined}
 */
function placeNameOf(place, context) {
  const bound = (context?.nodes ?? []).filter((node) => `site:${node.data?.bioView?.site}` === place.key)
  return bound.length ? bound.map((node) => node.data?.name ?? node.id).join(' / ') : place.label
}

/**
 * What the spaces either side of a placed node's membrane are, named after the instances there, else the places.
 *
 * @param {Object} node
 * @param {Object} context - From buildCouplingContext.
 * @returns {Object<string, string>} The names by location, for the cytoplasm and extracellular sides, and a tube's
 *   ends, that resolve; empty for a node not placed.
 */
export function sideNamesOf(node, context) {
  const names = {}
  for (const side of [GO.cytoplasm, GO.extracellularRegion, TUBE_END.upstream, TUBE_END.downstream, CONTAINER]) {
    const found = locateAt(node, side, context).filter((place) => !place.unresolved)
    const labels = [...new Set(found.map((place) => placeNameOf(place, context)).filter(Boolean))]
    if (labels.length) names[side] = labels.join(' / ')
  }
  return names
}

// The side-car entry a side-car-sourced annotation came from, as the side-car is now.
function sidecarEntry(annotation, node, context) {
  if (annotation.source?.kind !== 'sidecar') return null
  const mathRef = annotation.source.mathRef ?? node?.data?.mathRef
  const sidecar = mathRef ? context?.sidecarFor?.(mathRef) : null
  return sidecar?.variables.find((entry) => entry.subject === annotation.subject) ?? null
}

/**
 * The located quantity an annotated port carries on its node, as the matcher reads it. A side-car-sourced port
 * reads the side-car as it is now when it is parsed, else its own copy.
 *
 * @param {Object} port
 * @param {Object} node
 * @param {Object} context - From buildCouplingContext.
 * @returns {Object|null} Null for an unannotated port, or one on a variable its node's math lacks.
 */
export function quantityOfPort(port, node, context) {
  const annotation = port?.annotation
  if (!annotation?.subject) return null
  const known = variableNamesOf(node?.data)
  if (known && hasUnknownVariable(port, known)) return null
  const entry = sidecarEntry(annotation, node, context)
  const { property, location } = entry ?? annotation
  const from = (entry ?? annotation).from ?? null
  const { at, ...matched } = matchedAs({ property, location, from, species: entry?.species ?? annotation.species })
  const role = entry || !annotation.role ? roleOf({ property, location }) : annotation.role
  return {
    instance: node?.id,
    variable: portVariable(port),
    subject: annotation.subject,
    property,
    ...matched,
    location,
    from,
    role,
    mathRef: annotation.source?.mathRef ?? node?.data?.mathRef,
    locations: annotation.absoluteLocation ? [annotation.absoluteLocation] : locateAt(node, at, context),
  }
}

// Whether a quantity is a sum its node holds at 0, which nothing contributes to.
const isHeldSum = (quantity, node) => quantity.role === 'aggregator' && !!node?.data?.annotationOverlay?.heldConstant

/**
 * Whether two annotated ports on two nodes couple: same property and species, complementary roles and the same
 * place once located. A sum its node holds at 0 couples nothing.
 *
 * @param {Object} portA
 * @param {Object} nodeA
 * @param {Object} portB
 * @param {Object} nodeB
 * @param {Object} context - From buildCouplingContext.
 * @returns {boolean}
 */
export function annotatedCompatible(portA, nodeA, portB, nodeB, context) {
  context = edgeContext(nodeA, nodeB, context)
  const qa = quantityOfPort(portA, nodeA, context)
  const qb = quantityOfPort(portB, nodeB, context)
  return !!qa && !!qb && !isHeldSum(qa, nodeA) && !isHeldSum(qb, nodeB) && pairing(qa, qb) !== null
}

/**
 * Whether two annotated ports on two nodes carry the same property and species in complementary roles, leaving
 * their places aside.
 *
 * @param {Object} portA
 * @param {Object} nodeA
 * @param {Object} portB
 * @param {Object} nodeB
 * @param {Object} context - From buildCouplingContext.
 * @returns {boolean}
 */
export function annotationsAgree(portA, nodeA, portB, nodeB, context) {
  const qa = quantityOfPort(portA, nodeA, context)
  const qb = quantityOfPort(portB, nodeB, context)
  if (!qa || !qb || qa.property !== qb.property || COMPLEMENTARY_ROLES[qa.role] !== qb.role) return false
  return sameSpecies(qa.species, qb.species)
}

const contributionOf = (port) => port?.annotation?.contribution ?? 0

/**
 * The annotation a new port on one node gets to couple with an annotated partner: the complementary role, the
 * same property and species, and a location that resolves, from the node's places, to the partner's place. When
 * no location does, or the node is not placed, it keeps the partner's resolved place.
 *
 * @param {Object} partnerPort
 * @param {Object} partnerNode
 * @param {Object} node - The node the copy goes on.
 * @param {Object} context - From buildCouplingContext.
 * @param {Array<Object>} [ports] - The node's ports, so a second copy of one subject gets the next contribution.
 * @returns {Object|null} Null when the partner is unannotated.
 */
export function mirrorAnnotation(partnerPort, partnerNode, node, context, ports = []) {
  context = edgeContext(partnerNode, node, context)
  const partner = quantityOfPort(partnerPort, partnerNode, context)
  if (!partner) return null
  const role = COMPLEMENTARY_ROLES[partner.role]
  const copy = { instance: node?.id, property: partner.property, species: partner.species, role }

  let place = null
  for (const location of placesOf(node, context).length ? RELATIVE_LOCATIONS : []) {
    if (roleOf({ property: partner.property, location }) !== role) continue
    const pair = pairing(partner, { ...copy, location, locations: locateAt(node, location, context) })
    if (pair) {
      place = { location }
      break
    }
  }
  const resolved = partner.locations.find((entry) => !entry.unresolved)

  const subject = partnerPort.annotation.subject
  const taken = ports.filter((port) => port?.annotation?.subject === subject).map(contributionOf)
  const contribution = taken.length ? Math.max(...taken) + 1 : 0
  return {
    subject,
    variable: '',
    ...(contribution ? { contribution } : {}),
    property: partner.property,
    species: [...partner.species],
    location: place?.location ?? null,
    ...(!place && resolved ? { absoluteLocation: JSON.parse(JSON.stringify(resolved)) } : {}),
    role,
    source: {
      kind: 'copied',
      mathRef: node?.data?.mathRef ?? null,
      copiedFrom: { subject, mathRef: partner.mathRef ?? null, instance: partnerNode?.data?.name ?? partnerNode?.id },
    },
  }
}

/**
 * A new, empty port carrying a mirrored annotation, for the user to pick its variable.
 *
 * @param {Object} annotation - From mirrorAnnotation.
 * @param {string} [portType='general_ports']
 * @returns {Object}
 */
export function mirroredPort(annotation, portType = 'general_ports') {
  return { portType, label: '', variables: [], multiportType: multiportTypeFor(annotation.role), annotation }
}

// Port types that can carry a coupling out of the edge's source, and into its target from a general port.
const SOURCE_SIDE_TYPES = new Set(['exit_ports', 'general_ports'])
const TARGET_SIDE_TYPES = new Set(['entrance_ports', 'general_ports', 'exit_ports'])

/**
 * The ports for annotated couplings on an edge: an annotated port already on a node with the same subject (first
 * contribution), and of a type that may sit at its end of the edge, is reused; otherwise a new general port is
 * made. A reused exit port at the target only pairs with a general port at the source (see edges.js).
 *
 * @param {Object} sourceNode - The edge's source.
 * @param {Object} targetNode - The edge's target.
 * @param {Array<{ source: Object, target: Object }>} couplings - Quantities in the edge's direction, as in a
 *   match's couplings.
 * @returns {{ couplings: Array<{ sourcePort: Object, targetPort: Object }>, addedPorts: Map<string, Array<Object>> }}
 *   addedPorts holds each node's new ports, to add to its data.
 */
export function portsForCouplings(sourceNode, targetNode, couplings) {
  const addedPorts = new Map()
  const portOn = (node, quantity, isUsable) => {
    const added = addedPorts.get(node.id) ?? []
    const existing = [...(node.data.ports ?? []), ...added].find(
      (port) => port.annotation?.subject === quantity.subject && !contributionOf(port) && isUsable(port)
    )
    if (existing) return existing
    const port = portFor(quantity)
    addedPorts.set(node.id, [...(addedPorts.get(node.id) ?? []), port])
    return port
  }
  const result = couplings.map((coupling) => {
    const sourcePort = portOn(sourceNode, coupling.source, (port) => SOURCE_SIDE_TYPES.has(port.portType))
    const targetPort = portOn(
      targetNode,
      coupling.target,
      (port) =>
        TARGET_SIDE_TYPES.has(port.portType) && (port.portType !== 'exit_ports' || sourcePort.portType === 'general_ports')
    )
    return { sourcePort, targetPort }
  })
  return { couplings: result, addedPorts }
}

/**
 * Whether a node may take part in matched coupling: placed in the context, on a math with a parsed side-car.
 *
 * @param {Object} node
 * @param {Object} context - From buildCouplingContext.
 * @returns {boolean}
 */
export function isLocatedNode(node, context) {
  return placesOf(node, context).length > 0 && !!context?.sidecarFor?.(node?.data?.mathRef)
}

/**
 * The matched couplings between two nodes, in the edge's direction, with the ports they use: an annotated port
 * already on a node is reused, otherwise a new one is made. Where either node is unplaced, only the two are matched,
 * at the places the edge gives them (see edgeContext).
 *
 * @param {Object} sourceNode
 * @param {Object} targetNode
 * @param {Array<Object>} nodes - Every workspace node, placed or not.
 * @param {Object} context - From buildCouplingContext.
 * @returns {{ couplings: Array<{ sourcePort: Object, targetPort: Object }>, addedPorts: Map<string, Array<Object>> }}
 *   addedPorts holds each node's new ports, to add to its data.
 */
export function annotatedCouplingsBetween(sourceNode, targetNode, nodes, context) {
  const pair = edgeContext(sourceNode, targetNode, context)
  if (!isLocatedNode(sourceNode, pair) || !isLocatedNode(targetNode, pair)) {
    return { couplings: [], addedPorts: new Map() }
  }
  const matches = pair === context ? annotatedMatches(nodes, context) : edgeMatches(sourceNode, targetNode, pair)
  return couplingsFromMatches(matches, sourceNode, targetNode)
}

/**
 * The matcher's matches between two nodes across a drawn edge, in an edgeContext. Next to a compartment, whose
 * kind of space only placement says, a quantity that pairs more than once could be either side of a membrane: then
 * nothing is matched, and the edge keeps the couplings it has until the user places it or picks in the edge dialog.
 *
 * @param {Object} nodeA
 * @param {Object} nodeB
 * @param {Object} context - From edgeContext.
 * @returns {Array<Object>} As annotatedMatches gives; empty when a pairing is ambiguous.
 */
export function edgeMatches(nodeA, nodeB, context) {
  const matches = annotatedMatches([nodeA, nodeB], context)
  if (!isCompartment(nodeA, context) && !isCompartment(nodeB, context)) return matches
  const ends = matches.flatMap((match) =>
    match.couplings.flatMap((coupling) => [`s\0${coupling.source.variable}`, `t\0${coupling.target.variable}`])
  )
  return new Set(ends).size === ends.length ? matches : []
}

/**
 * The matcher's matched edges between the placed nodes. A node whose summed flows are held at 0
 * (annotationOverlay.heldConstant) has its aggregators left out.
 *
 * @param {Array<Object>} nodes - Every workspace node, placed or not.
 * @param {Object} context - From buildCouplingContext.
 * @returns {Array<Object>} From matchCouplings; names are node ids.
 */
export function annotatedMatches(nodes, context) {
  const located = nodes.filter((node) => isLocatedNode(node, context))
  const instances = located.map((node) => ({
    name: node.id,
    label: node.data?.name ?? node.id,
    places: placesOf(node, context),
    sidecar: context.sidecarFor(node.data.mathRef),
    variables: variableNamesOf(node.data),
  }))
  const heldConstant = new Set(located.filter((node) => node.data.annotationOverlay?.heldConstant).map((node) => node.id))
  const { locate, rank } = context.source ?? {}
  return matchCouplings(instances, { heldConstant, locate, rank }).matches
}

/**
 * The couplings a match between two nodes gives an edge in its direction, with the ports they use (see
 * portsForCouplings). An ambiguous coupling, a reader or contributor that pairs with more than one counterpart (such
 * as a tube's end quantity, both of whose ends answer to its place), is left out: the user sets its place or joins it
 * by hand (see ambiguousVariables).
 *
 * @param {Array<Object>} matches - From annotatedMatches.
 * @param {Object} sourceNode - The edge's source.
 * @param {Object} targetNode - The edge's target.
 * @returns {{ couplings: Array<{ sourcePort: Object, targetPort: Object }>, addedPorts: Map<string, Array<Object>> }}
 */
export function couplingsFromMatches(matches, sourceNode, targetNode) {
  const match = matches.find(
    ({ sourceName, targetName }) =>
      (sourceName === sourceNode.id && targetName === targetNode.id) ||
      (sourceName === targetNode.id && targetName === sourceNode.id)
  )
  if (!match) return { couplings: [], addedPorts: new Map() }

  const reversed = match.sourceName !== sourceNode.id
  const couplings = match.couplings
    .filter((coupling) => !coupling.ambiguous)
    .map((coupling) => (reversed ? { source: coupling.target, target: coupling.source } : coupling))
  return portsForCouplings(sourceNode, targetNode, couplings)
}

const INNER_ROLES = new Set(['reader', 'contributor'])

/**
 * A node's annotated variables that pair with more than one counterpart, so couple to none (see
 * couplingsFromMatches), each with what it could couple to: a node's name, or with its variables where more than one
 * of a node's could ("microdomain's c_K and c_K_host").
 *
 * @param {Array<Object>} nodes - Every workspace node.
 * @param {Object} node - The node whose variables are asked about.
 * @param {Object} context - From buildCouplingContext.
 * @returns {Map<string, Array<string>>} The candidates by variable, in node order; empty when the node isn't located.
 */
export function ambiguousVariables(nodes, node, context) {
  const ambiguous = new Map()
  if (!node || !isLocatedNode(node, context)) return ambiguous
  const nameOf = new Map(nodes.map((other) => [other.id, other.data?.name ?? other.id]))
  for (const match of annotatedMatches(nodes, context)) {
    for (const coupling of match.couplings) {
      if (!coupling.ambiguous) continue
      const [own, other] =
        coupling.source.instance === node.id ? [coupling.source, coupling.target] : [coupling.target, coupling.source]
      if (own.instance !== node.id || !INNER_ROLES.has(own.role)) continue
      if (!ambiguous.has(own.variable)) ambiguous.set(own.variable, new Map())
      const byInstance = ambiguous.get(own.variable)
      if (!byInstance.has(other.instance)) byInstance.set(other.instance, new Set())
      byInstance.get(other.instance).add(other.variable)
    }
  }
  const order = nodes.map((other) => other.id)
  const candidate = (id, variables) => {
    const name = nameOf.get(id) ?? id
    return variables.size > 1 ? `${name}’s ${joinWithAnd([...variables])}` : name
  }
  return new Map(
    [...ambiguous].map(([variable, byInstance]) => [
      variable,
      [...byInstance]
        .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
        .map(([id, variables]) => candidate(id, variables)),
    ])
  )
}
