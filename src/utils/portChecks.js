/**
 * Whether an instance's ports, as the instance editor edits them, are filled in enough to save.
 */

import { isAnnotatedPort, isNamedPort } from './portIdentity'
import { multiplyVariables, variableFactor } from './multiport'
import { isEmpty } from './variables'

/**
 * Checks whether a port has nothing filled in, so it can be dropped on save without losing work. An annotated
 * port is named by its annotation, so never blank.
 *
 * @param {Object} port
 * @returns {boolean}
 */
export function isBlankPort(port) {
  return !isNamedPort(port) && !port.variables?.length
}

/**
 * Checks whether a port is partly filled in: it has a label or variables, but not both.
 *
 * @param {Object} port
 * @returns {boolean}
 */
export function isIncompletePort(port) {
  return !isBlankPort(port) && (!isNamedPort(port) || !port.variables?.length)
}

/**
 * Checks whether a port has a Multiply variable with no factor entered.
 *
 * @param {Object} port
 * @returns {boolean}
 */
export function isMissingFactor(port) {
  return multiplyVariables(port).some((name) => isEmpty(variableFactor(port, name)))
}
/**
 * What incomplete ports still need: an unannotated port a label and a variable, an annotated one (a mirrored
 * copy) only its variable.
 *
 * @param {Array<Object>} ports - Incomplete ports.
 * @returns {string} Empty when there are none.
 */
export function describeIncompletePorts(ports) {
  const annotated = ports.filter(isAnnotatedPort).length
  const unannotated = ports.length - annotated
  const parts = []
  if (unannotated) {
    parts.push(`${unannotated} ${unannotated === 1 ? 'port needs' : 'ports need'} a label and at least one variable.`)
  }
  if (annotated) {
    parts.push(`${annotated} annotated ${annotated === 1 ? 'port needs' : 'ports need'} a variable.`)
  }
  return parts.join(' ')
}
