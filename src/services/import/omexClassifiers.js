/** PhLynx's simulation JSON: inputs, parameters, and the output's data and plots. */
const isSimulationJson = (parsed) =>
  Array.isArray(parsed.input) &&
  Array.isArray(parsed.parameters) &&
  typeof parsed.output === 'object' &&
  Array.isArray(parsed.output?.data) &&
  Array.isArray(parsed.output?.plots)

// Tells a Circulatory Autogen module config file, an array of entries with the module config fields.
const isModuleConfig = (parsed) => {
  if (!Array.isArray(parsed) || parsed.length === 0) return false
  const firstEntry = parsed[0]
  return Boolean(
    firstEntry &&
      typeof firstEntry === 'object' &&
      'entrance_ports' in firstEntry &&
      'exit_ports' in firstEntry &&
      'general_ports' in firstEntry &&
      'module_subtype' in firstEntry &&
      'module_type' in firstEntry &&
      'module_format' in firstEntry &&
      'component_file' in firstEntry &&
      'component_type' in firstEntry
  )
}

/**
 * Checks a dotted version number against a minimum, part by part. Not semver's: a snapshot's version may have more
 * or fewer than three parts, or leading zeros, which semver refuses.
 *
 * @param {string} version - e.g. '1.1.0'.
 * @param {string} minimum - e.g. '1.0.0'.
 * @returns {boolean} False when `version` isn't a dotted number.
 */
function isAtLeastVersion(version, minimum) {
  if (!/^\d+(\.\d+)*$/.test(version)) return false
  const parts = version.split('.').map(Number)
  const minimumParts = minimum.split('.').map(Number)
  for (let i = 0; i < Math.max(parts.length, minimumParts.length); i++) {
    const difference = (parts[i] ?? 0) - (minimumParts[i] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return true
}

/** A flow snapshot PhLynx wrote, at version 1.0.0 or later. */
const isPhlynxFlowSnapshot = (parsed) =>
  Array.isArray(parsed.nodeData) &&
  Array.isArray(parsed.edges) &&
  typeof parsed.id === 'string' &&
  typeof parsed.version === 'string' &&
  parsed.id === 'phlynx-flow-snapshot' &&
  isAtLeastVersion(parsed.version, '1.0.0')

/** A CUFLynx study manifest (`<study>_cuflynx_study.json`): an object naming the study and its model. */
const isCuflynxStudy = (parsed) => typeof parsed.study_name === 'string' && typeof parsed.model === 'string'

/**
 * Tells what a JSON entry of an OMEX archive is, from its parsed value.
 *
 * @param {*} parsed - The entry's JSON, parsed.
 * @returns {'flowSnapshot'|'simulationJson'|'moduleConfig'|'study'|null} Null for any other JSON.
 */
export function classifyJsonEntry(parsed) {
  if (!parsed || typeof parsed !== 'object') return null
  if (isPhlynxFlowSnapshot(parsed)) return 'flowSnapshot'
  if (isSimulationJson(parsed)) return 'simulationJson'
  if (isModuleConfig(parsed)) return 'moduleConfig'
  if (isCuflynxStudy(parsed)) return 'study'
  return null
}
