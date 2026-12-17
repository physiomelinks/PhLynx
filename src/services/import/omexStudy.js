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
 * Reads a study: its module array, the model's parameters (the manifest's, else the workflow target's), and each module folder's config, CellML and
 * parameterisations, keyed in the study's namespace. A study that names no workflow has no module array: it is its
 * model alone, so null.
 *
 * @param {import('jszip')} archive
 * @param {string} studyLocation
 * @param {string[]} configLocations - The archive's module configs.
 * @returns {Promise<{namespace: string, instances: Object[], parameters: Object|null, parametersName: string|null,
 *   modules: Array<{configKey: string, entries: Object[], cellmls: Array<{key: string, text: string}>,
 *   parameterSets: Array<{location: string, file: Object}>}>, warnings: string[]}|null>}
 */
export async function readArchiveStudy(archive, studyLocation, configLocations) {
  const study = JSON.parse(await readText(archive, studyLocation))
  if (!study.workflow) return null
  const workflowLocation = resolveFrom(studyLocation, study.workflow)
  const target = JSON.parse(await readText(archive, workflowLocation)).target ?? {}
  if (!target.module_array) throw new Error(`${workflowLocation} names no target module array.`)

  const instances = moduleArrayRows(JSON.parse(await readText(archive, resolveFrom(workflowLocation, target.module_array))))
  const warnings = []
  const parametersLocation = studyParametersLocation(archive, study, studyLocation, warnings) ??
    (target.parameters ? resolveFrom(workflowLocation, target.parameters) : null)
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
