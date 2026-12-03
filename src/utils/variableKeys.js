/**
 * The keys PhLynx gives a variable across the workspace: an instance's variable, or a global constant, which every
 * instance using it shares.
 */

/**
 * The key of an instance's variable.
 *
 * @param {string} nodeId
 * @param {string} variableName
 * @returns {string} `<nodeId>::<variableName>`.
 */
export const variableKey = (nodeId, variableName) => `${nodeId}::${variableName}`
