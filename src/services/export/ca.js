import JSZip from 'jszip'

import { notify } from '../../utils/notify'
import { parseModuleRef } from '../../utils/config'
import { ZIP_SMALLEST } from '../../utils/constants'
import { isEmpty } from '../../utils/variables'
import { fileSafeNamespace, namespaceOfModuleRef } from '../../utils/namespaces'
import { configSignature, librarySignatures, moduleConfigEntry } from '../moduleConfig'
import { resolveBoundaryValues, storeOptions, unitOptions, unsetMessage } from './boundaryValues'
import { configuredTypes, findConfigTypeClashes } from '../math/reconcileRows'
import { buildCaCellmlFiles, listNamed } from './caCellml'
import { modelParametersJson, parametersFileName, parametersJson } from '../../utils/parameters/write'
import { globalParameterName } from '../../utils/parameters/applyValues'
import { derivationsFiles } from '../../utils/parameters/derivations'
import { setAsUsedBy, setEntriesFromVariables } from '../../utils/parameters/instanceSet'
import { uniqueName } from '../../utils/identifiers'
import { deriveCaPorts } from './caPorts'

// The variable types the model's parameters file gives values for. CA needs one for every boundary condition, and
// uses it only while nothing is connected to it.
const PARAMETER_TYPES = new Set(['constant', 'boundary_condition'])
// Keys the model parameters file reserves, so no instance or parameter it lists may have one as its name.
const RESERVED_PARAMETER_NAMES = new Set(['global', 'value', 'schema_version'])
// The folder for CA's external_modules_dir, which reads every JSON file in it as a module config, so obs_data stays out.
const MODULES_DIR = 'modules'
// The folder, beside the module config that names them, the parameter sets the instances use are written to, each as
// `<ref>/<ref>_parameters.json`: where a config's default_parameterisation and a record's parameterisation are found.
const PARAMETERISATIONS_DIR = `${MODULES_DIR}/parameterisations`
// Joins the levels of a nested instance's path in CA's vessel names (heart/lv is heart__lv), so CA refuses an
// instance name with a level that contains it or begins or ends with '_'.
const CA_LEVEL_SEPARATOR = '__'

/**
 * Generates a zip blob for the Circulatory Autogen export. Components of one name in several groupings are renamed in
 * the export only, with a warning (buildCaCellmlFiles).
 * @param {string} fileName - The name for the exported files.
 * @param {Array} nodes - The array of nodes from Vue Flow.
 * @param {Array} edges - The array of edges from Vue Flow.
 * @param {Object} libraryStore - The Pinia builder store.
 * @param {ArrayBuffer|string|null} [obsData] - The workspace's obs_data.json, with its protocol, written as
 *   `<fileName>_obs_data.json` beside the config, as CA names it.
 * @param {Object} [options]
 * @param {(mathRef: string, paramRef: string) => Object|null} [options.getParameterSet] - Gives a loaded parameter
 *   set; each one an instance uses, chosen or its module's default, is written to
 *   `modules/parameterisations/<ref>/<ref>_parameters.json`.
 * @param {Map<string, 'annotation'|'label'>} [options.portChoices] - The port each variable both a label port and an
 *   annotation coupling use is written in (see findCaPortConflicts); the annotation port for any not given.
 * @param {Map<string, import('../../utils/parameters/derivations').Derivation>} [options.derivations] - The study's
 *   CellML derivations, written as `<fileName>_derivations.json` with their CellML; those whose instances or data
 *   the export lacks are left out.
 * @param {Map<string, Map>} [options.derivationParameters] - Their own parameters, by `<name>` or `<instance>/<name>`.
 * @returns {Promise<Blob>} A promise that resolves with the zip file blob.
 */
export async function generateExportZip(fileName, nodes, edges, libraryStore, obsData = null, options = {}) {
  const built = await buildCaExport(fileName, nodes, edges, libraryStore, { ...options, hasObsData: obsData != null })
  return zipExport(fileName, { ...built, obsData })
}

/**
 * Builds what the CA export writes, without zipping it: the module config, the module array's rows, the model's
 * parameters file, the parameter sets the instances use, and the CellML and units files. Warns as the export does.
 *
 * @param {string} fileName - The name for the exported files; the units file is `<fileName>_units.cellml`.
 * @param {Array} nodes
 * @param {Array} edges
 * @param {Object} libraryStore
 * @param {Object} [options] - `getParameterSet`, `portChoices`, `derivations` and `derivationParameters`, as for
 *   generateExportZip.
 * @param {boolean} [options.hasObsData] - Whether obs data goes with the export, for the derivations that read it.
 * @param {boolean} [options.forWorkflow] - Whether it goes into a CUFLynx workflow's module library, where each version
 *   keeps its subtype (assignSubtypes' `keepSubtypes`) and holds its own sets, so sets of one name don't clash.
 * @returns {Promise<{module_config: Object[], instance_array: Object[], parametersText: string,
 *   parameterFiles: Map<string, {mathRef: string, text: string}>, versionSets: Map<string, Map<string, string>>,
 *   cellmlFiles: Map<string, string>, derivationFiles: {text: string, files: Map<string, string>}|null}>}
 *   `versionSets` holds the sets each config's instances use, by `<type>:<subtype>` and then set ref.
 * @throws {Error} With findCaExportBlocker's reason, when there is one.
 */
export async function buildCaExport(
  fileName,
  nodes,
  edges,
  libraryStore,
  { getParameterSet, portChoices, derivations = new Map(), derivationParameters = new Map(), hasObsData = false, forWorkflow = false } = {}
) {
  const blocker = findCaExportBlocker(nodes, edges, libraryStore, { portChoices })
  if (blocker) throw new Error(blocker)

  const { ports } = deriveCaPorts(nodes, edges, { choices: portChoices })
  const globals = nodes
    .flatMap((node) => node.data.variables ?? [])
    .filter(({ name, type }) => type === 'global_constant' && libraryStore.globalVariables.has(name))
  const kept = exportedDerivations(derivations, {
    instances: new Set(nodes.map((node) => node.data.name)),
    globals: new Set(globals.map(({ name }) => name)),
    hasObsData,
  })
  warnDerivationsLeftOut(derivations, kept)
  const { configsByRef, instance_array, instanceParameters, parameterFiles } = collectInstances(nodes, edges, libraryStore, getParameterSet, ports, {
    derivationNames: new Set(kept.map(({ name }) => name)),
    forWorkflow,
  })

  warnMissingBoundaryValues(nodes, edges, libraryStore)
  warnConfigTypeClashes(nodes, libraryStore)
  const module_config = assignSubtypes(configsByRef, libraryStore, { keepSubtypes: forWorkflow })
  const versionSets = new Map()
  for (const configs of configsByRef.values()) {
    for (const { entry, sets } of configs.values()) versionSets.set(`${entry.module_type}:${entry.module_subtype}`, sets)
  }

  // The config's CellML, edits included; may rename component files so CA finds them.
  const { files: cellmlFiles, missingUnits, renamedComponents } = await buildCaCellmlFiles(fileName, module_config, libraryStore)
  warnCellmlChanges(renamedComponents, missingUnits)

  const keptNames = new Set(kept.map(({ name }) => name))
  const ownParameters = new Map([...derivationParameters].filter(([key]) => keptNames.has(key.split('/').pop())))
  const parametersText = modelParametersText(libraryStore, instanceParameters, module_config, ownParameters)
  const derivationFiles = kept.length ? derivationsFiles(kept, `${fileName}_derivations.json`) : null

  return { module_config, instance_array, parametersText, parameterFiles, versionSets, cellmlFiles, derivationFiles }
}

/**
 * The derivations the export can carry: those whose outputs name exported instances, whose parameter inputs name them
 * or exported global constants (`G` or `global/G`), and whose data inputs (`data_item`, `input_item`) have the obs
 * data to come from.
 *
 * @param {Map<string, import('../../utils/parameters/derivations').Derivation>} derivations
 * @param {{instances: Set<string>, globals: Set<string>, hasObsData: boolean}} exported - The names of the exported
 *   instances and global constants, and whether obs data goes with them.
 * @returns {import('../../utils/parameters/derivations').Derivation[]}
 */
export function exportedDerivations(derivations, { instances, globals, hasObsData }) {
  const hasInstance = (path) => typeof path === 'string' && instances.has(path.slice(0, path.lastIndexOf('/')))
  const hasParameter = (path) => hasInstance(path) || (typeof path === 'string' && globals.has(globalParameterName(path)))
  return [...derivations.values()].filter(({ entry }) => {
    const inputs = Object.values(entry.inputs ?? {})
    return (
      Object.values(entry.outputs).every(hasInstance) &&
      inputs.every((input) => (input.parameter === undefined ? hasObsData : hasParameter(input.parameter)))
    )
  })
}

/**
 * Warns of the derivations the export leaves out.
 *
 * @param {Map<string, import('../../utils/parameters/derivations').Derivation>} derivations
 * @param {import('../../utils/parameters/derivations').Derivation[]} kept
 */
function warnDerivationsLeftOut(derivations, kept) {
  const leftOut = [...derivations.values()].filter((derivation) => !kept.includes(derivation)).map(({ name }) => name)
  if (!leftOut.length) return
  notify.warning({
    title: 'Derivations Left Out',
    message: `The export lacks an instance, global constant or obs data that ${listNamed(leftOut)} ${leftOut.length === 1 ? 'uses' : 'use'}, so the parameters ${leftOut.length === 1 ? 'it sets' : 'they set'} are exported as plain values.`,
  })
}

/**
 * Names the instances an instance's edges come from and go to.
 *
 * @param {Object} node
 * @param {Array} edges
 * @param {Map<string, string>} nodeNameMap - Node names by id.
 * @returns {{ inp_instances: string[], out_instances: string[] }}
 */
function connectedInstances(node, edges, nodeNameMap) {
  const inp_instances = []
  const out_instances = []

  // Identify incoming and outgoing connections
  for (const edge of edges) {
    if (edge.target === node.id) {
      const sourceNodeName = nodeNameMap.get(edge.source)
      if (sourceNodeName) inp_instances.push(sourceNodeName)
    }
    if (edge.source === node.id) {
      const targetNodeName = nodeNameMap.get(edge.target)
      if (targetNodeName) out_instances.push(targetNodeName)
    }
  }
  return { inp_instances, out_instances }
}

/**
 * Makes each instance's row of the module array and config entry, and gathers its parameters and the parameter set it
 * uses.
 *
 * @param {Array} nodes
 * @param {Array} edges
 * @param {Object} libraryStore
 * @param {Function} [getParameterSet]
 * @param {Map<string, Array>} [derivedPorts] - The ports of instances coupled by annotations, by node id (see
 *   deriveCaPorts); any other instance's config has its own.
 * @param {Object} [options]
 * @param {Set<string>} [options.derivationNames] - The derivations exported.
 * @param {boolean} [options.forWorkflow] - Whether the configs' sets matter rather than `parameterFiles`: no warning of a
 *   set left out of those, and every config gets its default set (`default` when it names none) and each set its
 *   instances name, of the first such instance's values where none is stored, so a CUFLynx step can analyse it.
 * @returns {{ configsByRef: Map<string, Map<string, {entry: Object, rows: Object[]}>>, instance_array: Object[],
 *   instanceParameters: Map<string, Map>, parameterFiles: Map<string, {mathRef: string, text: string}> }}
 */
function collectInstances(nodes, edges, libraryStore, getParameterSet, derivedPorts = new Map(), { derivationNames = new Set(), forWorkflow = false } = {}) {
  // Node names by id, for quick lookup
  const nodeNameMap = new Map()
  for (const node of nodes) {
    nodeNameMap.set(node.id, node.data.name)
  }

  // Each node's config entry, by module ref and then by signature (the entry less its subtype).
  const configsByRef = new Map()
  const instance_array = []
  // Instance path -> its parameters, for `<fileName>_parameters.json`.
  const instanceParameters = new Map()
  // File name -> {mathRef, text}: the parameter sets the instances use.
  const parameterFiles = new Map()

  for (const node of nodes) {
    const { inp_instances, out_instances } = connectedInstances(node, edges, nodeNameMap)

    const { moduleType, moduleSubtype } = parseModuleRef(node.data.moduleRef)

    const moduleData = libraryStore.availableModules.get(node.data.moduleRef)
    if (!moduleData) {
      throw new Error(`Missing module definition '${node.data.moduleRef}' for node '${node.data.name}'`)
    }

    // An instance's own edits (ports, math, variable units or types) give it a config of its own.
    const ports = derivedPorts.get(node.id)
    const entry = moduleConfigEntry(ports ? { ...node.data, ports } : node.data, libraryStore)
    const signature = configSignature(entry)
    if (!configsByRef.has(node.data.moduleRef)) configsByRef.set(node.data.moduleRef, new Map())
    const configs = configsByRef.get(node.data.moduleRef)
    if (!configs.has(signature)) configs.set(signature, { entry, rows: [], sets: new Map() })

    // An instance seeded with a set other than its module's default names it.
    const parameterisation = node.data.parameterisation
    const defaultSet = configs.get(signature).entry.default_parameterisation
    const row = {
      name: node.data.name,
      module_type: moduleType,
      module_subtype: moduleSubtype,
      inp_instances,
      out_instances,
      ...(parameterisation && parameterisation !== defaultSet && { parameterisation }),
      ...node.data.recordExtras,
    }
    configs.get(signature).rows.push(row)
    instance_array.push(row)
    const set = addParameterFile(parameterFiles, node, parameterisation || defaultSet, getParameterSet, !forWorkflow)
    const { sets, entry: configEntry } = configs.get(signature)
    if (set && !sets.has(set.ref)) sets.set(set.ref, parametersJson(setFittedTo(set, configEntry)))
    if (forWorkflow) {
      // Every version gets its default set, and an instance its named one, of the instance's values where none is stored.
      configEntry.default_parameterisation ??= 'default'
      const ownValues = () => parametersJson(setFittedTo(setEntriesFromVariables(node.data.variables), configEntry))
      for (const ref of new Set([configEntry.default_parameterisation, parameterisation].filter(Boolean))) {
        if (!sets.has(ref)) sets.set(ref, ownValues())
      }
    }
    const params = nodeParameters(node, parameterisation || defaultSet, getParameterSet, derivationNames)
    if (params.size) instanceParameters.set(node.data.name, params)
  }
  return { configsByRef, instance_array, instanceParameters, parameterFiles }
}

/**
 * Warns of the components the export renamed and the units it left out.
 *
 * @param {Array<{file: string, from: string, to: string}>} renamedComponents
 * @param {string[]} missingUnits
 */
function warnCellmlChanges(renamedComponents, missingUnits) {
  if (renamedComponents.length) {
    notify.warning({
      title: 'Components Renamed',
      message: `CA finds components by name, so the export renames ${renamedComponents.map(({ file, from, to }) => `"${from}" in ${file} to "${to}"`).join(', ')}. The library keeps the original names.`,
    })
  }
  if (missingUnits.length) {
    notify.warning({
      title: 'Missing Units',
      message: `No library units file defines ${listNamed(missingUnits)}, so the exported units file leaves ${missingUnits.length === 1 ? 'it' : 'them'} out.`,
    })
  }
}

/**
 * Writes the model's parameters file: the global constants a module declares, as CA refuses a global no module has,
 * and each instance's parameters.
 *
 * @param {Object} libraryStore
 * @param {Map<string, Map>} instanceParameters
 * @param {Array<Object>} moduleConfig - The config entries.
 * @returns {string}
 */
function modelParametersText(libraryStore, instanceParameters, moduleConfig, derivations) {
  const declaredGlobals = new Set(
    moduleConfig.flatMap((entry) => entry.variables_and_units.filter((v) => v[3] === 'global_constant').map((v) => v[0]))
  )
  const globals = new Map(
    [...libraryStore.globalVariables].filter(([name]) => declaredGlobals.has(name)).map(([name, { value, units, data_reference }]) => [name, toParam(value, units, data_reference)])
  )
  return modelParametersJson({ globals, instances: instanceParameters, derivations })
}

/**
 * Puts the export's files in a zip.
 *
 * @param {string} fileName
 * @param {Object} files
 * @returns {Promise<Blob>}
 */
async function zipExport(
  fileName,
  { module_config, instance_array, parametersText, obsData, parameterFiles, cellmlFiles, derivationFiles }
) {
  const zip = new JSZip()
  zip.file(`${MODULES_DIR}/${fileName}_module_config.json`, JSON.stringify(module_config, null, 2))
  // At the root: CA reads every JSON file in modules/ as a config.
  zip.file(`${fileName}_module_array.json`, moduleArrayJson(instance_array))
  zip.file(parametersFileName(fileName), parametersText)
  if (obsData != null) zip.file(`${fileName}_obs_data.json`, obsData)
  if (derivationFiles) {
    // Beside the parameters file, as CA finds it; the CellML at the paths it names.
    zip.file(`${fileName}_derivations.json`, derivationFiles.text)
    for (const [path, text] of derivationFiles.files) zip.file(path, text)
  }
  for (const [ref, { text }] of parameterFiles) zip.file(`${PARAMETERISATIONS_DIR}/${ref}/${parametersFileName(ref)}`, text)
  for (const [name, text] of cellmlFiles) zip.file(`${MODULES_DIR}/${name}`, text)

  const zipBlob = await zip.generateAsync({ type: 'blob', ...ZIP_SMALLEST })

  return zipBlob
}

/**
 * Makes a model parameters file entry from a value, blank ones left to be filled.
 *
 * @param {*} value
 * @param {string} [units]
 * @param {string} [dataReference] - `phlynx` when blank.
 * @param {Object<string, string>} [extra]
 * @returns {import('../../utils/parameters/parse').Param}
 */
function toParam(value, units, dataReference, extra = {}) {
  return {
    value: isEmpty(value) ? null : String(value).trim(),
    units: units || '',
    data_reference: dataReference || 'phlynx',
    extra,
  }
}

/**
 * Gives an instance's constants and boundary conditions as model parameters file entries. An entry keeps the extra
 * keys (such as `sourced`) of the set the instance uses while its value is still that set's; one an exported
 * derivation sets is marked `origin: derived` with the derivation's name, as CA reads it.
 *
 * @param {Object} node
 * @param {string|null|undefined} paramRef - The set the instance uses.
 * @param {Function} [getParameterSet]
 * @param {Set<string>} [derivationNames] - The derivations exported.
 * @returns {Map<string, import('../../utils/parameters/parse').Param>}
 */
function nodeParameters(node, paramRef, getParameterSet, derivationNames = new Set()) {
  const set = paramRef ? getParameterSet?.(node.data.mathRef, paramRef) : null
  const params = new Map()
  for (const variable of node.data.variables || []) {
    if (!PARAMETER_TYPES.has(variable.type) || params.has(variable.name)) continue
    const param = toParam(variable.value, variable.units, variable.data_reference)
    const stored = set?.values?.get(variable.name)
    if (stored?.extra && stored.value === param.value) param.extra = { ...stored.extra }
    if (derivationNames.has(variable.derivation)) {
      param.extra = { ...param.extra, origin: 'derived', derivation: variable.derivation }
    }
    params.set(variable.name, param)
  }
  return params
}

/**
 * Lists the variables both a label port and an annotation coupling use, each of which the CA export writes in one of
 * the two ports, as the user chooses.
 *
 * @param {Array} nodes
 * @param {Array} edges
 * @returns {Array<import('./caPorts').CaPortConflict>} Each with the annotation port chosen.
 */
export function findCaPortConflicts(nodes, edges) {
  return deriveCaPorts(nodes, edges).conflicts
}

/**
 * Finds what stops the workspace being exported to CA, so it can be checked before asking where to save.
 *
 * @param {Array} nodes - The array of nodes from Vue Flow.
 * @param {Array} edges - The array of edges from Vue Flow.
 * @param {Object} libraryStore - The Pinia builder store.
 * @param {Object} [options]
 * @param {Map<string, 'annotation'|'label'>} [options.portChoices] - As generateExportZip's.
 * @returns {string|null} Why it can't be exported, or null when it can.
 */
export function findCaExportBlocker(nodes, edges, libraryStore, { portChoices } = {}) {
  const refused = refusedInstanceNames(nodes)
  if (refused.length) {
    return (
      `CA can't use the instance name${refused.length === 1 ? '' : 's'} ${listNamed(refused)}: a name may not contain ` +
      `"${CA_LEVEL_SEPARATOR}" nor begin or end with "_", as CA joins nested instance names with "${CA_LEVEL_SEPARATOR}". ` +
      `Rename ${refused.length === 1 ? 'it' : 'them'} and export again.`
    )
  }
  // Couplings made by annotations are written as named ports, where CA's pairing by port_type can carry them.
  const { problems, conflicts } = deriveCaPorts(nodes, edges, { choices: portChoices })
  if (problems.length) {
    const instead = conflicts.length
      ? 'Choose the other port for a variable in both a label port and an annotation port, or export CellML instead.'
      : 'Export CellML instead.'
    return `CA pairs ports by port_type, so the export can't write these couplings as PhLynx makes them: ${problems.join('; ')}. ${instead}`
  }
  // CA leaves a configured variable nothing sets undefined, so the model wouldn't build.
  const { unset } = resolveBoundaryValues(nodes, edges, libraryStore.getMathAnalysis, storeOptions(libraryStore))
  if (unset.length) return unsetMessage(unset)
  // CA would run the module's own equation for the store, so the export would hold the wrong math.
  const driven = drivenStoreLabels(nodes, edges, libraryStore)
  if (driven.length) return `Driving a CellDL store from a connection isn't supported in the CA export yet: ${driven.join(', ')}`
  const reserved = reservedNameLabels(nodes, libraryStore)
  return reserved.length
    ? `The CA parameters file reserves the names ${[...RESERVED_PARAMETER_NAMES].join(', ')}, so rename: ${reserved.join(', ')}`
    : null
}

/**
 * Lists the instances whose name CA can't make a vessel name of: a level of the path that contains '__' or begins or
 * ends with '_'.
 *
 * @param {Array} nodes
 * @returns {string[]}
 */
function refusedInstanceNames(nodes) {
  return nodes
    .map((node) => node.data.name)
    .filter((name) =>
      name.split('/').some((level) => level.includes(CA_LEVEL_SEPARATOR) || level.startsWith('_') || level.endsWith('_'))
    )
}

/**
 * Lists the instances, and the parameters the model parameters file would write, that have a name the file reserves.
 *
 * @param {Array} nodes
 * @param {Object} libraryStore
 * @returns {string[]} As `instance`, `instance.variable` or `global.name`.
 */
function reservedNameLabels(nodes, libraryStore) {
  const labels = []
  for (const node of nodes) {
    const name = node.data.name
    if (name.split('/').some((level) => RESERVED_PARAMETER_NAMES.has(level))) labels.push(name)
    for (const variable of node.data.variables || []) {
      if (PARAMETER_TYPES.has(variable.type) && RESERVED_PARAMETER_NAMES.has(variable.name)) labels.push(`${name}.${variable.name}`)
    }
  }
  for (const [name] of libraryStore.globalVariables ?? []) {
    if (RESERVED_PARAMETER_NAMES.has(name)) labels.push(`global.${name}`)
  }
  return labels
}

/**
 * Lists the CellDL stores a connection drives (see resolveBoundaryValues' `driven`), as `instance.variable`.
 *
 * @param {Array} nodes
 * @param {Array} edges
 * @param {Object} libraryStore
 * @returns {string[]}
 */
function drivenStoreLabels(nodes, edges, libraryStore) {
  if (!edges.some((edge) => edge.data?.couplings?.some((coupling) => coupling.drivesState))) return []
  const nodeNames = new Map(nodes.map((node) => [node.id, node.data.name]))
  const { driven } = resolveBoundaryValues(nodes, edges, libraryStore.getMathAnalysis, storeOptions(libraryStore))
  return [...driven].flatMap(([nodeId, states]) => [...states.keys()].map((name) => `${nodeNames.get(nodeId)}.${name}`))
}

/**
 * Warns about boundary conditions that nothing is connected to and that have no value, which CA leaves to be filled.
 *
 * @param {Array} nodes - The array of nodes from Vue Flow.
 * @param {Array} edges - The array of edges from Vue Flow.
 * @param {Object} libraryStore - Provides unitDefinitions.
 */
function warnMissingBoundaryValues(nodes, edges, libraryStore) {
  const nodeNames = new Map(nodes.map((node) => [node.id, node.data.name]))
  const missing = [...resolveBoundaryValues(nodes, edges, null, unitOptions(libraryStore)).missing].flatMap(([nodeId, names]) =>
    [...names].map((name) => `${nodeNames.get(nodeId)}.${name}`)
  )
  if (!missing.length) return

  const count = missing.length === 1 ? '1 boundary condition has' : `${missing.length} boundary conditions have`
  notify.warning({
    title: 'Missing Boundary Values',
    message: `${count} no value and nothing connected, so CA will ask for ${missing.length === 1 ? 'it' : 'them'}: ${listNamed(missing)}.`,
  })
}

/**
 * Warns about rows the math computes though the module config gives them a value type: they are exported as
 * `variable`, so their instances get a config of their own.
 *
 * @param {Array} nodes - The array of nodes from Vue Flow.
 * @param {Object} libraryStore - Provides availableModules.
 */
function warnConfigTypeClashes(nodes, libraryStore) {
  const clashes = nodes.flatMap((node) =>
    findConfigTypeClashes(node.data.variables, configuredTypes(libraryStore.availableModules.get(node.data.moduleRef))).map(
      ({ name, configType }) => `${node.data.name}.${name} (config: ${configType})`
    )
  )
  if (!clashes.length) return
  notify.warning({
    title: 'Computed Variables',
    message: `The math computes ${listNamed(clashes)}, so ${clashes.length === 1 ? 'it is' : 'they are'} exported as variable, with a config of ${clashes.length === 1 ? 'its' : 'their'} own.`,
  })
}

/**
 * A set with only the values a config's variables take, and only the globals it makes global constants, as CA reads
 * a version's parameterisation against its config; one made for the math before an edit can name others.
 *
 * @param {{globals: Map, values: Map}} set
 * @param {{variables_and_units?: Array<Array>}} entry - The config entry.
 * @returns {Object} The set, fitted.
 */
function setFittedTo(set, entry) {
  const rows = entry.variables_and_units ?? []
  const globals = new Set(rows.filter((row) => row[3] === 'global_constant').map((row) => row[0]))
  const locals = new Set(rows.filter((row) => row[3] !== 'global_constant').map((row) => row[0]))
  return {
    ...set,
    globals: new Map([...set.globals].filter(([name]) => globals.has(name))),
    values: new Map([...set.values].filter(([name]) => locals.has(name))),
  }
}

/**
 * Adds the parameter set an instance uses to the files to write, once per ref; a set the instance made holds its
 * current values, blank ones written as EMPTY_MUST_BE_FILLED. CA finds a set by its ref alone, so a
 * second math's set of the same ref is left out, with a warning.
 *
 * @param {Map<string, {mathRef: string, text: string}>} parameterFiles - Added to, by set ref.
 * @param {Object} node
 * @param {string|null|undefined} paramRef
 * @param {Function} [getParameterSet]
 * @param {boolean} [warnClash=true] - Whether to warn when the set is left out.
 * @returns {Object|null} The set, as the instance uses it; null when it has none.
 */
function addParameterFile(parameterFiles, node, paramRef, getParameterSet, warnClash = true) {
  const stored = paramRef && getParameterSet?.(node.data.mathRef, paramRef)
  if (!stored) return null
  // A set an instance made is written as that instance's values are now.
  const set = setAsUsedBy(stored, node)
  const written = parameterFiles.get(set.ref)
  if (!written) {
    parameterFiles.set(set.ref, { mathRef: node.data.mathRef, text: parametersJson(set) })
  } else if (warnClash && written.mathRef !== node.data.mathRef) {
    notify.warning({
      title: 'Parameter Set Not Exported',
      message: `${node.data.mathRef} and ${written.mathRef} each have a parameter set named "${set.ref}", and CA finds sets by name, so only the one for ${written.mathRef} is written.`,
    })
  }  return set
}

/**
 * Gives each module ref the subtype it is exported under: its own, unless another module ref exported has the same
 * type and subtype in another namespace, when a ref in a namespace gets `<subtype>_<namespace>`. CA has no
 * namespaces, so this keeps an export of one namespace's modules as it was, and tells several namespaces' apart only
 * where they clash.
 *
 * @param {Iterable<string>} moduleRefs
 * @returns {Map<string, string>} The subtype for each module ref.
 */
export function exportedSubtypes(moduleRefs) {
  const refs = [...new Set(moduleRefs)]
  const byName = new Map()
  for (const ref of refs) {
    const { moduleType, moduleSubtype } = parseModuleRef(ref)
    const name = `${moduleType}:${moduleSubtype}`
    byName.set(name, [...(byName.get(name) ?? []), ref])
  }
  const subtypes = new Map()
  for (const group of byName.values()) {
    for (const ref of group) {
      const { moduleSubtype } = parseModuleRef(ref)
      const namespace = namespaceOfModuleRef(ref)
      const qualified = `${moduleSubtype}_${fileSafeNamespace(namespace ?? '').replace(/-/g, '_')}`
      subtypes.set(ref, group.length > 1 && namespace ? qualified : moduleSubtype)
    }
  }
  return subtypes
}

/**
 * The signature of the config most of a module ref's instances have, the first of those tied.
 *
 * @param {Map<string, {rows: Array}>} configs - A module ref's configs, by signature.
 * @returns {string|undefined}
 */
function mostUsedSignature(configs) {
  let best
  for (const [signature, { rows }] of configs) if (!best || rows.length > configs.get(best).rows.length) best = signature
  return best
}

/**
 * Gives a module ref's configs their subtypes. A config an untouched instance would have keeps the module ref's
 * subtype (exportedSubtypes). Each other config gets `<subtype>_<first instance>`, made unique, and its instances'
 * rows name it, so an edited config never goes out under a ref that resolves to the library module. Warns, naming the
 * instances split out.
 *
 * @param {Map<string, Map<string, {entry: Object, rows: Array}>>} configsByRef - Configs by module ref, then signature.
 * @param {Object} libraryStore - The library, for `availableModules` and its math.
 * @param {Object} [options]
 * @param {boolean} [options.keepSubtypes] - Whether a ref none of whose configs is untouched keeps its subtype for the
 *   config most of its instances have, as when the export rewrites that version where it is.
 * @returns {Array<Object>} The config entries.
 */
function assignSubtypes(configsByRef, libraryStore, { keepSubtypes = false } = {}) {
  const subtypes = exportedSubtypes(configsByRef.keys())
  const qualified = [...subtypes].filter(([ref, subtype]) => parseModuleRef(ref).moduleSubtype !== subtype)
  if (qualified.length) {
    notify.warning({
      title: 'Module Subtypes Renamed',
      message: `Several namespaces have modules of the same type and subtype, which CA can't tell apart, so the export adds the namespace: ${listNamed(qualified.map(([ref, subtype]) => `${parseModuleRef(ref).moduleType}:${subtype}`))}. The library keeps the original names.`,
    })
  }
  const exportedName = (ref) => {
    const { moduleType, moduleSubtype } = parseModuleRef(ref)
    return `${moduleType}:${subtypes.get(ref) ?? moduleSubtype}`
  }
  const taken = new Set([...libraryStore.availableModules.keys(), ...configsByRef.keys()].map(exportedName))
  const entries = []
  const splitOut = []

  for (const [moduleRef, configs] of configsByRef) {
    const { moduleType } = parseModuleRef(moduleRef)
    const moduleSubtype = subtypes.get(moduleRef)
    const libraryModule = libraryStore.availableModules.get(moduleRef)
    const untouched = librarySignatures(libraryModule, libraryStore).find((signature) => configs.has(signature))
    const baseSignature = untouched ?? (keepSubtypes ? mostUsedSignature(configs) : undefined)

    for (const [signature, { entry, rows }] of configs) {
      entry.module_subtype = moduleSubtype
      for (const row of rows) row.module_subtype = moduleSubtype
      if (signature !== baseSignature) {
        const subtype = uniqueName(`${moduleSubtype}_${rows[0].name}`, (name) => taken.has(`${moduleType}:${name}`), {
          start: 2,
        })
        taken.add(`${moduleType}:${subtype}`)
        entry.module_subtype = subtype
        for (const row of rows) row.module_subtype = subtype
        splitOut.push(...rows.map((row) => `${row.name} (${subtype})`))
      }
      entries.push(entry)
    }
  }

  if (splitOut.length) {
    const one = splitOut.length === 1
    notify.warning({
      title: 'Instances Exported Separately',
      message: `${one ? '1 instance differs' : `${splitOut.length} instances differ`} from ${one ? 'its' : 'their'} library module in ports, math or variables, so the export gives ${one ? 'it its own module config' : 'them their own module configs'}: ${listNamed(splitOut)}.`,
    })
  }
  return entries
}

/**
 * Writes a value as Python's `json.dumps` does by default: `', '` and `': '` separators, non-ASCII escaped.
 * @param {unknown} value
 * @returns {string}
 */
export function pythonStyleJson(value) {
  if (Array.isArray(value)) return `[${value.map(pythonStyleJson).join(', ')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).map(([key, item]) => `${pythonStyleJson(key)}: ${pythonStyleJson(item)}`).join(', ')}}`
  }
  const text = JSON.stringify(value) ?? 'null'
  return text.replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/**
 * Writes module array records in CA's `dump_vessel_records` layout: one record per line inside a list.
 * @param {Object[]} records
 * @returns {string}
 */
export function moduleArrayJson(records) {
  if (records.length === 0) return '[]\n'
  return `[\n${records.map((record) => ` ${pythonStyleJson(record)}`).join(',\n')}\n]\n`
}
