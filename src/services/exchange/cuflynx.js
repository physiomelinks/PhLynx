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
import { _libcellml, initLibCellML } from '../../utils/cellml/libcellml'
import { createHeadlessWorkspace } from './headlessWorkspace'

// The bridge's simulation settings and variable of integration: CUFLynx's study doesn't carry PhLynx's.
const DEFAULT_SIMULATION_SETTINGS = { initialPoint: 0, startingPoint: 0, endingPoint: 1, pointInterval: 0.01 }
const DEFAULT_VOI = { componentName: 'environment', name: 'time', units: 'second' }

/** The flow the round trip builds its workspace on, apart from the app's. */
const EXCHANGE_FLOW_ID = 'cuflynx-exchange'

/**
 * Binds libCellML from node_modules, where no page can fetch its wasm: the round trip runs under Node. Does nothing
 * when an instance is already bound.
 */
async function bindLibCellMLInNode() {
  if (_libcellml) return
  const { createRequire } = await import('node:module')
  const wasmPath = createRequire(import.meta.url).resolve('libcellml.js/libcellml.wasm')
  const { default: createLibCellML } = await import('libcellml.js')
  initLibCellML(
    await createLibCellML({ locateFile: (file, prefix) => (file.endsWith('.wasm') ? wasmPath : `${prefix}${file}`) }),
  )
}

/**
 * Sends console.log, info and debug to console.error until the returned function restores them.
 *
 * @returns {() => void}
 */
function logToStderr() {
  const saved = { log: console.log, info: console.info, debug: console.debug }
  for (const name of Object.keys(saved)) console[name] = (...args) => console.error(...args)
  return () => Object.assign(console, saved)
}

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
 * Takes an archive in, as a `?open=omex` link opens it in PhLynx (the app's own import, on a headless workspace), and
 * exports it straight back out with that workspace's flow snapshot. Runs under Node; needs an active Pinia.
 *
 * @param {ArrayBuffer} archiveBuffer - The archive's bytes.
 * @param {Object} [options]
 * @param {Object} [options.simulationSettings] - Written into the exported SED-ML.
 * @param {Object} [options.voi] - The variable of integration: `componentName`, `name` and `units`.
 * @returns {Promise<{blob: Blob, report: Object}>} The exported archive, and a report of the trip: `opened`,
 *   `cellml`, `flow_snapshot`, `extras_in`, `canvas_nodes`, `canvas_edges` and `returned_members`.
 * @throws {Error} When the import fails, as the app would show it.
 */
export async function roundTripOmex(archiveBuffer, { simulationSettings = DEFAULT_SIMULATION_SETTINGS, voi = DEFAULT_VOI } = {}) {
  await bindLibCellMLInNode()
  const { result, preservedExtras, cellmlText } = await openOmex(archiveBuffer)
  const cellmlFileName = result.files.cellml

  // CUFLynx's bridge prints its report on stdout, so what PhLynx logs on the way goes to stderr.
  const restoreConsole = logToStderr()
  const workspace = createHeadlessWorkspace(EXCHANGE_FLOW_ID)
  try {
    await workspace.processImportedOmexArchive(archiveBuffer, result, 'cuflynx.omex')
    const canvasNodes = workspace.nodes.value.map((node) => node.data?.name ?? node.id)
    const canvasEdges = workspace.edges.value.length

    const blob = await generateOmexArchive(
      { blob: cellmlText, flat: cellmlText },
      workspace.snapshotFlowState(),
      { simulationSettings },
      { cellmlFileName, extractedData: { voi, mappedParameters: {} } }
    )

    const returned = await JSZip.loadAsync(await blob.arrayBuffer())
    return {
      blob,
      report: {
        opened: canvasNodes.length > 0,
        cellml: cellmlFileName,
        flow_snapshot: result.files.flowSnapshot,
        extras_in: preservedExtras.map((entry) => entry.location),
        canvas_nodes: canvasNodes,
        canvas_edges: canvasEdges,
        returned_members: Object.keys(returned.files),
      },
    }
  } finally {
    workspace.dispose()
    restoreConsole()
  }
}
