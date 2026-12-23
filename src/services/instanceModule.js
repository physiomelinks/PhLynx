/**
 * The module an instance's data describes: its rows and ports as its module holds them.
 */
import { isAnnotatedPort } from '../utils/portIdentity'
import { detachReactivity } from '../utils/reactivity'
import { instanceConfigSource, newConfigRef } from './configOwnership'

/**
 * Gets a module's rows for a node's: their names and kinds, with the module's own values where it has the row.
 *
 * @param {Array} rows - The node's rows.
 * @param {Array} [moduleRows=rows] - The module's current rows, for their values.
 * @returns {Array}
 */
export function toModuleRows(rows, moduleRows = rows) {
  const previous = new Map(moduleRows.map((row) => [row.name, row]))
  return detachReactivity(
    rows.map(({ name, units, access, type }) => ({
      name,
      value: previous.get(name)?.value ?? null,
      units,
      access,
      type,
      data_reference: previous.get(name)?.data_reference ?? null,
    }))
  )
}

/**
 * Copies a node's ports for its module, without the ids the connection dialog gives them, which are each node's own,
 * and without its annotated ports, which each instance's side-car gives it.
 *
 * @param {Array} ports
 * @returns {Array}
 */
export function toModulePorts(ports) {
  return detachReactivity(ports ?? [])
    .filter((port) => !isAnnotatedPort(port))
    .map(({ _uid, ...port }) => port)
}

/**
 * Builds the module an instance is on from the instance, for a library that lacks it. It is the instance's own when its
 * ref is the one "Create new config" gives that instance. `isRebuilt` lets the module's real config replace it.
 *
 * @param {string} nodeId
 * @param {Object} data - The node's data.
 * @returns {Object}
 */
export function moduleOfInstance(nodeId, { name, moduleRef, mathRef, ports, variables }) {
  const isOwn = moduleRef === newConfigRef(moduleRef, name, () => false)
  return {
    moduleRef,
    mathRef,
    ports: toModulePorts(ports),
    variables: toModuleRows(variables ?? []),
    isRebuilt: true,
    ...(isOwn && { source: instanceConfigSource(nodeId) }),
  }
}
