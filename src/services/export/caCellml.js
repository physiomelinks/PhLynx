/**
 * Writes the CellML that a circulatory_autogen (CA) export's module config refers to: each component file, with the
 * library's math (edits included), and one units file. CA finds module files by the `modules.cellml` ending and units
 * files by the `units.cellml` ending, beside the config.
 */
import { CELLML_NS, STANDARD_UNITS } from '../../utils/constants'
import { uniqueComponentIds } from '../../utils/cellmlDom'
import { combineComponentModelsInBackground } from '../libcellml/modelQueries'
import { unitsModelXml } from '../../utils/unitExpression'
import { closeUnits } from '../../utils/units'
import { groupingCellmlFile, unitsUsedBy } from '../userModules'
import { baseNameOf, fileSafeNamespace, flatFileNames, mathRefOf, namespaceOfFileKey, splitMathRef } from '../../utils/namespaces'
import { compareText, listWithMore } from '../../utils/text'
import { uniqueName } from '../../utils/identifiers'

// CA adds this component when a heart has one venous input; the export takes it from whichever library file has it.
const ZERO_FLOW = 'zero_flow'
const MAX_NAMED = 3
// Flow and volume units CA's junction, terminal and volume-sum components use.
const CA_GLUE_UNITS = ['m3', 'm3_per_s', 'L_per_s']
const STANDARD = new Set(STANDARD_UNITS)
// The variables_and_units kinds CA maps a parameters row to, which it can only through a public interface.
const PARAMETER_KINDS = new Set(['constant', 'global_constant', 'boundary_condition'])

/**
 * Names at most three items, then how many more there are.
 *
 * @param {string[]} items
 * @returns {string}
 */
export function listNamed(items) {
  return listWithMore(items, MAX_NAMED)
}

/**
 * Names a component file as CA finds module files, ending in `modules.cellml`. A grouping of another format, such as
 * `User_Modules.celldl`, is first named as CellML (groupingCellmlFile).
 *
 * @param {string} componentFile - A grouping.
 * @returns {string} The name unchanged when it ends so, else `<stem>_modules.cellml`.
 */
export function caModuleFileName(componentFile) {
  const file = groupingCellmlFile(componentFile)
  if (file.endsWith('modules.cellml')) return file
  const stem = file.replace(/\.cellml$/i, '')
  return /modules$/i.test(stem) ? `${stem.slice(0, -'modules'.length)}modules.cellml` : `${stem}_modules.cellml`
}

/**
 * Whether CA treats a module type as the heart (see CA's is_heart_vessel_type).
 *
 * @param {string} moduleType
 * @returns {boolean}
 */
export function isHeart(moduleType) {
  return moduleType.startsWith('heart') && !moduleType.startsWith('heart_effector')
}

/**
 * Gives a grouping's short tag for the components an export renames: another format's extension (`celldl`), or a
 * CellML grouping's stem without its `modules` ending (`User_Modules.cellml` → `user`).
 *
 * @param {string} grouping
 * @returns {string} A tag of letters, digits and underscores.
 */
export function groupingTag(grouping) {
  const match = /^(.*)\.([^.]+)$/.exec(grouping) ?? [grouping, grouping, 'cellml']
  const [, stem, extension] = match
  const raw = extension.toLowerCase() === 'cellml' ? stem.replace(/_?modules$/i, '') : extension
  const tag = raw.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  return tag || 'file'
}

/**
 * Gives a namespace's tag for the components an export renames, as groupingTag does a grouping's.
 *
 * @param {string} namespace
 * @returns {string}
 */
function namespaceTag(namespace) {
  return fileSafeNamespace(namespace).toLowerCase().replace(/-/g, '_')
}

/**
 * Picks new names for components of one name in several groupings, as CA finds components by name. The first grouping
 * keeps the name, CellML groupings before others and then by name; each other gets `<name>_<tag>` (groupingTag),
 * numbered from 2 while that is taken.
 *
 * @param {Map<string, Set<string>>} typesByFile - Component names by grouping.
 * @param {(grouping: string) => string} [tagOf] - The tag a grouping's renamed components get.
 * @returns {Array<{file: string, from: string, to: string}>} The renames, by name and then in grouping order.
 */
export function renameClashingComponents(typesByFile, tagOf = groupingTag) {
  const filesByType = new Map()
  for (const [file, types] of typesByFile) {
    for (const type of types) filesByType.set(type, [...(filesByType.get(type) ?? []), file])
  }
  const isCellml = (file) => /\.cellml$/i.test(file)
  const order = (a, b) => isCellml(b) - isCellml(a) || compareText(a, b)
  const taken = new Set(filesByType.keys())
  const renames = []
  // By name, so the numbering doesn't follow the nodes' order.
  for (const [type, files] of [...filesByType].sort(([a], [b]) => compareText(a, b))) {
    if (files.length < 2) continue
    for (const file of [...files].sort(order).slice(1)) {
      const base = `${type}_${tagOf(file)}`
      const to = uniqueName(base, (name) => taken.has(name), { start: 2 })
      taken.add(to)
      renames.push({ file, from: type, to })
    }
  }
  return renames
}

/**
 * A component's math with each of the named variables that has no interface made public. The library's math keeps
 * its values apart, so a constant set inside its component in the source is set from the parameters file instead.
 *
 * @param {string} math - A CellML model with one component.
 * @param {Set<string>} names
 * @returns {string} The math unchanged when no such variable lacks an interface.
 */
function withParameterInterfaces(math, names) {
  const doc = new DOMParser().parseFromString(math, 'application/xml')
  let changed = false
  for (const variable of doc.getElementsByTagNameNS(CELLML_NS, 'variable')) {
    if (!names.has(variable.getAttribute('name')) || variable.hasAttribute('interface')) continue
    variable.setAttribute('interface', 'public')
    changed = true
  }
  return changed ? new XMLSerializer().serializeToString(doc) : math
}

/**
 * Builds the CellML files a CA module config refers to.
 *
 * @param {string} fileName - The export's name; the units file is `<fileName>_units.cellml`.
 * @param {Array<{module_type: string, component_file: string, component_type: string}>} moduleConfig - The config
 *   entries; each `component_file` is renamed in place where CA wouldn't find it, and each `component_type` where
 *   another grouping holds a component of its name (renameClashingComponents).
 * @param {Object} libraryStore - The library, for `availableMath` and `unitDefinitions`.
 * @returns {Promise<{files: Map<string, string>, missingUnits: string[], renamedComponents: Array<{file: string,
 *   from: string, to: string}>, idRenames: Map<string, Map<string, string>>}>} Each file's text by name, the units
 *   no library units file defines, the components renamed, by their grouping in the library, and, by mathRef, the ids
 *   renamed so a file holds each id once (for moving that math's sidecar subjects with renameSidecar).
 * @throws {Error} When a component has no math in the library, or two files get the same name.
 */
export async function buildCaCellmlFiles(fileName, moduleConfig, libraryStore) {
  const typesByFile = new Map()
  const allTypes = new Set()
  // Each math ref to the variables CA sets from the parameters file.
  const parametersOf = new Map()
  for (const entry of moduleConfig) {
    const mathRef = mathRefOf(entry.component_file, entry.component_type)
    const names = (entry.variables_and_units ?? []).filter(([, , , kind]) => PARAMETER_KINDS.has(kind)).map(([name]) => name)
    parametersOf.set(mathRef, new Set([...(parametersOf.get(mathRef) ?? []), ...names]))
  }
  const add = (componentFile, componentType) => {
    allTypes.add(componentType)
    if (!typesByFile.has(componentFile)) typesByFile.set(componentFile, new Set())
    typesByFile.get(componentFile).add(componentType)
  }

  for (const entry of moduleConfig) add(entry.component_file, entry.component_type)
  if (moduleConfig.some((entry) => isHeart(entry.module_type)) && !allTypes.has(ZERO_FLOW)) {
    const zeroFlow = [...libraryStore.availableMath.keys()].find((mathRef) => splitMathRef(mathRef)?.component === ZERO_FLOW)
    if (zeroFlow) add(splitMathRef(zeroFlow).file, ZERO_FLOW)
  }

  const mathRefs = [...typesByFile].flatMap(([file, types]) => [...types].map((type) => mathRefOf(file, type)))
  const missing = mathRefs.filter((mathRef) => !libraryStore.availableMath.has(mathRef))
  if (missing.length) throw new Error(`No math in the library for ${listNamed(missing)}.`)

  // CA reads the files from one folder, so a file in a namespace goes by its name, prefixed with the namespace only
  // where another file exported has the same name.
  const flatNames = flatFileNames(typesByFile.keys())
  const tagOf = (file) =>
    flatNames.get(file) === baseNameOf(file) ? groupingTag(baseNameOf(file)) : namespaceTag(namespaceOfFileKey(file))
  const renamedComponents = renameClashingComponents(typesByFile, tagOf)
  const exportNames = new Map(renamedComponents.map(({ file, from, to }) => [mathRefOf(file, from), to]))
  const renames = new Map([...typesByFile.keys()].map((file) => [file, caModuleFileName(flatNames.get(file))]))
  const taken = new Map()
  for (const [file, name] of renames) {
    if (taken.has(name)) throw new Error(`"${taken.get(name)}" and "${file}" would both be written as "${name}".`)
    taken.set(name, file)
  }
  for (const entry of moduleConfig) {
    entry.component_type = exportNames.get(mathRefOf(entry.component_file, entry.component_type)) ?? entry.component_type
    entry.component_file = renames.get(entry.component_file)
  }

  const files = new Map()
  const usedUnits = new Set()
  const idRenames = new Map()
  for (const [file, types] of typesByFile) {
    const refs = [...types].map((type) => mathRefOf(file, type))
    const { models: maths, idMaps } = uniqueComponentIds(
      refs.map((ref) => withParameterInterfaces(libraryStore.availableMath.get(ref), parametersOf.get(ref) ?? new Set()))
    )
    refs.forEach((ref, i) => idMaps[i].size && idRenames.set(ref, idMaps[i]))
    maths.forEach((math) => unitsUsedBy(math).forEach((name) => usedUnits.add(name)))
    const names = [...types].map((type) => exportNames.get(mathRefOf(file, type)))
    // The model's name can't hold "component": CA copies from the first line that does.
    files.set(renames.get(file), await combineComponentModelsInBackground('modules', maths, names))
  }

  // Units are defined in terms of other units, which the file needs too.
  const definitions = libraryStore.unitDefinitions
  // CA's generated glue components use these whatever the components use, when they're defined.
  const { units, missing: missingUnits } = closeUnits(
    [...usedUnits, ...CA_GLUE_UNITS.filter((name) => definitions.has(name))],
    (name) => definitions.get(name),
    { skip: (name) => STANDARD.has(name) }
  )
  files.set(`${fileName}_units.cellml`, unitsModelXml(units, 'units'))

  return { files, missingUnits, renamedComponents, idRenames }
}
