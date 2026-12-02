import JSZip from 'jszip'

import { generateSedmlData } from './export/sedml'
import { buildManifestXml, unitsFileLocation } from './export/omex'
import { buildSimulationJson } from './export/simulation'
import { resolveParamsForIdExport } from './simulation/paramsForId'

import { PHLYNX_PROJECT_VERSION } from '../utils/constants'

import { useOmexStore } from '../stores/omexStore.js'

const CELLML_FORMAT = 'http://identifiers.org/combine.specifications/cellml'
const SEDML_FORMAT = 'http://identifiers.org/combine.specifications/sed-ml'

// A MathML derivative, as every ODE has.
const DERIVATIVE = /<(?:[\w-]+:)?diff\s*\/>/

// Helper: Converts a Blob to a pure Base64 string (strips the "data:..." prefix)
const blobToBase64 = (blob) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      // reader.result is like "data:application/zip;base64,UEsDB..."
      // We only want the part after the comma
      const base64data = reader.result.split(',')[1]
      resolve(base64data)
    }
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

export const base64ToBlob = async (base64data, mimeType = 'application/zip') => {
  const dataUrl = `data:${mimeType};base64,${base64data}`
  const res = await fetch(dataUrl)
  return await res.blob()
}

async function gzipBlob(blob) {
  const stream = blob.stream().pipeThrough(new CompressionStream('gzip'))
  return await new Response(stream).blob()
}

async function gunzipBlob(blob) {
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'))
  return await new Response(stream).blob()
}

export const base64ToUtf8 = async (base64data) => {
  const compressedBlob = await base64ToBlob(base64data, 'application/gzip')
  const blob = await gunzipBlob(compressedBlob)
  return await blob.text()
}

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

  // Refreshed from the current sliders below, so it isn't also passed through verbatim from preservedExtras.
  const paramsForIdExport = resolveParamsForIdExport(simData.parameterScanConfig?.selections, omexStore.preservedExtras)
  if (paramsForIdExport) reservedLocations.add(paramsForIdExport.location)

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
    { location: 'document.sedml', format: SEDML_FORMAT, master: true },
    { location: cellmlFileName, format: CELLML_FORMAT },
    ...Array.from(unitsFiles.keys(), (location) => ({ location, format: CELLML_FORMAT })),
    { location: 'flow-snapshot.json', format: 'application/x.vnd.phlynx-flow+json' },
    { location: 'changes.json', format: 'application/x.vnd.phlynx-changes+json' },
  ]
  if (simulationJson !== null) {
    manifestEntries.push({ location: 'simulation.json', format: 'http://purl.org/NET/mediatypes/application/json' })
  }
  if (paramsForIdExport) {
    manifestEntries.push({ location: paramsForIdExport.location, format: 'text/csv' })
  }

  const moduleFiles = (addInfo.moduleFiles ?? []).filter(({ location }) => !reservedLocations.has(location))
  for (const file of moduleFiles) {
    reservedLocations.add(file.location)
    manifestEntries.push({ location: file.location, format: CELLML_FORMAT })
  }

  const annotationFiles = (addInfo.annotationFiles ?? []).filter(({ location }) => !reservedLocations.has(location))
  for (const file of annotationFiles) {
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
    zip.file(paramsForIdExport.location, paramsForIdExport.csv)
  }

  // Each module and annotation file is written as given.
  for (const file of [...moduleFiles, ...annotationFiles]) {
    zip.file(file.location, file.text)
  }

  for (const extra of omexStore.preservedExtras) {
    if (!reservedLocations.has(extra.location)) {
      zip.file(extra.location, extra.payload)
    }
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 9 } })
}

/** Longest URL every common browser opens: Firefox refuses longer ones as "an invalid or illegal string". */
export const OPENCOR_URL_LIMIT = 1024 * 1024

/**
 * Builds the Web OpenCOR link that opens an archive passed as a data URL.
 *
 * @param {string} dataUri - The archive as a base64 data URL.
 * @returns {string|null} The link, or null when it's longer than OPENCOR_URL_LIMIT.
 */
export function buildOpenCorUrl(dataUri) {
  const url = `https://opencor.ws/app/?opencor://openFile/#${dataUri}`
  return url.length <= OPENCOR_URL_LIMIT ? url : null
}

export async function createOmexDataFragment(omexBlob) {
  return createDataFragment(omexBlob, 'application/zip')
}

export async function createDataFragment(zipBlob, mimeType) {
  const base64String = await blobToBase64(zipBlob)

  return `data:${mimeType};base64,${base64String}`
}
