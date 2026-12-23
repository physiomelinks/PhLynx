/**
 * Reads a CUFLynx study archive: its manifest (`<study>_cuflynx_study.json`) names the model and the workflow, whose
 * `target` names the module array and the model's parameters; the manifest's `system.parameters`, when the archive holds
 * it, names the values sent with the study, which replace the workflow's. Each module sits in the module library layout, a folder
 * (`modules/<category>/<type>/versions/<subtype>/`) holding its config, its CellML and units, and its parameterisations
 * (`parameterisations/<ref>/<ref>_parameters.json`).
 */
import { normalisePath } from './cellmlImports'
import { moduleArrayRows } from '../../utils/import'
import { parseParametersJson } from '../../utils/parameters/parse'
import { parseDerivationsJson } from '../../utils/parameters/derivations'
import { fileKeyOf, moduleRefOf, sanitiseNamespace } from '../../utils/namespaces'
import { toParamSet } from '../../stores/defaultParametersStore'

// CA's default module library, relative to the workflow, when the workflow names none.
const DEFAULT_LIBRARY = 'modules'

/** The folder of an archive location, with its trailing '/', or '' at the top. */
export const folderOf = (location) => (location.includes('/') ? location.slice(0, location.lastIndexOf('/') + 1) : '')

/** Resolves a path a file names against the file's folder. */
const resolveFrom = (location, path) => normalisePath(folderOf(location) + path) ?? path

/**
 * The archive location of the model a study manifest names.
 *
 * @param {{model: string}} study - The parsed manifest.
 * @param {string} studyLocation
 * @returns {string}
 */
export const studyModelLocation = (study, studyLocation) => resolveFrom(studyLocation, study.model)

/**
 * Whether a workflow's target is a module array, rather than a model file or a library module. A target that names both
 * is a model file.
 *
 * @param {{module_array?: string, cellml_model_path?: string, external_model_path?: string}} [target]
 * @returns {boolean}
 */
export const isModuleArrayTarget = (target) =>
  typeof target?.module_array === 'string' && !target.cellml_model_path && !target.external_model_path

/**
 * The parameters file of a module array target, as CA finds it.
 *
 * @param {{module_array: string, parameters?: string}} target
 * @returns {string} The one it names, else `<prefix>_parameters.json` beside its array, relative to the workflow.
 */
export const targetParametersPath = ({ module_array, parameters }) =>
  parameters || `${module_array.replace(/_(module|vessel)_array\.(csv|json)$|\.[^./]+$/, '')}_parameters.json`

/**
 * The archive folders of a workflow's module libraries, which CA searches recursively.
 *
 * @param {{module_library_dirs?: string|string[]}} workflow
 * @param {string} workflowFolder - The workflow's folder, with its trailing '/', or '' at the top.
 * @returns {string[]} Each with its trailing '/', or '' for the whole archive.
 */
export const libraryFoldersOf = (workflow, workflowFolder) =>
  [workflow.module_library_dirs ?? DEFAULT_LIBRARY]
    .flat()
    .map((dir) => normalisePath(`${workflowFolder}${dir}`))
    .filter((folder) => folder !== null)
    .map((folder) => (folder ? `${folder}/` : ''))

/**
 * Where the CellML files a study's workflow runs are in the archive.
 *
 * @param {import('jszip')} archive
 * @param {{workflow?: string}} study - The parsed manifest.
 * @param {string} studyLocation
 * @returns {Promise<{model: string|null, libraryFolders: string[]}>} The plain CellML model it targets, or the module
 *   libraries when it targets a module array. Neither when it can't be read (readArchiveStudy reports that).
 */
export async function studyWorkflowCellml(archive, study, studyLocation) {
  const none = { model: null, libraryFolders: [] }
  if (!study.workflow) return none
  const workflowLocation = resolveFrom(studyLocation, study.workflow)
  try {
    const workflow = JSON.parse(await readText(archive, workflowLocation))
    if (isModuleArrayTarget(workflow.target)) {
      return { ...none, libraryFolders: libraryFoldersOf(workflow, folderOf(workflowLocation)) }
    }
    const path = workflow.target?.cellml_model_path
    return path ? { ...none, model: resolveFrom(workflowLocation, path) } : none
  } catch {
    return none
  }
}

async function readText(archive, location) {
  const file = archive.file(location)
  if (!file) throw new Error(`The study names ${location}, which the archive doesn't hold.`)
  return file.async('string')
}

/** The archive's files directly in a folder whose names match a pattern. */
const filesIn = (archive, folder, pattern) =>
  archive.file(new RegExp(`^${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${pattern}$`)).map((file) => file.name)

/** The parameters file the manifest's `system` block names, if the archive holds it (a warning if not). */
function studyParametersLocation(archive, study, studyLocation, warnings) {
  const named = study.system?.parameters
  if (!named) return null
  const location = resolveFrom(studyLocation, named)
  if (archive.file(location)) return location
  warnings.push(`The study names ${location} for its parameters, which the archive doesn't hold: using the workflow's.`)
  return null
}

/**
 * Reads a study: its module array, the model's parameters (the manifest's, else the workflow target's), and each module
 * folder's config, CellML and parameterisations, keyed in the study's namespace. A study that names no workflow, or
 * one whose target is a model file (CellML or external), has no module array: it is its model alone, so null.
 *
 * @param {import('jszip')} archive
 * @param {string} studyLocation
 * @param {string[]} configLocations - The archive's module configs.
 * @returns {Promise<{namespace: string, instances: Object[], parameters: Object|null, parametersName: string|null,
 *   modules: Array<{configKey: string, entries: Object[], cellmls: Array<{key: string, text: string}>,
 *   parameterSets: Array<{location: string, file: Object}>}>, warnings: string[]}|null>}
 * @throws {Error} When the archive lacks a file the study names, or the workflow's target is neither a module array nor a model file.
 */
export async function readArchiveStudy(archive, studyLocation, configLocations) {
  const study = JSON.parse(await readText(archive, studyLocation))
  if (!study.workflow) return null
  const workflowLocation = resolveFrom(studyLocation, study.workflow)
  const target = JSON.parse(await readText(archive, workflowLocation)).target ?? {}
  if (target.cellml_model_path || target.external_model_path) return null
  if (!isModuleArrayTarget(target)) throw new Error(`${workflowLocation} names no target module array.`)

  const instances = moduleArrayRows(JSON.parse(await readText(archive, resolveFrom(workflowLocation, target.module_array))))
  const warnings = []
  const targetParametersLocation = resolveFrom(workflowLocation, targetParametersPath(target))
  const parametersLocation =
    studyParametersLocation(archive, study, studyLocation, warnings) ??
    (target.parameters || archive.file(targetParametersLocation) ? targetParametersLocation : null)
  const parameters = parametersLocation
    ? await parseParametersJson(await readText(archive, parametersLocation), parametersLocation)
    : null
  const derivations = await readStudyDerivations(archive, parametersLocation, warnings)

  const namespace = sanitiseNamespace(study.study_name) || 'study'
  const modules = []
  for (const configLocation of configLocations) {
    const folder = folderOf(configLocation)
    const cellmls = []
    for (const location of filesIn(archive, folder, '[^/]+\\.cellml')) {
      cellmls.push({ key: fileKeyOf(namespace, location), text: await readText(archive, location) })
    }
    const parameterSets = []
    for (const location of filesIn(archive, folder, 'parameterisations/[^/]+/[^/]+_parameters\\.json')) {
      try {
        const file = await parseParametersJson(await readText(archive, location), location)
        if (file.kind === 'module') parameterSets.push({ location, file })
      } catch (error) {
        warnings.push(`${location}: ${error.message}`)
      }
    }
    modules.push({
      configKey: fileKeyOf(namespace, configLocation),
      entries: JSON.parse(await readText(archive, configLocation)),
      cellmls,
      parameterSets,
    })
  }
  return { namespace, instances, parameters, parametersName: parametersLocation, derivations, modules, warnings }
}

/**
 * Reads the CellML derivations of the derivations file beside a study's parameters file, if the archive holds one.
 *
 * @param {Object} archive
 * @param {string|null} parametersLocation
 * @param {string[]} warnings - Added to.
 * @returns {Promise<import('../../utils/parameters/derivations').Derivation[]>}
 */
async function readStudyDerivations(archive, parametersLocation, warnings) {
  const location = parametersLocation?.replace(/_parameters\.json$/, '_derivations.json')
  if (!location || location === parametersLocation || !archive.file(location)) return []
  try {
    const source = { read: async (path) => (archive.file(path) ? archive.file(path).async('string') : null) }
    const file = await parseDerivationsJson(await readText(archive, location), location, source)
    warnings.push(...file.warnings.map((warning) => `${location}: ${warning}.`))
    return file.derivations
  } catch (error) {
    warnings.push(`${location}: ${error.message}.`)
    return []
  }
}

/**
 * Adds a study's modules to the library in its namespace, replacing any of the same type and subtype there, with
 * each parameterisation stored for its module's math.
 *
 * @param {Awaited<ReturnType<typeof readArchiveStudy>>} study
 * @param {Object} deps
 * @param {(text: string, key: string) => Promise<unknown>} deps.loadCellml - Adds a CellML file's math and units.
 * @param {Object} deps.libraryStore
 * @param {Object} deps.defaultParameters - The default-parameters store.
 */
export async function registerStudyLibrary(study, { loadCellml, libraryStore, defaultParameters }) {
  for (const module of study.modules) {
    for (const { key, text } of module.cellmls) await loadCellml(text, key)
  }
  for (const module of study.modules) {
    libraryStore.addConfigFile(module.configKey, module.entries, { namespace: study.namespace, replace: true })
    for (const entry of module.entries) {
      const config = libraryStore.availableModules.get(moduleRefOf(entry.module_type, entry.module_subtype, study.namespace))
      if (!config) continue
      for (const { location, file } of module.parameterSets) {
        defaultParameters.addSet(toParamSet(file, location), { mathRef: config.mathRef, onCollision: 'replace' })
      }
    }
  }
}
