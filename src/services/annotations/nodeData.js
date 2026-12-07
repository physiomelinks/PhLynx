import { locationSource } from './locationSources.js'

/**
 * The annotation fields an instance node's data may carry, saved with the workspace as they are:
 * - annotationOverlay: { heldConstant }, PhLynx-only state, e.g. a reservoir whose summed flows are held at 0.
 * Edits record these keys with useNodeDataHistory's recordEdit.
 */
export const ANNOTATION_NODE_KEYS = ['annotationOverlay']

/**
 * Node data fields kept when a node is rebuilt from a snapshot: the annotation fields, and bioView, the
 * node's place and look in the physiological view (see services/bioView/roles.js).
 */
export const PRESERVED_NODE_KEYS = [...ANNOTATION_NODE_KEYS, 'bioView']

/**
 * The names of a node's variable rows: the variables its math has, which are all a side-car may give ports or
 * couplings to. Undefined for a node without rows, which is left unchecked.
 *
 * @param {Object} data - Node data.
 * @returns {Array<string>|undefined}
 */
export function variableNamesOf(data) {
  return Array.isArray(data?.variables) ? data.variables.map((row) => row.name) : undefined
}

/**
 * Whether a port names a variable its node's math lacks: a stale port, such as a mismatched sidecar gave before
 * ports were checked.
 *
 * @param {Object} port
 * @param {Array<string>} known - The node's variable names (see variableNamesOf).
 * @returns {boolean}
 */
export const hasUnknownVariable = (port, known) => (port.variables ?? []).some((name) => name && !known.includes(name))

/**
 * Copies node data for a pasted copy, keeping only the skin chosen in its bioView, since its place names nodes
 * the copy is not part of. The location source's other node keys are left off too, so a copy is unplaced.
 *
 * @param {Object} data - Node data.
 * @returns {Object}
 */
export function nodeDataForCopy(data) {
  const { bioView, ...rest } = data ?? {}
  for (const key of locationSource().nodeKeys ?? []) if (key !== 'bioView') delete rest[key]
  const kept = Object.fromEntries(Object.entries(bioView ?? {}).filter(([key]) => key === 'skin'))
  return Object.keys(kept).length ? { ...rest, bioView: kept } : rest
}

/**
 * Copies the preserved fields of one node's data onto another's, e.g. when a node is rebuilt from a snapshot: those
 * of PRESERVED_NODE_KEYS and the location source's node keys.
 *
 * @param {Object} data - The node data to fill.
 * @param {Object} from - The node data to copy them from.
 * @returns {Object} data, with the fields from has.
 */
export function withAnnotationData(data, from) {
  const keys = new Set([...PRESERVED_NODE_KEYS, ...(locationSource().nodeKeys ?? [])])
  for (const key of keys) if (from?.[key] !== undefined) data[key] = from[key]
  return data
}
