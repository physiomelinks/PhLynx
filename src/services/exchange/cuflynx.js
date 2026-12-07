/**
 * The CUFLynx exchange: what PhLynx does with an OMEX archive CUFLynx sends, and what it sends back.
 *
 * CUFLynx's round-trip test (physiomelinks/CUFLynx `apps/api/tests/phlynx_bridge/roundtrip.mjs`) loads this module
 * out of a PhLynx checkout, and PhLynx's production deploy waits on that test. Keep this file's path, its exports and
 * their signatures stable: when the import or export code moves, change what these call, not what they are.
 * `tests/vitest/services/exchange/cuflynx.test.js` holds this contract.
 */
import JSZip from 'jszip'

import { generateOmexArchive } from '../export/omex'
import { extractOmexArchive, importOmexFile, readPreservedEntries } from '../import/omex'
import { parseCellMLConnections } from '../import/parseCellmlConnections'
import { useOmexStore } from '../../stores/omexStore'

// The bridge's simulation settings and variable of integration: CUFLynx's study doesn't carry PhLynx's.
const DEFAULT_SIMULATION_SETTINGS = { initialPoint: 0, startingPoint: 0, endingPoint: 1, pointInterval: 0.01 }
const DEFAULT_VOI = { componentName: 'environment', name: 'time', units: 'second' }

/**
 * Opens an OMEX archive as PhLynx's import does, and reads the files its next export writes back unchanged.
 *
 * @param {ArrayBuffer} archiveBuffer - The archive's bytes.
 * @param {Function} [updateProgress] - Called with progress messages.
 * @returns {Promise<{result: Object, preservedExtras: Array<Object>, cellmlText: string}>} `result` is
 *   importOmexFile's, `preservedExtras` is readPreservedEntries', and `cellmlText` is the model's text.
 */
export async function openOmex(archiveBuffer, updateProgress = () => {}) {
  const payload = await extractOmexArchive(
    new Map([['omex', new Map([['archive.omex', { isValid: true, payload: archiveBuffer }]])]]),
    updateProgress
  )
  const result = await importOmexFile(payload.omex, updateProgress)
  const archive = await JSZip.loadAsync(payload.omex)
  const preservedExtras = await readPreservedEntries(archive, result)
  const cellmlText = await archive.file(result.files.cellml).async('string')
  return { result, preservedExtras, cellmlText }
}

/**
 * Takes an archive in, as PhLynx opens it, and exports it straight back out. Needs an active Pinia.
 *
 * @param {ArrayBuffer} archiveBuffer - The archive's bytes.
 * @param {Object} [options]
 * @param {Object} [options.simulationSettings] - Written into the exported SED-ML.
 * @param {Object} [options.voi] - The variable of integration: `componentName`, `name` and `units`.
 * @returns {Promise<{blob: Blob, report: Object}>} The exported archive, and a report of the trip: `opened`,
 *   `cellml`, `flow_snapshot`, `extras_in`, `canvas_nodes`, `canvas_edges` and `returned_members`.
 */
export async function roundTripOmex(archiveBuffer, { simulationSettings = DEFAULT_SIMULATION_SETTINGS, voi = DEFAULT_VOI } = {}) {
  const { result, preservedExtras, cellmlText } = await openOmex(archiveBuffer)
  const cellmlFileName = result.files.cellml

  const parsed = parseCellMLConnections(cellmlText, cellmlFileName)
  useOmexStore().preservedExtras = preservedExtras

  const blob = await generateOmexArchive(
    { blob: cellmlText, flat: cellmlText },
    JSON.stringify({ nodeData: parsed.nodes, edgeData: parsed.edges, mathLibrary: {} }),
    { simulationSettings },
    { cellmlFileName, extractedData: { voi, mappedParameters: {} } }
  )

  const returned = await JSZip.loadAsync(await blob.arrayBuffer())
  return {
    blob,
    report: {
      opened: Boolean(cellmlFileName),
      cellml: cellmlFileName,
      flow_snapshot: result.files.flowSnapshot,
      extras_in: preservedExtras.map((entry) => entry.location),
      canvas_nodes: parsed.nodes.map((node) => node?.data?.name ?? node?.name ?? node?.id),
      canvas_edges: parsed.edges.length,
      returned_members: Object.keys(returned.files),
    },
  }
}
