/**
 * The CUFLynx workflow an imported study carries (its study manifest's `workflow`), brought up to date with the model
 * on a CUFLynx export, so the workflow runs the model PhLynx shows: its target's module array and parameters are
 * written from the model as it is now, and each module version the target uses is written into its module library,
 * where CA finds a module by its config (`<type>_<subtype>_modules_config.json`, searched for recursively).
 */
import { findStudyManifest } from './studyManifest'
import { moduleArrayJson } from './ca'
import { folderOf, isModuleArrayTarget, targetParametersPath } from '../import/omexStudy'
import { normalisePath } from '../import/cellmlImports'
import { parametersFileName } from '../../utils/parameters/write'
import { COMBINE_FORMATS } from '../../utils/constants'
import { extractUnitDefinitions } from '../../utils/units'
import { isIdentityFactor, unitsFactor } from '../math/unitRescale'
import { configText, isSameModule, moduleUnitsText, parameterSetText } from './keepUnchanged'

const JSON_FORMAT = 'application/json'
const CONFIG_SUFFIXES = ['_modules_config.json', '_module_config.json']
// CA's default module library, relative to the workflow, when the workflow names none.
const DEFAULT_LIBRARY = 'modules'

// One <units> definition, by name.
const UNITS_BLOCK = /<units\s+name="([^"]+)"[^>]*?(?:\/>|>[\s\S]*?<\/units>)/g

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
 * The workflow a study carries, when it targets a module array.
 *
 * @param {Array<Object>} extras - The archive's kept files.
 * @returns {ReturnType<typeof findWorkflow>} Null also when it targets anything else, such as a plain CellML model.
 */
export function findModuleArrayWorkflow(extras) {
  const found = findWorkflow(extras)
  return isModuleArrayTarget(found?.workflow.target) ? found : null
}

/**
 * The plain CellML model the workflow a study carries targets: the workflow's own copy of the study's model, or that
 * model itself.
 *
 * @param {Array<Object>} extras - The archive's kept files.
 * @returns {{location: string, parameters: string|null}|null} The model's archive location, and the path, relative to
 *   the workflow, of the parameters file, if any, whose values replace the model's own. Null when it targets none.
 */
export function findCellmlTarget(extras) {
  const found = findWorkflow(extras)
  const target = found?.workflow.target
  const location = typeof target?.cellml_model_path === 'string' ? resolveFrom(found.folder, target.cellml_model_path) : null
  return location ? { location, parameters: target.parameters || null } : null
}

/**
 * The module configs the workflow's module libraries hold, by `<type>:<subtype>`.
 *
 * @param {Array<Object>} extras
 * @param {string[]} libraryFolders - Each ending in '/'.
 * @returns {Map<string, {location: string, entries: Object[], text: string}>}
 */
function libraryVersions(extras, libraryFolders) {
  const versions = new Map()
  for (const extra of extras) {
    if (!CONFIG_SUFFIXES.some((suffix) => extra.location.endsWith(suffix))) continue
    if (!libraryFolders.some((folder) => extra.location.startsWith(folder))) continue
    const entries = parseJson(extra)
    if (!Array.isArray(entries)) continue
    const config = { location: extra.location, entries, text: textOf(extra.payload) }
    for (const entry of entries) versions.set(`${entry.module_type}:${entry.module_subtype}`, config)
  }
  return versions
}

/**
 * The units the workflow's module libraries define, by name, from the units files a test picks.
 *
 * @param {Array<Object>} extras
 * @param {string[]} libraryFolders - Each ending in '/'.
 * @param {(location: string) => boolean} isPicked - Whether to read a units file.
 * @returns {Map<string, {block: string, definitions: Map<string, Array<Object>>}>} Each name's first definition, as
 *   written, and the definitions of the file it is in.
 */
function libraryUnits(extras, libraryFolders, isPicked) {
  const units = new Map()
  for (const extra of extras) {
    if (!extra.location.endsWith('units.cellml') || !isPicked(extra.location)) continue
    if (!libraryFolders.some((folder) => extra.location.startsWith(folder))) continue
    const text = textOf(extra.payload)
    const definitions = extractUnitDefinitions(text)
    for (const [block, name] of text.matchAll(UNITS_BLOCK)) if (!units.has(name)) units.set(name, { block, definitions })
  }
  return units
}

/**
 * Writes the export's units with the library's definitions: a name a units file the export leaves defines takes that
 * definition, as CA refuses a name defined two ways; and one a rewritten file defined takes its earlier definition
 * when that is the same unit, its units resolved among the export's, so a module keeps its own spelling.
 *
 * @param {string} text - The export's units file.
 * @param {Map<string, Object>} kept - libraryUnits of the files the export leaves.
 * @param {Map<string, Object>} rewritten - libraryUnits of the files it writes over.
 * @returns {string}
 */
function withLibraryUnits(text, kept, rewritten) {
  const own = extractUnitDefinitions(text)
  return text.replace(UNITS_BLOCK, (block, name) => {
    if (kept.has(name)) return kept.get(name).block
    const before = rewritten.get(name)
    const parts = before?.definitions.get(name)
    if (!parts || !own.has(name)) return block
    const factor = unitsFactor(name, name, { from: new Map([...own, [name, parts]]), to: own })
    return factor && isIdentityFactor(factor) ? before.block : block
  })
}

/**
 * The files a CUFLynx export writes into the study's workflow, from the CA export of the model:
 * - the target's module array and parameters, where the workflow has them, and where the manifest's `system` names
 *   them too, as the import reads those first;
 * - each module version the target uses: one the library has is rewritten where it is, its config entry keeping the
 *   fields the export doesn't write (its citations and notes) and its other files kept; one it lacks is added as
 *   `<library>/<type>/versions/<subtype>/`. Either way, the parameter sets its instances use are written into its
 *   `parameterisations/`, so they match its math. CA reads every units file in the library and refuses a name defined
 *   two ways, even alike, so the units written use the library's definition of a name it already defines, and a
 *   rewritten units file keeps its earlier definition of a name that is the same unit.
 * A file is left as the archive has it where only how it's written would change (see keepUnchanged): a module whose
 * math is the same, a config whose entries are, a set whose values are (each unchanged value keeping its other fields),
 * and a units file that defines every unit its module uses; each units file holds only the units its module uses.
 *
 * @param {Array<{location: string, payload: ArrayBuffer|string}>} extras - The archive's kept files.
 * @param {Object} caExport - From buildCaExport, and the `fileName` it was built with.
 * @returns {Array<{location: string, format: string, text: string}>} None when the archive carries no workflow, or its
 *   target isn't a module array.
 */
export function workflowFiles(extras, { fileName, module_config, instance_array, parametersText, versionSets, cellmlFiles }) {
  const found = findModuleArrayWorkflow(extras)
  if (!found) return []
  const target = found.workflow.target

  const files = new Map()
  const keptText = new Map(extras.map((extra) => [extra.location, extra.payload]))
  const kept = (location) => (keptText.has(location) ? textOf(keptText.get(location)) : undefined)
  // A file the archive keeps as it would be written is left, so the workflow shows only what changed.
  const write = (location, text, format = JSON_FORMAT) =>
    location && text !== kept(location) && files.set(location, { location, format, text })
  const arrayText = moduleArrayJson(instance_array)
  write(resolveFrom(found.folder, target.module_array), arrayText)
  write(resolveFrom(found.folder, targetParametersPath(target)), parametersText)
  const system = found.study.study.system ?? {}
  const studyFolder = folderOf(found.study.location)
  for (const [key, text] of [['module_array', arrayText], ['parameters', parametersText]]) {
    const location = typeof system[key] === 'string' && resolveFrom(studyFolder, system[key])
    if (keptText.has(location)) write(location, text)
  }

  const dirs = found.workflow.module_library_dirs ?? DEFAULT_LIBRARY
  const libraryFolders = (Array.isArray(dirs) ? dirs : [dirs])
    .map((dir) => resolveFrom(found.folder, dir))
    .filter((folder) => folder !== null)
    .map((folder) => (folder ? `${folder}/` : ''))
  const versions = libraryVersions(extras, libraryFolders)
  // Each units file written, by location, to the math it serves.
  const unitsLocations = new Map()
  // Rewritten configs by location, so two versions in one config file are written into it together.
  const configs = new Map()

  for (const entry of module_config) {
    const math = cellmlFiles.get(entry.component_file)
    const stem = `${entry.module_type}_${entry.module_subtype}`
    const version = `${entry.module_type}:${entry.module_subtype}`
    const existing = versions.get(version)
    const writeSets = (folder) => {
      for (const [ref, text] of versionSets?.get(version) ?? []) {
        const location = `${folder}parameterisations/${ref}/${parametersFileName(ref)}`
        write(location, parameterSetText(text, kept(location)))
      }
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
      const before = kept(`${folder}${componentFile}`)
      if (before === undefined || !isSameModule(before, math)) write(`${folder}${componentFile}`, math, COMBINE_FORMATS.cellml)
      unitsLocations.set(`${folder}${stem}_units.cellml`, math)
      writeSets(folder)
      continue
    }
    const folder = `${libraryFolders[0] ?? ''}${entry.module_type}/versions/${entry.module_subtype}/`
    const componentFile = `${stem}_modules.cellml`
    configs.set(`${folder}${stem}_modules_config.json`, [{ ...entry, component_file: componentFile }])
    write(`${folder}${componentFile}`, math, COMBINE_FORMATS.cellml)
    unitsLocations.set(`${folder}${stem}_units.cellml`, math)
    writeSets(folder)
  }
  const configFiles = new Map([...versions.values()].map((config) => [config.location, config]))
  for (const [location, entries] of configs) write(location, configText(entries, configFiles.get(location)))
  const exported = cellmlFiles.get(`${fileName}_units.cellml`)
  const unitsText =
    exported &&
    withLibraryUnits(
      exported,
      libraryUnits(extras, libraryFolders, (location) => !unitsLocations.has(location)),
      libraryUnits(extras, libraryFolders, (location) => unitsLocations.has(location))
    )
  if (unitsText) {
    for (const [location, math] of unitsLocations) write(location, moduleUnitsText(math, unitsText, kept(location)), COMBINE_FORMATS.cellml)
  }
  return [...files.values()].filter(({ text }) => typeof text === 'string')
}
