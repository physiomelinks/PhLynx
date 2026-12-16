/**
 * The CUFLynx workflow an imported study carries (its study manifest's `workflow`), brought up to date with the model
 * on a CUFLynx export, so the workflow runs the model PhLynx shows: its target's module array and parameters are
 * written from the model as it is now, and each module version the target uses is written into its module library,
 * where CA finds a module by its config (`<type>_<subtype>_modules_config.json`, searched for recursively).
 */
import { findStudyManifest } from './studyManifest'
import { moduleArrayJson } from './ca'
import { folderOf } from '../import/omexStudy'
import { normalisePath } from '../import/cellmlImports'
import { parametersFileName } from '../../utils/parameters/write'
import { COMBINE_FORMATS } from '../../utils/constants'

const JSON_FORMAT = 'application/json'
const CONFIG_SUFFIXES = ['_modules_config.json', '_module_config.json']
// CA's default module library, relative to the workflow, when the workflow names none.
const DEFAULT_LIBRARY = 'modules'

const textOf = (payload) => (typeof payload === 'string' ? payload : new TextDecoder().decode(payload))

/** Resolves a path a file names against the file's folder; null when it climbs out of the archive. */
const resolveFrom = (folder, path) => normalisePath(`${folder}${path}`)

/**
 * Parses a kept file as JSON.
 *
 * @param {{payload: ArrayBuffer|string}|undefined} extra
 * @returns {*} Undefined when there is no file or it isn't JSON.
 */
function parseJson(extra) {
  if (!extra) return undefined
  try {
    return JSON.parse(textOf(extra.payload))
  } catch {
    return undefined
  }
}

/**
 * The workflow the archive's study manifest names, parsed.
 *
 * @param {Array<{location: string, payload: ArrayBuffer|string}>} extras - The archive's kept files.
 * @returns {{location: string, folder: string, workflow: Object, study: {location: string, study: Object}}|null}
 *   Null when there is no manifest, it names no workflow, or the archive doesn't hold one that parses.
 */
export function findWorkflow(extras) {
  const manifest = findStudyManifest(extras)
  const named = manifest?.study.workflow
  if (typeof named !== 'string') return null
  const location = resolveFrom(folderOf(manifest.location), named)
  const workflow = parseJson(extras.find((extra) => extra.location === location))
  if (!workflow || typeof workflow !== 'object') return null
  return { location, folder: folderOf(location), workflow, study: manifest }
}

/**
 * The module configs the workflow's module libraries hold, by `<type>:<subtype>`.
 *
 * @param {Array<Object>} extras
 * @param {string[]} libraryFolders - Each ending in '/'.
 * @returns {Map<string, {location: string, entries: Object[]}>}
 */
function libraryVersions(extras, libraryFolders) {
  const versions = new Map()
  for (const extra of extras) {
    if (!CONFIG_SUFFIXES.some((suffix) => extra.location.endsWith(suffix))) continue
    if (!libraryFolders.some((folder) => extra.location.startsWith(folder))) continue
    const entries = parseJson(extra)
    if (!Array.isArray(entries)) continue
    const config = { location: extra.location, entries }
    for (const entry of entries) versions.set(`${entry.module_type}:${entry.module_subtype}`, config)
  }
  return versions
}

/**
 * The files a CUFLynx export writes into the study's workflow, from the CA export of the model:
 * - the target's module array and parameters, where the workflow names them, and where the manifest's `system` names
 *   them too, as the import reads those first;
 * - each module version the target uses: one the library has is rewritten where it is, its config entry keeping the
 *   fields the export doesn't write (its citations and notes) and its other files kept; one it lacks is added as
 *   `<library>/<type>/versions/<subtype>/`. Either way, the parameter sets its instances use are written into its
 *   `parameterisations/`, so they match its math.
 *
 * @param {Array<{location: string, payload: ArrayBuffer|string}>} extras - The archive's kept files.
 * @param {Object} caExport - From buildCaExport, and the `fileName` it was built with.
 * @returns {Array<{location: string, format: string, text: string}>} None when the archive carries no workflow, or its
 *   target isn't a module array and its parameters.
 */
export function workflowFiles(extras, { fileName, module_config, instance_array, parametersText, versionSets, cellmlFiles }) {
  const found = findWorkflow(extras)
  const target = found?.workflow.target
  if (typeof target?.module_array !== 'string' || typeof target?.parameters !== 'string') return []

  const files = new Map()
  const write = (location, text, format = JSON_FORMAT) => location && files.set(location, { location, format, text })
  const arrayText = moduleArrayJson(instance_array)
  write(resolveFrom(found.folder, target.module_array), arrayText)
  write(resolveFrom(found.folder, target.parameters), parametersText)
  const system = found.study.study.system ?? {}
  const studyFolder = folderOf(found.study.location)
  const kept = new Set(extras.map((extra) => extra.location))
  for (const [key, text] of [['module_array', arrayText], ['parameters', parametersText]]) {
    const location = typeof system[key] === 'string' && resolveFrom(studyFolder, system[key])
    if (kept.has(location)) write(location, text)
  }

  const dirs = found.workflow.module_library_dirs ?? DEFAULT_LIBRARY
  const libraryFolders = (Array.isArray(dirs) ? dirs : [dirs])
    .map((dir) => resolveFrom(found.folder, dir))
    .filter((folder) => folder !== null)
    .map((folder) => (folder ? `${folder}/` : ''))
  const versions = libraryVersions(extras, libraryFolders)
  const unitsText = cellmlFiles.get(`${fileName}_units.cellml`)
  // Rewritten configs by location, so two versions in one config file are written into it together.
  const configs = new Map()

  for (const entry of module_config) {
    const math = cellmlFiles.get(entry.component_file)
    const stem = `${entry.module_type}_${entry.module_subtype}`
    const version = `${entry.module_type}:${entry.module_subtype}`
    const existing = versions.get(version)
    const writeSets = (folder) => {
      for (const [ref, text] of versionSets?.get(version) ?? []) write(`${folder}parameterisations/${ref}/${parametersFileName(ref)}`, text)
    }
    if (existing) {
      const folder = folderOf(existing.location)
      const entries = configs.get(existing.location) ?? existing.entries
      const isThis = (old) => old.module_type === entry.module_type && old.module_subtype === entry.module_subtype
      const componentFile = entries.find(isThis).component_file ?? entry.component_file
      configs.set(
        existing.location,
        entries.map((old) => (isThis(old) ? { ...old, ...entry, component_file: componentFile } : old))
      )
      write(`${folder}${componentFile}`, math, COMBINE_FORMATS.cellml)
      write(`${folder}${stem}_units.cellml`, unitsText, COMBINE_FORMATS.cellml)
      writeSets(folder)
      continue
    }
    const folder = `${libraryFolders[0] ?? ''}${entry.module_type}/versions/${entry.module_subtype}/`
    const componentFile = `${stem}_modules.cellml`
    configs.set(`${folder}${stem}_modules_config.json`, [{ ...entry, component_file: componentFile }])
    write(`${folder}${componentFile}`, math, COMBINE_FORMATS.cellml)
    write(`${folder}${stem}_units.cellml`, unitsText, COMBINE_FORMATS.cellml)
    writeSets(folder)
  }
  for (const [location, entries] of configs) write(location, `${JSON.stringify(entries, null, 2)}\n`)
  return [...files.values()].filter(({ text }) => typeof text === 'string')
}
