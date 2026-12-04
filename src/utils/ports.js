import { TARGET_COMPATIBLE } from './constants'
import { annotatedCompatible, annotationsAgree, placesOf } from '../services/annotations/couple'
import { isAnnotatedPort } from './portIdentity'

export {
  activePorts,
  findPort,
  isAnnotatedPort,
  isHiddenPort,
  isMirroredPort,
  isNamedPort,
  portDisplayName,
  portIdentity,
  portRef,
  samePort,
} from './portIdentity'

/**
 * The port types an annotated source port may couple to: those of TARGET_COMPATIBLE, and also a general port to an
 * exit port and an entrance port to a general one, which the annotation matcher uses (see portsForCouplings). CA,
 * which pairs ports by label alone, never sees these couplings: its export refuses annotated ones.
 */
const ANNOTATED_TARGET_COMPATIBLE = {
  ...TARGET_COMPATIBLE,
  entrance_ports: new Set(['general_ports']),
  general_ports: new Set([...TARGET_COMPATIBLE.general_ports, 'exit_ports']),
}

/**
 * Whether a port of one type may couple to a port of another, in the edge's direction.
 *
 * @param {string} srcType - The source port's portType.
 * @param {string} tgtType - The target port's portType.
 * @param {boolean} [annotated] - Whether the coupling is between annotated ports.
 * @returns {boolean}
 */
export function isCompatible(srcType, tgtType, annotated = false) {
  return (annotated ? ANNOTATED_TARGET_COMPATIBLE : TARGET_COMPATIBLE)[srcType]?.has(tgtType) ?? false
}

/**
 * Whether a source port may couple to a target port. Unannotated ports couple by equal, non-empty label;
 * annotated ports by their annotations, at their nodes' places (see services/annotations/couple.js); an annotated
 * port never couples to an unannotated one.
 *
 * @param {Object} sourcePort
 * @param {Object} sourceNode
 * @param {Object} targetPort
 * @param {Object} targetNode
 * @param {Object} [context] - From buildCouplingContext; without it annotated ports never couple.
 * @returns {boolean}
 */
export function canCouple(sourcePort, sourceNode, targetPort, targetNode, context) {
  if (!sourcePort || !targetPort) return false
  const annotated = [isAnnotatedPort(sourcePort), isAnnotatedPort(targetPort)]
  if (!isCompatible(sourcePort.portType, targetPort.portType, annotated[0] || annotated[1])) return false
  if (annotated[0] !== annotated[1]) return false
  if (annotated[0]) return !!context && annotatedCompatible(sourcePort, sourceNode, targetPort, targetNode, context)
  return !!sourcePort.label?.trim() && sourcePort.label === targetPort.label
}

/**
 * Whether a coupling an edge already holds still couples once its ports' annotations change: canCouple where both
 * nodes are placed, else the same property and species in complementary roles, since their places can't be told.
 *
 * @param {Object} sourcePort
 * @param {Object} sourceNode
 * @param {Object} targetPort
 * @param {Object} targetNode
 * @param {Object} context - From buildCouplingContext.
 * @returns {boolean}
 */
export function canKeepCoupling(sourcePort, sourceNode, targetPort, targetNode, context) {
  if (canCouple(sourcePort, sourceNode, targetPort, targetNode, context)) return true
  if (!sourcePort || !targetPort || !isCompatible(sourcePort.portType, targetPort.portType, true)) return false
  if (!isAnnotatedPort(sourcePort) || !isAnnotatedPort(targetPort)) return false
  const isPlaced = placesOf(sourceNode, context).length > 0 && placesOf(targetNode, context).length > 0
  return !isPlaced && annotationsAgree(sourcePort, sourceNode, targetPort, targetNode, context)
}
