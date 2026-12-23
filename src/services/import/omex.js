import JSZip from 'jszip'
import { processCellMLDataInBackground } from '../libcellml/cellmlImport'
import { classifyJsonEntry } from './omexClassifiers'
import { resolveHref } from './cellmlImports'
import { folderOf, studyModelLocation, studyWorkflowCellml } from './omexStudy'
import { classifyAnnotationEntry, isAnnotationCandidate } from './omexAnnotations'
import { cellmlFileNameProblem } from '../../utils/namespaces'
import { COMBINE_FORMATS, OMEX_MANIFEST_NS, XLINK_NS } from '../../utils/constants'
import { isDerivationsFileName } from '../../utils/parameters/derivations'
import { parseXml } from '../../utils/xmlDom'

// Where exports made before libOpenCOR resolved imports kept a flattened copy of the modular model, which their SED-ML
// runs. Read only, to load those archives.
const FLATTENED_FOLDER = 'flattened'

const jsonMimeTypeRegex = /^application\/(?:json|.+\+json)$/i

/**
 * Reads an archive entry as JSON.
 *
 * @param {Object} fileObject - A JSZip entry.
 * @returns {Promise<*>} Its parsed value, or null when it can't be read or isn't JSON.
 */
async function readJsonEntry(fileObject) {
  try {
    return JSON.parse(await fileObject.async('string'))
  } catch {
    return null
  }
}

/**
 * Picks the model CellML: the only one, the one master, or else the one the SED-ML's models use, as a PhLynx export
 * marks only the SED-ML as master and also carries module and units CellML files.
 *
 * @param {Array<{ location: string, isMaster: boolean }>} cellmlEntries
 * @param {string[]} [modelSources] - Archive locations the SED-ML's models name.
 * @returns {string} The model CellML's location.
 * @throws {Error} When none of these picks one.
 */
export function validateCellmlEntries(cellmlEntries, modelSources = []) {
  if (!Array.isArray(cellmlEntries) || cellmlEntries.length === 0) {
    throw new Error('Invalid OMEX file: no CellML files found.')
  }

  if (cellmlEntries.length === 1) {
    return cellmlEntries[0].location
  }

  const masters = cellmlEntries.filter((entry) => entry.isMaster)
  if (masters.length === 1) {
    return masters[0].location
  }

  const sourced = cellmlEntries.filter((entry) => modelSources.includes(entry.location))
  if (!masters.length && sourced.length === 1) {
    return sourced[0].location
  }

  throw new Error('Invalid OMEX file: multiple CellML files require exactly one master CellML file.')
}

/**
 * Reads the archive locations a SED-ML document's models name, resolved against the document's folder.
 *
 * @param {string} sedmlText
 * @param {string} sedmlLocation
 * @returns {string[]}
 */
export function readSedmlModelSources(sedmlText, sedmlLocation) {
  const document = parseXml(sedmlText)
  if (!document) return []

  const folder = sedmlLocation.includes('/') ? sedmlLocation.slice(0, sedmlLocation.lastIndexOf('/') + 1) : ''
  return Array.from(document.getElementsByTagName('*'))
    .filter((element) => element.localName === 'model')
    .map((model) => model.getAttribute('source'))
    .filter(Boolean)
    .map((source) => (source.startsWith('./') ? source.slice(2) : source))
    // An older export's SED-ML runs the flattened copy of its modular main model.
    .map((source) => (source.startsWith(`${FLATTENED_FOLDER}/`) ? source.slice(FLATTENED_FOLDER.length + 1) : source))
    .flatMap((source) => (folder ? [folder + source, source] : [source]))
}

/**
 * Reads the archive locations a CellML model imports components from, resolved against the model's folder.
 *
 * @param {string} cellmlText
 * @param {string} cellmlLocation
 * @returns {Set<string>}
 */
export function readComponentImports(cellmlText, cellmlLocation) {
  const document = parseXml(cellmlText)
  if (!document) return new Set()

  const folder = cellmlLocation.includes('/') ? cellmlLocation.slice(0, cellmlLocation.lastIndexOf('/') + 1) : ''
  return new Set(
    Array.from(document.getElementsByTagName('*'))
      .filter((element) => element.localName === 'import')
      .filter((element) => Array.from(element.children).some((child) => child.localName === 'component'))
      .map((element) => element.getAttribute('xlink:href') ?? element.getAttributeNS(XLINK_NS, 'href'))
      .filter(Boolean)
      .map((href) => folder + (href.startsWith('./') ? href.slice(2) : href)),
  )
}

/**
 * Reads a CellML file and the files it imports, directly or through others.
 *
 * @param {JSZip} archive
 * @param {string} location
 * @param {string} [except] - A location neither returned nor followed.
 * @returns {Promise<Set<string>>} The archive locations of those it holds.
 */
async function readCellmlWithImports(archive, location, except) {
  const found = new Set()
  const queue = [location]
  while (queue.length) {
    const next = queue.pop()
    const file = next !== except && !found.has(next) && archive.file(next)
    if (!file) continue
    found.add(next)
    const document = parseXml(await file.async('string'))
    for (const element of document?.getElementsByTagName('*') ?? []) {
      if (element.localName !== 'import') continue
      const { path } = resolveHref(next, element.getAttribute('xlink:href') ?? element.getAttributeNS(XLINK_NS, 'href') ?? '')
      if (path) queue.push(path)
    }
  }
  return found
}

/**
 * The CellML files an archive's derivations files name.
 *
 * @param {JSZip} archive
 * @param {string[]} locations - The archive's files.
 * @returns {Promise<string[]>} Their archive locations. None for a file that can't be read, which the study's import
 *   reports.
 */
async function derivationCellmls(archive, locations) {
  const files = await Promise.all(
    locations.filter(isDerivationsFileName).map(async (location) => {
      const { derivations } = (await readJsonEntry(archive.file(location))) ?? {}
      return (Array.isArray(derivations) ? derivations : [])
        .filter((entry) => typeof entry?.cellml === 'string')
        .map((entry) => resolveHref(location, entry.cellml).path)
    }),
  )
  return files.flat().filter(Boolean)
}

/**
 * Adds the units of an archive's other CellML files, such as units/units.cellml, to the library under each file's
 * name. Only their units: the model's math comes from the flow snapshot or the model CellML.
 *
 * @param {JSZip} archive
 * @param {string[]} locations
 * @param {{ addUnitsFile: Function }} libraryStore
 * @returns {Promise<{added: string[], refused: string[]}>} The names of the units files added, and why any whose
 *   names a CellML export couldn't write were left out.
 */
export async function registerArchiveUnits(archive, locations, libraryStore) {
  const added = []
  const refused = []
  for (const location of locations ?? []) {
    const file = archive.file(location)
    if (!file) continue
    const refusal = cellmlFileNameProblem(location)
    if (refusal) {
      refused.push(refusal)
      continue
    }

    const result = await processCellMLDataInBackground(await file.async('string'))
    if (result.type !== 'success' || !result.units.count) continue

    const componentFile = location.split('/').pop()
    libraryStore.addUnitsFile({ componentFile, model: result.units.model })
    added.push(componentFile)
  }
  return { added, refused }
}

export const extractOmexArchive = async (importPayload, updateProgress = () => {}) => {
  const omexFiles = importPayload instanceof Map ? importPayload.get('omex') : null

  if (!(omexFiles instanceof Map) || omexFiles.size === 0) {
    throw new Error('Uploaded content does not contain any files')
  }

  const firstEntry = omexFiles.entries().next().value
  const omexFile = firstEntry?.[1]

  if (!omexFile || !omexFile?.isValid || !(omexFile?.payload instanceof ArrayBuffer)) {
    throw new Error('Invalid OMEX file: is not a valid ArrayBuffer')
  }

  updateProgress('Importing OMEX file... (10/100)')

  return { omex: omexFile.payload, name: firstEntry?.[0] }
}

export const importOmexFile = async (payload, updateProgress = () => {}) => {
  let archive = null
  try {
    archive = await JSZip.loadAsync(payload)
  } catch {
    throw new Error('Invalid OMEX file: is not a valid ZIP archive')
  }

  updateProgress('Importing OMEX file... (30/100)')

  const manifestFile = archive.file('manifest.xml')
  if (!manifestFile) {
    throw new Error('Invalid OMEX file: missing manifest.xml')
  }

  const manifestText = await manifestFile.async('string')
  const manifestDocument = parseXml(manifestText)

  if (!manifestDocument) {
    throw new Error('Invalid OMEX file: manifest.xml is not valid XML')
  }

  const rootElement = manifestDocument.documentElement

  if (rootElement?.localName !== 'omexManifest' || rootElement?.namespaceURI !== OMEX_MANIFEST_NS) {
    throw new Error('Invalid OMEX file: manifest.xml is not a valid omexManifest')
  }

  const foundFiles = {
    extras: [],
    cellmls: [],
    sedml: null,
    simulationJson: null,
    flowSnapshot: null,
    moduleConfigs: [],
    study: null,
    annotations: { sidecars: [] },
  }
  // Each entry's manifest format, so a file kept as an extra keeps it.
  const formats = {}

  for (const contentElement of rootElement.getElementsByTagNameNS(OMEX_MANIFEST_NS, 'content')) {
    let location = contentElement.getAttribute('location')
    const format = contentElement.getAttribute('format')

    if (!location || !format) {
      throw new Error('Invalid OMEX file: manifest.xml contains a content entry missing location or format')
    }

    if (location.startsWith('./')) {
      location = location.slice(2)
    }

    if (location === '.' || location === 'manifest.xml') {
      continue
    }

    const fileObject = archive.file(location)
    if (!fileObject) {
      throw new Error(`Invalid OMEX file: manifest.xml references missing file "${location}"`)
    }

    formats[location] = format

    if (format === COMBINE_FORMATS.cellml) {
      foundFiles.cellmls.push({ location, isMaster: contentElement.getAttribute('master') === 'true' })
      continue
    }

    if (format === COMBINE_FORMATS.sedml) {
      foundFiles.sedml = location
      continue
    }

    if (jsonMimeTypeRegex.test(format) || format === 'http://purl.org/NET/mediatypes/application/json') {
      const kind = classifyJsonEntry(await readJsonEntry(fileObject))
      if (kind === 'moduleConfig') {
        foundFiles.moduleConfigs.push(location)
        continue
      }
      // Only the first study manifest is read; any other is kept as an extra.
      if (kind && !(kind === 'study' && foundFiles.study)) {
        foundFiles[kind] = location
        continue
      }
    }

    if (isAnnotationCandidate(location, format)) {
      const text = await fileObject.async('string')
      const annotation = classifyAnnotationEntry(location, text)
      if (annotation?.kind === 'generated') continue
      if (annotation?.kind === 'sidecar') {
        foundFiles.annotations.sidecars.push({ location, mathRef: annotation.mathRef, text })
        continue
      }
    }

    foundFiles.extras.push({ location, format })
  }

  updateProgress('Importing OMEX file... (70/100)')

  const sedmlFile = foundFiles.sedml && archive.file(foundFiles.sedml)
  const modelSources = sedmlFile ? readSedmlModelSources(await sedmlFile.async('string'), foundFiles.sedml) : []
  // A CUFLynx study names its model in its manifest.
  let workflowCellml = { model: null, libraryFolders: [] }
  if (foundFiles.study) {
    const study = JSON.parse(await archive.file(foundFiles.study).async('string'))
    modelSources.push(studyModelLocation(study, foundFiles.study))
    workflowCellml = await studyWorkflowCellml(archive, study, foundFiles.study)
  }
  const cellmlLocation = validateCellmlEntries(foundFiles.cellmls, modelSources)
  // An older export's flattened copy and the modules the model imports components from carry the model's math, not
  // units files.
  const moduleLocations = readComponentImports(await archive.file(cellmlLocation).async('string'), cellmlLocation)

  const moduleFolders = new Set(foundFiles.moduleConfigs.map(folderOf))
  const isStudyModuleCellml = (location) =>
    !!foundFiles.study && location !== cellmlLocation && moduleFolders.has(folderOf(location))
  // Everything in the workflow's module libraries is kept. What no module config is beside, such as a units file, is
  // also registered.
  const isInLibrary = (location) =>
    location !== cellmlLocation && workflowCellml.libraryFolders.some((folder) => location.startsWith(folder))
  // The workflow's own copy of the model (none when it targets the study's model, which export writes with the modules
  // and units it imports), the derivations' CellML, and the files these import.
  const targetCellmlLocations = new Set()
  for (const location of [workflowCellml.model, ...(await derivationCellmls(archive, Object.keys(formats)))].filter(Boolean)) {
    for (const found of await readCellmlWithImports(archive, location, cellmlLocation)) targetCellmlLocations.add(found)
  }
  // A file both import is registered for the model and also kept, as export writes units under units/, where the copy
  // may not look.
  const modelCellmlLocations = targetCellmlLocations.size ? await readCellmlWithImports(archive, cellmlLocation) : new Set()
  const isOnlyTargets = (location) => targetCellmlLocations.has(location) && !modelCellmlLocations.has(location)

  updateProgress('Importing OMEX file... (100/100)')

  return {
    files: {
      cellml: cellmlLocation,
      simulationJson: foundFiles.simulationJson,
      sedml: foundFiles.sedml,
      flowSnapshot: foundFiles.flowSnapshot,
      moduleConfigs: foundFiles.moduleConfigs,
      study: foundFiles.study,
    },
    otherCellmls: foundFiles.cellmls
      .map(({ location }) => location)
      .filter((location) => location !== cellmlLocation && !location.startsWith(`${FLATTENED_FOLDER}/`) && !moduleLocations.has(location))
      .filter((location) => !isStudyModuleCellml(location) && !isOnlyTargets(location)),
    extras: [
      ...foundFiles.extras,
      ...foundFiles.cellmls
        .filter(({ location }) => isStudyModuleCellml(location) || isInLibrary(location) || targetCellmlLocations.has(location))
        .map(({ location }) => ({ location, format: COMBINE_FORMATS.cellml })),
    ],
    annotations: foundFiles.annotations,
    formats,
    fileType: 'omex',
  }
}

/**
 * Reads the files importOmexFile found that export writes back unchanged, each with its manifest format: all but the
 * model, SED-ML, simulation.json and flow snapshot, which export writes from the workspace.
 *
 * @param {JSZip} archive - The loaded archive.
 * @param {Object} result - From importOmexFile.
 * @returns {Promise<Array<{ location: string, format: string, payload: ArrayBuffer }>>}
 */
export async function readPreservedEntries(archive, result) {
  const formats = new Map((result.extras || []).map((entry) => [entry.location, entry.format]))
  for (const [location, format] of Object.entries(result.formats || {})) if (!formats.has(location)) formats.set(location, format)
  const { cellml, sedml, simulationJson, flowSnapshot, ...kept } = result.files || {}
  const locations = new Set([...Object.values(kept).flat().filter(Boolean), ...(result.extras || []).map((entry) => entry.location)])

  const entries = []
  for (const location of locations) {
    const fileObject = archive.file(location)
    if (!fileObject) continue
    entries.push({
      location,
      format: formats.get(location) ?? 'application/octet-stream',
      payload: await fileObject.async('arraybuffer'),
    })
  }
  return entries
}
