/**
 * Multiport types per port variable.
 *
 * A port's multiportType is 'None', 'True', 'Sum' or 'Multiply' for every variable, or a list with one
 * entry per variable ('True', 'sum' or 'multiply', any case), as in circulatory_autogen. Its
 * multiplyFactor is the factor of every Multiply variable, or a list aligned with its variables.
 *
 * - None: a plain link, on a port that takes one connection. A port never mixes None with the other
 *   types: beside them, None reads as True.
 * - True: a plain link shared with every connected module.
 * - Sum: the sum, over every connection, of the neighbour's paired variable. A variable can sum through
 *   more than one port: every connected Sum port on the instance contributes terms to the same total.
 * - Multiply: reaches the neighbour's paired variable times its factor.
 *
 * Imports only portIdentity.js, so config.js, cellml.js and boundaryValues.js can all use it.
 */
import { portDisplayName, portIdentity, samePort } from './portIdentity'

const TYPES = { none: 'None', true: 'True', sum: 'Sum', multiply: 'Multiply' }
const LIST_ENTRY = { True: 'True', Sum: 'sum', Multiply: 'multiply' }

const isPlain = (type) => type === 'None' || type === 'True'
const unmixed = (types) => (types.every((type) => type === 'None') ? types : types.map((type) => (type === 'None' ? 'True' : type)))

/** One multi_port value's type, ignoring case; undefined when unknown. */
function typeOf(value) {
  if (value === true) return 'True'
  if (value === false || value == null) return 'None'
  return typeof value === 'string' ? TYPES[value.toLowerCase()] : undefined
}

/**
 * Converts a list-form multi_port entry to the form circulatory_autogen takes.
 *
 * @param {*} entry
 * @returns {'True'|'sum'|'multiply'|undefined} Undefined for an entry CA refuses.
 */
function toListEntry(entry) {
  if (entry === true || entry === 'True') return 'True'
  const type = typeof entry === 'string' ? TYPES[entry.toLowerCase()] : undefined
  return type === 'Sum' || type === 'Multiply' ? LIST_ENTRY[type] : undefined
}

/**
 * Parses a multi_port value leniently, as old workspaces need: anything unknown is 'None', a list whose
 * entries are all None is 'None', and any other list is copied as written.
 *
 * @param {*} value
 * @returns {'None'|'True'|'Sum'|'Multiply'|Array}
 */
export function parseMultiport(value) {
  if (!Array.isArray(value)) return typeOf(value) ?? 'None'
  return value.every((entry) => (typeOf(entry) ?? 'None') === 'None') ? 'None' : [...value]
}

/**
 * Parses a config port's multi_port strictly, refusing what circulatory_autogen refuses, with its messages
 * (generators/multi_port.py). A list stays a list.
 *
 * @param {Object} port - The config's port, with port_type, variables and multi_port.
 * @param {string} description - The config entry, to start each message.
 * @returns {'None'|'True'|'Sum'|'Multiply'|string[]}
 * @throws {Error} for a value CA refuses.
 */
export function parseMultiportStrict(port, description) {
  const value = port.multi_port
  const variables = Array.isArray(port.variables) ? port.variables : []
  const where = `${description}: port "${port.port_type}"`
  if (value == null || value === false) return 'None'
  if (Array.isArray(value)) {
    if (value.length !== variables.length) {
      throw new Error(
        `${where} has a list-form multi_port ${JSON.stringify(value)} of length ${value.length}, but ${variables.length} variables ${JSON.stringify(variables)}. The list must have one entry per port variable.`
      )
    }
    return value.map((entry, i) => {
      const entryType = toListEntry(entry)
      if (!entryType) throw new Error(`${where} has multi_port entry ${JSON.stringify(entry)} for variable "${variables[i]}". List-form entries must be "sum", "True" or "multiply".`)
      return entryType
    })
  }
  const type = typeof value === 'string' || value === true ? typeOf(value) : undefined
  if (type === 'Sum' && !variables.length) {
    throw new Error(`${where} has multi_port "${value}" but no variables. A "Sum" port must map at least one variable.`)
  }
  if (type === 'Multiply' && variables.length !== 1) {
    throw new Error(`${where} has multi_port "${value}" but variables ${JSON.stringify(variables)}. A "Multiply" port must map exactly one variable.`)
  }
  if (type === 'True' || type === 'Sum' || type === 'Multiply') return type
  throw new Error(
    `${where} has multi_port ${JSON.stringify(value)}. It must be "True", "Sum" or "Multiply" (any case), true/false, or a list with one entry per port variable.`
  )
}

/**
 * Builds a port's multi_port for a CA config: a list as a list (a None entry as 'True'), and a whole-port
 * Sum or Multiply over several variables as a list, as CA takes a whole-port Multiply on one variable only.
 *
 * @param {Object} port - A PhLynx port, with multiportType and variables.
 * @returns {'True'|'Sum'|'Multiply'|string[]|undefined} Undefined for a port that takes one connection.
 */
export function unparseMultiport(port) {
  const value = port.multiportType
  if (Array.isArray(value)) {
    const types = value.map(typeOf)
    if (types.every((type) => type === 'None')) return undefined
    return value.map((entry, i) => LIST_ENTRY[types[i] === 'None' ? 'True' : types[i]] ?? entry)
  }
  const type = typeOf(value)
  if (!type || type === 'None') return undefined
  if (type !== 'True' && (port.variables ?? []).length > 1) return port.variables.map(() => LIST_ENTRY[type])
  return type
}

/**
 * Each port variable's multiport type, a whole-port value applying to every variable.
 *
 * @throws {Error} when a list does not have one known entry per variable.
 */
export function variableTypes(port) {
  const variables = port.variables ?? []
  const value = port.multiportType
  if (!Array.isArray(value)) return variables.map(() => typeOf(value) ?? 'None')
  if (value.length !== variables.length) {
    throw new Error(`Port "${portDisplayName(port)}" has ${value.length} multiport entries for ${variables.length} variables.`)
  }
  return unmixed(
    value.map((entry, i) => {
      const type = typeOf(entry)
      if (!type) throw new Error(`Port "${portDisplayName(port)}" has an unknown multiport ${JSON.stringify(entry)} for "${variables[i]}".`)
      return type
    })
  )
}

/**
 * The factor scaling a port's i-th variable, 1 when unset.
 *
 * @throws {Error} when the factor is not a number.
 */
export function multiplyFactor(port, i) {
  const value = Array.isArray(port.multiplyFactor) ? port.multiplyFactor[i] : port.multiplyFactor
  const factor = value == null || value === '' ? 1 : Number(value)
  if (!Number.isFinite(factor)) {
    throw new Error(`Port "${portDisplayName(port)}" variable "${port.variables[i]}" needs a numeric multiply factor.`)
  }
  return factor
}

/**
 * Why a coupling's ports can't be exported, as readable messages; empty when they can. Variables pair by
 * position, and a pair can't be Sum on both sides, or Multiply on both sides.
 */
export function couplingConflicts(sourcePort, targetPort) {
  let sourceTypes, targetTypes
  try {
    sourceTypes = variableTypes(sourcePort)
    targetTypes = variableTypes(targetPort)
  } catch (error) {
    return [error.message]
  }
  if (sourceTypes.length !== targetTypes.length && ![...sourceTypes, ...targetTypes].every(isPlain)) {
    return [`Ports "${portDisplayName(sourcePort)}" and "${portDisplayName(targetPort)}" need the same number of variables to sum or multiply.`]
  }
  return sourceTypes.flatMap((type, i) =>
    type === targetTypes[i] && !isPlain(type)
      ? [`"${sourcePort.variables[i]}" and "${targetPort.variables[i]}" are both ${type} variables.`]
      : []
  )
}

// ── Summary ─────────────────────────────────────────────────────────────────

/** Runs a strict helper, recording its error in issues and returning fallback instead of throwing. */
function attempt(read, issues, fallback) {
  try {
    return read()
  } catch (error) {
    if (!issues.includes(error.message)) issues.push(error.message)
    return fallback
  }
}

/**
 * The math export builds for a node's Sum and Multiply variables, one entry per variable and type, as
 * generateFlattenedModel does. Types and factors come from each port as edited; its connections from
 * the port as saved, which the edges hold. Never throws: problems are listed in the entry's issues.
 *
 * Each term is a neighbour's variable with its role: 'term' (one term of this Sum variable, times
 * factor), 'scaled' (equals factor times this Multiply variable) or 'feedsSum' (sums factor times this
 * Multiply variable). An entry is pending when its port has changed in a way only saving resolves, and
 * linkedElsewhere when its variable is also coupled through another of the node's ports.
 *
 * @param {string} nodeId
 * @param {Object[]} edges - Edges with id, source, target and data.couplings.
 * @param {Object} options
 * @param {{ original?: Object, current: Object }[]} options.ownPorts - Each port as edited, beside its saved self.
 * @param {(nodeId: string) => string} [options.nameOf] - A node's name.
 * @returns {{ variable: string, portLabel: string, type: 'Sum'|'Multiply', factor: number|null, terms: Object[],
 *   issues: string[], pending: boolean, connected: boolean, linkedElsewhere: boolean }[]}
 */
export function multiportSummary(nodeId, edges, { ownPorts, nameOf = (id) => id }) {
  const entries = []
  const coupledPorts = edges.flatMap((edge) =>
    (edge.data?.couplings ?? []).flatMap(({ sourcePort, targetPort }) => [
      ...(edge.source === nodeId ? [sourcePort] : []),
      ...(edge.target === nodeId ? [targetPort] : []),
    ])
  )
  for (const { original, current } of ownPorts) {
    const portIssues = []
    const types = attempt(() => variableTypes(current), portIssues, spread(current))
    const pending =
      !original ||
      portIdentity(original) !== portIdentity(current) ||
      original.portType !== current.portType ||
      original.variables?.length !== current.variables?.length
    const portEntries = new Map() // variable index → entry
    types.forEach((type, i) => {
      const variable = current.variables[i]
      if ((type !== 'Sum' && type !== 'Multiply') || !variable) return
      const issues = [...portIssues]
      const factor = type === 'Multiply' ? attempt(() => multiplyFactor(current, i), issues, null) : null
      const linkedElsewhere = coupledPorts.some((port) => !samePort(original, port) && port.variables?.includes(variable))
      const entry = { variable, portLabel: portDisplayName(current), type, factor, terms: [], issues, pending, connected: false, linkedElsewhere }
      portEntries.set(i, entry)
      entries.push(entry)
    })
    if (pending || !portEntries.size) continue

    for (const edge of edges) {
      for (const { sourcePort, targetPort } of edge.data?.couplings ?? []) {
        const ends = [
          edge.source === nodeId && samePort(original, sourcePort) && [targetPort, edge.target],
          edge.target === nodeId && samePort(original, targetPort) && [sourcePort, edge.source],
        ].filter(Boolean)
        for (const [neighbourPort, neighbourId] of ends) {
          const neighbourIssues = []
          const neighbourTypes = attempt(() => variableTypes(neighbourPort), neighbourIssues, [])
          if (neighbourTypes.length && neighbourTypes.length !== types.length) {
            neighbourIssues.push(`Ports "${portDisplayName(current)}" and "${portDisplayName(neighbourPort)}" need the same number of variables to sum or multiply.`)
          }
          for (const [i, entry] of portEntries) {
            entry.issues.push(...neighbourIssues.filter((message) => !entry.issues.includes(message)))
            const variable = neighbourPort.variables?.[i]
            const neighbourType = neighbourTypes[i]
            if (!variable || !neighbourType) continue
            entry.connected = true
            if (neighbourType === entry.type) {
              const message = `"${entry.variable}" and "${variable}" are both ${entry.type} variables.`
              if (!entry.issues.includes(message)) entry.issues.push(message)
              continue
            }
            const term = { nodeId: neighbourId, nodeName: nameOf(neighbourId), edgeId: edge.id, portLabel: portDisplayName(neighbourPort), variable }
            if (entry.type === 'Sum') {
              const factor = neighbourType === 'Multiply' ? attempt(() => multiplyFactor(neighbourPort, i), entry.issues, null) : 1
              entry.terms.push({ ...term, factor, role: 'term' })
            } else {
              entry.terms.push({ ...term, factor: entry.factor, role: neighbourType === 'Sum' ? 'feedsSum' : 'scaled' })
            }
          }
        }
      }
    }
  }

  return mergeByVariable(entries)
}

/**
 * One entry per variable and type, as export writes one equation per variable however many of the node's ports
 * carry it: a hidden label port and the annotated port that took its place, or two Sum ports on one variable. Terms
 * and issues are pooled; the entry is connected if any port is, pending only if every port is, and linked elsewhere
 * only if none is connected and every port is.
 */
function mergeByVariable(entries) {
  const merged = new Map()
  for (const entry of entries) {
    const key = `${entry.type}\0${entry.variable}`
    const into = merged.get(key)
    if (!into) {
      merged.set(key, { ...entry, terms: [...entry.terms], issues: [...entry.issues] })
      continue
    }
    if (entry.portLabel && !into.portLabel.split(', ').includes(entry.portLabel)) {
      into.portLabel = into.portLabel ? `${into.portLabel}, ${entry.portLabel}` : entry.portLabel
    }
    into.terms.push(...entry.terms)
    into.issues.push(...entry.issues.filter((message) => !into.issues.includes(message)))
    into.factor ??= entry.factor
    into.pending &&= entry.pending
    into.connected ||= entry.connected
    into.linkedElsewhere &&= entry.linkedElsewhere
  }
  for (const entry of merged.values()) entry.linkedElsewhere &&= !entry.connected
  return [...merged.values()]
}

// ── Editing ─────────────────────────────────────────────────────────────────

const CYCLE = ['True', 'Sum', 'Multiply']

// Lenient, for the editors: a missing or unknown entry reads as None.
const spread = (port) =>
  unmixed(
    (port.variables ?? []).map(
      (_, i) => typeOf(Array.isArray(port.multiportType) ? port.multiportType[i] : port.multiportType) ?? 'None'
    )
  )
const factorAt = (port, i) => (Array.isArray(port.multiplyFactor) ? port.multiplyFactor[i] : port.multiplyFactor)
const factorsOf = (port) => (port.variables ?? []).map((_, i) => factorAt(port, i) ?? null)

/**
 * Stores per-variable types and factors, as one whole-port value wherever every variable agrees, unless the
 * port's config wrote its multi_port as a list (multiportList), which stays a list while it takes several
 * connections. A port with no Multiply variable keeps a whole-port factor.
 */
function setTypes(port, types, factors) {
  const whole = types.every((type) => type === types[0]) && (!port.multiportList || types[0] === 'None')
  port.multiportType = whole ? types[0] : types.map((type) => LIST_ENTRY[type])
  const used = factors.filter((_, i) => types[i] === 'Multiply')
  if (new Set(used).size > 1) {
    port.multiplyFactor = factors.map((factor, i) => (types[i] === 'Multiply' ? factor : null))
  } else if (used.length || Array.isArray(port.multiplyFactor)) {
    port.multiplyFactor = used.length ? used[0] : 1
  }
}

/**
 * Whether a port takes several connections, which its variables are then True, Sum or Multiply. An unknown string
 * counts as 'None', unlike isSingleConnection (utils/edges.js), which counts any value but 'None' as a multiport.
 */
export const isMultiport = (port) => Array.isArray(port.multiportType) || parseMultiport(port.multiportType) !== 'None'

/**
 * Makes a port take several connections, every variable True (a list of them on a multiportList port), or one,
 * every variable None.
 */
export function setMultiport(port, multiport) {
  const list = multiport && port.multiportList && port.variables?.length
  port.multiportType = list ? port.variables.map(() => LIST_ENTRY.True) : multiport ? 'True' : 'None'
}

/**
 * Whether a port can stop its connections coupling other ports (`only_one_port` in CA's module config): an
 * unannotated entrance or general port, the end of a coupling where CA reads the flag.
 */
export const canBeOnlyPort = (port) => !port.annotation && ['entrance_ports', 'general_ports'].includes(port.portType)

/** Sets or clears a port's `onlyOnePort`, leaving the key out when clear. */
export function setOnlyOnePort(port, only) {
  if (only) port.onlyOnePort = true
  else delete port.onlyOnePort
}

/** The multiport type a port variable's chip shows. */
export const variableMultiportType = (port, name) => spread(port)[port.variables.indexOf(name)] ?? 'None'

/** A port's Multiply variables, each of which needs a factor. */
export const multiplyVariables = (port) => port.variables.filter((name) => variableMultiportType(port, name) === 'Multiply')

/** The factor a Multiply variable is scaled by. */
export const variableFactor = (port, name) => factorAt(port, port.variables.indexOf(name))

/** Sets the factor one Multiply variable is scaled by. */
export function setVariableFactor(port, name, factor) {
  const factors = factorsOf(port)
  factors[port.variables.indexOf(name)] = factor
  setTypes(port, spread(port), factors)
}

/** Moves one variable of a multiport to its next type: True → Sum → Multiply → True. */
export function cycleMultiportType(port, name) {
  const i = port.variables.indexOf(name)
  const types = spread(port)
  const factors = factorsOf(port)
  types[i] = CYCLE[(CYCLE.indexOf(types[i]) + 1) % CYCLE.length]
  if (types[i] === 'Multiply') factors[i] = 1
  setTypes(port, types, factors)
}

/**
 * Sets a port's variables, each kept variable keeping its type and factor; an added one is True on a
 * multiport and None otherwise.
 *
 * @param {Object} port
 * @param {string[]} variables
 * @param {(name: string) => string} [previousName] - A variable's name before a rename.
 */
export function setPortVariables(port, variables, previousName = (name) => name) {
  const types = spread(port)
  const added = isMultiport(port) ? 'True' : 'None'
  const from = variables.map((name) => (port.variables ?? []).indexOf(previousName(name)))
  const factors = from.map((j) => (j < 0 ? null : (factorAt(port, j) ?? null)))
  port.variables = variables
  if (variables.length) setTypes(port, from.map((j) => (j < 0 ? added : types[j])), factors)
}

/**
 * Puts back a port's earlier variables (an undo). Each keeps the type and factor it has now, if it is
 * still on the port, and otherwise gets back its earlier ones.
 *
 * @param {Object} port
 * @param {Object} earlier - The port's earlier { variables, multiportType, multiplyFactor }.
 * @param {(name: string) => string} [currentName] - An earlier variable's name now, after a rename.
 */
export function restorePortVariables(port, earlier, currentName = (name) => name) {
  const now = { types: spread(port), factors: factorsOf(port) }
  const before = { types: spread(earlier), factors: factorsOf(earlier) }
  const from = earlier.variables.map((name) => port.variables.indexOf(currentName(name)))
  const types = from.map((j, i) => (j < 0 ? before.types[i] : now.types[j]))
  const factors = from.map((j, i) => (j < 0 ? before.factors[i] : now.factors[j]))
  const multiport = isMultiport(port)
  port.variables = earlier.variables
  if (!port.variables.length) return
  setTypes(port, multiport ? unmixed(types) : types.map(() => 'None'), factors)
}
