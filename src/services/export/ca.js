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
import { setAsUsedBy } from '../../utils/parameters/instanceSet'
import { uniqueName } from '../../utils/identifiers'
import { connectionLabel, nodeNamesById } from '../../utils/nodes'
import { resolvePortCouplings, sharedLabels, singleConnectionConflicts, slotOrderedEdges } from '../../utils/edges'
import { deriveCaPorts } from './caPorts'
import { isAnnotatedCoupling, isAnnotatedPort } from '../../utils/portIdentity'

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
 *   set; each one an instance uses, chosen or its module's default, is written to `parameters/`.
 * @param {Map<string, 'annotation'|'label'>} [options.portChoices] - The port each variable both a label port and an
 *   annotation coupling use is written in (see findCaPortConflicts); the annotation port for any not given.
 * @returns {Promise<Blob>} A promise that resolves with the zip file blob.
 */
export async function generateExportZip(fileName, nodes, edges, libraryStore, obsData = null, { getParameterSet, portChoices } = {}) {
  const blocker = findCaExportBlocker(nodes, edges, libraryStore, { portChoices })
  if (blocker) throw new Error(blocker)

  const { ports } = deriveCaPorts(nodes, edges, { choices: portChoices })
  const { configsByRef, instance_array, instanceParameters, parameterFiles } = collectInstances(nodes, edges, libraryStore, getParameterSet, ports)

  warnMissingBoundaryValues(nodes, edges, libraryStore)
  warnConfigTypeClashes(nodes, libraryStore)
  const module_config = assignSubtypes(configsByRef, libraryStore)

  // The config's CellML, edits included; may rename component files so CA finds them.
  const { files: cellmlFiles, missingUnits, renamedComponents } = await buildCaCellmlFiles(fileName, module_config, libraryStore)
  warnCellmlChanges(renamedComponents, missingUnits)

  const parametersText = modelParametersText(libraryStore, instanceParameters, module_config)

  return zipExport(fileName, { module_config, instance_array, parametersText, obsData, parameterFiles, cellmlFiles })
}

/**
 * Names the instances an instance's edges come from and go to, listed so CA gives each connection the slots its
 * couplings use (see slotOrderedEdges).
 *
 * @param {Object} node
 * @param {Array} edges
 * @param {Map<string, string>} nodeNameMap - Node names by id.
 * @param {Map<Object, string[]>} portTypes - From limitedPortTypes.
 * @returns {{ inp_instances: Array<string|Object>, out_instances: Array<string|Object> }} Names, or for an edge with
 *   port types `{name, port_types}`.
 */
function connectedInstances(node, edges, nodeNameMap, portTypes) {
  const ends = (role, other) =>
    slotOrderedEdges(edges.filter((edge) => edge[role] === node.id && nodeNameMap.get(edge[other])), node.data.ports ?? [], role)
      .map((edge) => {
        const name = nodeNameMap.get(edge[other])
        return portTypes.has(edge) ? { name, port_types: portTypes.get(edge) } : name
      })
  return { inp_instances: ends('target', 'source'), out_instances: ends('source', 'target') }
}

/**
 * The port types of the connections that must name them: those where CA, given a plain name, would also couple a port
 * type PhLynx leaves out. The others stay plain names, which every version of CA reads.
 *
 * @param {Array} nodes
 * @param {Array} edges
 * @param {Map<string, Array>} derivedPorts - From deriveCaPorts.
 * @returns {Map<Object, string[]>} The port types each such edge couples.
 */
function limitedPortTypes(nodes, edges, derivedPorts) {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const ownLabels = new Set(nodes.flatMap((node) => (node.data.ports ?? []).filter((port) => !isAnnotatedPort(port)).map((port) => port.label)))
  const exported = (id) => derivedPorts.get(id) ?? nodeById.get(id).data.ports ?? []
  const limited = new Map()
  for (const edge of edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue
    // CA joins two instances once, so edges between the same two name the same types.
    const stored = edges
      .filter((other) => other.source === edge.source && other.target === edge.target)
      .flatMap((other) => other.data?.couplings ?? [])
    const coupled = new Set(stored.filter((coupling) => !isAnnotatedCoupling(coupling)).map(({ sourcePort }) => sourcePort.label))
    // A label no instance has is an annotation group's (see deriveCaPorts), always coupled.
    const isCoupled = (label) => coupled.has(label) || !ownLabels.has(label)
    const [sourcePorts, targetPorts] = [exported(edge.source), exported(edge.target)]
    if (resolvePortCouplings(sourcePorts, targetPorts, { stored }).every(({ sourcePort }) => isCoupled(sourcePort.label))) continue
    const types = sharedLabels(sourcePorts, targetPorts).filter(isCoupled)
    if (types.length) limited.set(edge, types)
  }
  return limited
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
 * @returns {{ configsByRef: Map<string, Map<string, {entry: Object, rows: Object[]}>>, instance_array: Object[],
 *   instanceParameters: Map<string, Map>, parameterFiles: Map<string, {mathRef: string, text: string}> }}
 */
function collectInstances(nodes, edges, libraryStore, getParameterSet, derivedPorts = new Map()) {
  // Node names by id, for quick lookup
  const nodeNameMap = new Map()
  for (const node of nodes) {
    nodeNameMap.set(node.id, node.data.name)
  }

  // Each node's config entry, by module ref and then by signature (the entry less its subtype).
  const configsByRef = new Map()
  const portTypes = limitedPortTypes(nodes, edges, derivedPorts)
  const instance_array = []
  // Instance path -> its parameters, for `<fileName>_parameters.json`.
  const instanceParameters = new Map()
  // File name -> {mathRef, text}: the parameter sets the instances use.
  const parameterFiles = new Map()

  for (const node of nodes) {
    const { inp_instances, out_instances } = connectedInstances(node, edges, nodeNameMap, portTypes)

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
    if (!configs.has(signature)) configs.set(signature, { entry, rows: [] })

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
    }
    configs.get(signature).rows.push(row)
    instance_array.push(row)
    addParameterFile(parameterFiles, node, parameterisation || defaultSet, getParameterSet)
    const params = nodeParameters(node, parameterisation || defaultSet, getParameterSet)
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
function modelParametersText(libraryStore, instanceParameters, moduleConfig) {
  const declaredGlobals = new Set(
    moduleConfig.flatMap((entry) => entry.variables_and_units.filter((v) => v[3] === 'global_constant').map((v) => v[0]))
  )
  const globals = new Map(
    [...libraryStore.globalVariables].filter(([name]) => declaredGlobals.has(name)).map(([name, { value, units, data_reference }]) => [name, toParam(value, units, data_reference)])
  )
  return modelParametersJson({ globals, instances: instanceParameters })
}

/**
 * Puts the export's files in a zip.
 *
 * @param {string} fileName
 * @param {Object} files
 * @returns {Promise<Blob>}
 */
async function zipExport(fileName, { module_config, instance_array, parametersText, obsData, parameterFiles, cellmlFiles }) {
  const zip = new JSZip()
  zip.file(`${MODULES_DIR}/${fileName}_module_config.json`, JSON.stringify(module_config, null, 2))
  // At the root: CA reads every JSON file in modules/ as a config.
  zip.file(`${fileName}_module_array.json`, moduleArrayJson(instance_array))
  zip.file(parametersFileName(fileName), parametersText)
  if (obsData != null) zip.file(`${fileName}_obs_data.json`, obsData)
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
 * keys (such as `sourced`) of the set the instance uses while its value is still that set's.
 *
 * @param {Object} node
 * @param {string|null|undefined} paramRef - The set the instance uses.
 * @param {Function} [getParameterSet]
 * @returns {Map<string, import('../../utils/parameters/parse').Param>}
 */
function nodeParameters(node, paramRef, getParameterSet) {
  const set = paramRef ? getParameterSet?.(node.data.mathRef, paramRef) : null
  const params = new Map()
  for (const variable of node.data.variables || []) {
    if (!PARAMETER_TYPES.has(variable.type) || params.has(variable.name)) continue
    const param = toParam(variable.value, variable.units, variable.data_reference)
    const stored = set?.values?.get(variable.name)
    if (stored?.extra && stored.value === param.value) param.extra = { ...stored.extra }
    params.set(variable.name, param)
  }
  return params
}

/**
 * The edges that pass a test, as 'source → target' names.
 *
 * @param {Array} nodes
 * @param {Array} edges
 * @param {(edge: Object) => boolean} keep
 * @returns {string[]}
 */
function namedEdges(nodes, edges, keep) {
  const names = nodeNamesById(nodes)
  return edges.filter(keep).map((edge) => connectionLabel(edge, names))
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
  // CA pairs an uncoupled edge's ports itself, or stops when they share no label.
  const uncoupled = namedEdges(nodes, edges, (edge) => !edge.data?.couplings?.length)
  if (uncoupled.length) {
    return `Connections that couple no ports: ${listNamed(uncoupled)}. Pair their ports in the connection dialog or remove them.`
  }
  const reused = singleConnectionConflicts(nodes, edges)
  if (reused.length) return reused.join(' ')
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
 * Adds the parameter set an instance uses to the files to write, once per ref; a set the instance made holds its
 * current values, blank ones written as EMPTY_MUST_BE_FILLED. CA finds a set by its ref alone, so a
 * second math's set of the same ref is left out, with a warning.
 *
 * @param {Map<string, {mathRef: string, text: string}>} parameterFiles - Added to, by set ref.
 * @param {Object} node
 * @param {string|null|undefined} paramRef
 * @param {Function} [getParameterSet]
 */
function addParameterFile(parameterFiles, node, paramRef, getParameterSet) {
  const stored = paramRef && getParameterSet?.(node.data.mathRef, paramRef)
  if (!stored) return
  // A set an instance made is written as that instance's values are now.
  const set = setAsUsedBy(stored, node)
  const written = parameterFiles.get(set.ref)
  if (!written) {
    parameterFiles.set(set.ref, { mathRef: node.data.mathRef, text: parametersJson(set) })
  } else if (written.mathRef !== node.data.mathRef) {
    notify.warning({
      title: 'Parameter Set Not Exported',
      message: `${node.data.mathRef} and ${written.mathRef} each have a parameter set named "${set.ref}", and CA finds sets by name, so only the one for ${written.mathRef} is written.`,
    })
  }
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
 * Gives a module ref's configs their subtypes. A config an untouched instance would have keeps the module ref's
 * subtype (exportedSubtypes). Each other config gets `<subtype>_<first instance>`, made unique, and its instances'
 * rows name it, so an edited config never goes out under a ref that resolves to the library module. Warns, naming the
 * instances split out.
 *
 * @param {Map<string, Map<string, {entry: Object, rows: Array}>>} configsByRef - Configs by module ref, then signature.
 * @param {Object} libraryStore - The library, for `availableModules` and its math.
 * @returns {Array<Object>} The config entries.
 */
function assignSubtypes(configsByRef, libraryStore) {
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
    const baseSignature = librarySignatures(libraryModule, libraryStore).find((signature) => configs.has(signature))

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
