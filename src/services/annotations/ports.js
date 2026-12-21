/**
 * Ports for annotated quantities, in the workspace's port shape.
 */

import { isCompleteAnnotation, roleOf } from './match.js'

const MULTIPORT_BY_ROLE = { owner: 'True', reader: 'True', aggregator: 'Sum', contributor: 'True' }

/**
 * The multiport type a port with this role gets: an aggregator sums, the others share.
 *
 * @param {string} role
 * @returns {'True'|'Sum'}
 */
export function multiportTypeFor(role) {
  return MULTIPORT_BY_ROLE[role] ?? 'True'
}

/**
 * The port carrying one annotated quantity. The label stays empty: the annotation identifies the port.
 *
 * @param {{ instance?: string, variable: string, subject: string, property: string, species: string[],
 *   location: string, role: string, mathRef: string }} quantity - From quantitiesFor, or a coupling side.
 * @returns {{ portType: 'general_ports', label: '', variables: string[], multiportType: string,
 *   annotation: object }}
 */
export function portFor(quantity) {
  return {
    portType: 'general_ports',
    label: '',
    variables: [quantity.variable],
    multiportType: multiportTypeFor(quantity.role),
    annotation: {
      subject: quantity.subject,
      variable: quantity.variable,
      property: quantity.property,
      species: [...(quantity.ions ?? quantity.species ?? [])],
      location: quantity.location,
      ...(quantity.from ? { from: quantity.from } : {}),
      role: quantity.role,
      source: { kind: 'sidecar', mathRef: quantity.mathRef },
    },
  }
}

/**
 * Whether a port carries its own math's sidecar annotation, as reconcileAnnotatedPorts manages.
 *
 * @param {Object} port
 * @returns {boolean}
 */
export const isSidecarPort = (port) => !!port?.annotation?.subject && port.annotation.source?.kind === 'sidecar'

const isCompleteEntry = (entry) => !!entry.subject && isCompleteAnnotation(entry)

/**
 * The variable an annotated port carries: its first, else its annotation's.
 *
 * @param {Object} port
 * @returns {string|undefined}
 */
export const portVariable = (port) => port.variables?.[0] ?? port.annotation.variable

/**
 * Pairs items with candidates in passes: each pass pairs every item still unpaired with the first candidate still
 * unpaired that it matches, so an earlier rule wins over a later one.
 *
 * @param {Array} items
 * @param {Iterable} candidates
 * @param {Array<(item: *, candidate: *) => boolean>} matchers - The rules, one a pass.
 * @returns {Map} Each paired item's candidate.
 */
export function pairInPasses(items, candidates, matchers) {
  const pairs = new Map()
  const unpaired = new Set(candidates)
  for (const isMatch of matchers) {
    for (const item of items) {
      if (pairs.has(item)) continue
      const match = [...unpaired].find((candidate) => isMatch(item, candidate))
      if (!match) continue
      pairs.set(item, match)
      unpaired.delete(match)
    }
  }
  return pairs
}

/**
 * Refreshes a sidecar port from its entry, keeping its type, label and other fields. The multiport type follows
 * the role only when the role changes.
 *
 * @param {Object} port
 * @param {Object} entry - A complete sidecar entry.
 * @param {string} mathRef
 * @returns {Object}
 */
function refreshPort(port, entry, mathRef) {
  const fresh = portFor({ ...entry, role: roleOf(entry), mathRef })
  const isRoleChanged = port.annotation.role !== fresh.annotation.role
  // portFor writes from only when there is one, so a cleared one would otherwise survive the merge.
  const { from, ...kept } = port.annotation
  return {
    ...port,
    variables: fresh.variables,
    multiportType: isRoleChanged ? fresh.multiportType : port.multiportType,
    annotation: { ...kept, ...fresh.annotation },
  }
}

/**
 * Brings a node's sidecar ports in line with its math's sidecar: each complete entry (a subject, and see
 * isCompleteAnnotation) gets exactly one sidecar port. A port is matched by subject, else by variable, so a renamed
 * math or variable keeps its port. Mirrored and label ports are left as they are; partial entries get no port.
 *
 * @param {Array<Object>} ports - The node's ports; not changed.
 * @param {Object|null} sidecar - From parseSidecar; null when the math has none. An unreadable one changes nothing.
 * @param {Object} options
 * @param {string} options.mathRef - The node's math.
 * @param {Iterable<string>} [options.variables] - The math's variable names; entries for others get no port.
 * @returns {{ ports: Array<Object>, added: Array<Object>, removed: Array<Object>,
 *   changed: Array<{ before: Object, after: Object }> }}
 */
export function reconcileAnnotatedPorts(ports, sidecar, { mathRef, variables } = {}) {
  const current = ports ?? []
  if (sidecar?.unreadable) return { ports: current, added: [], removed: [], changed: [] }
  const known = variables ? new Set(variables) : null
  const entries = (sidecar?.variables ?? []).filter(
    (entry) => isCompleteEntry(entry) && (!known || known.has(entry.variable))
  )

  const claimed = pairInPasses(current.filter(isSidecarPort), entries, [
    (port, entry) => entry.subject === port.annotation.subject,
    (port, entry) => entry.variable === portVariable(port),
  ])
  const claimedEntries = new Set(claimed.values())

  const removed = []
  const changed = []
  const kept = current.flatMap((port) => {
    if (!isSidecarPort(port)) return [port]
    const entry = claimed.get(port)
    if (!entry) {
      removed.push(port)
      return []
    }
    const after = refreshPort(port, entry, mathRef)
    if (JSON.stringify(after) === JSON.stringify(port)) return [port]
    changed.push({ before: port, after })
    return [after]
  })
  const added = entries
    .filter((entry) => !claimedEntries.has(entry))
    .map((entry) => portFor({ ...entry, role: roleOf(entry), mathRef }))
  return { ports: [...kept, ...added], added, removed, changed }
}

