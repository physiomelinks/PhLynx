/**
 * The COMBINE/OMEX archive PhLynx exports, which Web OpenCOR opens.
 */
import JSZip from 'jszip'

import { generateSedmlData } from './sedml'
import { buildManifestXml, unitsFileLocation } from './omexManifest'
import { buildSimulationJson } from './simulation'
import { buildStudyManifest, findStudyManifest, STUDY_MANIFEST_FORMAT } from './studyManifest'
import { PARAMS_FOR_ID_FORMAT, findParamsForIdExtra, resolveParamsForIdExport } from '../simulation/paramsForId'

import { COMBINE_FORMATS, PHLYNX_PROJECT_VERSION, ZIP_SMALLEST } from '../../utils/constants'

import { useOmexStore } from '../../stores/omexStore.js'

// A MathML derivative, as every ODE has.
const DERIVATIVE = /<(?:[\w-]+:)?diff\s*\/>/

/**
 * Assembles a minimal COMBINE/OMEX archive — a ZIP containing a manifest,
 * the modular CellML model and its module files, and a SED-ML simulation description — suitable
 * for opening directly in Web OpenCOR.
 *
 * @param {object} cellmlData - The CellML model: `blob`, the main model, which the SED-ML runs, and `flat`, its
 *   flattened text, which tells whether it has ODEs, as a modular main model's imported components hide them.
 * @param {object} flowSnapshot - The current workspace flow snapshot (nodes/edges).
 * @param {object} [simData] - `simulationSettings`, written into the SED-ML, and `plotConfig` and
 *   `parameterScanConfig`, written into the simulation JSON.
 * @param {object} [addInfo] - Additional information not carried by the other parameters.
 * @param {Array<{location: string, text: string}>} [addInfo.moduleFiles] - The module files the main model
 *   imports, from buildModularModel.
 * @param {Array<{location: string, format: string, text: string}>} [addInfo.annotationFiles] - The module
 *   sidecars, from buildModularModel; each is written as given.
 * @param {Array<{location: string, format: string, text: string}>} [addInfo.extraFiles] - Files written in place of
 *   the archive's kept files at their locations, or beside them, such as a CUFLynx workflow brought up to date.
 * @returns {Promise<Blob>} The .omex archive as a zip Blob.
 */
export async function generateOmexArchive(cellmlData, flowSnapshot, simData = {}, addInfo = {}) {
  const omexStore = useOmexStore()

  const cellmlFileName = addInfo.cellmlFileName
  // A model without ODEs is solved once rather than over time. Only when neither the analysis found a VOI
  // nor the model has a derivative, so a caller that doesn't know the VOI never loses a time course.
  const isSteadyState = !addInfo.extractedData?.voi && !DERIVATIVE.test(cellmlData.flat ?? (await cellmlData.blob.text()))
  const sedmlText = generateSedmlData(simData.simulationSettings, cellmlFileName, { isSteadyState })
  const simulationJson = buildSimulationJson(simData.plotConfig, simData.parameterScanConfig, addInfo.extractedData)

  const reservedLocations = new Set(['manifest.xml', 'document.sedml', cellmlFileName, 'flow-snapshot.json', 'changes.json'])

  // Refreshed from the current sliders below, so neither it nor the CSV it replaces is passed through from preservedExtras.
  const paramsForIdExport = resolveParamsForIdExport(simData.parameterScanConfig?.selections, omexStore.preservedExtras)
  if (paramsForIdExport) reservedLocations.add(paramsForIdExport.location)
  if (paramsForIdExport?.replaces) reservedLocations.add(paramsForIdExport.replaces)

  // The study manifest names the files this export writes, so CUFLynx and circulatory_autogen find the model without
  // guessing; an imported study's own is replaced by it.
  const studyManifest = buildStudyManifest({
    existing: findStudyManifest(omexStore.preservedExtras),
    model: cellmlFileName,
    paramsForId: paramsForIdExport?.location ?? findParamsForIdExtra(omexStore.preservedExtras)?.entry.location ?? null,
    simulationSettings: simData.simulationSettings,
  })
  reservedLocations.add(studyManifest.location)

  // Each under its own name, the first of a name winning. Reserved, so a copy kept from an imported archive isn't
  // also written from preservedExtras.
  const unitsFiles = new Map()
  for (const { componentFile, model } of addInfo.unitsFiles ?? []) {
    const location = unitsFileLocation(componentFile)
    if (!model || reservedLocations.has(location)) continue
    unitsFiles.set(location, model)
    reservedLocations.add(location)
  }

  const manifestEntries = [
    { location: 'document.sedml', format: COMBINE_FORMATS.sedml, master: true },
    { location: cellmlFileName, format: COMBINE_FORMATS.cellml },
    ...Array.from(unitsFiles.keys(), (location) => ({ location, format: COMBINE_FORMATS.cellml })),
    { location: 'flow-snapshot.json', format: 'application/x.vnd.phlynx-flow+json' },
    { location: 'changes.json', format: 'application/x.vnd.phlynx-changes+json' },
  ]
  if (simulationJson !== null) {
    manifestEntries.push({ location: 'simulation.json', format: 'http://purl.org/NET/mediatypes/application/json' })
  }
  if (paramsForIdExport) {
    manifestEntries.push({ location: paramsForIdExport.location, format: PARAMS_FOR_ID_FORMAT })
  }
  manifestEntries.push({ location: studyManifest.location, format: STUDY_MANIFEST_FORMAT })

  const moduleFiles = (addInfo.moduleFiles ?? []).filter(({ location }) => !reservedLocations.has(location))
  for (const file of moduleFiles) {
    reservedLocations.add(file.location)
    manifestEntries.push({ location: file.location, format: COMBINE_FORMATS.cellml })
  }

  const annotationFiles = (addInfo.annotationFiles ?? []).filter(({ location }) => !reservedLocations.has(location))
  for (const file of annotationFiles) {
    reservedLocations.add(file.location)
    manifestEntries.push({ location: file.location, format: file.format })
  }

  const extraFiles = (addInfo.extraFiles ?? []).filter(({ location }) => !reservedLocations.has(location))
  for (const file of extraFiles) {
    reservedLocations.add(file.location)
    manifestEntries.push({ location: file.location, format: file.format })
  }

  omexStore.preservedExtras.forEach((extra) => {
    if (!reservedLocations.has(extra.location)) {
      manifestEntries.push({ location: extra.location, format: extra.format })
    }
  })

  const manifestXml = buildManifestXml(manifestEntries)

  const zip = new JSZip()
  zip.file('manifest.xml', manifestXml)
  zip.file(cellmlFileName, cellmlData.blob)
  zip.file('document.sedml', sedmlText)
  zip.file('flow-snapshot.json', flowSnapshot)
  zip.file('changes.json', JSON.stringify({ id: 'phlynx-changes', version: PHLYNX_PROJECT_VERSION, modified: addInfo.modified }))

  for (const [location, model] of unitsFiles) {
    zip.file(location, model)
  }

  if (simulationJson !== null) {
    zip.file('simulation.json', simulationJson)
  }

  if (paramsForIdExport) {
    zip.file(paramsForIdExport.location, paramsForIdExport.text)
  }

  zip.file(studyManifest.location, studyManifest.text)

  // Each module, annotation and extra file is written as given.
  for (const file of [...moduleFiles, ...annotationFiles, ...extraFiles]) {
    zip.file(file.location, file.text)
  }

  for (const extra of omexStore.preservedExtras) {
    if (!reservedLocations.has(extra.location)) {
      zip.file(extra.location, extra.payload)
    }
  }

  return zip.generateAsync({ type: 'blob', ...ZIP_SMALLEST })
}
