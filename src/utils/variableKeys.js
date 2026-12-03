/**
 * The keys PhLynx gives a variable across the workspace (an instance's variable, or a global constant, which every
 * instance using it shares), and the names libOpenCOR reports variables under.
 */

/**
 * The key of an instance's variable.
 *
 * @param {string} nodeId
 * @param {string} variableName
 * @returns {string} `<nodeId>::<variableName>`.
 */
export const variableKey = (nodeId, variableName) => `${nodeId}::${variableName}`

/**
 * The key of a global constant, which every instance using it shares.
 *
 * @param {string} name
 * @returns {string} `global::<name>`.
 */
export const globalKey = (name) => `global::${name}`

/**
 * Splits a name at its first '/', as libOpenCOR reports a variable, `component/variable`.
 *
 * @param {string} name
 * @returns {{component: string, variable: string}}
 */
export function splitReportedName(name) {
  const separator = name.indexOf('/')
  return { component: name.slice(0, separator), variable: name.slice(separator + 1) }
}
